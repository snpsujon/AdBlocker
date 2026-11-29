import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { findBrandLeaks, rebrandAssistant } from '../../scripts/assistant-brand';

const SAMPLE = [
  '/*! AdGuard Assistant - v4.4.17\n * Copyright (c) 2026 AdGuard. Licensed GPL-3.0 */',
  `module.exports = JSON.parse('{"assistant_select_element_ext":{"message":"Click an element you want to block. AdGuard will create a user rule for it"},"x":{"message":"Assistent d\\'AdGuard"}}');`,
  "var WOT_URL = 'https://link.adtidy.org/forward.html?action=wot&from=main_menu&app=assistant';",
  '  var showDetailedMenu = function showDetailedMenu() {\n    var controller = new DetailedMenuController(x);',
].join('\n');

test('rebrandAssistant replaces AdGuard in locale strings, blanks adtidy links, disables the main menu', () => {
  const out = rebrandAssistant(SAMPLE, 'AdBlocker');
  expect(out).toContain('Click an element you want to block. AdBlocker will create a user rule for it');
  expect(out).toContain("Assistent d\\'AdBlocker");
  expect(out).not.toContain('adtidy.org');
  expect(out).toContain("var WOT_URL = 'about:blank';");
  expect(out).toMatch(/function showDetailedMenu\(\) \{ _removeIframe\(\); return;\s+var controller/);
  // The licence header is preserved.
  expect(out).toContain('Copyright (c) 2026 AdGuard. Licensed GPL-3.0');
  expect(findBrandLeaks(out)).toEqual([]);
});

test('rebrandAssistant escapes the name for JSON inside a single-quoted string', () => {
  const out = rebrandAssistant(SAMPLE, `O'Neil "Blocker"`);
  const literal = /JSON\.parse\('((?:[^'\\]|\\.)*)'\)/.exec(out)![1];
  const json = JSON.parse(new Function(`return '${literal}'`)() as string);
  expect(json.assistant_select_element_ext.message).toContain(`O'Neil "Blocker" will create`);
});

test('rebrandAssistant throws when the bundle layout changes', () => {
  expect(() => rebrandAssistant('nothing here', 'AdBlocker')).toThrow(/locale modules/);
});

test('findBrandLeaks flags user-visible AdGuard strings and adtidy links', () => {
  expect(findBrandLeaks('"AdGuard will create a rule"')).not.toEqual([]);
  expect(findBrandLeaks('x="https://link.adtidy.org/a"')).not.toEqual([]);
  expect(findBrandLeaks('{"name":"AdGuard Asistent"}')).toHaveLength(1);
  expect(findBrandLeaks('/* Copyright (c) 2026 AdGuard. Licensed GPL-3.0 */')).toEqual([]);
});

test('the real assistant bundle is fully rebranded', () => {
  const src = readFileSync(assistantPath(), 'utf8');
  const out = rebrandAssistant(src, 'AdBlocker');
  expect(out).toContain('AdBlocker will create a user rule for it');
  expect(findBrandLeaks(out)).toEqual([]);
});

// @adguard/assistant is a dependency of the engine, not ours: resolve it from the engine's real directory.
function assistantPath(): string {
  const engineDir = realpathSync('node_modules/@adguard/tswebextension');
  return createRequire(path.join(engineDir, 'package.json')).resolve('@adguard/assistant');
}
