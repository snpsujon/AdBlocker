// FilterList comes from tsurlfilter directly (same module tswebextension re-exports) so this file
// stays importable outside an extension context (the mv3 bundle requires `chrome` at load time).
import { FilterList } from '@adguard/tsurlfilter';
import type { Configuration, TsWebExtension } from '@adguard/tswebextension/mv3';
import type { Settings } from '../shared/settings';
import type { EngineIssue, RuleError } from '../shared/types';
import { fitRulesets, limitIssue, staticRuleBudget, type RuleBudgetSource } from './budget';

export type { EngineIssue, RuleError };

export type EngineUserrules = { content: string; conversionData: unknown };
export type EngineCustomFilter = { filterId: number; content: string; conversionData: unknown; trusted: false };

type EngineLike = Pick<
  TsWebExtension,
  'initStorage' | 'start' | 'configure' | 'stop' | 'getMessageHandler' | 'openAssistant' | 'onAssistantCreateRule'
>;

// LogLevel is a string enum in @adguard/logger (not a direct dependency); 'error' is its Error member.
const LOG_LEVEL_ERROR = 'error' as NonNullable<Configuration['logLevel']>;

export function buildEngineConfig(
  s: Settings,
  userrules: EngineUserrules,
  customFilters: EngineCustomFilter[] = [],
): Configuration {
  return {
    staticFiltersIds: [...s.enabledFilterIds],
    customFilters: customFilters as Configuration['customFilters'],
    allowlist: [...s.allowlist],
    trustedDomains: [],
    userrules: userrules as Configuration['userrules'],
    logLevel: LOG_LEVEL_ERROR,
    filtersPath: 'filters',
    rulesetsPath: 'filters/declarative',
    declarativeLogEnabled: false,
    settings: {
      filteringEnabled: s.protectionEnabled,
      allowlistEnabled: true,
      allowlistInverted: false,
      collectStats: false,
      debugScriptlets: false,
      stealthModeEnabled: false,
      assistantUrl: 'assistant-inject.js',
      gpcScriptUrl: 'gpc.js',
      hideDocumentReferrerScriptUrl: 'hide-document-referrer.js',
      stealth: {
        selfDestructFirstPartyCookies: false,
        selfDestructFirstPartyCookiesTime: 0,
        selfDestructThirdPartyCookies: false,
        selfDestructThirdPartyCookiesTime: 0,
        hideReferrer: false,
        hideSearchQueries: false,
        blockChromeClientData: false,
        sendDoNotTrack: false,
        blockWebRTC: false,
      },
    },
  };
}

/** Converts raw user-rules text into the engine's (converted content + conversion data) form. */
export function toEngineUserrules(raw: string): EngineUserrules {
  const list = new FilterList(raw);
  return { content: list.getContent(), conversionData: list.getConversionData() };
}

/** Converts one custom filter's rule lines into the engine's custom-filter form (never trusted). */
export function toEngineCustomFilter(filterId: number, rules: string[]): EngineCustomFilter {
  const list = new FilterList(rules.join('\n'));
  return { filterId, content: list.getContent(), conversionData: list.getConversionData(), trusted: false };
}

function devCustomFilters(): EngineCustomFilter[] {
  if (typeof __DEV_CUSTOM_FILTERS__ === 'undefined') return [];
  const parsed = JSON.parse(__DEV_CUSTOM_FILTERS__) as { filterId: number; rules: string[] }[];
  return parsed.map((f) => toEngineCustomFilter(f.filterId, f.rules));
}

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const listAt = (obj: unknown, section: string, key: string): unknown[] => {
  if (typeof obj !== 'object' || obj === null) return [];
  const sec = (obj as Record<string, unknown>)[section];
  if (typeof sec !== 'object' || sec === null) return [];
  const v = (sec as Record<string, unknown>)[key];
  return Array.isArray(v) ? v : [];
};

/** Flattens a start/configure result into issues; every issue is also logged (cspRules at info level). */
export function summarizeResult(r: unknown): EngineIssue[] {
  const sources: [string, string, EngineIssue['kind']][] = [
    ['staticFiltersStatus', 'errors', 'staticFilters'],
    ['dynamicRules', 'errors', 'dynamicRules'],
    ['dynamicRules', 'limitations', 'limit'],
    ['cspRules', 'errors', 'cspRules'],
    ['sessionRules', 'limitations', 'limit'],
  ];
  const issues: EngineIssue[] = [];
  for (const [section, key, kind] of sources) {
    for (const e of listAt(r, section, key)) {
      // cspRules errors are $csp exceptions in AdGuard's own lists that the engine skips by design:
      // expected and not actionable, so they stay off chrome://extensions' Errors page.
      const log = kind === 'cspRules' ? console.info : console.error;
      log(`[engine] ${section}.${key}:`, e);
      issues.push({ kind, message: messageOf(e) });
    }
  }
  return issues;
}

export class EngineController {
  private started = false;
  private storageReady = false;
  private queue: Promise<unknown> = Promise.resolve();
  private issues: EngineIssue[] = [];
  private resolveReady!: () => void;
  readonly ready: Promise<void> = new Promise((r) => { this.resolveReady = r; });

  /** Without a budget source (tests, non-extension contexts) the requested lists pass unchanged. */
  constructor(private readonly engine: EngineLike, private readonly budget?: RuleBudgetSource) {}

  get lastIssues(): EngineIssue[] {
    return this.issues;
  }

  /** Starts the engine on first call, reconfigures afterwards. Calls are serialised. */
  apply(s: Settings): Promise<EngineIssue[]> {
    const run = this.queue.then(() => this.run(s));
    this.queue = run.catch(() => undefined);
    // `ready` means "the first apply has settled", so waiters never hang on a failed start.
    const settle = () => this.resolveReady();
    run.then(settle, settle);
    return run;
  }

  /**
   * C2: Chrome enables static rulesets all-or-nothing, so ask only for what fits the live budget
   * (shared with other extensions). The stored settings keep the user's choice; this is redone
   * on every apply.
   */
  private async fitToBudget(s: Settings): Promise<{ settings: Settings; issues: EngineIssue[] }> {
    if (!this.budget) return { settings: s, issues: [] };
    try {
      const counts = await this.budget.counts();
      const budget = await staticRuleBudget(this.budget, counts);
      const { kept, dropped } = fitRulesets(s.enabledFilterIds, counts, budget);
      if (dropped.length === 0) return { settings: s, issues: [] };
      const issue = limitIssue(dropped);
      console.error(`[engine] static rule budget ${budget}: ${issue.message}`);
      return { settings: { ...s, enabledFilterIds: kept }, issues: [issue] };
    } catch (e) {
      console.error('[engine] could not read the static rule budget; applying lists unchanged:', e);
      return { settings: s, issues: [] };
    }
  }

  private async run(requested: Settings): Promise<EngineIssue[]> {
    try {
      const { settings: s, issues: budgetIssues } = await this.fitToBudget(requested);
      const config = buildEngineConfig(s, toEngineUserrules(s.customRules), devCustomFilters());
      let result: unknown;
      if (!this.started) {
        if (!this.storageReady) {
          await this.engine.initStorage();
          this.storageReady = true;
        }
        result = await this.engine.start(config);
        this.started = true;
      } else {
        result = await this.engine.configure(config);
      }
      this.issues = [...budgetIssues, ...summarizeResult(result)];
      return this.issues;
    } catch (e) {
      console.error('[engine] apply failed:', e);
      this.issues = [{ kind: 'engine', message: messageOf(e) }];
      return this.issues;
    }
  }
}
