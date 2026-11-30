import type { AppRequest, PopupState, StatusResponse, UpdateResult } from '../shared/messages';
import { getRegistrableDomain } from '../shared/domain';
import { validateCustomRules } from '../shared/rules';
import { parseBackup } from '../shared/backup';
import { LEVEL_CHOICES, setSiteLevel, siteLevelOf } from '../shared/levels';
import { SITE_DOMAIN } from '../shared/settings';
import { FILTER_CATALOG } from '../shared/filters';
import { mergeSettings, toggleFilterId, type Settings } from '../shared/settings';
import { userVisibleIssues, type EngineIssue } from '../shared/types';
import { createSettingsMutator, type SettingsMutator } from './mutator';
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
  /** True only for messages from our own extension pages. */
  isTrustedSender: (sender: chrome.runtime.MessageSender) => boolean;
  now?: () => number;
  /** Shared with the picker so every settings write is serialised. Built from the deps above if omitted. */
  mutator?: SettingsMutator;
  startPicker?: (tabId: number) => Promise<void>;
  /** True when background rule updates are configured for this build (default false). */
  updatesAvailable?: boolean;
  /** Last successful feed update time, or null (default null). */
  rulesUpdatedAt?: () => Promise<number | null>;
  /** Why the last settings sync failed, or null (default null). */
  syncError?: () => string | null;
}

// getMatchedRules is rate-limited by Chrome; query a given tab at most once per window.
const PAGE_COUNT_TTL_MS = 5000;

export function createRouter(
  deps: RouterDeps,
): (msg: unknown, sender: chrome.runtime.MessageSender) => Promise<unknown> | undefined {
  const now = deps.now ?? (() => Date.now());
  const pageCache = new Map<number, { at: number; n: number; domain: string }>();

  const cachedPageCount = async (tabId: number, domain: string): Promise<number> => {
    const hit = pageCache.get(tabId);
    if (hit && hit.domain !== domain) pageCache.delete(tabId);
    else if (hit && now() - hit.at < PAGE_COUNT_TTL_MS) return hit.n;
    try {
      const n = await deps.pageCount(tabId);
      pageCache.set(tabId, { at: now(), n, domain });
      return n;
    } catch (e) {
      console.error('[router] pageCount failed:', e);
      return hit && hit.domain === domain ? hit.n : 0;
    }
  };

  const shared = deps.mutator ?? createSettingsMutator({
    loadSettings: deps.loadSettings,
    saveSettings: deps.saveSettings,
    apply: deps.apply,
    afterApply: deps.applyBadge,
  });
  const mutate: SettingsMutator['mutate'] = async (fn) => {
    try {
      return await shared.mutate(fn);
    } finally {
      pageCache.clear();
    }
  };

  const handle = async (req: AppRequest): Promise<unknown> => {
    await deps.ready;
    switch (req.type) {
      case 'getSettings':
        return deps.loadSettings();
      case 'getStatus': {
        const status: StatusResponse = {
          issues: userVisibleIssues(deps.getIssues()),
          updatesAvailable: deps.updatesAvailable ?? false,
          rulesUpdatedAt: (await deps.rulesUpdatedAt?.()) ?? null,
          syncError: deps.syncError?.() ?? null,
        };
        return status;
      }
      case 'getPopupState': {
        const s = await deps.loadSettings();
        const domain = getRegistrableDomain(req.url);
        const state: PopupState = {
          domain,
          siteEnabled: domain === null ? false : isSiteEnabled(s, domain),
          siteLevel: siteLevelOf(s, domain),
          protectionEnabled: s.protectionEnabled,
          pageBlocked: domain === null ? 0 : await cachedPageCount(req.tabId, domain),
          totalBlocked: await deps.total(),
          theme: s.theme,
          warnings: deps.getIssues().filter((i) => i.kind === 'limit').map((i) => i.message),
        };
        return state;
      }
      case 'setSiteEnabled':
        if (typeof req.domain !== 'string' || req.domain === '') throw new Error('setSiteEnabled needs a domain');
        return mutate((s) => setSiteEnabled(s, req.domain, req.enabled === true));
      case 'setSiteLevel': {
        if (typeof req.domain !== 'string' || !SITE_DOMAIN.test(req.domain)) throw new Error('setSiteLevel needs a domain');
        if (!LEVEL_CHOICES.includes(req.level)) throw new Error(`unknown level: ${String(req.level)}`);
        return mutate((s) => setSiteLevel(s, req.domain, req.level));
      }
      case 'setFilterEnabled': {
        // Delta request: applied to the settings current inside the queue, so a stale page can't clobber them.
        const { filterId, enabled } = req;
        if (!FILTER_CATALOG.some((f) => f.id === filterId)) throw new Error(`unknown filter id: ${String(filterId)}`);
        return mutate((s) => ({ ...s, enabledFilterIds: toggleFilterId(s.enabledFilterIds, filterId, enabled === true) }));
      }
      case 'updateSettings':
        return mutate((s) => {
          const patch = (req.patch ?? {}) as Record<string, unknown>;
          if ('customRules' in patch) {
            const ruleErrors = validateCustomRules(typeof patch.customRules === 'string' ? patch.customRules : '');
            if (ruleErrors.length > 0) return { settings: s, issues: [], ruleErrors } satisfies UpdateResult;
          }
          return mergeSettings({ ...s, ...patch });
        });
      case 'importSettings': {
        if (typeof req.text !== 'string') throw new Error('importSettings needs the file text');
        const parsed = parseBackup(req.text);
        if (!parsed.ok) throw new Error(parsed.error);
        const { patch } = parsed;
        return mutate((s) => {
          if (patch.customRules !== undefined) {
            const ruleErrors = validateCustomRules(patch.customRules);
            if (ruleErrors.length > 0) return { settings: s, issues: [], ruleErrors } satisfies UpdateResult;
          }
          return mergeSettings({ ...s, ...patch });
        });
      }
      case 'openPicker':
        await deps.startPicker?.(req.tabId);
        return { ok: true };
      default:
        throw new Error(`unknown app message: ${String((req as { type?: unknown }).type)}`);
    }
  };

  return (msg, sender) => {
    if (typeof msg !== 'object' || msg === null || (msg as { ns?: unknown }).ns !== 'app') return undefined;
    if (!deps.isTrustedSender(sender)) return Promise.resolve({ error: 'untrusted sender' });
    return handle(msg as AppRequest);
  };
}
