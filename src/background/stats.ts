import type { Settings } from '../shared/settings';

export interface MatchedRule {
  rule: { ruleId: number; rulesetId: string };
  tabId: number;
  timeStamp: number;
}

export interface StatsDeps {
  getMatchedRules: (f: { tabId?: number; minTimeStamp?: number }) => Promise<{ rulesInfo: MatchedRule[] }>;
  isNonBlockRule: (rulesetId: string, ruleId: number) => boolean;
  storage: {
    get(): Promise<{ total: number; lastPoll: number } | undefined>;
    set(v: { total: number; lastPoll: number }): Promise<void>;
  };
  /** Per-tab navigation baselines; must be durable (service workers restart). */
  baselines: {
    get(tabId: number): Promise<number | undefined>;
    set(tabId: number, ts: number): Promise<void>;
  };
  now: () => number;
  /** Resolves once non-block rule ids are loaded; poll/pageCount wait on it so non-blocks are never counted. */
  ready?: () => Promise<void>;
}

const DYNAMIC_RULESET_ID = '_dynamic';
const SESSION_RULESET_ID = '_session';

export class StatsTracker {
  /** Fallback only, used when getMatchedRules is rate-limited. */
  private readonly lastPageCount = new Map<number, number>();

  private cached: { total: number; lastPoll: number } | undefined;

  constructor(private readonly deps: StatsDeps) {}

  private async state(): Promise<{ total: number; lastPoll: number }> {
    return (this.cached ??= (await this.deps.storage.get()) ?? { total: 0, lastPoll: 0 });
  }

  private pollChain: Promise<void> = Promise.resolve();

  /** Adds block matches since the last poll to the persisted total. Never throws; overlapping calls run serially. */
  poll(): Promise<void> {
    const run = this.pollChain.then(() => this.pollOnce());
    this.pollChain = run;
    return run;
  }

  private async pollOnce(): Promise<void> {
    try {
      await this.deps.ready?.();
      const state = await this.state();
      const cutoff = this.deps.now(); // captured before the query so no match falls between polls
      const { rulesInfo } = await this.deps.getMatchedRules({ minTimeStamp: state.lastPoll });
      const fresh = rulesInfo.filter(
        (r) =>
          r.timeStamp >= state.lastPoll &&
          r.timeStamp < cutoff &&
          !this.deps.isNonBlockRule(r.rule.rulesetId, r.rule.ruleId),
      );
      const next = { total: state.total + fresh.length, lastPoll: cutoff };
      await this.deps.storage.set(next);
      this.cached = next;
    } catch (e) {
      // Chrome rate-limits getMatchedRules; lastPoll is unchanged, so the next poll counts these matches.
      if (isQuotaError(e)) console.warn('[stats] poll deferred (getMatchedRules quota)');
      else console.error('[stats] poll failed:', e);
    }
  }

  async pageCount(tabId: number): Promise<number> {
    try {
      await this.deps.ready?.();
      const baseline = await this.deps.baselines.get(tabId);
      const filter = baseline === undefined ? { tabId } : { tabId, minTimeStamp: baseline };
      const { rulesInfo } = await this.deps.getMatchedRules(filter);
      const n = rulesInfo.filter((r) => !this.deps.isNonBlockRule(r.rule.rulesetId, r.rule.ruleId)).length;
      this.lastPageCount.set(tabId, n);
      return n;
    } catch (e) {
      console.error('[stats] pageCount failed:', e);
      return this.lastPageCount.get(tabId) ?? 0;
    }
  }

  async total(): Promise<number> {
    return (await this.state()).total;
  }

  /** Main-frame commit resets that tab's baseline. */
  async onNavigate(tabId: number, ts?: number): Promise<void> {
    this.lastPageCount.delete(tabId);
    await this.deps.baselines.set(tabId, ts ?? this.deps.now());
  }
}

export function makeIsNonBlockRule(
  nonBlockIds: Record<string, number[]>,
  dynamicNonBlockIds: Set<number>,
  sessionNonBlockIds: Set<number> = new Set(),
): (rulesetId: string, ruleId: number) => boolean {
  const sets = new Map(Object.entries(nonBlockIds).map(([k, v]) => [k, new Set(v)]));
  return (rulesetId, ruleId) => {
    if (rulesetId === DYNAMIC_RULESET_ID) return dynamicNonBlockIds.has(ruleId);
    if (rulesetId === SESSION_RULESET_ID) return sessionNonBlockIds.has(ruleId);
    return sets.get(rulesetId)?.has(ruleId) ?? false;
  };
}

/** Shows/hides the toolbar badge count (Chrome counts blocked requests per tab itself). */
export async function applyBadgeSetting(settings: Pick<Settings, 'showBadgeCount'>): Promise<void> {
  try {
    await chrome.declarativeNetRequest.setExtensionActionOptions({
      displayActionCountAsBadgeText: settings.showBadgeCount,
    });
  } catch (e) {
    console.error('[stats] badge setting failed:', e);
  }
}

/** M3: stats alarm period; inside the ~5 minute window getMatchedRules keeps matches for. */
export const STATS_PERIOD_MINUTES = 3;

/** Creates the alarm if absent, or recreates it when an older build left a different period. */
export async function ensureStatsAlarm(
  alarms: Pick<typeof chrome.alarms, 'get' | 'create'>,
  name = 'stats',
  periodInMinutes = STATS_PERIOD_MINUTES,
): Promise<void> {
  const existing = await alarms.get(name);
  if (existing?.periodInMinutes === periodInMinutes) return;
  await alarms.create(name, { periodInMinutes });
}

function isQuotaError(e: unknown): boolean {
  return e instanceof Error && e.message.includes('MAX_GETMATCHEDRULES_CALLS_PER_INTERVAL');
}
