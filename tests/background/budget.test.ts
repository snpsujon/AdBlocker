import { fitRulesets, limitIssue, RULESET_PRIORITY, staticRuleBudget } from '../../src/background/budget';
import { EngineController } from '../../src/background/engine';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';

// Real counts from the bundled lists at the time of writing (defaults total 283,822).
const COUNTS: Record<number, number> = {
  2: 75956, 11: 1555, 3: 133200, 17: 2712, 4: 646, 208: 24577, 255: 40610, 256: 939,
  18: 2944, 19: 2226, 20: 166, 21: 568, 22: 863, 1: 6273, 6: 2996,
};

test('everything fits: nothing dropped, requested order kept', () => {
  const r = fitRulesets([3, 2, 17], COUNTS, 330_000);
  expect(r).toEqual({ kept: [3, 2, 17], dropped: [] });
});

test('short budget drops Tracking before Ads, Security and Distractions', () => {
  const r = fitRulesets(DEFAULT_SETTINGS.enabledFilterIds, COUNTS, 210_000);
  expect(r.dropped).toEqual([3]);
  expect(r.kept).toEqual(DEFAULT_SETTINGS.enabledFilterIds.filter((id) => id !== 3));
});

test('greedy: a list that does not fit is skipped and smaller lower-priority lists still fit', () => {
  // Ads base (75,956) and Tracking (133,200) cannot fit; Security, Distractions and the small list can.
  const r = fitRulesets([2, 3, 17, 208, 18, 19], COUNTS, 33_000);
  expect(r.dropped).toEqual([2, 3]);
  expect(r.kept).toEqual([17, 208, 18, 19]);
});

test('regional (unlisted) lists come last', () => {
  const r = fitRulesets([1, 6, 2], COUNTS, 75956 + 2996);
  expect(r.kept).toEqual([6, 2]);
  expect(r.dropped).toEqual([1]);
});

test('priority order is Ads > Security > Distractions > Tracking', () => {
  expect(RULESET_PRIORITY).toEqual([2, 11, 208, 255, 256, 18, 19, 20, 21, 22, 3, 17, 4]);
});

test('unknown counts are kept; zero budget drops every counted list', () => {
  expect(fitRulesets([999, 2], COUNTS, 0)).toEqual({ kept: [999], dropped: [2] });
});

test('limitIssue names the dropped lists', () => {
  expect(limitIssue([3, 17])).toEqual({
    kind: 'limit',
    message: "Chrome's rule limit: Tracking protection, Tracking parameters in links turned off",
  });
});

test('staticRuleBudget adds back the rules of rulesets this extension already has enabled', async () => {
  const src = {
    counts: async () => COUNTS,
    available: async () => 46_178,
    enabledRulesetIds: async () => ['ruleset_2', 'ruleset_3', '_other'],
  };
  expect(await staticRuleBudget(src, COUNTS)).toBe(46_178 + 75956 + 133200);
});

function fakeEngine() {
  return {
    initStorage: vi.fn(async () => {}),
    start: vi.fn(async (_c: any) => ({})),
    configure: vi.fn(async (_c: any) => ({})),
    stop: vi.fn(),
    getMessageHandler: vi.fn(),
    openAssistant: vi.fn(),
    onAssistantCreateRule: {} as any,
  };
}

test('EngineController trims lists to the budget, reports a limit issue and keeps settings untouched', async () => {
  const engine = fakeEngine();
  const budget = { counts: async () => COUNTS, available: async () => 210_000, enabledRulesetIds: async () => [] };
  const c = new EngineController(engine as any, budget);
  const settings = { ...DEFAULT_SETTINGS, enabledFilterIds: [...DEFAULT_SETTINGS.enabledFilterIds] };
  const issues = await c.apply(settings);
  expect(engine.start.mock.calls[0][0].staticFiltersIds).not.toContain(3);
  expect(engine.start.mock.calls[0][0].staticFiltersIds).toContain(2);
  expect(issues).toEqual([{ kind: 'limit', message: "Chrome's rule limit: Tracking protection turned off" }]);
  expect(settings.enabledFilterIds).toContain(3);

  // Budget freed up (e.g. the other blocker was removed): the next apply restores the list.
  budget.available = async () => 330_000;
  expect(await c.apply(settings)).toEqual([]);
  expect(engine.configure.mock.calls[0][0].staticFiltersIds).toContain(3);
});

test('EngineController applies the lists unchanged when the budget cannot be read', async () => {
  const engine = fakeEngine();
  const err = vi.spyOn(console, 'error').mockImplementation(() => {});
  const budget = { counts: async () => { throw new Error('no file'); }, available: async () => 0, enabledRulesetIds: async () => [] };
  const issues = await new EngineController(engine as any, budget).apply(DEFAULT_SETTINGS);
  expect(issues).toEqual([]);
  expect(engine.start.mock.calls[0][0].staticFiltersIds).toEqual(DEFAULT_SETTINGS.enabledFilterIds);
  expect(err).toHaveBeenCalled();
  err.mockRestore();
});
