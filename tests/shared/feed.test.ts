import {
  canonicalFeedBody,
  ENGINE_LINE_BREAK,
  FEED_FORBIDDEN_CHARS,
  feedRuleKind,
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
    expect(isNetworkRule('/banner\\d+/')).toBe(true);
  });
  it('rejects cosmetic and comments', () => {
    expect(isNetworkRule('example.com##.ad')).toBe(false);
    expect(isNetworkRule("example.com#%#//scriptlet('x')")).toBe(false);
    expect(isNetworkRule('example.com$$script')).toBe(false);
    expect(isNetworkRule('! comment')).toBe(false);
  });
});

describe('isNetworkRule options', () => {
  it('ignores separators inside options', () => {
    expect(isNetworkRule('||a.com^$removeparam=/x/')).toBe(true);
    // agtree misreads a regex option containing #%# as a JS rule: rejected (fails closed).
    expect(isNetworkRule('||a.com^$removeparam=/#%#/')).toBe(false);
    expect(isNetworkRule('||a.com^$domain=x.com')).toBe(true);
  });
});

describe('feed admission', () => {
  it('drops disallowed kinds', () => {
    const bad = ['a.com##^script', 'a.com#@#^script', 'a.com$$script', 'a.com$@$script',
      'a.com#$#body{x:y}', 'a.com#@$#body{x:y}', 'a.com#$?#body{x:y}', 'a.com#@$?#body{x:y}',
      '||a.com^$replace=/a/b/', 'a.com##+js(x)', '||a.com^$REPLACE=/a/b/', '||a.com^$jsonprune=x', '||a.com^$hls=x',
      'a.com##div:remove-attr(x)', 'a.com##div:remove-class(x)', 'a.com##div:STYLE(x)', 'a.com##div:style (x)', 'a.com ##^script', 'a.com #$#body{x:y}', 'a.com\t#@$#x{}',
      'a.com#?#div:style(color:red)', 'a.com#?#div:remove()', 'a.com##.ad:remove()', 'a.com\n##.ad'];
    const r = sanitiseRules(bad);
    expect(r.rules).toEqual([]);
    expect(r.dropped).toBe(bad.length);
  });
  it('keeps allowed kinds', () => {
    const ok = ['a.com##.ad', 'a.com#@#.ad', 'a.com#?#div:has(> .ad)', '||a.com^$redirect=noopjs',
      "||a.com^$csp=script-src 'self'"];
    expect(sanitiseRules(ok)).toEqual({ rules: ok, dropped: 0 });
  });
  it('drops lines with CR/LF', () => {
    expect(sanitiseRules(['||a.com^\r\n||b.com^', '||a.com^\n'])).toEqual({ rules: [], dropped: 2 });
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

// C1: tsurlfilter splits rule text on LF, CR and FF (findNextLineBreakIndex), so a feed line with an
// embedded FF would reach the trusted user-rules filter as two rules. Every control or line-separator
// character is rejected outright.
describe('feed admission rejects control and line-separator characters', () => {
  const SNIPPET = 'example.com#$#abort-on-property-read x';
  const smuggled = [
    `example.com##.ad\f${SNIPPET}`,
    "example.com##.ad\fexample.com##script:inject(abort-on-property-read.js, x)",
    'example.com##.ad\fexample.com##^script:has-text(x)',
    'example.com##.ad\f||evil.example^$replace=/a/b/',
    'example.com##.ad\f@@||*^$document,important',
    '||a.example^\fexample.com#%#//scriptlet(\'set-constant\', \'x\', \'1\')',
    'example.com##.ad\f\f' + SNIPPET,
    '\fexample.com##.ad',
    'example.com##.ad\f',
    '\f',
  ];
  const separators: Record<string, string> = {
    NUL: '\0', TAB: '\t', VT: '\v', FF: '\f', ESC: '\x1b', US: '\x1f', DEL: '\x7f',
    NEL: '\u0085', C1: '\u009b', LS: '\u2028', PS: '\u2029',
  };

  it('classifies FF-joined lines as rejected', () => {
    for (const line of smuggled) expect(feedRuleKind(line), JSON.stringify(line)).toBe('rejected');
  });
  it('sanitiseRules drops every FF-joined line', () => {
    expect(sanitiseRules(smuggled)).toEqual({ rules: [], dropped: smuggled.length });
  });
  it('rejects each control / separator character in hiding and network rules, anywhere in the line', () => {
    for (const [name, ch] of Object.entries(separators)) {
      for (const line of [`example.com##.ad${ch}${SNIPPET}`, `${ch}example.com##.ad`, `example.com##.ad${ch}`, `||a.example^${ch}`]) {
        expect(feedRuleKind(line), `${name} in ${JSON.stringify(line)}`).toBe('rejected');
        expect(sanitiseRules([line]).rules, name).toEqual([]);
      }
    }
  });
  it('still admits the plain halves', () => {
    expect(feedRuleKind('example.com##.ad')).toBe('hiding');
    expect(feedRuleKind('||a.example^')).toBe('network');
  });
});

describe('the forbidden set covers every engine line break (C1 regression)', () => {
  it('every BMP character tsurlfilter splits rules on is forbidden and matched by ENGINE_LINE_BREAK', async () => {
    const { findNextLineBreakIndex } = await import('@adguard/tsurlfilter');
    const splitters: number[] = [];
    for (let c = 0; c <= 0xffff; c++) {
      if (findNextLineBreakIndex(`a${String.fromCharCode(c)}b`)[0] === 1) splitters.push(c);
    }
    expect(splitters).toEqual([0x0a, 0x0c, 0x0d]);
    for (const c of splitters) {
      expect(FEED_FORBIDDEN_CHARS.test(String.fromCharCode(c))).toBe(true);
      expect(ENGINE_LINE_BREAK.test(String.fromCharCode(c))).toBe(true);
    }
    expect('a\r\nb'.split(ENGINE_LINE_BREAK)).toEqual(['a', 'b']);
  });
  it('rejects a hiding rule that FilterList converts into CSS injection', () => {
    expect(feedRuleKind('a.com##.x{color:red}')).toBe('rejected');
  });
});
