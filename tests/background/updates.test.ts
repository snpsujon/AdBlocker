import { describe, it, expect } from 'vitest';
import { canonicalFeedBody, sha256Hex, FEED_MAX_BYTES, type FeedFile } from '../../src/shared/feed';
import {
  validateFeed,
  buildOverlay,
  RuleUpdater,
  ensureUpdatesAlarm,
  resolveFeedBaseUrl,
  makeFetchText,
  makeUpdatesOverlay,
  shouldFetchAfterSettingsChange,
  planAfterFetch,
  FeedTooLargeError,
  type StoredUpdates,
} from '../../src/background/updates';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';

async function makeFeed(over: Partial<Omit<FeedFile, 'sha256'>> = {}): Promise<FeedFile> {
  const base = {
    schema: 1 as const,
    version: '0.1.0',
    generatedAt: '2026-01-01T00:00:00Z',
    lists: { '2': ['||n1^', 'a.com##.x'], '19': ['||n2^'] } as Record<string, string[]>,
    hotfixes: ['||h^', 'h.com##.y'],
    ...over,
  };
  return { ...base, sha256: await sha256Hex(canonicalFeedBody(base)) };
}

describe('validateFeed', () => {
  it('accepts a correct file', async () => {
    const f = await makeFeed();
    const r = await validateFeed(JSON.stringify(f), '0.1.0');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.droppedRules).toBe(0);
  });
  it('rejects non-JSON, wrong schema, wrong version, wrong hash, oversize', async () => {
    expect((await validateFeed('nope', '0.1.0')).ok).toBe(false);
    const f = await makeFeed();
    expect((await validateFeed(JSON.stringify({ ...f, schema: 2 }), '0.1.0')).ok).toBe(false);
    const old = await makeFeed({ version: '0.0.9' });
    expect((await validateFeed(JSON.stringify(old), '0.1.0')).ok).toBe(false);
    expect((await validateFeed(JSON.stringify({ ...f, sha256: 'a'.repeat(64) }), '0.1.0')).ok).toBe(false);
    expect((await validateFeed('x'.repeat(FEED_MAX_BYTES + 1), '0.1.0')).ok).toBe(false);
  });
  it('re-sanitises and counts dropped rules', async () => {
    const f = await makeFeed({ lists: { '2': ['||n1^', 'a.com#%#alert(1)'] } });
    const r = await validateFeed(JSON.stringify(f), '0.1.0');
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.droppedRules).toBe(1);
      expect(r.feed.lists['2']).toEqual(['||n1^']);
    }
  });
});

describe('validateFeed hardening', () => {
  it('rejects wrong-typed shapes', async () => {
    const f = await makeFeed();
    const bad = [
      { ...f, lists: { '2': [1] } },
      { ...f, lists: { '2': [['x']] } },
      { ...f, lists: [] },
      { ...f, hotfixes: undefined },
    ];
    for (const b of bad) expect((await validateFeed(JSON.stringify(b), '0.1.0')).ok).toBe(false);
  });
  it('ignores a __proto__ list key without touching prototypes', async () => {
    const base = {
      schema: 1 as const,
      version: '0.1.0',
      generatedAt: 'x',
      lists: JSON.parse('{"__proto__":["||p^"],"2":["||n1^"]}') as Record<string, string[]>,
      hotfixes: [],
    };
    const f = { ...base, sha256: await sha256Hex(canonicalFeedBody(base)) };
    const body = JSON.stringify(f).replace('"lists":{', '"lists":{');
    const r = await validateFeed(body, '0.1.0');
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(Object.keys(r.feed.lists)).toEqual(['2']);
      expect(Object.getPrototypeOf(r.feed.lists)).toBeNull();
      expect(({} as Record<string, unknown>).constructor).toBe(Object);
      expect(Array.isArray(Object.getPrototypeOf(r.feed.lists))).toBe(false);
    }
  });
});

describe('buildOverlay', () => {
  it('builds filters for enabled lists plus hotfixes', async () => {
    const o = buildOverlay(await makeFeed(), [2]);
    expect(o.filters.map((f) => f.filterId)).toEqual([100002, 199999]);
    expect(o.filters.every((f) => f.trusted === false)).toBe(true);
    expect(o.droppedNetwork).toBe(0);
    expect(typeof o.networkRules).toBe('number');
  });
  it('caps network rules, hotfixes first; hiding always kept', async () => {
    const feed = await makeFeed();
    const o2 = buildOverlay(feed, [2], { networkCap: 2 });
    const text2 = (id: number) => o2.filters.find((f) => f.filterId === id)!.content;
    expect(text2(199999)).toContain('||h^');
    expect(text2(100002)).toContain('||n1^');
    expect(o2.filters.map((f) => f.content).join(' ').match(/\|\|/g)).toHaveLength(2);
    expect(o2.droppedNetwork).toBe(0);
    const o1 = buildOverlay(feed, [2], { networkCap: 1 });
    const t1 = (id: number) => o1.filters.find((f) => f.filterId === id)!.content;
    expect(t1(199999)).toContain('||h^');
    // 100002 has no network rule left within the cap, and hiding rules never ride in custom filters.
    expect(o1.filters.some((f) => f.filterId === 100002)).toBe(false);
    expect(o1.hiding).toEqual(['a.com##.x', 'h.com##.y']);
    expect(o1.droppedNetwork).toBe(1);
    expect(o1.networkRules).toBeGreaterThan(0);
  });
  it('includeNetwork:false strips network rules', async () => {
    const o = buildOverlay(await makeFeed(), [2], { includeNetwork: false });
    expect(o.filters).toEqual([]);
    expect(o.hiding).toEqual(['a.com##.x', 'h.com##.y']);
    expect(o.droppedNetwork).toBe(0);
  });
  it('custom filters carry network rules only; hiding rules go to overlay.hiding (M11)', async () => {
    const o = buildOverlay(await makeFeed({ lists: { '2': ['a.com##.x'], '19': ['||n2^'] } }), [2, 19]);
    expect(o.filters.map((f) => f.filterId)).toEqual([100019, 199999]);
    const all = o.filters.map((f) => f.content).join('\n');
    expect(all).not.toContain('##');
    expect(all).toContain('||n2^');
    expect(all).toContain('||h^');
    expect(o.hiding).toEqual(['a.com##.x', 'h.com##.y']);
  });
});

const T = 1_000_000_000_000;
const H = 3600_000;

function setup(initial?: StoredUpdates, resp: { status: number; text: string } | Error = { status: 404, text: '' }) {
  let stored = initial;
  const urls: string[] = [];
  let active = 0;
  let maxActive = 0;
  const deps = {
    baseUrl: 'https://feed.example',
    version: '0.1.0',
    now: () => T,
    fetchText: async (url: string) => {
      urls.push(url);
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      if (resp instanceof Error) throw resp;
      return resp;
    },
    store: {
      get: async () => stored,
      set: async (v: StoredUpdates) => {
        stored = v;
      },
    },
  };
  return { u: new RuleUpdater(deps), get: () => stored, urls, maxActive: () => maxActive };
}

describe('RuleUpdater', () => {
  it('discards stored feed for another version', async () => {
    const f = await makeFeed();
    const { u } = setup({ version: '0.0.9', feed: f, lastAttempt: 1, lastSuccess: 1 });
    expect(await u.current()).toBeNull();
  });
  it('version mismatch resets lastSuccess and refetches on boot', async () => {
    const f = await makeFeed();
    const s = setup(
      // M6: a fresh attempt under the old version must not hold back the boot fetch after an update.
      { version: '0.0.9', feed: f, lastAttempt: T - 60_000, lastSuccess: T - H },
      { status: 200, text: JSON.stringify(f) },
    );
    expect(await s.u.shouldFetchOnBoot()).toBe(true);
    expect(await s.u.lastSuccess()).toBeNull();
    await s.u.fetchNow();
    expect(s.get()!.version).toBe('0.1.0');
  });
  it('lastSuccess is null when no feed is stored', async () => {
    const s = setup({ version: '0.1.0', feed: null, lastAttempt: 0, lastSuccess: 5 });
    expect(await s.u.lastSuccess()).toBeNull();
  });
  it('corrupt stored shape is treated as empty', async () => {
    const bad = { version: '0.1.0', feed: { lists: [], hotfixes: 'x' }, lastAttempt: 'a', lastSuccess: 1 } as unknown as StoredUpdates;
    const s = setup(bad);
    expect(await s.u.current()).toBeNull();
    expect(await s.u.shouldFetchOnBoot()).toBe(true);
  });
  it('503 records attempt, keeps feed, no issue', async () => {
    const f = await makeFeed();
    const s = setup({ version: '0.1.0', feed: f, lastAttempt: 0, lastSuccess: 5 }, { status: 503, text: '' });
    expect(await s.u.fetchNow()).toEqual({ changed: false });
    expect(s.get()!.lastAttempt).toBe(T);
    expect(s.get()!.feed).toEqual(f);
  });
  it('404 with no feed: unchanged, attempt marked', async () => {
    const s = setup({ version: '0.1.0', feed: null, lastAttempt: 0, lastSuccess: 5 });
    const r = await s.u.fetchNow();
    expect(r.changed).toBe(false);
    expect(r.ok).toBe(true);
    expect(s.get()!.lastAttempt).toBe(T);
    expect(s.get()!.lastSuccess).toBe(5);
    expect(s.urls[0]).toBe('https://feed.example/feed/v1/0.1.0.json');
  });
  it('404 with stored feed clears it', async () => {
    const f = await makeFeed();
    const s = setup({ version: '0.1.0', feed: f, lastAttempt: 0, lastSuccess: 5 });
    const r = await s.u.fetchNow();
    expect(r.changed).toBe(true);
    expect(s.get()!.feed).toBeNull();
  });
  it('invalid body keeps previous feed and reports an updates issue', async () => {
    const f = await makeFeed();
    const s = setup({ version: '0.1.0', feed: f, lastAttempt: 0, lastSuccess: 5 }, { status: 200, text: 'garbage' });
    const r = await s.u.fetchNow();
    expect(r.changed).toBe(false);
    expect(r.issue?.kind).toBe('updates');
    expect(s.get()!.feed).toEqual(f);
  });
  it('valid body is stored and reported changed', async () => {
    const f = await makeFeed();
    const s = setup(undefined, { status: 200, text: JSON.stringify(f) });
    expect((await s.u.fetchNow()).changed).toBe(true);
    expect(s.get()!.lastSuccess).toBe(T);
    expect((await s.u.fetchNow()).changed).toBe(false);
    expect(await s.u.lastSuccess()).toBe(T);
  });
  it('an oversized response records the attempt, keeps the feed and reports an issue (M5)', async () => {
    const f = await makeFeed();
    const s = setup({ version: '0.1.0', feed: f, lastAttempt: 0, lastSuccess: 1 }, new FeedTooLargeError());
    const r = await s.u.fetchNow();
    expect(r).toEqual({ changed: false, issue: { kind: 'updates', message: 'Rule update rejected: feed too large' } });
    expect(s.get()!.feed).toEqual(f);
    expect(s.get()!.lastAttempt).toBe(T);
  });
  it('network error records attempt, no issue, no change', async () => {
    const s = setup(undefined, new Error('offline'));
    expect(await s.u.fetchNow()).toEqual({ changed: false });
    expect(s.get()!.lastAttempt).toBe(T);
    expect((await s.u.fetchNow()).changed).toBe(false);
  });
  it('boot fetch respects windows', async () => {
    const mk = (a: number, s: number): StoredUpdates => ({
      version: '0.1.0',
      feed: null,
      lastAttempt: T - a,
      lastSuccess: T - s,
    });
    expect(await setup(mk(0.5 * H, 7 * H)).u.shouldFetchOnBoot()).toBe(false);
    expect(await setup(mk(2 * H, 7 * H)).u.shouldFetchOnBoot()).toBe(true);
    expect(await setup(mk(2 * H, 3 * H)).u.shouldFetchOnBoot()).toBe(false);
    expect(await setup(undefined).u.shouldFetchOnBoot()).toBe(true);
  });
  it('serialises concurrent fetches', async () => {
    const s = setup();
    await Promise.all([s.u.fetchNow(), s.u.fetchNow()]);
    expect(s.urls.length).toBe(2);
    expect(s.maxActive()).toBe(1);
  });
});

describe('ensureUpdatesAlarm', () => {
  const mk = (existing: { periodInMinutes?: number } | undefined) => ({
    get: vi.fn(async () => existing as any),
    create: vi.fn(async () => {}),
  });
  it('creates the alarm when absent', async () => {
    const a = mk(undefined);
    await ensureUpdatesAlarm(a as any);
    expect(a.get).toHaveBeenCalledWith('rule-updates');
    expect(a.create).toHaveBeenCalledWith('rule-updates', { periodInMinutes: 360 });
  });
  it('leaves a 360-minute alarm untouched', async () => {
    const a = mk({ periodInMinutes: 360 });
    await ensureUpdatesAlarm(a as any);
    expect(a.create).not.toHaveBeenCalled();
  });
  it('recreates an alarm with the wrong period', async () => {
    const a = mk({ periodInMinutes: 60 });
    await ensureUpdatesAlarm(a as any);
    expect(a.create).toHaveBeenCalledWith('rule-updates', { periodInMinutes: 360 });
  });
});

describe('resolveFeedBaseUrl', () => {
  it('prefers the dev override, falls back to the brand url, trims trailing slashes', () => {
    expect(resolveFeedBaseUrl('', '')).toBe('');
    expect(resolveFeedBaseUrl('https://feed.example/', '')).toBe('https://feed.example');
    expect(resolveFeedBaseUrl('https://feed.example', 'http://localhost:8080//')).toBe('http://localhost:8080');
    expect(resolveFeedBaseUrl('', 'http://localhost:8080')).toBe('http://localhost:8080');
    expect(resolveFeedBaseUrl('  ', '')).toBe('');
  });
});

describe('makeFetchText', () => {
  it('refuses redirects, so a custom-domain or http hop can never serve the feed', async () => {
    const f = vi.fn(async () => new Response('body', { status: 200 }));
    await makeFetchText(f as any)('https://x/feed/v1/0.1.0.json');
    expect(f).toHaveBeenCalledWith('https://x/feed/v1/0.1.0.json', expect.objectContaining({ redirect: 'error' }));
  });
  it('fetches with no-store, omitted credentials and returns status + text', async () => {
    const f = vi.fn(async () => new Response('body', { status: 200 }));
    const r = await makeFetchText(f as any)('https://x/feed/v1/0.1.0.json');
    expect(r).toEqual({ status: 200, text: 'body' });
    expect(f).toHaveBeenCalledWith(
      'https://x/feed/v1/0.1.0.json',
      expect.objectContaining({ cache: 'no-store', credentials: 'omit', signal: expect.any(AbortSignal) }),
    );
  });
  it('aborts after the timeout', async () => {
    const f = vi.fn(
      (_u: string, init: RequestInit) =>
        new Promise<Response>((_, reject) => init.signal!.addEventListener('abort', () => reject(new Error('aborted')))),
    );
    await expect(makeFetchText(f as any, 10)('https://x')).rejects.toThrow('aborted');
  });
  it('rejects early on a declared content-length over the cap, without reading the body (M5)', async () => {
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({ pull(c) { pulled++; c.enqueue(new Uint8Array(10)); } });
    const f = vi.fn(async () => new Response(body, { status: 200, headers: { 'content-length': String(FEED_MAX_BYTES + 1) } }));
    await expect(makeFetchText(f as any)('https://x')).rejects.toBeInstanceOf(FeedTooLargeError);
    expect(pulled).toBeLessThanOrEqual(1);
  });
  it('stops reading once the body passes the cap (M5)', async () => {
    let sent = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(c) { sent += 64; c.enqueue(new Uint8Array(64)); },
      cancel() { cancelled = true; },
    });
    const f = vi.fn(async () => new Response(body, { status: 200 }));
    await expect(makeFetchText(f as any, 15_000, 100)('https://x')).rejects.toBeInstanceOf(FeedTooLargeError);
    expect(sent).toBeLessThanOrEqual(192);
    expect(cancelled).toBe(true);
  });
  it('reads a body at the cap in full (multi-byte text intact)', async () => {
    const text = 'é'.repeat(50); // 100 bytes
    const f = vi.fn(async () => new Response(text, { status: 200 }));
    expect(await makeFetchText(f as any, 15_000, 100)('https://x')).toEqual({ status: 200, text });
  });
  it('rejects on network errors', async () => {
    const f = vi.fn(async () => {
      throw new TypeError('offline');
    });
    await expect(makeFetchText(f as any)('https://x')).rejects.toThrow('offline');
  });
});

describe('makeUpdatesOverlay', () => {
  const issue = { kind: 'updates' as const, message: 'Rule update rejected: x' };
  const on = { ...DEFAULT_SETTINGS, ruleUpdatesEnabled: true, enabledFilterIds: [2] };
  it('returns null without an updater or when disabled', async () => {
    expect(await makeUpdatesOverlay({ updater: null, getIssue: async () => issue })(on, true)).toBeNull();
    const updater = { current: vi.fn(async () => makeFeed()) };
    const p = makeUpdatesOverlay({ updater, getIssue: async () => issue });
    expect(await p({ ...on, ruleUpdatesEnabled: false }, true)).toBeNull();
    expect(updater.current).not.toHaveBeenCalled();
  });
  it('returns null with no feed and no issue', async () => {
    const p = makeUpdatesOverlay({ updater: { current: async () => null }, getIssue: async () => undefined });
    expect(await p(on, true)).toBeNull();
  });
  it('surfaces the issue with empty filters when there is no feed', async () => {
    const p = makeUpdatesOverlay({ updater: { current: async () => null }, getIssue: async () => issue });
    expect(await p(on, true)).toEqual({ filters: [], droppedNetwork: 0, networkRules: 0, issues: [issue] });
  });
  it('builds the overlay from the feed for enabled lists and appends the issue', async () => {
    const feed = await makeFeed();
    const p = makeUpdatesOverlay({ updater: { current: async () => feed }, getIssue: async () => issue });
    const o = (await p(on, true))!;
    const expected = buildOverlay(feed, [2], { includeNetwork: true });
    expect(o.filters).toEqual(expected.filters);
    expect(o.networkRules).toBe(expected.networkRules);
    expect(o.issues).toEqual([issue]);
    const noIssue = makeUpdatesOverlay({ updater: { current: async () => feed }, getIssue: async () => undefined });
    const noNet = (await noIssue(on, false))!;
    expect(noNet.networkRules).toBe(0);
    expect(noNet.issues).toBeUndefined();
  });
});

describe('shouldFetchAfterSettingsChange', () => {
  const hasFeed = (v: boolean) => vi.fn(async () => v);
  it('fetches only when updates were just turned on and no feed is stored', async () => {
    expect(await shouldFetchAfterSettingsChange(false, true, hasFeed(false))).toBe(true);
    expect(await shouldFetchAfterSettingsChange(false, true, hasFeed(true))).toBe(false);
    const never = hasFeed(false);
    expect(await shouldFetchAfterSettingsChange(true, true, never)).toBe(false);
    expect(await shouldFetchAfterSettingsChange(undefined, true, never)).toBe(false);
    expect(await shouldFetchAfterSettingsChange(true, false, never)).toBe(false);
    expect(await shouldFetchAfterSettingsChange(false, false, never)).toBe(false);
    expect(never).not.toHaveBeenCalled();
  });
});

describe('planAfterFetch', () => {
  const issue = { kind: 'updates' as const, message: 'Rule update rejected: x' };
  const old = { kind: 'updates' as const, message: 'Rule update rejected: old' };
  it('re-applies on change, keeping an old issue unless the fetch succeeded', () => {
    expect(planAfterFetch(undefined, { changed: true }, true)).toEqual({ issue: undefined, reapply: true });
    expect(planAfterFetch(old, { changed: true }, false)).toEqual({ issue: old, reapply: true });
  });
  it('records a new issue and re-applies', () => {
    expect(planAfterFetch(undefined, { changed: false, issue }, false)).toEqual({ issue, reapply: true });
    expect(planAfterFetch(old, { changed: false, issue }, false)).toEqual({ issue, reapply: true });
  });
  it('does not re-apply when the same issue repeats', () => {
    expect(planAfterFetch({ ...issue }, { changed: false, issue }, false)).toEqual({ issue, reapply: false });
  });
  it('a 404 (ok, no feed) clears a stale rejected issue', () => {
    expect(planAfterFetch(old, { changed: false, ok: true }, false)).toEqual({ issue: undefined, reapply: true });
  });
  it('clears the issue after a successful fetch and re-applies to drop it', () => {
    expect(planAfterFetch(old, { changed: false }, true)).toEqual({ issue: undefined, reapply: true });
  });
  it('does nothing on an unchanged fetch with no new issue (e.g. network error)', () => {
    expect(planAfterFetch(undefined, { changed: false }, true)).toEqual({ issue: undefined, reapply: false });
    expect(planAfterFetch(old, { changed: false }, false)).toEqual({ issue: old, reapply: false });
  });
});

describe('buildOverlay keeps only explicit hiding and network rules (C1)', () => {
  const SNIPPET = 'example.com#$#abort-on-property-read x';
  // Built directly (not via validateFeed) so the overlay's own filter is exercised.
  const raw = (rules: string[]): FeedFile => ({
    schema: 1, version: '0.1.0', generatedAt: 'x', lists: { '2': rules }, hotfixes: rules, sha256: '',
  });
  it('drops FF-joined and non-admitted rules from every filter', () => {
    const o = buildOverlay(raw([
      `example.com##.ad\f${SNIPPET}`,
      'example.com##.ad\f@@||*^$document,important',
      "a.com#%#//scriptlet('set-constant', 'x', '1')",
      'a.com#%#window.x=1',
      'a.com##+js(set-constant, x, 1)',
      '||a.com^$replace=/a/b/',
      'a.com##^script:has-text(x)',
      '! comment',
      '||ok.example^',
      'ok.com##.ad',
    ]), [2]);
    const all = [...o.filters.map((f) => f.content), ...(o.hiding ?? [])].join('\n');
    expect(all).not.toMatch(/[\f\r]|scriptlet|abort|#%#|\+js|replace|\^script|@@|comment/);
    expect(o.filters.map((f) => f.content).join('\n')).toContain('||ok.example^');
    expect(o.hiding).toContain('ok.com##.ad');
  });
  it('validateFeed drops FF-joined rules before they are stored', async () => {
    const f = await makeFeed({ lists: { '2': [`example.com##.ad\f${SNIPPET}`, '||n1^'] }, hotfixes: [`\f${SNIPPET}`] });
    const r = await validateFeed(JSON.stringify(f), '0.1.0');
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.droppedRules).toBe(2);
      expect(r.feed.lists['2']).toEqual(['||n1^']);
      expect(r.feed.hotfixes).toEqual([]);
    }
  });
});

describe('validateFeed with JSON-escaped separators (C1)', () => {
  it('drops rules whose JSON escapes decode to FF, NUL, VT, LS or PS', async () => {
    const f = await makeFeed({ lists: { '2': ['a.com##.ad', '||n1^'] }, hotfixes: [] });
    // JSON.stringify writes FF, NUL and VT as JSON escapes (LS/PS raw); validateFeed decodes them back.
    const hostile = ['a.com##.ad\u000ca.com#$#abort-on-property-read x', '\u0000a.com##.ad', 'a.com##.ad\u000b', '||x^\u2028', 'a.com##.ad\u2029'];
    const base = { schema: 1, version: '0.1.0', generatedAt: f.generatedAt, lists: { '2': ['||n1^'] }, hotfixes: [] as string[] };
    const decoded = hostile;
    const signed = { ...base, hotfixes: decoded, sha256: await sha256Hex(canonicalFeedBody({ ...base, schema: 1, hotfixes: decoded })) };
    const r = await validateFeed(JSON.stringify(signed), '0.1.0');
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.feed.hotfixes).toEqual([]);
      expect(r.droppedRules).toBe(hostile.length);
    }
  });
});
