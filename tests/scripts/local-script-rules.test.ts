import { extractScriptRules, isBundleable, renderLocalScriptRules, wrapScript } from '../../scripts/local-script-rules';

test('extracts JS rule script text the way the engine keys it; skips scriptlets, exceptions, comments', () => {
  const list = [
    '! comment #%#window.c = 1;',
    'example.com#%#window.a = 1;',
    'other.com,example.org#%#window.a = 1;', // same script text, kept once
    'example.com#%#//scriptlet("abort-on-property-read", "x")',
    'example.com#@%#window.a = 1;',
    'example.com##.banner',
    '||ads.example^',
    'www.youtube.com#%#(function(){window.yt = 2})();',
  ].join('\n');
  expect(extractScriptRules(list)).toEqual(['window.a = 1;', '(function(){window.yt = 2})();']);
});

test('wrapScript makes a self-contained run-once function that swallows script errors', () => {
  const src = wrapScript('window.__count = (window.__count || 0) + 1; throw new Error("x");');
  const win: Record<string, unknown> = {};
  const fn = new Function('window', `return (${src});`)(win) as () => void;
  fn();
  fn();
  expect(win.__count).toBe(1);
});

test('isBundleable rejects scripts that are not valid in the strict ES module', () => {
  expect(isBundleable('window.a = 1;')).toBe(true);
  expect(isBundleable('with (document) { title = "x"; }')).toBe(false);
  expect(isBundleable('window.a = (;')).toBe(false);
});

test('renderLocalScriptRules maps rule text to a function and reports skipped scripts', async () => {
  const { source, included, skipped } = renderLocalScriptRules(['window.b = 2;', 'window.a = 1;', 'window.a = 1;', 'with (x) {}']);
  expect(included).toBe(2);
  expect(skipped).toEqual(['with (x) {}']);
  const mod = (await import(`data:text/javascript,${encodeURIComponent(source)}`)) as {
    localScriptRules: Record<string, () => void>;
  };
  expect(Object.keys(mod.localScriptRules)).toEqual(['window.a = 1;', 'window.b = 2;']);
  expect(typeof mod.localScriptRules['window.a = 1;']).toBe('function');
  expect(mod.localScriptRules['window.a = 1;'].toString()).toContain('window.a = 1;');
});
