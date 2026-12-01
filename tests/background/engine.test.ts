import { EngineController, buildEngineConfig, summarizeResult, toEngineCustomFilter, toEngineUserrules } from '../../src/background/engine';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';

const ur = { content: '', conversionData: {} };

test('maps settings onto the engine configuration', () => {
  const c = buildEngineConfig({ ...DEFAULT_SETTINGS, allowlist: ['example.com'] }, ur);
  expect(c.staticFiltersIds).toEqual(DEFAULT_SETTINGS.enabledFilterIds);
  expect(c.allowlist).toEqual(['example.com']);
  expect(c.filtersPath).toBe('filters');
  expect(c.rulesetsPath).toBe('filters/declarative');
  expect(c.customFilters).toEqual([]);
  expect(c.settings.filteringEnabled).toBe(true);
  expect(c.settings.allowlistEnabled).toBe(true);
  expect(c.settings.allowlistInverted).toBe(false);
  expect(c.settings.stealthModeEnabled).toBe(false);
  expect(c.settings.collectStats).toBe(false);
  expect(c.settings.assistantUrl).toBe('assistant-inject.js');
  expect(c.settings.gpcScriptUrl).toBe('gpc.js');
  expect(c.settings.hideDocumentReferrerScriptUrl).toBe('hide-document-referrer.js');
});

test('global off maps to filteringEnabled false', () => {
  expect(buildEngineConfig({ ...DEFAULT_SETTINGS, protectionEnabled: false }, ur).settings.filteringEnabled).toBe(false);
});

test('summarizeResult reports errors and limitations, empty for a clean result', () => {
  expect(summarizeResult({ staticFiltersStatus: { errors: [] }, dynamicRules: { errors: [], limitations: [] } })).toEqual([]);
  const issues = summarizeResult({
    staticFiltersStatus: { errors: [new Error('ruleset_19 too large')] },
    dynamicRules: { errors: [], limitations: [new Error('MAX_NUMBER_OF_DYNAMIC_RULES exceeded')] },
  });
  expect(issues).toEqual([
    { kind: 'staticFilters', message: 'ruleset_19 too large' },
    { kind: 'limit', message: 'MAX_NUMBER_OF_DYNAMIC_RULES exceeded' },
  ]);
});

test('summarizeResult logs per-rule dynamic conversion skips below error level', () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const info = vi.spyOn(console, 'info').mockImplementation(() => {});
  try {
    const skip = Object.assign(new Error('Unsupported option "$stealth"'), { rule: { index: 3 } });
    const other = new Error('dynamic apply failed');
    expect(summarizeResult({ dynamicRules: { errors: [skip, other] } })).toEqual([
      { kind: 'skippedRule', message: 'Unsupported option "$stealth"' },
      { kind: 'dynamicRules', message: 'dynamic apply failed' },
    ]);
    expect(info).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledTimes(1);
  } finally {
    error.mockRestore();
    info.mockRestore();
  }
});

test('summarizeResult tolerates missing sections', () => {
  expect(summarizeResult({})).toEqual([]);
  expect(summarizeResult(undefined)).toEqual([]);
});

test('toEngineUserrules converts raw text into engine content + conversion data', () => {
  const empty = toEngineUserrules('');
  expect(empty.content).toBe('');
  const u = toEngineUserrules('||ads.example^\nexample.com##.banner');
  expect(u.content).toContain('||ads.example^');
  expect(u.content).toContain('example.com##.banner');
  expect(u.conversionData).toHaveProperty('originals');
  expect(u.conversionData).toHaveProperty('conversions');
});

test('summarizeResult keeps cspRules issues but logs them below error level', () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const info = vi.spyOn(console, 'info').mockImplementation(() => {});
  try {
    const issues = summarizeResult({ cspRules: { errors: [new Error('csp unresolvable')] } });
    expect(issues).toEqual([{ kind: 'cspRules', message: 'csp unresolvable' }]);
    expect(error).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledOnce();
  } finally {
    error.mockRestore();
    info.mockRestore();
  }
});

test('buildEngineConfig passes custom filters through to the engine configuration', () => {
  const cf = toEngineCustomFilter(100002, ['example.org##.ad']);
  const c = buildEngineConfig(DEFAULT_SETTINGS, ur, [cf]);
  expect(c.customFilters).toHaveLength(1);
  expect(c.customFilters[0]).toMatchObject({ filterId: 100002, trusted: false });
  expect(c.customFilters[0].content.length).toBeGreaterThan(0);
  expect(buildEngineConfig(DEFAULT_SETTINGS, ur).customFilters).toEqual([]);
});

describe('EngineController overlay', () => {
  const SKIPPED = "Some update rules were skipped (Chrome's rule limit)";
  const fakeEngine = (configureResults: unknown[] = []) => ({
    initStorage: vi.fn(async () => {}),
    start: vi.fn(async (_c: unknown) => ({})),
    configure: vi.fn(async (_c: unknown) => configureResults.shift() ?? {}),
    stop: vi.fn(),
    getMessageHandler: vi.fn(),
    openAssistant: vi.fn(),
    onAssistantCreateRule: vi.fn(),
  });
  const mk = (e: ReturnType<typeof fakeEngine>, overlay: ConstructorParameters<typeof EngineController>[2]) =>
    new EngineController(e as never, undefined, overlay);
  const filter = () => toEngineCustomFilter(100001, ['||ads.example^']);

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  test('feed hiding rules reach the user rules, never the custom filters (M11)', async () => {
    const e = fakeEngine();
    const c = mk(e, async () => ({ filters: [filter()], hiding: ['example.com##.ad'], droppedNetwork: 0, networkRules: 1 }));
    await c.apply({ ...DEFAULT_SETTINGS, customRules: '||mine.example^' });
    const cfg = e.start.mock.calls[0][0] as { customFilters: { content: string }[]; userrules: { content: string } };
    expect(cfg.userrules.content).toContain('example.com##.ad');
    expect(cfg.userrules.content).toContain('||mine.example^');
    expect(cfg.customFilters.map((f) => f.content).join('\n')).not.toContain('##');
  });

  test('per-site strength rules reach the engine with the user rules', async () => {
    const e = fakeEngine();
    const c = mk(e, async () => ({ filters: [], droppedNetwork: 0, networkRules: 0 }));
    await c.apply({ ...DEFAULT_SETTINGS, customRules: '||mine.example^', siteLevels: { 'shop.example': 'relaxed', 'news.example': 'strict' } });
    const cfg = e.start.mock.calls[0][0] as { userrules: { content: string } };
    expect(cfg.userrules.content).toContain('||mine.example^');
    expect(cfg.userrules.content).toContain('@@||shop.example^$elemhide');
    expect(cfg.userrules.content).toContain('domain=news.example');
  });

  test('passes overlay filters to engine.start', async () => {
    const e = fakeEngine();
    const c = mk(e, async () => ({ filters: [filter()], droppedNetwork: 0, networkRules: 1 }));
    await c.apply(DEFAULT_SETTINGS);
    expect((e.start.mock.calls[0][0] as { customFilters: unknown[] }).customFilters).toHaveLength(1);
  });

  test('retries without feed network rules on dynamic limit', async () => {
    const e = fakeEngine([{ dynamicRules: { limitations: [new Error('MAX_NUMBER_OF_DYNAMIC_RULES')] } }, {}]);
    const provider = vi.fn(async (_s: unknown, includeNetwork: boolean) => ({
      filters: includeNetwork ? [filter()] : [],
      droppedNetwork: 0,
      networkRules: includeNetwork ? 1 : 0,
    }));
    const c = mk(e, provider);
    await c.apply(DEFAULT_SETTINGS); // start
    const issues = await c.apply(DEFAULT_SETTINGS); // configure -> limit -> retry
    expect(provider.mock.calls.map((x) => x[1])).toEqual([true, true, false]);
    expect(e.configure).toHaveBeenCalledTimes(2);
    expect((e.configure.mock.calls[1][0] as { customFilters: unknown[] }).customFilters).toHaveLength(0);
    expect(issues).toContainEqual({ kind: 'updates', message: SKIPPED });
    expect(issues.some((i) => i.kind === 'limit')).toBe(false);
  });

  test('does not retry when the overlay contributed no network rules', async () => {
    const e = fakeEngine([{ dynamicRules: { limitations: [new Error('MAX')] } }]);
    const provider = vi.fn(async () => ({ filters: [], droppedNetwork: 0, networkRules: 0 }));
    const c = mk(e, provider);
    await c.apply(DEFAULT_SETTINGS);
    const issues = await c.apply(DEFAULT_SETTINGS);
    expect(e.configure).toHaveBeenCalledTimes(1);
    expect(issues.some((i) => i.kind === 'limit')).toBe(true);
  });

  test('reports a capped overlay without retrying', async () => {
    const e = fakeEngine();
    const c = mk(e, async () => ({ filters: [filter()], droppedNetwork: 3, networkRules: 1 }));
    const issues = await c.apply(DEFAULT_SETTINGS);
    expect(issues).toContainEqual({ kind: 'updates', message: SKIPPED });
    expect(e.start).toHaveBeenCalledTimes(1);
  });

  test('a throwing provider applies without custom filters and reports an updates issue', async () => {
    const e = fakeEngine();
    const c = mk(e, async () => { throw new Error('boom'); });
    const issues = await c.apply(DEFAULT_SETTINGS);
    expect((e.start.mock.calls[0][0] as { customFilters: unknown[] }).customFilters).toEqual([]);
    expect(issues.some((i) => i.kind === 'updates')).toBe(true);
  });

  test('appends overlay issues to the result', async () => {
    const e = fakeEngine();
    const c = mk(e, async () => ({ filters: [], droppedNetwork: 0, networkRules: 0, issues: [{ kind: 'updates', message: 'fetch failed' }] }));
    expect(await c.apply(DEFAULT_SETTINGS)).toContainEqual({ kind: 'updates', message: 'fetch failed' });
  });

  test('hiding-only overlay with an unrelated dynamic limit does not retry', async () => {
    const e = fakeEngine([{ dynamicRules: { limitations: [new Error('MAX')] } }]);
    const c = mk(e, async () => ({ filters: [toEngineCustomFilter(100001, ['example.com##.ad'])], droppedNetwork: 0, networkRules: 0 }));
    await c.apply(DEFAULT_SETTINGS);
    const issues = await c.apply(DEFAULT_SETTINGS);
    expect(e.configure).toHaveBeenCalledTimes(1);
    expect(issues.some((i) => i.kind === 'limit')).toBe(true);
    expect(issues.some((i) => i.kind === 'updates')).toBe(false);
  });

  test('limit on the first start retries through configure and keeps first overlay issues', async () => {
    const e = fakeEngine([{}]);
    e.start.mockResolvedValueOnce({ dynamicRules: { limitations: [new Error('MAX')] } });
    const c = mk(e, async (_s, includeNetwork) => ({
      filters: includeNetwork ? [filter()] : [],
      droppedNetwork: 0,
      networkRules: includeNetwork ? 1 : 0,
      issues: includeNetwork ? [{ kind: 'updates', message: 'stale feed' }] : [],
    }));
    const issues = await c.apply(DEFAULT_SETTINGS);
    expect(e.start).toHaveBeenCalledTimes(1);
    expect(e.configure).toHaveBeenCalledTimes(1);
    expect(issues).toContainEqual({ kind: 'updates', message: 'stale feed' });
    expect(issues).toContainEqual({ kind: 'updates', message: SKIPPED });
  });
});

test('userrulesWithOverlay appends only feed hiding rules to the user rules (custom-filter cosmetics never apply)', async () => {
  const { userrulesWithOverlay } = await import('../../src/background/engine');
  const withFeed = userrulesWithOverlay('||mine.example^', { hiding: ['||ads.example^', 'a.com##.x', 'a.com#%#window.x=1', 'b.com#@#.y'] });
  expect(withFeed.content).toContain('||mine.example^');
  expect(withFeed.content).toContain('a.com##.x');
  expect(withFeed.content).toContain('b.com#@#.y');
  expect(withFeed.content).not.toContain('ads.example');
  expect(withFeed.content).not.toContain('#%#');
  expect(userrulesWithOverlay('||mine.example^', null)).toEqual(toEngineUserrules('||mine.example^'));
});

describe('userrulesWithOverlay never smuggles non-hiding rules into the trusted user rules (C1)', () => {
  const smuggled = [
    'example.com##.ad\fexample.com#$#abort-on-property-read x',
    'example.com##.ad\fexample.com##script:inject(abort-on-property-read.js, x)',
    'example.com##.ad\fexample.com##^script:has-text(x)',
    'example.com##.ad\f||evil.example^$replace=/a/b/',
    'example.com##.ad\f@@||*^$document,important',
    'example.com##.ad\f\fexample.com#$#abort-on-property-read x',
    'example.com##.ad\rexample.com#$#abort-on-property-read x',
    'example.com##.ad\r\nexample.com#$#abort-on-property-read x',
  ];
  // Raw (unsanitised) hiding entries: userrulesWithOverlay must not trust its input.
  const ov = (rules: string[]) => ({ hiding: rules });

  test.each(smuggled)('%j keeps only the hiding half', async (line) => {
    const { userrulesWithOverlay } = await import('../../src/background/engine');
    const out = userrulesWithOverlay('', ov([line])).content;
    expect(out).not.toMatch(/scriptlet|abort|inject|\^script|replace|@@|#\$#/);
    expect(out).not.toMatch(/[\f\r]/);
    expect(out.split('\n')).toContain('example.com##.ad');
  });

  test('classifies after FilterList conversion (a rule converted into CSS injection is dropped)', async () => {
    const { userrulesWithOverlay } = await import('../../src/background/engine');
    expect(userrulesWithOverlay('', ov(['a.com##.x{color:red}'])).content).not.toContain('color');
  });

  test('every appended line is a hiding rule in the engine\'s own line split', async () => {
    const { userrulesWithOverlay } = await import('../../src/background/engine');
    const { feedRuleKind } = await import('../../src/shared/feed');
    const out = userrulesWithOverlay('||mine.example^', ov(smuggled)).content;
    const lines = out.split(/\r\n|[\r\n\f]/).filter((l) => l !== '');
    expect(lines[0]).toBe('||mine.example^');
    for (const l of lines.slice(1)) expect(feedRuleKind(l)).toBe('hiding');
  });
});
