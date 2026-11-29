import { describe, expect, it } from 'vitest';
import { normalizeAllowlistInput, tabFromHash, toggleFilterId } from '../../src/ui/options/logic';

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
