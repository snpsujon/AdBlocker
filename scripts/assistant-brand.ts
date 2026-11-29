/**
 * Build-time rebranding of the bundled element picker (@adguard/assistant).
 *
 * The assistant ships its UI strings (about 37 locales) as `JSON.parse('...')` modules inside
 * dist/assistant.js and mentions "AdGuard" in many of them ("Click an element you want to block.
 * AdGuard will create a user rule for it"). Our UI must not show other blockers' names, so the
 * build rewrites the bundle through an esbuild onLoad hook. The GPL copyright header is left as is.
 */

/** Matches `JSON.parse('<single-quoted JS string>')`, the shape of every locale module. */
const LOCALE_MODULE = /JSON\.parse\('((?:[^'\\]|\\.)*)'\)/g;
const ADTIDY_URL = /https:\/\/link\.adtidy\.org\/[^'"`\s]*/g;
/** The iframe controller's main ("detailed") menu: site report / WOT links. Only reachable from the
 * floating assistant button, which our picker flow never shows; neutralised so it can't open. */
const DETAILED_MENU = /(var showDetailedMenu = function showDetailedMenu\(\) \{)(\s+var controller = new DetailedMenuController\()/;

export function rebrandAssistant(source: string, name: string): string {
  // The name lands inside JSON inside a single-quoted JS string: escape for both.
  const escaped = JSON.stringify(name).slice(1, -1).replace(/[\\']/g, '\\$&');
  let localeModules = 0;
  let out = source.replace(LOCALE_MODULE, (_whole, body: string) => {
    localeModules++;
    return `JSON.parse('${body.replaceAll('AdGuard', () => escaped)}')`;
  });
  if (localeModules === 0) throw new Error('rebrandAssistant: no locale modules found (assistant bundle layout changed?)');
  out = out.replace(ADTIDY_URL, 'about:blank');
  if (!DETAILED_MENU.test(out)) throw new Error('rebrandAssistant: detailed menu not found (assistant bundle layout changed?)');
  out = out.replace(DETAILED_MENU, '$1 _removeIframe(); return;$2');
  return out;
}

/**
 * Allowed mentions in the built picker bundle: copyright/licence headers and code comments,
 * none of which is rendered.
 */
const ALLOWED_CONTEXT = [
  /Copyright \(c\) \d{4} AdGuard/,
  /AdGuard Assistant - v\d/,
  /default AdGuard policy/,
];

/** Returns user-visible-looking AdGuard leaks in a built bundle (empty when clean). */
export function findBrandLeaks(bundle: string): string[] {
  const leaks: string[] = [];
  if (bundle.includes('AdGuard will create')) leaks.push('"AdGuard will create"');
  if (bundle.includes('adtidy.org')) leaks.push('adtidy.org link');
  for (const m of bundle.matchAll(/AdGuard/g)) {
    const at = m.index ?? 0;
    const around = bundle.slice(Math.max(0, at - 40), at + 40);
    if (!ALLOWED_CONTEXT.some((re) => re.test(around))) leaks.push(around.replace(/\s+/g, ' '));
  }
  return leaks;
}
