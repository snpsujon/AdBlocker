import { pickPortable } from '../../src/shared/backup';
import { mergeSettings, type Settings } from '../../src/shared/settings';
import { createSettingsMutator } from '../../src/background/mutator';
import {
  SYNC_CHUNK_PREFIX,
  SYNC_ITEM_BUDGET,
  SYNC_META_KEY,
  SYNC_TOO_LARGE,
  SettingsSync,
  decodeFromSync,
  encodeForSync,
  type SyncArea,
} from '../../src/background/sync';

const bytes = (k: string, v: unknown) => new TextEncoder().encode(k + JSON.stringify(v)).length;

function memoryArea(): SyncArea & { data: Record<string, unknown>; writes: number } {
  const a = {
    data: {} as Record<string, unknown>,
    writes: 0,
    get: async () => structuredClone(a.data),
    set: async (items: Record<string, unknown>) => {
      a.writes++;
      Object.assign(a.data, structuredClone(items));
    },
    remove: async (keys: string[]) => {
      for (const k of keys) delete a.data[k];
    },
  };
  return a;
}

function device(area: SyncArea, initial: Partial<Settings>) {
  let stored = mergeSettings(initial);
  const mutator = createSettingsMutator({
    loadSettings: async () => stored,
    saveSettings: async (s) => { stored = s; },
    apply: async () => [],
  });
  const sync = new SettingsSync({ area, loadSettings: async () => stored, mutate: mutator.mutate });
  return { sync, get: () => stored, mutator };
}

test('encode/decode round-trips, every item under the per-item quota (non-ASCII, quotes, long rules)', () => {
  const rules = Array.from({ length: 900 }, (_, i) => `例え${i}.com##div[title="広告 \\"${i}\\""]`).join('\n');
  const p = pickPortable(mergeSettings({ customRules: rules, allowlist: ['a.com'] }));
  const items = encodeForSync(p)!;
  for (const [k, v] of Object.entries(items)) expect(bytes(k, v)).toBeLessThanOrEqual(SYNC_ITEM_BUDGET);
  expect(Object.keys(items).filter((k) => k.startsWith(SYNC_CHUNK_PREFIX) && k !== SYNC_META_KEY).length).toBeGreaterThan(1);
  expect(decodeFromSync(items)).toEqual({ portable: p, keepLocalRules: false });
});

test('too much to sync -> null', () => {
  const p = pickPortable(mergeSettings({ customRules: 'a.com##.x\n'.repeat(12_000) }));
  expect(encodeForSync(p)).toBeNull();
});

test('a mix of chunks from two devices (checksum mismatch), missing chunks or junk decode to null', () => {
  const a = encodeForSync(pickPortable(mergeSettings({ customRules: 'a.com##.x\n'.repeat(1500) })))!;
  const b = encodeForSync(pickPortable(mergeSettings({ customRules: 'b.com##.y\n'.repeat(1500) })))!;
  expect(decodeFromSync({ ...a, [`${SYNC_CHUNK_PREFIX}1`]: b[`${SYNC_CHUNK_PREFIX}1`] })).toBeNull();
  const missing = { ...a };
  delete missing[`${SYNC_CHUNK_PREFIX}0`];
  expect(decodeFromSync(missing)).toBeNull();
  expect(decodeFromSync({})).toBeNull();
  expect(decodeFromSync({ [SYNC_META_KEY]: { v: 1, n: 1000 } })).toBeNull();
});

test('synced custom rules that fail this device\'s check are flagged, other settings still apply', () => {
  const items = encodeForSync({ ...pickPortable(mergeSettings({ theme: 'dark' })), customRules: 'example.com#%#alert(1)' })!;
  const d = decodeFromSync(items)!;
  expect(d.keepLocalRules).toBe(true);
  expect(d.portable.theme).toBe('dark');
});

test('push is off when sync is off, writes once, then skips identical content', async () => {
  const area = memoryArea();
  const dev = device(area, { syncEnabled: false, theme: 'dark' });
  expect(await dev.sync.push(dev.get())).toBe('off');
  expect(area.writes).toBe(0);
  const on = { ...dev.get(), syncEnabled: true };
  expect(await dev.sync.push(on)).toBe('written');
  expect(await dev.sync.push(on)).toBe('same');
  expect(area.writes).toBe(1);
});

test('a shorter push removes leftover chunks', async () => {
  const area = memoryArea();
  const dev = device(area, { syncEnabled: true, customRules: 'a.com##.x\n'.repeat(1500) });
  await dev.sync.push(dev.get());
  const many = Object.keys(area.data).length;
  await dev.sync.push({ ...dev.get(), customRules: '' });
  expect(Object.keys(area.data).length).toBeLessThan(many);
  expect(decodeFromSync(area.data)!.portable.customRules).toBe('');
});

test('too large: push reports it and keeps the error until a good push', async () => {
  const area = memoryArea();
  const dev = device(area, { syncEnabled: true });
  expect(await dev.sync.push({ ...dev.get(), customRules: 'a.com##.x\n'.repeat(12_000) })).toBe('too-large');
  expect(dev.sync.lastError).toBe(SYNC_TOO_LARGE);
  expect(await dev.sync.push(dev.get())).toBe('written');
  expect(dev.sync.lastError).toBeNull();
});

test('pull applies another device\'s settings but keeps device switches, and a following push does not echo', async () => {
  const area = memoryArea();
  const a = device(area, { syncEnabled: true, theme: 'dark', allowlist: ['news.com'] });
  await a.sync.push(a.get());
  const b = device(area, { syncEnabled: true, protectionEnabled: false });
  expect(await b.sync.pull()).toBe('applied');
  expect(b.get()).toMatchObject({ theme: 'dark', allowlist: ['news.com'], protectionEnabled: false, syncEnabled: true });
  const writes = area.writes;
  expect(await b.sync.push(b.get())).toBe('same');
  expect(await b.sync.pull()).toBe('same');
  expect(area.writes).toBe(writes);
});

test('pull does nothing when sync is off here', async () => {
  const area = memoryArea();
  const a = device(area, { syncEnabled: true, theme: 'dark' });
  await a.sync.push(a.get());
  const b = device(area, { syncEnabled: false });
  expect(await b.sync.pull()).toBe('off');
  expect(b.get().theme).toBe('system');
});

test('turning sync on: an existing synced copy wins; with none, this device seeds it', async () => {
  const area = memoryArea();
  const first = device(area, { syncEnabled: true, theme: 'light' });
  await first.sync.onEnabled();
  expect(decodeFromSync(area.data)!.portable.theme).toBe('light');
  const second = device(area, { syncEnabled: true, theme: 'dark' });
  await second.sync.onEnabled();
  expect(second.get().theme).toBe('light');
});
