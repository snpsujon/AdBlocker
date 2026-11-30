import { describe, expect, test, vi } from 'vitest';
import { StatsTracker, ensureStatsAlarm, makeIsNonBlockRule, type MatchedRule, type StatsDeps } from '../../src/background/stats';

const m = (ruleId: number, rulesetId: string, tabId: number, timeStamp: number): MatchedRule => ({
  rule: { ruleId, rulesetId },
  tabId,
  timeStamp,
});

const isAllow = (rulesetId: string, ruleId: number) => ruleId === 9;

function fakeBaselines(initial: Record<number, number> = {}) {
  const map = new Map<number, number>(Object.entries(initial).map(([k, v]) => [Number(k), v]));
  return { get: async (t: number) => map.get(t), set: async (t: number, ts: number) => void map.set(t, ts) };
}

function makeDeps(over: Partial<StatsDeps>): StatsDeps {
  return {
    getMatchedRules: async () => ({ rulesInfo: [] }),
    isNonBlockRule: isAllow,
    storage: { get: async () => undefined, set: async () => undefined },
    baselines: fakeBaselines(),
    now: () => 0,
    ...over,
  };
}

describe('StatsTracker', () => {
  test('poll counts only non-allow matches newer than lastPoll and persists', async () => {
    const set = vi.fn(async () => undefined);
    const getMatchedRules = vi.fn(async (f: { tabId?: number; minTimeStamp?: number }) => {
      const all = [m(1, 'ruleset_2', 5, 150), m(9, 'ruleset_2', 5, 160), m(2, 'ruleset_3', 6, 90)];
      return { rulesInfo: all.filter((r) => r.timeStamp >= (f.minTimeStamp ?? 0)) };
    });
    const t = new StatsTracker(
      makeDeps({ getMatchedRules, storage: { get: async () => ({ total: 10, lastPoll: 100 }), set }, now: () => 200 }),
    );
    await t.poll();
    expect(await t.total()).toBe(11);
    expect(set).toHaveBeenCalledWith({ total: 11, lastPoll: 200 });
    expect(getMatchedRules).toHaveBeenCalledWith({ minTimeStamp: 100 });
  });

  test('pageCount excludes allow rules and resets on navigation', async () => {
    const all = [m(1, 'ruleset_2', 5, 10), m(1, 'ruleset_2', 5, 20), m(9, 'ruleset_2', 5, 22)];
    const getMatchedRules = async (f: { tabId?: number; minTimeStamp?: number }) => ({
      rulesInfo: all.filter((r) => r.tabId === f.tabId && r.timeStamp >= (f.minTimeStamp ?? 0)),
    });
    const t = new StatsTracker(makeDeps({ getMatchedRules, now: () => 15 }));
    expect(await t.pageCount(5)).toBe(2);
    await t.onNavigate(5);
    expect(await t.pageCount(5)).toBe(1);
  });

  test('pageCount baseline survives a new tracker instance (worker restart)', async () => {
    const baselines = fakeBaselines();
    const all = [m(1, 'ruleset_2', 5, 10), m(1, 'ruleset_2', 5, 20)];
    const getMatchedRules = async (f: { tabId?: number; minTimeStamp?: number }) => ({
      rulesInfo: all.filter((r) => r.timeStamp >= (f.minTimeStamp ?? 0)),
    });
    await new StatsTracker(makeDeps({ getMatchedRules, baselines })).onNavigate(5, 15);
    expect(await new StatsTracker(makeDeps({ getMatchedRules, baselines })).pageCount(5)).toBe(1);
  });

  test('poll: the getMatchedRules quota is expected, logged as a warning, and the next poll catches up', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let calls = 0;
    const set = vi.fn(async () => undefined);
    const t = new StatsTracker(makeDeps({
      getMatchedRules: async () => {
        if (calls++ === 0) throw new Error('This request exceeds the MAX_GETMATCHEDRULES_CALLS_PER_INTERVAL quota.');
        return { rulesInfo: [m(1, 'ruleset_2', 5, 150)] };
      },
      storage: { get: async () => ({ total: 0, lastPoll: 100 }), set },
      now: () => 200,
    }));
    await t.poll();
    expect(err).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(set).not.toHaveBeenCalled();
    await t.poll();
    expect(await t.total()).toBe(1);
    vi.restoreAllMocks();
  });

  test('pageCount falls back to last cached count on quota error', async () => {
    let fail = false;
    const getMatchedRules = async () => {
      if (fail) throw new Error('quota');
      return { rulesInfo: [m(1, 'ruleset_2', 5, 10)] };
    };
    const t = new StatsTracker(makeDeps({ getMatchedRules }));
    expect(await t.pageCount(5)).toBe(1);
    fail = true;
    expect(await t.pageCount(5)).toBe(1);
    expect(await t.pageCount(6)).toBe(0);
  });

  test('poll boundary: a match at exactly cutoff is counted next poll, once', async () => {
    let now = 200;
    let stored = { total: 0, lastPoll: 100 };
    const all = [m(1, 'ruleset_2', 5, 150), m(2, 'ruleset_2', 5, 200)];
    const t = new StatsTracker(
      makeDeps({
        getMatchedRules: async (f) => ({ rulesInfo: all.filter((r) => r.timeStamp >= (f.minTimeStamp ?? 0)) }),
        storage: { get: async () => stored, set: async (v) => void (stored = v) },
        now: () => now,
      }),
    );
    await t.poll();
    expect(await t.total()).toBe(1);
    expect(stored.lastPoll).toBe(200);
    now = 300;
    await t.poll();
    expect(await t.total()).toBe(2);
    await t.poll();
    expect(await t.total()).toBe(2);
  });

  test('overlapping polls count each match once', async () => {
    let stored: { total: number; lastPoll: number } | undefined = { total: 0, lastPoll: 0 };
    const t = new StatsTracker(
      makeDeps({
        getMatchedRules: async (f) => {
          await new Promise((r) => setTimeout(r, 5));
          return { rulesInfo: [m(1, 'ruleset_2', 5, 50)].filter((r) => r.timeStamp >= (f.minTimeStamp ?? 0)) };
        },
        storage: { get: async () => stored, set: async (v) => void (stored = v) },
        now: () => 100,
      }),
    );
    await Promise.all([t.poll(), t.poll()]);
    expect(await t.total()).toBe(1);
  });

  test('poll waits for allow-id readiness before counting', async () => {
    let allowReady = false;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const t = new StatsTracker(
      makeDeps({
        getMatchedRules: async () => ({ rulesInfo: [m(9, 'ruleset_2', 5, 50)] }),
        isNonBlockRule: (_s, id) => allowReady && id === 9,
        ready: () => gate,
        now: () => 100,
      }),
    );
    const p = t.poll();
    allowReady = true;
    release();
    await p;
    expect(await t.total()).toBe(0);
  });

  test('poll never throws when quota is exceeded; total unchanged', async () => {
    const set = vi.fn(async () => undefined);
    const t = new StatsTracker(
      makeDeps({
        getMatchedRules: async () => {
          throw new Error('quota');
        },
        storage: { get: async () => ({ total: 10, lastPoll: 100 }), set },
        now: () => 200,
      }),
    );
    await expect(t.poll()).resolves.toBeUndefined();
    expect(await t.total()).toBe(10);
    expect(set).not.toHaveBeenCalled();
  });
});

describe('makeIsNonBlockRule', () => {
  test('checks static index and dynamic set', () => {
    const f = makeIsNonBlockRule({ ruleset_2: [9] }, new Set([77]));
    expect(f('ruleset_2', 9)).toBe(true);
    expect(f('ruleset_2', 1)).toBe(false);
    expect(f('_dynamic', 77)).toBe(true);
    expect(f('_session', 77)).toBe(false);
    expect(makeIsNonBlockRule({}, new Set(), new Set([5]))('_session', 5)).toBe(true);
  });
});

describe('ensureStatsAlarm', () => {
  const api = (existing: { periodInMinutes?: number } | undefined) => ({
    get: vi.fn(async () => existing as chrome.alarms.Alarm | undefined),
    create: vi.fn(async () => undefined),
  });
  test('creates a 3-minute alarm when absent', async () => {
    const a = api(undefined);
    await ensureStatsAlarm(a as any);
    expect(a.create).toHaveBeenCalledWith('stats', { periodInMinutes: 3 });
  });
  test('keeps an existing alarm with the right period', async () => {
    const a = api({ periodInMinutes: 3 });
    await ensureStatsAlarm(a as any);
    expect(a.create).not.toHaveBeenCalled();
  });
  test('recreates an alarm left with an old period', async () => {
    const a = api({ periodInMinutes: 1 });
    await ensureStatsAlarm(a as any);
    expect(a.create).toHaveBeenCalledWith('stats', { periodInMinutes: 3 });
  });
});
