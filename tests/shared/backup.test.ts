import { BACKUP_MAX_BYTES, backupFileName, makeBackup, parseBackup, pickPortable, portableFingerprint } from '../../src/shared/backup';
import { DEFAULT_SETTINGS, mergeSettings } from '../../src/shared/settings';

const mine = mergeSettings({
  ...DEFAULT_SETTINGS,
  protectionEnabled: false,
  syncEnabled: true,
  allowlist: ['news.com'],
  customRules: 'example.com##.ad',
  theme: 'dark',
  siteLevels: { 'shop.com': 'relaxed' },
});

test('a backup round-trips the portable settings and leaves device switches out', () => {
  const text = makeBackup(mine, new Date('2026-12-01T10:00:00Z'));
  const file = JSON.parse(text);
  expect(file).toMatchObject({ app: 'clearweb', schema: 1, exportedAt: '2026-12-01T10:00:00.000Z' });
  expect(file.settings).not.toHaveProperty('protectionEnabled');
  expect(file.settings).not.toHaveProperty('syncEnabled');
  const parsed = parseBackup(text);
  expect(parsed).toEqual({ ok: true, patch: pickPortable(mine) });
});

test('only keys present in the file are returned, each validated', () => {
  const parsed = parseBackup(JSON.stringify({ app: 'clearweb', schema: 1, settings: { theme: 'neon', allowlist: ['a.com', 3], protectionEnabled: false } }));
  expect(parsed).toEqual({ ok: true, patch: { theme: 'system', allowlist: ['a.com'] } });
});

test.each([
  ['not json', "isn't a settings backup"],
  [JSON.stringify({ app: 'other', schema: 1, settings: {} }), "isn't a Clearweb"],
  [JSON.stringify({ app: 'clearweb', schema: 2, settings: {} }), 'newer version'],
  [JSON.stringify({ app: 'clearweb', schema: 1, settings: [] }), 'no settings'],
  ['null', "isn't a Clearweb"],
])('rejects %s', (text, msg) => {
  const r = parseBackup(text);
  expect(r.ok).toBe(false);
  expect(!r.ok && r.error).toContain(msg);
});

test('refuses oversized files before parsing', () => {
  const r = parseBackup('x'.repeat(BACKUP_MAX_BYTES + 1));
  expect(r.ok === false && r.error).toContain('too large');
});

test('fingerprint ignores site-level key order and sees real changes', () => {
  const a = pickPortable(mergeSettings({ siteLevels: { 'a.com': 'strict', 'b.com': 'relaxed' } }));
  const b = pickPortable(mergeSettings({ siteLevels: { 'b.com': 'relaxed', 'a.com': 'strict' } }));
  expect(portableFingerprint(a)).toBe(portableFingerprint(b));
  expect(portableFingerprint(a)).not.toBe(portableFingerprint({ ...a, theme: 'dark' }));
});

test('file name carries the date', () => {
  expect(backupFileName(new Date('2026-12-01T23:00:00Z'))).toBe('clearweb-backup-2026-12-01.json');
});
