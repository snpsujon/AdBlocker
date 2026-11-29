import { buildEngineConfig, summarizeResult, toEngineCustomFilter, toEngineUserrules } from '../../src/background/engine';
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
