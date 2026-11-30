import {
  FEED_MAX_BYTES,
  canonicalFeedBody,
  feedRuleKind,
  sanitiseRules,
  sha256Hex,
  type FeedFile,
} from '../shared/feed';
import type { EngineIssue } from '../shared/types';
import { RULESET_PRIORITY } from './budget';
import { toEngineCustomFilter, type EngineCustomFilter, type OverlayProvider } from './engine';

export type FeedCheck = { ok: true; feed: FeedFile; droppedRules: number } | { ok: false; reason: string };

const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

export async function validateFeed(bodyText: string, expectedVersion: string): Promise<FeedCheck> {
  if (new TextEncoder().encode(bodyText).length > FEED_MAX_BYTES) return { ok: false, reason: 'feed too large' };
  let raw: unknown;
  try {
    raw = JSON.parse(bodyText);
  } catch {
    return { ok: false, reason: 'feed is not valid JSON' };
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { ok: false, reason: 'feed has the wrong shape' };
  const o = raw as Record<string, unknown>;
  if (o.schema !== 1) return { ok: false, reason: 'unsupported feed schema' };
  if (typeof o.version !== 'string' || typeof o.generatedAt !== 'string' || typeof o.sha256 !== 'string') {
    return { ok: false, reason: 'feed has the wrong shape' };
  }
  if (typeof o.lists !== 'object' || o.lists === null || Array.isArray(o.lists) || !isStringArray(o.hotfixes)) {
    return { ok: false, reason: 'feed has the wrong shape' };
  }
  const lists = o.lists as Record<string, unknown>;
  for (const k of Object.keys(lists)) {
    if (!isStringArray(lists[k])) return { ok: false, reason: 'feed has the wrong shape' };
  }
  if (o.version !== expectedVersion) return { ok: false, reason: 'feed version mismatch' };
  const received = {
    schema: 1 as const,
    version: o.version,
    generatedAt: o.generatedAt,
    lists: lists as Record<string, string[]>,
    hotfixes: o.hotfixes,
  };
  if ((await sha256Hex(canonicalFeedBody(received))) !== o.sha256) return { ok: false, reason: 'feed checksum mismatch' };

  let droppedRules = 0;
  const clean: Record<string, string[]> = Object.create(null);
  for (const k of Object.keys(received.lists)) {
    if (!/^\d{1,6}$/.test(k)) continue;
    const r = sanitiseRules(received.lists[k]);
    clean[k] = r.rules;
    droppedRules += r.dropped;
  }
  const hot = sanitiseRules(received.hotfixes);
  droppedRules += hot.dropped;
  return { ok: true, droppedRules, feed: { ...received, lists: clean, hotfixes: hot.rules, sha256: o.sha256 } };
}

export interface Overlay {
  /** Feed network rules only (M11); hiding rules never ride in custom filters. */
  filters: EngineCustomFilter[];
  /**
   * Feed element-hiding rules. tswebextension 7.0.1 only applies custom-filter cosmetics with the userScripts
   * API, so these are appended to the user rules instead (see userrulesWithOverlay).
   */
  hiding?: string[];
  droppedNetwork: number;
  /** Network rules kept in `filters` (what a dynamic-limit retry can shed). */
  networkRules: number;
  issues?: EngineIssue[];
}

const DEFAULT_NETWORK_CAP = 5000;

export function buildOverlay(
  feed: FeedFile,
  enabledListIds: number[],
  opts: { networkCap?: number; includeNetwork?: boolean } = {},
): Overlay {
  const includeNetwork = opts.includeNetwork ?? true;
  let remaining = opts.networkCap ?? DEFAULT_NETWORK_CAP;
  let droppedNetwork = 0;
  let networkRules = 0;

  const rank = (id: number): number => {
    const i = RULESET_PRIORITY.indexOf(id);
    return i === -1 ? RULESET_PRIORITY.length : i;
  };
  const ids = [...new Set(enabledListIds)]
    .filter((id) => Array.isArray(feed.lists[String(id)]))
    .sort((a, b) => rank(a) - rank(b) || a - b);

  const sources: { filterId: number; rules: string[] }[] = [
    { filterId: 199999, rules: feed.hotfixes },
    ...ids.map((id) => ({ filterId: 100000 + id, rules: feed.lists[String(id)] })),
  ];

  const filters: EngineCustomFilter[] = [];
  const hidingBySource: string[][] = [];
  for (const src of sources) {
    const kept: string[] = [];
    const hiding: string[] = [];
    for (const rule of src.rules) {
      // C1: only explicitly admitted kinds pass, even for a feed that skipped validateFeed.
      const kind = feedRuleKind(rule);
      if (kind === 'network') {
        if (!includeNetwork) continue;
        if (remaining > 0) {
          remaining--;
          networkRules++;
          kept.push(rule);
        } else {
          droppedNetwork++;
        }
      } else if (kind === 'hiding') {
        hiding.push(rule.trim());
      }
    }
    if (kept.length > 0) filters.push(toEngineCustomFilter(src.filterId, kept));
    hidingBySource.push(hiding);
  }
  // Hotfixes claim the network cap first but are emitted last (list diffs, then hotfixes).
  filters.sort((a, b) => Number(a.filterId === 199999) - Number(b.filterId === 199999));
  const [hotfixHiding, ...listHiding] = hidingBySource;
  return { filters, hiding: [...listHiding.flat(), ...hotfixHiding], droppedNetwork, networkRules };
}

export interface StoredUpdates {
  version: string;
  feed: FeedFile | null;
  lastAttempt: number;
  lastSuccess: number;
}

export interface UpdaterDeps {
  baseUrl: string;
  version: string;
  now(): number;
  fetchText(url: string): Promise<{ status: number; text: string }>;
  store: { get(): Promise<StoredUpdates | undefined>; set(v: StoredUpdates): Promise<void> };
}

const HOUR = 3600_000;

function validStored(s: unknown): s is StoredUpdates {
  if (typeof s !== 'object' || s === null) return false;
  const o = s as Record<string, unknown>;
  if (typeof o.version !== 'string') return false;
  if (!Number.isFinite(o.lastAttempt) || !Number.isFinite(o.lastSuccess)) return false;
  if (o.feed === null) return true;
  if (typeof o.feed !== 'object' || o.feed === undefined) return false;
  const f = o.feed as Record<string, unknown>;
  return typeof f.lists === 'object' && f.lists !== null && !Array.isArray(f.lists) && isStringArray(f.hotfixes);
}

/** `ok`: the server answered authoritatively (valid feed or 404), so any earlier fetch issue is stale. */
export type FetchResult = { changed: boolean; issue?: EngineIssue; ok?: true };

export class RuleUpdater {
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: UpdaterDeps) {}

  private async load(): Promise<StoredUpdates> {
    const s = await this.deps.store.get();
    const v = this.deps.version;
    if (!s) return { version: v, feed: null, lastAttempt: 0, lastSuccess: 0 };
    if (!validStored(s)) return { version: v, feed: null, lastAttempt: 0, lastSuccess: 0 };
    // M6: a new extension version starts fresh, so the boot fetch runs right after an update.
    if (s.version !== v) return { version: v, feed: null, lastAttempt: 0, lastSuccess: 0 };
    return s;
  }

  async current(): Promise<FeedFile | null> {
    return (await this.load()).feed;
  }

  async shouldFetchOnBoot(): Promise<boolean> {
    const s = await this.load();
    const now = this.deps.now();
    return now - s.lastAttempt > HOUR && now - s.lastSuccess > 6 * HOUR;
  }

  async lastSuccess(): Promise<number | null> {
    const s = await this.load();
    return s.feed !== null && s.lastSuccess > 0 ? s.lastSuccess : null;
  }

  fetchNow(): Promise<FetchResult> {
    const run = this.chain.then(
      () => this.doFetch(),
      () => this.doFetch(),
    );
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async doFetch(): Promise<FetchResult> {
    const { deps } = this;
    const prev = await this.load();
    const attempt = { ...prev, lastAttempt: deps.now() };
    let res: { status: number; text: string };
    try {
      res = await deps.fetchText(`${deps.baseUrl}/feed/v1/${deps.version}.json`);
    } catch (e) {
      await deps.store.set(attempt);
      if (e instanceof FeedTooLargeError) {
        return { changed: false, issue: { kind: 'updates', message: 'Rule update rejected: feed too large' } };
      }
      return { changed: false };
    }
    if (res.status === 404) {
      await deps.store.set({ ...attempt, feed: null });
      return { changed: prev.feed !== null, ok: true };
    }
    if (res.status !== 200) {
      await deps.store.set(attempt);
      return { changed: false };
    }
    const check = await validateFeed(res.text, deps.version);
    if (!check.ok) {
      await deps.store.set(attempt);
      return { changed: false, issue: { kind: 'updates', message: `Rule update rejected: ${check.reason}` } };
    }
    await deps.store.set({ ...attempt, feed: check.feed, lastSuccess: deps.now() });
    return { changed: prev.feed?.sha256 !== check.feed.sha256, ok: true };
  }
}

// --- Wiring helpers (used by index.ts; pure so they can be tested) ---------

export const UPDATES_ALARM = 'rule-updates';
const UPDATES_PERIOD_MINUTES = 360;
const FETCH_TIMEOUT_MS = 15_000;

/** Create-if-absent; recreate when the period differs (same pattern as ensureStatsAlarm). */
export async function ensureUpdatesAlarm(alarms: Pick<typeof chrome.alarms, 'get' | 'create'>): Promise<void> {
  const existing = await alarms.get(UPDATES_ALARM);
  if (existing?.periodInMinutes === UPDATES_PERIOD_MINUTES) return;
  await alarms.create(UPDATES_ALARM, { periodInMinutes: UPDATES_PERIOD_MINUTES });
}

/** The dev override (non-production builds only) wins over the brand URL; trailing slashes trimmed. */
export function resolveFeedBaseUrl(brandUrl: string, devUrl: string): string {
  return (devUrl.trim() || brandUrl.trim()).replace(/\/+$/, '');
}

/** Thrown by fetchText when a response is (or declares itself) larger than the feed cap. */
export class FeedTooLargeError extends Error {
  constructor() {
    super('feed too large');
    this.name = 'FeedTooLargeError';
  }
}

/** Reads at most `maxBytes` of the body; past that, cancels the stream and throws FeedTooLargeError. */
async function readCapped(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) {
    const text = await res.text();
    if (new TextEncoder().encode(text).length > maxBytes) throw new FeedTooLargeError();
    return text;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new FeedTooLargeError();
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

/**
 * GET with no cache, no cookies and no redirects, aborted after `timeoutMs` (body read included); network errors reject.
 * M5: a declared content-length over `maxBytes` rejects before the body is read, and reading stops (and
 * rejects) as soon as the body passes `maxBytes`.
 */
export function makeFetchText(
  fetchImpl: typeof fetch = (...a) => fetch(...a),
  timeoutMs = FETCH_TIMEOUT_MS,
  maxBytes = FEED_MAX_BYTES,
): UpdaterDeps['fetchText'] {
  return async (url) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      // redirect: 'error': a redirect (e.g. an account-wide custom domain, possibly plain http) rejects like a network error.
      const res = await fetchImpl(url, { cache: 'no-store', credentials: 'omit', redirect: 'error', signal: ctrl.signal });
      const declared = Number(res.headers.get('content-length') ?? '');
      if (Number.isFinite(declared) && declared > maxBytes) {
        ctrl.abort();
        throw new FeedTooLargeError();
      }
      return { status: res.status, text: await readCapped(res, maxBytes) };
    } finally {
      clearTimeout(timer);
    }
  };
}

/**
 * Overlay provider for the engine: null when updates are off or unconfigured. U1: the last fetch
 * issue rides along in `issues`, even with no feed (empty filters) so it still reaches the user.
 */
export function makeUpdatesOverlay(deps: {
  updater: Pick<RuleUpdater, 'current'> | null;
  getIssue: () => Promise<EngineIssue | undefined>;
}): OverlayProvider {
  return async (s, includeNetwork) => {
    if (!deps.updater || !s.ruleUpdatesEnabled) return null;
    const [feed, issue] = await Promise.all([deps.updater.current(), deps.getIssue()]);
    const issues = issue ? { issues: [issue] } : {};
    if (!feed) return issue ? { filters: [], droppedNetwork: 0, networkRules: 0, ...issues } : null;
    return { ...buildOverlay(feed, s.enabledFilterIds, { includeNetwork }), ...issues };
  };
}

/** Turning updates on (known off -> on) with no stored feed for this version fetches once. */
export async function shouldFetchAfterSettingsChange(
  before: boolean | undefined,
  after: boolean,
  hasFeed: () => Promise<boolean>,
): Promise<boolean> {
  if (before !== false || !after) return false;
  return !(await hasFeed());
}

/**
 * What to do after `fetchNow()`: a new issue replaces the old one; a successful fetch clears it;
 * otherwise it is kept. Re-apply when the feed changed or the visible issue did.
 */
export function planAfterFetch(
  prevIssue: EngineIssue | undefined,
  result: FetchResult,
  succeeded: boolean,
): { issue: EngineIssue | undefined; reapply: boolean } {
  const issue = result.issue ?? (succeeded || result.ok ? undefined : prevIssue);
  const sameIssue = issue?.kind === prevIssue?.kind && issue?.message === prevIssue?.message;
  return { issue, reapply: result.changed || !sameIssue };
}
