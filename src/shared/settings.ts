import { DEFAULT_FILTER_IDS, FILTER_CATALOG } from './filters';

export type Theme = 'system' | 'light' | 'dark';

/** Per-site blocking strength; sites not listed use the standard level. */
export type SiteLevel = 'relaxed' | 'strict';

/** A registrable domain safe to put inside a filter rule (letters, digits, hyphens, dots; no rule syntax). */
export const SITE_DOMAIN = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

export interface Settings {
  version: 1;
  protectionEnabled: boolean;
  enabledFilterIds: number[];
  allowlist: string[];
  customRules: string;
  theme: Theme;
  showBadgeCount: boolean;
  /** Background rule-feed updates; inert when no feed URL is configured. */
  ruleUpdatesEnabled: boolean;
  /** Mirror the user's settings to chrome.storage.sync (their Chrome account). Opt-in. */
  syncEnabled: boolean;
  /** Answer cookie-consent popups with "Reject all" where a known pattern exists. */
  cookieAutoReject: boolean;
  /** Per-site strength overrides, keyed by registrable domain. */
  siteLevels: Record<string, SiteLevel>;
}

export const DEFAULT_SETTINGS: Settings = {
  version: 1,
  protectionEnabled: true,
  enabledFilterIds: [...DEFAULT_FILTER_IDS],
  allowlist: [],
  customRules: '',
  theme: 'system',
  showBadgeCount: true,
  ruleUpdatesEnabled: true,
  syncEnabled: false,
  cookieAutoReject: true,
  siteLevels: Object.create(null) as Record<string, SiteLevel>,
};

function mergeSiteLevels(raw: unknown): Record<string, SiteLevel> {
  const out = Object.create(null) as Record<string, SiteLevel>;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return out;
  for (const [domain, level] of Object.entries(raw as Record<string, unknown>)) {
    if ((level === 'relaxed' || level === 'strict') && SITE_DOMAIN.test(domain)) out[domain] = level;
  }
  return out;
}

const THEMES: readonly Theme[] = ['system', 'light', 'dark'];

/** Field-by-field validation of untrusted stored data; wrong types fall back to defaults. */
export function mergeSettings(raw: unknown): Settings {
  const r: Record<string, unknown> =
    typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};

  const known = new Set(FILTER_CATALOG.map((f) => f.id));
  const enabledFilterIds = Array.isArray(r.enabledFilterIds)
    ? [...new Set(r.enabledFilterIds.filter((x): x is number => typeof x === 'number' && known.has(x)))]
    : [...DEFAULT_SETTINGS.enabledFilterIds];

  return {
    version: 1,
    protectionEnabled:
      typeof r.protectionEnabled === 'boolean' ? r.protectionEnabled : DEFAULT_SETTINGS.protectionEnabled,
    enabledFilterIds,
    allowlist: Array.isArray(r.allowlist)
      ? [...new Set(r.allowlist.filter((x): x is string => typeof x === 'string'))]
      : [],
    customRules: typeof r.customRules === 'string' ? r.customRules : DEFAULT_SETTINGS.customRules,
    theme: THEMES.includes(r.theme as Theme) ? (r.theme as Theme) : DEFAULT_SETTINGS.theme,
    showBadgeCount: typeof r.showBadgeCount === 'boolean' ? r.showBadgeCount : DEFAULT_SETTINGS.showBadgeCount,
    ruleUpdatesEnabled:
      typeof r.ruleUpdatesEnabled === 'boolean' ? r.ruleUpdatesEnabled : DEFAULT_SETTINGS.ruleUpdatesEnabled,
    syncEnabled: typeof r.syncEnabled === 'boolean' ? r.syncEnabled : DEFAULT_SETTINGS.syncEnabled,
    cookieAutoReject: typeof r.cookieAutoReject === 'boolean' ? r.cookieAutoReject : DEFAULT_SETTINGS.cookieAutoReject,
    siteLevels: mergeSiteLevels(r.siteLevels),
  };
}

/** Adds or removes `id`; keeps order and never duplicates. */
export function toggleFilterId(ids: readonly number[], id: number, on: boolean): number[] {
  const without = ids.filter((x) => x !== id);
  return on ? (ids.includes(id) ? [...ids] : [...ids, id]) : without;
}
