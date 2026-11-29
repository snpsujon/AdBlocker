import { describe, expect, it } from 'vitest';
import { formatUpdatedAt, normalizeAllowlistInput, syncRules, tabFromHash, toggleFilterId } from '../../src/ui/options/logic';

describe('normalizeAllowlistInput', () => {
  it('accepts a bare domain', () => expect(normalizeAllowlistInput('example.com')).toBe('example.com'));
  it('reduces a URL to its registrable domain', () =>
    expect(normalizeAllowlistInput('https://www.bbc.co.uk/news')).toBe('bbc.co.uk'));
  it('rejects non-web schemes', () => expect(normalizeAllowlistInput('chrome://x')).toBeNull());
  it('rejects empty input', () => expect(normalizeAllowlistInput('')).toBeNull());
  it('trims whitespace', () => expect(normalizeAllowlistInput('  www.example.com ')).toBe('example.com'));
  it('handles host:port', () => expect(normalizeAllowlistInput('localhost:8080')).toBe('localhost'));
});

describe('toggleFilterId', () => {
  it('adds at the end', () => expect(toggleFilterId([2, 3], 18, true)).toEqual([2, 3, 18]));
  it('does not duplicate', () => expect(toggleFilterId([2, 3], 3, true)).toEqual([2, 3]));
  it('removes and keeps order', () => expect(toggleFilterId([2, 3, 18], 3, false)).toEqual([2, 18]));
  it('removing an absent id is a no-op', () => expect(toggleFilterId([2], 9, false)).toEqual([2]));
});

describe('tabFromHash', () => {
  it('parses known tabs', () => expect(tabFromHash('#lists')).toBe('lists'));
  it('falls back to general', () => expect(tabFromHash('#nope')).toBe('general'));
});

describe('syncRules (I2: rules changed elsewhere)', () => {
  const clean = { text: 'a', base: 'a', external: false };
  it('untouched text follows the stored rules', () =>
    expect(syncRules(clean, 'a\nb')).toEqual({ text: 'a\nb', base: 'a\nb', external: false }));
  it('edited text is kept and flagged when the store changes', () =>
    expect(syncRules({ text: 'a\nmine', base: 'a', external: false }, 'a\npicked')).toEqual({ text: 'a\nmine', base: 'a', external: true }));
  it('own save (stored equals text) clears the flag and rebases', () =>
    expect(syncRules({ text: 'x', base: 'a', external: true }, 'x')).toEqual({ text: 'x', base: 'x', external: false }));
  it('unrelated settings change (same stored rules) keeps edits unflagged', () => {
    const cur = { text: 'a\nmine', base: 'a', external: false };
    expect(syncRules(cur, 'a')).toBe(cur);
  });
});

describe('formatUpdatedAt', () => {
  const now = 10_000_000_000;
  const ago = (ms: number) => formatUpdatedAt(now - ms, now);
  it('null', () => expect(formatUpdatedAt(null, now)).toBe('Not yet updated'));
  it('just now', () => expect(ago(30_000)).toBe('Updated just now'));
  it('minutes', () => {
    expect(ago(60_000)).toBe('Updated 1 minute ago');
    expect(ago(5 * 60_000)).toBe('Updated 5 minutes ago');
  });
  it('hours', () => {
    expect(ago(3600_000)).toBe('Updated 1 hour ago');
    expect(ago(3 * 3600_000)).toBe('Updated 3 hours ago');
  });
  it('days', () => expect(ago(2 * 86400_000)).toBe('Updated 2 days ago'));
  it('future timestamps read as just now', () => expect(ago(-5000)).toBe('Updated just now'));
});
