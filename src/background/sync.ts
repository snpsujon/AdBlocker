import { pickPortable, portableFingerprint, type PortableSettings } from '../shared/backup';
import { validateCustomRules } from '../shared/rules';
import { mergeSettings, type Settings } from '../shared/settings';
import type { SettingsMutator } from './mutator';

/** The slice of chrome.storage.sync this module uses. */
export interface SyncArea {
  get: (keys: null) => Promise<Record<string, unknown>>;
  set: (items: Record<string, unknown>) => Promise<void>;
  remove: (keys: string[]) => Promise<void>;
}

export const SYNC_META_KEY = 'cw_meta';
export const SYNC_CHUNK_PREFIX = 'cw_';
/** chrome.storage.sync allows 8,192 bytes per item (key + JSON value); stay under it with room to spare. */
export const SYNC_ITEM_BUDGET = 7800;
/** chrome.storage.sync allows 102,400 bytes in total; leave headroom for the meta item and key names. */
export const SYNC_TOTAL_BUDGET = 90_000;
export const SYNC_TOO_LARGE = 'Settings are too large to sync (mostly custom rules). Use Export instead.';

interface SyncMeta { v: 1; n: number; len: number; sum: string }

const bytes = (s: string): number => new TextEncoder().encode(s).length;

/** FNV-1a over UTF-16 code units: detects a mix of chunks written by two devices at once. */
function checksum(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16);
}

const chunkKey = (i: number): string => `${SYNC_CHUNK_PREFIX}${i}`;

/** Splits the portable settings into sync items that each fit the per-item quota, or null when the whole is too large. */
export function encodeForSync(p: PortableSettings): Record<string, unknown> | null {
  const text = JSON.stringify(p);
  if (bytes(text) > SYNC_TOTAL_BUDGET) return null;
  const items: Record<string, unknown> = {};
  let n = 0;
  for (let at = 0; at < text.length; n++) {
    let size = Math.min(2000, text.length - at);
    // Never split a surrogate pair, and shrink until the stored (JSON-quoted) piece fits.
    const fits = (k: number): boolean => bytes(JSON.stringify(text.slice(at, at + k))) + chunkKey(n).length <= SYNC_ITEM_BUDGET;
    while (size > 1 && (!fits(size) || /[\uD800-\uDBFF]/.test(text[at + size - 1]))) size--;
    items[chunkKey(n)] = text.slice(at, at + size);
    at += size;
  }
  const meta: SyncMeta = { v: 1, n, len: text.length, sum: checksum(text) };
  items[SYNC_META_KEY] = meta;
  return items;
}

export interface SyncedCopy {
  portable: PortableSettings;
  /** The synced custom rules failed this device's rule check; keep the local rules instead. */
  keepLocalRules: boolean;
}

/** Reassembles and validates what is in sync storage; null when empty, partial, mixed or not ours. */
export function decodeFromSync(items: Record<string, unknown>): SyncedCopy | null {
  const m = items[SYNC_META_KEY] as Partial<SyncMeta> | undefined;
  if (!m || m.v !== 1 || !Number.isInteger(m.n) || (m.n as number) < 1 || (m.n as number) > 64) return null;
  let text = '';
  for (let i = 0; i < (m.n as number); i++) {
    const part = items[chunkKey(i)];
    if (typeof part !== 'string') return null;
    text += part;
  }
  if (text.length !== m.len || checksum(text) !== m.sum) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const given = raw as Record<string, unknown>;
  const valid = mergeSettings(given);
  // Rules written on another device are re-checked here; a set that fails keeps this device's rules.
  const keepLocalRules = typeof given.customRules !== 'string' || validateCustomRules(given.customRules).length > 0;
  return { portable: pickPortable(valid), keepLocalRules };
}

export type PushResult = 'off' | 'same' | 'written' | 'too-large';
export type PullResult = 'off' | 'empty' | 'same' | 'applied';

export interface SettingsSyncDeps {
  area: SyncArea;
  loadSettings: () => Promise<Settings>;
  mutate: SettingsMutator['mutate'];
}

/**
 * Mirrors the portable settings to chrome.storage.sync. Local saves push; remote changes pull through
 * the settings mutator. A push skips identical content, so a pull never echoes back into a write.
 */
export class SettingsSync {
  lastError: string | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: SettingsSyncDeps) {}

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  push(s: Settings): Promise<PushResult> {
    return this.serial(async () => {
      if (!s.syncEnabled) return 'off';
      const local = pickPortable(s);
      const items = await this.deps.area.get(null);
      const remote = decodeFromSync(items);
      if (remote && !remote.keepLocalRules && portableFingerprint(remote.portable) === portableFingerprint(local)) {
        this.lastError = null;
        return 'same';
      }
      const next = encodeForSync(local);
      if (!next) {
        this.lastError = SYNC_TOO_LARGE;
        return 'too-large';
      }
      await this.deps.area.set(next);
      const stale = Object.keys(items).filter((k) => k.startsWith(SYNC_CHUNK_PREFIX) && !(k in next));
      if (stale.length > 0) await this.deps.area.remove(stale);
      this.lastError = null;
      return 'written';
    });
  }

  pull(): Promise<PullResult> {
    return this.serial(async () => {
      if (!(await this.deps.loadSettings()).syncEnabled) return 'off';
      const remote = decodeFromSync(await this.deps.area.get(null));
      if (!remote) return 'empty';
      let changed = false;
      await this.deps.mutate((s) => {
        if (!s.syncEnabled) return s;
        const patch: Record<string, unknown> = { ...remote.portable };
        if (remote.keepLocalRules) delete patch.customRules;
        const next = mergeSettings({ ...s, ...patch });
        changed = portableFingerprint(pickPortable(next)) !== portableFingerprint(pickPortable(s));
        return changed ? next : { settings: s, issues: [], ruleErrors: [] };
      });
      return changed ? 'applied' : 'same';
    });
  }

  /** Sync was just turned on here: an existing synced copy wins (joining other devices); otherwise this device seeds it. */
  async onEnabled(): Promise<void> {
    const remote = decodeFromSync(await this.deps.area.get(null));
    if (remote) await this.pull();
    else await this.push(await this.deps.loadSettings());
  }
}

