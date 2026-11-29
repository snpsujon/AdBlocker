import {
  canonicalFeedBody,
  isJsRule,
  isNetworkRule,
  isScriptletRule,
  sanitiseRules,
  sha256Hex,
} from '../../src/shared/feed';

describe('isNetworkRule', () => {
  it('accepts network rules', () => {
    expect(isNetworkRule('||ads.example^')).toBe(true);
    expect(isNetworkRule('@@||ok.example^$document')).toBe(true);
    expect(isNetworkRule('/banner\d+/')).toBe(true);
  });
  it('rejects cosmetic and comments', () => {
    expect(isNetworkRule('example.com##.ad')).toBe(false);
    expect(isNetworkRule("example.com#%#//scriptlet('x')")).toBe(false);
    expect(isNetworkRule('example.com$$script')).toBe(false);
    expect(isNetworkRule('! comment')).toBe(false);
  });
});

describe('isJsRule', () => {
  it('detects raw JS only', () => {
    expect(isJsRule('a.com#%#alert(1)')).toBe(true);
    expect(isJsRule("a.com#%#//scriptlet('abort-on-property-read','x')")).toBe(false);
    expect(isJsRule('a.com#@%#x()')).toBe(true);
  });
});

describe('isScriptletRule', () => {
  it('detects scriptlet forms', () => {
    expect(isScriptletRule("a.com#%#//scriptlet('set-constant','a','1')")).toBe(true);
    expect(isScriptletRule('a.com##+js(set-constant, a, 1)')).toBe(true);
    expect(isScriptletRule('a.com##.ad')).toBe(false);
  });
});

describe('sanitiseRules', () => {
  it('filters and dedupes', () => {
    expect(
      sanitiseRules([
        '',
        '! c',
        '||a.com^',
        '||a.com^',
        'b.com#%#alert(1)',
        "c.com#%#//scriptlet('set-constant','x','1')",
        '##',
        'd.com##.ad',
      ]),
    ).toEqual({ rules: ['||a.com^', 'd.com##.ad'], dropped: 4 });
  });
});

describe('canonicalFeedBody', () => {
  it('is independent of list key order', () => {
    const base = { schema: 1 as const, version: '1.0.0', generatedAt: 't', hotfixes: ['x'] };
    const a = canonicalFeedBody({ ...base, lists: { '18': ['a'], '2': ['b'] } });
    const b = canonicalFeedBody({ ...base, lists: { '2': ['b'], '18': ['a'] } });
    expect(a).toBe(b);
  });
});

describe('sha256Hex', () => {
  it('hashes abc', async () => {
    expect(await sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});
