import type { AppRequest, PopupState, UpdateResult } from '../shared/messages';
import { getRegistrableDomain } from '../shared/domain';
import { validateCustomRules } from '../shared/rules';
import { mergeSettings, type Settings } from '../shared/settings';
import { userVisibleIssues, type EngineIssue } from '../shared/types';
import { isSiteEnabled, setSiteEnabled } from './allowlist';

export interface RouterDeps {
  ready: Promise<void>;
  loadSettings: () => Promise<Settings>;
  saveSettings: (s: Settings) => Promise<void>;
  /** Must be the apply that also refreshes dynamic/session allow ids. */
  apply: (s: Settings) => Promise<EngineIssue[]>;
  getIssues: () => EngineIssue[];
  pageCount: (tabId: number) => Promise<number>;
  total: () => Promise<number>;
  applyBadge: (s: Pick<Settings, 'showBadgeCount'>) => Promise<void>;
  now?: () => number;
}

// getMatchedRules is rate-limited by Chrome; query a given tab at most once per window.
const PAGE_COUNT_TTL_MS = 5000;

export function createRouter(
  deps: RouterDeps,
): (msg: unknown, sender: chrome.runtime.MessageSender) => Promise<unknown> | undefined {
  const now = deps.now ?? (() => Date.now());
  const pageCache = new Map<number, { at: number; n: number }>();

  const cachedPageCount = async (tabId: number): Promise<number> => {
    const hit = pageCache.get(tabId);
    if (hit && now() - hit.at < PAGE_COUNT_TTL_MS) return hit.n;
    const n = await deps.pageCount(tabId);
    pageCache.set(tabId, { at: now(), n });
    return n;
  };

  const persistAndApply = async (next: Settings): Promise<UpdateResult> => {
    await deps.saveSettings(next);
    const issues = await deps.apply(next);
    return { settings: next, issues: userVisibleIssues(issues), ruleErrors: [] };
  };

  const handle = async (req: AppRequest): Promise<unknown> => {
    await deps.ready;
    switch (req.type) {
      case 'getSettings':
        return deps.loadSettings();
      case 'getStatus':
        return { issues: userVisibleIssues(deps.getIssues()) };
      case 'getPopupState': {
        const s = await deps.loadSettings();
        const domain = getRegistrableDomain(req.url);
        const state: PopupState = {
          domain,
          siteEnabled: domain === null ? false : isSiteEnabled(s, domain),
          protectionEnabled: s.protectionEnabled,
          pageBlocked: domain === null ? 0 : await cachedPageCount(req.tabId),
          totalBlocked: await deps.total(),
          theme: s.theme,
        };
        return state;
      }
      case 'setSiteEnabled': {
        const s = await deps.loadSettings();
        return persistAndApply(setSiteEnabled(s, req.domain, req.enabled));
      }
      case 'updateSettings': {
        const s = await deps.loadSettings();
        const patch = (req.patch ?? {}) as Record<string, unknown>;
        if ('customRules' in patch) {
          const ruleErrors = validateCustomRules(typeof patch.customRules === 'string' ? patch.customRules : '');
          if (ruleErrors.length > 0) return { settings: s, issues: [], ruleErrors } satisfies UpdateResult;
        }
        const next = mergeSettings({ ...s, ...patch });
        const result = await persistAndApply(next);
        await deps.applyBadge(next);
        return result;
      }
      case 'openPicker':
        return { ok: true }; // wired to the engine assistant in Task 10
      default:
        throw new Error(`unknown app message: ${String((req as { type?: unknown }).type)}`);
    }
  };

  return (msg) => {
    if (typeof msg !== 'object' || msg === null || (msg as { ns?: unknown }).ns !== 'app') return undefined;
    return handle(msg as AppRequest);
  };
}
