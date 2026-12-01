// FilterList comes from tsurlfilter directly (same module tswebextension re-exports) so this file
// stays importable outside an extension context (the mv3 bundle requires `chrome` at load time).
import { FilterList } from '@adguard/tsurlfilter';
import type { Configuration, TsWebExtension } from '@adguard/tswebextension/mv3';
import type { Settings } from '../shared/settings';
import type { EngineIssue, RuleError } from '../shared/types';
import { ENGINE_LINE_BREAK, feedRuleKind } from '../shared/feed';
import { effectiveUserRules } from '../shared/levels';
import type { Overlay } from './updates';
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

/**
 * tswebextension 7.0.1 feeds custom (remote) filters to the cosmetic engine only when the userScripts API is
 * enabled, so their hiding rules would never apply. Feed hiding rules therefore ride along with the user rules
 * (cosmetic CSS works there); network rules stay in the custom filters (DNR dynamic rules).
 * User rules are trusted by the engine, so the feed rules are first converted exactly as the engine converts
 * them, the result is split on the engine's own line breaks (CR, LF, CRLF, FF) and every resulting line is
 * re-classified: only element-hiding rules are appended (C1).
 */
export function userrulesWithOverlay(customRules: string, overlay: Pick<Overlay, 'hiding'> | null): EngineUserrules {
  const feedHiding = overlay?.hiding ?? [];
  const hiding = feedHiding.length === 0 ? [] : new FilterList(feedHiding.join('\n'))
    .getContent()
    .split(ENGINE_LINE_BREAK)
    .map((l) => l.trim())
    .filter((l) => feedRuleKind(l) === 'hiding');
  return toEngineUserrules(hiding.length > 0 ? `${customRules}\n${hiding.join('\n')}` : customRules);
}

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const listAt = (obj: unknown, section: string, key: string): unknown[] => {
  if (typeof obj !== 'object' || obj === null) return [];
  const sec = (obj as Record<string, unknown>)[section];
  if (typeof sec !== 'object' || sec === null) return [];
  const v = (sec as Record<string, unknown>)[key];
  return Array.isArray(v) ? v : [];
};

/** dnr-converter's per-rule conversion errors all carry the source `rule` (class names are minified away). */
const isRuleSkip = (e: unknown): boolean =>
  e instanceof Error && typeof (e as { rule?: unknown }).rule === 'object' && (e as { rule?: unknown }).rule !== null;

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
  for (const [section, key, sourceKind] of sources) {
    for (const e of listAt(r, section, key)) {
      // A dynamicRules error carrying the offending `rule` is a per-rule conversion skip (e.g. $popup or
      // $stealth, which Chrome's DNR cannot express): only that rule is dropped, everything else applies.
      const kind = sourceKind === 'dynamicRules' && isRuleSkip(e) ? 'skippedRule' : sourceKind;
      // Per-rule skips and cspRules errors ($csp exceptions in AdGuard's own lists the engine skips by
      // design) are expected and not actionable, so they stay off chrome://extensions' Errors page.
      const log = kind === 'cspRules' || kind === 'skippedRule' ? console.info : console.error;
      log(`[engine] ${section}.${key}:`, e);
      issues.push({ kind, message: messageOf(e) });
    }
  }
  return issues;
}

export type OverlayProvider = (s: Settings, includeNetwork: boolean) => Promise<Overlay | null>;

const UPDATES_SKIPPED = "Some update rules were skipped (Chrome's rule limit)";

/** True when the raw start/configure result reports a dynamic-rule limit. */
function hitDynamicLimit(r: unknown): boolean {
  return listAt(r, 'dynamicRules', 'limitations').length > 0;
}

export class EngineController {
  private started = false;
  private storageReady = false;
  private queue: Promise<unknown> = Promise.resolve();
  private issues: EngineIssue[] = [];
  private resolveReady!: () => void;
  readonly ready: Promise<void> = new Promise((r) => { this.resolveReady = r; });

  /** Without a budget source (tests, non-extension contexts) the requested lists pass unchanged. */
  constructor(private readonly engine: EngineLike, private readonly budget?: RuleBudgetSource,
    private readonly overlay?: OverlayProvider,
  ) {}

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

  private async loadOverlay(s: Settings, includeNetwork: boolean): Promise<{ overlay: Overlay | null; issues: EngineIssue[] }> {
    if (!this.overlay) return { overlay: null, issues: [] };
    try {
      return { overlay: await this.overlay(s, includeNetwork), issues: [] };
    } catch (e) {
      console.error('[engine] could not build the update overlay; applying without it:', e);
      return { overlay: null, issues: [{ kind: 'updates', message: messageOf(e) }] };
    }
  }

  private async applyConfig(config: Configuration): Promise<unknown> {
    if (!this.started) {
      if (!this.storageReady) {
        await this.engine.initStorage();
        this.storageReady = true;
      }
      const result = await this.engine.start(config);
      this.started = true;
      return result;
    }
    return this.engine.configure(config);
  }

  private async run(requested: Settings): Promise<EngineIssue[]> {
    try {
      const { settings: s, issues: budgetIssues } = await this.fitToBudget(requested);
      let { overlay, issues: overlayIssues } = await this.loadOverlay(s, true);
      let result = await this.applyConfig(buildEngineConfig(s, userrulesWithOverlay(effectiveUserRules(s), overlay), overlay?.filters ?? []));
      const firstOverlay = overlay;
      let firstIssues: EngineIssue[] = [];
      let skipped = (overlay?.droppedNetwork ?? 0) > 0;
      // Retry once, without the feed's network rules, when they pushed the dynamic budget over.
      if (hitDynamicLimit(result) && overlay && overlay.networkRules > 0) {
        console.error('[engine] dynamic rule limit hit with the update overlay; retrying without feed network rules');
        const retry = await this.loadOverlay(s, false);
        overlayIssues = [...overlayIssues, ...retry.issues];
        overlay = retry.overlay ?? { filters: [], droppedNetwork: 0, networkRules: 0 };
        firstIssues = firstOverlay?.issues ?? [];
        result = await this.applyConfig(buildEngineConfig(s, userrulesWithOverlay(effectiveUserRules(s), overlay), overlay.filters));
        skipped = true;
      }
      const engineIssues = summarizeResult(result);
      const issues: EngineIssue[] = [...budgetIssues, ...engineIssues];
      if (skipped) issues.push({ kind: 'updates', message: UPDATES_SKIPPED });
      issues.push(...overlayIssues, ...firstIssues, ...(overlay?.issues ?? []));
      this.issues = issues;
      return this.issues;
    } catch (e) {
      console.error('[engine] apply failed:', e);
      this.issues = [{ kind: 'engine', message: messageOf(e) }];
      return this.issues;
    }
  }
}
