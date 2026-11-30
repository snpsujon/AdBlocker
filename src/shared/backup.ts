import { mergeSettings, type Settings } from './settings';

/** Settings that belong to the user and travel in backups and sync. Device-level switches (protection on/off, sync itself) stay local. */
export const PORTABLE_KEYS = [
  'enabledFilterIds',
  'allowlist',
  'customRules',
  'theme',
  'showBadgeCount',
  'ruleUpdatesEnabled',
  'cookieAutoReject',
  'siteLevels',
] as const satisfies readonly (keyof Settings)[];

export type PortableSettings = Pick<Settings, (typeof PORTABLE_KEYS)[number]>;

export const BACKUP_APP = 'clearweb';
export const BACKUP_SCHEMA = 1;
/** Imported files larger than this are refused before parsing. */
export const BACKUP_MAX_BYTES = 1_000_000;

export function pickPortable(s: Settings): PortableSettings {
  const out = {} as Record<string, unknown>;
  for (const k of PORTABLE_KEYS) out[k] = k === 'siteLevels' ? { ...s.siteLevels } : s[k];
  return out as PortableSettings;
}

/** Stable text form of the portable settings (sorted site levels), for equality checks. */
export function portableFingerprint(p: PortableSettings): string {
  const levels = Object.keys(p.siteLevels).sort().map((d) => [d, p.siteLevels[d]]);
  return JSON.stringify(PORTABLE_KEYS.map((k) => (k === 'siteLevels' ? levels : p[k])));
}

export function makeBackup(s: Settings, now: Date): string {
  return `${JSON.stringify({ app: BACKUP_APP, schema: BACKUP_SCHEMA, exportedAt: now.toISOString(), settings: pickPortable(s) }, null, 2)}\n`;
}

export function backupFileName(now: Date): string {
  return `clearweb-backup-${now.toISOString().slice(0, 10)}.json`;
}

export type ParsedBackup = { ok: true; patch: Partial<PortableSettings> } | { ok: false; error: string };

/**
 * Reads a backup file. Only portable keys present in the file are returned, each already validated
 * (mergeSettings field rules); custom-rule syntax is checked by the caller with the other rule checks.
 */
export function parseBackup(text: string): ParsedBackup {
  if (new TextEncoder().encode(text).length > BACKUP_MAX_BYTES) return { ok: false, error: 'This file is too large to be a settings backup.' };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: "This file isn't a settings backup (not valid JSON)." };
  }
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  if (r.app !== BACKUP_APP) return { ok: false, error: "This file isn't a Clearweb settings backup." };
  if (r.schema !== BACKUP_SCHEMA) return { ok: false, error: 'This backup was made by a newer version. Update the extension and try again.' };
  const settings = r.settings;
  if (typeof settings !== 'object' || settings === null || Array.isArray(settings)) {
    return { ok: false, error: 'This backup has no settings in it.' };
  }
  const given = settings as Record<string, unknown>;
  const valid = mergeSettings(given);
  const patch: Record<string, unknown> = {};
  for (const k of PORTABLE_KEYS) if (Object.hasOwn(given, k)) patch[k] = valid[k];
  return { ok: true, patch: patch as Partial<PortableSettings> };
}
