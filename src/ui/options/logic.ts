import { getRegistrableDomain } from '../../shared/domain';

/** Turns a typed domain or URL into a registrable domain, or null when it is not a web address. */
export function normalizeAllowlistInput(input: string): string | null {
  const t = input.trim();
  if (!t) return null;
  const url = /^[a-z][a-z0-9+.-]*:/i.test(t) && !/^[^/]*:\d+(\/|$)/.test(t) ? t : `https://${t}`;
  return getRegistrableDomain(url);
}

/** Adds or removes `id`; keeps order and never duplicates. */
export function toggleFilterId(ids: readonly number[], id: number, on: boolean): number[] {
  const without = ids.filter((x) => x !== id);
  return on ? (ids.includes(id) ? [...ids] : [...ids, id]) : without;
}

export const TABS = [
  { id: 'general', label: 'General' },
  { id: 'lists', label: 'Filter lists' },
  { id: 'distractions', label: 'Distractions' },
  { id: 'allowlist', label: 'Allowlist' },
  { id: 'rules', label: 'Custom rules' },
  { id: 'about', label: 'About' },
] as const;
export type TabId = (typeof TABS)[number]['id'];

export function tabFromHash(hash: string): TabId {
  const h = hash.replace(/^#/, '');
  return TABS.find((t) => t.id === h)?.id ?? 'general';
}
