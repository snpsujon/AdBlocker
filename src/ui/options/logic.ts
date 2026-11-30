import { getRegistrableDomain } from '../../shared/domain';

/** Turns a typed domain or URL into a registrable domain, or null when it is not a web address. */
export function normalizeAllowlistInput(input: string): string | null {
  const t = input.trim();
  if (!t) return null;
  const url = /^[a-z][a-z0-9+.-]*:/i.test(t) && !/^[^/]*:\d+(\/|$)/.test(t) ? t : `https://${t}`;
  return getRegistrableDomain(url);
}

export { toggleFilterId } from '../../shared/settings';

export interface RulesSync {
  /** Textarea contents. */
  text: string;
  /** The stored rules the textarea was last in sync with. */
  base: string;
  /** Stored rules changed elsewhere while the textarea had unsaved edits. */
  external: boolean;
}

/**
 * I2: reconciles the custom-rules textarea with newly stored rules (picker, another tab).
 * Untouched text follows the store; edited text is kept and flagged instead of being lost.
 */
export function syncRules(cur: RulesSync, stored: string): RulesSync {
  if (stored === cur.text) return { text: cur.text, base: stored, external: false };
  if (cur.text === cur.base) return { text: stored, base: stored, external: false };
  if (stored === cur.base) return cur;
  return { ...cur, external: true };
}

export const TABS = [
  { id: 'general', label: 'General' },
  { id: 'lists', label: 'Filter lists' },
  { id: 'distractions', label: 'Distractions' },
  { id: 'allowlist', label: 'Allowlist' },
  { id: 'rules', label: 'Custom rules' },
  { id: 'backup', label: 'Backup & sync' },
  { id: 'about', label: 'About' },
] as const;
export type TabId = (typeof TABS)[number]['id'];

export function tabFromHash(hash: string): TabId {
  const h = hash.replace(/^#/, '');
  return TABS.find((t) => t.id === h)?.id ?? 'general';
}

/** "Updated 5 minutes ago" for the rule-update status line. */
export function formatUpdatedAt(ts: number | null, now: number): string {
  if (ts === null) return 'Not yet updated';
  const min = Math.floor(Math.max(0, now - ts) / 60_000);
  if (min < 1) return 'Updated just now';
  const unit = (n: number, w: string): string => `Updated ${n} ${w}${n === 1 ? '' : 's'} ago`;
  if (min < 60) return unit(min, 'minute');
  if (min < 1440) return unit(Math.floor(min / 60), 'hour');
  return unit(Math.floor(min / 1440), 'day');
}
