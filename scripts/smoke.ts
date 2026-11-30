/**
 * Dev-only walking-skeleton smoke test (`pnpm smoke`). Not used by unit tests.
 *
 * Loads dist-smoke/ into Playwright's bundled Chromium (branded Chrome 137+ ignores --load-extension)
 * and checks end to end:
 *  - the service worker starts and the engine reports no static-ruleset / limit issues with
 *    DEFAULT_SETTINGS (per-rule conversion errors are printed as warnings),
 *  - a request blocked by AdGuard Base fails with net::ERR_BLOCKED_BY_CLIENT,
 *  - a generic cosmetic rule hides an element (worker CSS injection + content-script messaging),
 *  - after the worker is stopped (CDP ServiceWorker.stopAllWorkers) it boots again, re-applies
 *    the engine, and blocking + cosmetics still work (Review Focus 1),
 *  - the element picker panel names the extension (not AdGuard),
 *  - a bundled JS (`#%#`) rule from the Ads list runs on its (locally mapped) site,
 *  - next to a generated extension holding most of Chrome's shared static-rule pool, lists are
 *    trimmed in priority order and the trim is reported (separate profile),
 *  - rule updates end to end: a real feed (built with buildFeedFile) is served by the local server and
 *    fetched by the dev build; list diffs and hotfixes hide, its network rule blocks, a bad checksum keeps
 *    the previous rules and surfaces an issue, JS/scriptlet rules never run, and turning updates off
 *    removes them.
 *
 * `pnpm smoke` first builds a development build pointing at that local feed into dist-smoke/ (never dist/).
 *
 * The test page is served locally but under a mapped *.test hostname: AdGuard Base disables
 * generic cosmetics on localhost/127.0.0.1 (`@@://127.0.0.1$generichide`).
 * Set SMOKE_VERBOSE=1 to echo all service-worker console output.
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { chromium, type BrowserContext, type CDPSession, type Worker } from 'playwright';
import { EXTENSION_NAME } from '../src/shared/brand';
import { canonicalFeedBody, sha256Hex, type FeedFile } from '../src/shared/feed';
import { buildFeedFile } from './build-feed';

const SMOKE_OUT = 'dist-smoke';
const DIST = path.resolve(SMOKE_OUT);
const HOST = 'smoke.adblocker.test';
const BLOCKED_URL = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js'; // `||pagead2.googlesyndication.com^`
const HIDDEN_CLASS = 'ad-banner-300'; // AdGuard Base: `##.ad-banner-300`
const FATAL_KINDS = new Set(['staticFilters', 'limit']);

const FEED_HOST = 'smoke-feed.test';
const FEED_BLOCK_URL = 'https://feed-block.test/x.js';
const FEED_LIST_RULES = [`${FEED_HOST}##.smoke-feed-box`, '||feed-block.test^'].join('\n');
const HOTFIX_RULES = `${FEED_HOST}##.smoke-hotfix-box`;
// Per-site strength probe: a page with a list-hidden element, a first-party and a third-party script.
const LEVELS_HOST = 'smoke-levels.test';
const THIRD_PARTY_HOST = 'levels-3p.test';
// Cookie-consent probe: a banner built like a real consent tool (Acceptrics) that autoconsent has a rule for.
const CONSENT_HOST = 'smoke-consent.test';
const CONSENT_HTML = `<!doctype html><html lang="en"><head><title>consent</title></head><body><main><h1>News</h1><p>Article text.</p></main>
<div id="acceptricsCookieBanner" style="position:fixed;left:0;right:0;bottom:0;padding:24px;background:#fff;border-top:1px solid #000;z-index:2147483647">
<p>We use cookies to personalise content and ads and to analyse our traffic.</p>
<button id="acceptricsAcceptAllBtn" type="button" onclick="window.__choice='accept';document.getElementById('acceptricsCookieBanner').remove()">Accept all</button>
<button id="acceptricsRejectAllBtn" type="button" onclick="window.__choice='reject';document.getElementById('acceptricsCookieBanner').remove()">Reject all</button>
</div></body></html>`;

type Issue = { kind: string; message: string };

const results: { name: string; ok: boolean; detail: string }[] = [];
const check = (name: string, ok: boolean, detail = ''): void => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const PAGE_HTML = `<!doctype html><html><head><title>smoke</title></head><body>
<div id="ad" class="${HIDDEN_CLASS}">ad</div><div id="content">content</div>
<script src="${BLOCKED_URL}"></script><script src="/ok.js"></script></body></html>`;

const FEED_HTML = `<!doctype html><html><head><title>feed</title></head><body>
<div id="smoke-feed-box" class="smoke-feed-box">ad</div><div id="smoke-hotfix-box" class="smoke-hotfix-box">ad</div><div id="smoke-ff-box" class="smoke-ff-box">ad</div><div id="content">content</div></body></html>`;

/** What the local feed endpoint serves next (set by the feed probe). */
let feedResponse: { status: number; body: string } = { status: 404, body: '' };
let smokeVersion = '';

function startServer(): Promise<Server> {
  const server = createServer((req, res) => {
    if (req.url === `/feed/v1/${smokeVersion}.json`) {
      res.writeHead(feedResponse.status, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }).end(feedResponse.body);
      return;
    }
    if (req.url === '/ok.js') res.writeHead(200, { 'content-type': 'text/javascript' }).end('window.__ok = true;');
    else if (req.url === '/tp.js') res.writeHead(200, { 'content-type': 'text/javascript' }).end('window.__tp = true;');
    else if ((req.headers.host ?? '').startsWith(CONSENT_HOST)) res.writeHead(200, { 'content-type': 'text/html' }).end(CONSENT_HTML);
    else if ((req.headers.host ?? '').startsWith(LEVELS_HOST)) {
      const port = (req.headers.host ?? '').split(':')[1];
      res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><html><head><title>levels</title></head><body>
<div id="ad" class="${HIDDEN_CLASS}">ad</div><div id="content">content</div>
<script src="/ok.js"></script><script src="http://${THIRD_PARTY_HOST}:${port}/tp.js"></script></body></html>`);
    }
    else if ((req.headers.host ?? '').startsWith(FEED_HOST)) res.writeHead(200, { 'content-type': 'text/html' }).end(FEED_HTML);
    else res.writeHead(200, { 'content-type': 'text/html' }).end(PAGE_HTML);
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

const withTimeout = <T>(p: Promise<T>, ms: number, what: string): Promise<T> =>
  Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`timeout: ${what}`)), ms))]);

const watched = new WeakSet<Worker>();
function watchWorker(w: Worker, errors: string[]): void {
  if (watched.has(w)) return;
  watched.add(w);
  w.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
    if (process.env.SMOKE_VERBOSE) console.log(`[worker:${m.type()}] ${m.text().slice(0, 300)}`);
  });
}

// Worker evaluations are strings: tsx's keepNames helpers do not exist inside the worker.
const readIssues = (w: Worker): Promise<Issue[]> =>
  w.evaluate('self.__engineReady.then(() => self.__lastIssues)') as Promise<Issue[]>;

function reportIssues(label: string, issues: Issue[]): void {
  const fatal = issues.filter((i) => FATAL_KINDS.has(i.kind));
  for (const i of issues.filter((x) => !FATAL_KINDS.has(x.kind))) console.log(`WARN  [${label}] ${i.kind}: ${i.message}`);
  check(`[${label}] no static-ruleset or limit issues`, fatal.length === 0, JSON.stringify(fatal));
}

async function probePage(
  context: BrowserContext,
  origin: string,
  label: string,
  opts: { knownCosmeticGap?: boolean } = {},
): Promise<void> {
  const page = await context.newPage();
  const failures = new Map<string, string>();
  page.on('requestfailed', (r) => failures.set(r.url(), r.failure()?.errorText ?? '?'));
  await page.goto(`${origin}/?run=${encodeURIComponent(label)}`, { waitUntil: 'load' });
  let display = '';
  for (let i = 0; i < 40; i++) {
    display = await page.$eval('#ad', (el) => getComputedStyle(el).display);
    if (display === 'none') break;
    await page.waitForTimeout(250);
  }
  const blocked = failures.get(BLOCKED_URL);
  check(`[${label}] ad script blocked`, blocked === 'net::ERR_BLOCKED_BY_CLIENT', `failure=${blocked ?? 'none (not blocked)'}`);
  check(`[${label}] unrelated script allowed`, (await page.evaluate('window.__ok')) === true);
  if (opts.knownCosmeticGap && display !== 'none') {
    console.log(`KNOWN [${label}] generic cosmetic CSS not applied to the page whose navigation woke the worker (display=${display}); KNOWN_GAP in scripts/smoke.ts`);
  } else {
    check(`[${label}] cosmetic rule hides .${HIDDEN_CLASS}`, display === 'none', `display=${display}`);
  }
  check(`[${label}] normal content visible`, (await page.$eval('#content', (el) => getComputedStyle(el).display)) !== 'none');
  await page.close();
}

/** Resolves when the extension worker reaches `status` (CDP ServiceWorker domain). */
function waitForRunningStatus(cdp: CDPSession, scriptUrl: string, status: string): Promise<void> {
  return new Promise((resolve) => {
    const onUpdate = (e: { versions: { scriptURL: string; runningStatus: string }[] }): void => {
      if (e.versions.some((v) => v.scriptURL === scriptUrl && v.runningStatus === status)) {
        cdp.off('ServiceWorker.workerVersionUpdated', onUpdate);
        resolve();
      }
    };
    cdp.on('ServiceWorker.workerVersionUpdated', onUpdate);
  });
}

/** Popup page in a tab: header, no console errors, light/dark screenshots in smoke-output/. */
async function probePopup(context: BrowserContext, extensionId: string): Promise<void> {
  // Opened as a tab, the popup is itself the active tab, so it always renders the "Not available
  // on this page" state; Playwright cannot make a real toolbar popup see another tab as active.
  const OUT = path.resolve('smoke-output');
  await mkdir(OUT, { recursive: true });
  const errors: string[] = [];
  const popup = await context.newPage();
  popup.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  popup.on('pageerror', (e) => errors.push(e.message));
  await popup.setViewportSize({ width: 320, height: 380 });
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await popup.waitForSelector('.stats', { timeout: 10_000 });
  const name = (await popup.textContent('h1'))?.trim();
  check('popup header shows extension name', !!name, `h1=${name}`);
  for (const scheme of ['light', 'dark'] as const) {
    await popup.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await popup.screenshot({ path: path.join(OUT, `popup-${scheme}.png`), fullPage: true });
  }
  // Dev-only fixed states (popup.tsx `?preview=`), for reviewing every site-toggle look.
  for (const state of ['blocking', 'paused', 'off', 'unavailable', 'warning']) {
    await popup.goto(`chrome-extension://${extensionId}/popup.html?preview=${state}`);
    await popup.waitForSelector('.stats', { timeout: 10_000 });
    for (const scheme of ['light', 'dark'] as const) {
      await popup.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await popup.screenshot({ path: path.join(OUT, `popup-${state}-${scheme}.png`), fullPage: true });
    }
  }
  check('popup no console errors', errors.length === 0, errors.join(' | ').slice(0, 500));
  await popup.close();
}

/** Options page: each tab renders without console errors; a saved custom rule really blocks. */
async function probeOptions(context: BrowserContext, extensionId: string, origin: string): Promise<void> {
  const OUT = path.resolve('smoke-output');
  await mkdir(OUT, { recursive: true });
  const errors: string[] = [];
  const page = await context.newPage();
  // Engine-issue lines ('[engine] ...') are reported via the worker checks; ignore them here.
  page.on('console', (m) => m.type() === 'error' && !m.text().startsWith('[engine] ') && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 900, height: 700 });
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  const base = `chrome-extension://${extensionId}/options.html`;
  await page.goto(`${base}#general`);
  await page.waitForSelector('[role="tabpanel"]:not([hidden]) h2', { timeout: 10_000 });
  for (const tab of ['general', 'lists', 'distractions', 'allowlist', 'rules', 'about']) {
    await page.evaluate(`location.hash = '${tab}'`);
    await page.waitForSelector(`#panel-${tab}:not([hidden]) h2`, { timeout: 5_000 });
    await page.screenshot({ path: path.join(OUT, `options-${tab}-light.png`) });
    if (tab === 'general') {
      await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
      await page.screenshot({ path: path.join(OUT, 'options-general-dark.png') });
      await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
    }
  }
  await page.evaluate("location.hash = 'lists'");
  await page.setViewportSize({ width: 390, height: 760 });
  await page.screenshot({ path: path.join(OUT, 'options-lists-narrow-light.png') });
  await page.setViewportSize({ width: 900, height: 700 });
  check('options: all six tabs render', true);

  // Functional: save `||example.com^` and see a subresource request to example.com get blocked.
  await page.evaluate("location.hash = 'rules'");
  await page.fill('#rules', '||example.com^');
  await page.click('button:has-text("Save")');
  await page.waitForFunction(() => document.querySelector('[role="status"]')?.textContent === 'Saved', undefined, { timeout: 15_000 });
  const probe = await context.newPage();
  let blockedErr = 'none';
  for (let i = 0; i < 10 && blockedErr !== 'net::ERR_BLOCKED_BY_CLIENT'; i++) {
    const failures: string[] = [];
    probe.on('requestfailed', (r) => r.url().startsWith('https://example.com') && failures.push(r.failure()?.errorText ?? '?'));
    await probe.goto(`${origin}/?custom=${i}`, { waitUntil: 'load' });
    await probe.evaluate("fetch('https://example.com/', { mode: 'no-cors' }).catch(() => undefined)");
    await probe.waitForTimeout(1500);
    probe.removeAllListeners('requestfailed');
    blockedErr = failures[0] ?? 'none';
  }
  check('options: saved custom rule blocks example.com', blockedErr === 'net::ERR_BLOCKED_BY_CLIENT', blockedErr);
  await probe.close();

  // Leave state clean.
  await page.fill('#rules', '');
  await page.click('button:has-text("Save")');
  await page.waitForFunction(() => document.querySelector('[role="status"]')?.textContent === 'Saved', undefined, { timeout: 15_000 });
  check('options: custom rules cleared again', (await page.inputValue('#rules')) === '');

  // I2: changes made elsewhere (popup pause, picker rule) show up in the open options page.
  const other = await context.newPage();
  await other.goto(`chrome-extension://${extensionId}/popup.html`);
  const sendFromOther = (msg: object) => other.evaluate(`chrome.runtime.sendMessage(${JSON.stringify(msg)})`);
  await sendFromOther({ ns: 'app', type: 'updateSettings', patch: { customRules: '||sync.example^' } });
  await sendFromOther({ ns: 'app', type: 'setSiteEnabled', domain: 'paused.example', enabled: false });
  const synced = await page
    .waitForFunction(
      () => (document.querySelector('#rules') as HTMLTextAreaElement | null)?.value === '||sync.example^'
        && !!document.querySelector('[aria-label="Remove paused.example"]'),
      undefined,
      { timeout: 10_000 },
    )
    .then(() => true, () => false);
  check('options: follows rule and allowlist changes made elsewhere', synced);
  await sendFromOther({ ns: 'app', type: 'setSiteEnabled', domain: 'paused.example', enabled: true });
  await sendFromOther({ ns: 'app', type: 'updateSettings', patch: { customRules: '' } });
  await other.close();
  check('options no console errors', errors.length === 0, errors.join(' | ').slice(0, 500));
  await page.close();
}

/** Element picker: openPicker (from an extension page) makes the engine assistant appear in the target tab. */
async function probePicker(context: BrowserContext, extensionId: string, origin: string): Promise<void> {
  const target = await context.newPage();
  await target.goto(`${origin}/?picker=1`, { waitUntil: 'load' });
  const ext = await context.newPage();
  await ext.goto(`chrome-extension://${extensionId}/options.html#general`);
  const url = `${origin}/?picker=1`;
  const res = await ext.evaluate(
    `chrome.tabs.query({ url: ${JSON.stringify(url)} }).then((tabs) => chrome.runtime.sendMessage({ ns: 'app', type: 'openPicker', tabId: tabs[0].id }))`,
  );
  check('picker: openPicker returns ok', JSON.stringify(res) === '{"ok":true}', JSON.stringify(res));
  // The assistant's element selector draws four absolutely positioned border <div>s over the page.
  const overlays = `document.querySelectorAll('div[style*="position: absolute"]').length`;
  let n = 0;
  for (let i = 0; i < 20 && n < 4; i++) {
    n = (await target.evaluate(overlays)) as number;
    if (n < 4) await target.waitForTimeout(250);
  }
  check('picker: assistant selection overlay appears in the page', n >= 4, `overlay divs=${n}`);
  // C1: the picker panel (an iframe the assistant writes into) names us, never AdGuard.
  let panelText = '';
  for (let i = 0; i < 20 && !panelText.includes('Click an element'); i++) {
    for (const f of target.frames()) {
      const t = (await f.evaluate('document.body ? document.body.innerText : ""').catch(() => '')) as string;
      if (t.includes('Click an element')) panelText = t;
    }
    if (!panelText) await target.waitForTimeout(250);
  }
  check(
    'picker: panel text names the extension, not AdGuard',
    panelText.includes(EXTENSION_NAME) && !/adguard/i.test(panelText),
    panelText.replace(/\s+/g, ' ').slice(0, 200) || 'panel text not found',
  );
  // Not automated: picking an element and the resulting onAssistantCreateRule (covered by unit tests).
  await ext.close();
  await target.close();
}

/**
 * C2: with another extension holding most of Chrome's shared static-rule pool, our lists are
 * trimmed in priority order (Tracking goes first) instead of all rulesets failing together.
 * Runs in its own browser profile next to a generated "rule hog" extension.
 */
async function probeRuleBudget(origin: string): Promise<void> {
  const HOG_RULES = 150_000; // 30k guaranteed + 120k of the 300k shared pool -> 210k left for us
  const hogDir = await mkdtemp(path.join(os.tmpdir(), 'adblocker-smoke-hog-'));
  const profile = await mkdtemp(path.join(os.tmpdir(), 'adblocker-smoke-budget-'));
  const rules = Array.from({ length: HOG_RULES }, (_, i) => ({
    id: i + 1, priority: 1, action: { type: 'block' }, condition: { urlFilter: `||hog${i}.invalid^` },
  }));
  await writeFile(path.join(hogDir, 'rules.json'), JSON.stringify(rules));
  await writeFile(path.join(hogDir, 'manifest.json'), JSON.stringify({
    manifest_version: 3, name: 'Rule hog', version: '1', permissions: ['declarativeNetRequest'],
    declarative_net_request: { rule_resources: [{ id: 'hog', enabled: true, path: 'rules.json' }] },
  }));
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    headless: true,
    args: [
      `--disable-extensions-except=${hogDir},${DIST}`,
      `--load-extension=${hogDir},${DIST}`,
      `--host-resolver-rules=MAP ${HOST} 127.0.0.1`,
    ],
  });
  try {
    const isOurs = (w: Worker): boolean => w.url().endsWith('/background.js');
    const worker = context.serviceWorkers().find(isOurs)
      ?? (await withTimeout(context.waitForEvent('serviceworker', { predicate: isOurs }), 30_000, 'service worker (budget)'));
    const issues = await withTimeout(readIssues(worker), 120_000, 'engine start (budget)');
    const enabled = (await worker.evaluate('chrome.declarativeNetRequest.getEnabledRulesets()')) as string[];
    const limit = issues.filter((i) => i.kind === 'limit').map((i) => i.message);
    console.log(`[budget] enabled: ${enabled.join(', ')}; issues: ${JSON.stringify(issues.filter((i) => i.kind !== 'cspRules'))}`);
    check('[budget] lowest-priority list turned off and reported', limit.some((m) => m.includes('Tracking protection')), limit.join(' | ') || 'no limit issue');
    check('[budget] higher-priority lists still enabled', ['ruleset_2', 'ruleset_208', 'ruleset_255', 'ruleset_18'].every((r) => enabled.includes(r)) && !enabled.includes('ruleset_3'), enabled.join(', '));
    const extensionId = new URL(worker.url()).host;
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/popup.html`);
    const state = (await page.evaluate(
      `chrome.runtime.sendMessage({ ns: 'app', type: 'getPopupState', tabId: -1, url: '' })`,
    )) as { warnings?: string[] };
    check('[budget] popup state carries the warning', (state.warnings ?? []).some((w) => w.includes('Tracking protection')), JSON.stringify(state.warnings));
    await page.close();
    const probe = await context.newPage();
    const failures = new Map<string, string>();
    probe.on('requestfailed', (r) => failures.set(r.url(), r.failure()?.errorText ?? '?'));
    await probe.goto(`${origin}/?budget=1`, { waitUntil: 'load' });
    check('[budget] ads still blocked', failures.get(BLOCKED_URL) === 'net::ERR_BLOCKED_BY_CLIENT', failures.get(BLOCKED_URL) ?? 'not blocked');
    await probe.close();
  } finally {
    await context.close();
    await rm(hogDir, { recursive: true, force: true }).catch(() => undefined);
    await rm(profile, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * I1: a bundled JS (`#%#`) rule of the form `<domain>#%#window.<prop> = <literal>;` from the Ads
 * list, picked at run time so weekly list updates don't break the check.
 */
async function pickLocalScriptRule(): Promise<{ host: string; prop: string; value: unknown } | null> {
  const text = await readFile(path.join(DIST, 'filters', 'filter_2.txt'), 'utf8');
  for (const line of text.split(/\r?\n/)) {
    const m = /^([a-z0-9-]+(?:\.[a-z0-9-]+)+)#%#window\.([A-Za-z_]\w*) ?= ?(true|false|\d+|"[^"]*");?$/.exec(line);
    if (m) return { host: m[1], prop: m[2], value: JSON.parse(m[3]) };
  }
  return null;
}

async function probeLocalScriptRule(context: BrowserContext, port: number, rule: { host: string; prop: string; value: unknown } | null): Promise<void> {
  if (!rule) {
    check('local script rule runs', false, 'no `<domain>#%#window.x = <literal>;` rule found in filter_2.txt');
    return;
  }
  const page = await context.newPage();
  await page.goto(`http://${rule.host}:${port}/?local-script=1`, { waitUntil: 'load' });
  let got: unknown;
  for (let i = 0; i < 20 && got !== rule.value; i++) {
    got = await page.evaluate(`window[${JSON.stringify(rule.prop)}]`);
    if (got !== rule.value) await page.waitForTimeout(250);
  }
  check(`local script rule runs (${rule.host}#%#window.${rule.prop})`, got === rule.value, `window.${rule.prop}=${JSON.stringify(got)}`);
  await page.close();
}

const setFeed = (feed: FeedFile | string): void => {
  feedResponse = { status: 200, body: typeof feed === 'string' ? feed : JSON.stringify(feed) };
};

/** Re-signs a feed after changing its body, so the checksum is valid but the content is hostile. */
async function resign(feed: FeedFile, patch: Partial<FeedFile>): Promise<FeedFile> {
  const { sha256: _old, ...rest } = { ...feed, ...patch };
  return { ...rest, sha256: await sha256Hex(canonicalFeedBody(rest)) };
}

/** Real feed served by this script's local server, fetched by the dev-only worker hook. */
async function probeFeed(context: BrowserContext, extensionId: string, worker: Worker, port: number): Promise<void> {
  const fetchNow = async (): Promise<Issue[]> => {
    await withTimeout(worker.evaluate('self.__fetchRuleUpdatesNow()') as Promise<unknown>, 60_000, 'fetch rule updates');
    return readIssues(worker);
  };
  const visit = async (label: string, expectHidden = false) => {
    const page = await context.newPage();
    const failures = new Map<string, string>();
    page.on('requestfailed', (r) => failures.set(r.url(), r.failure()?.errorText ?? '?'));
    await page.goto(`http://${FEED_HOST}:${port}/?feed=${label}`, { waitUntil: 'load' });
    // Cosmetic CSS is injected asynchronously: poll when the rule is expected to apply, settle briefly when not.
    for (let i = 0; i < 40 && expectHidden && (await page.$eval('#smoke-feed-box', (el) => getComputedStyle(el).display)) !== 'none'; i++) {
      await page.waitForTimeout(250);
    }
    await page.waitForTimeout(expectHidden ? 300 : 1500);
    await page.evaluate(`fetch(${JSON.stringify(FEED_BLOCK_URL)}, { mode: 'no-cors' }).catch(() => undefined)`);
    await page.waitForTimeout(1000);
    const display = (id: string) => page.$eval(`#${id}`, (el) => getComputedStyle(el).display);
    const state = {
      feedAd: await display('smoke-feed-box'),
      hotfixAd: await display('smoke-hotfix-box'),
      blocked: failures.get(FEED_BLOCK_URL),
      jsRan: await page.evaluate('window.jsRan'),
      feedFlag: await page.evaluate('window.feedFlag'),
      ffAd: await display('smoke-ff-box'),
      ffFlag: await page.evaluate('window.ffFlag'),
    };
    await page.close();
    return state;
  };

  const { feed } = await buildFeedFile({
    version: smokeVersion,
    generatedAt: new Date().toISOString(),
    current: { 2: FEED_LIST_RULES },
    snapshot: { 2: '' },
    hotfixesText: HOTFIX_RULES,
  });

  // 0. Baseline: no feed (404) -> nothing from the feed applies.
  feedResponse = { status: 404, body: '' };
  await fetchNow();
  const base = await visit('baseline');
  check('[feed] no feed yet: rules not applied', base.feedAd !== 'none' && base.hotfixAd !== 'none' && base.blocked !== 'net::ERR_BLOCKED_BY_CLIENT', JSON.stringify(base));

  // 1. A valid feed: list diff + hotfix hide, network rule blocks.
  setFeed(feed);
  const issues1 = await fetchNow();
  const ok = await visit('valid', true);
  check('[feed] valid feed: list rule hides .smoke-feed-box', ok.feedAd === 'none', `display=${ok.feedAd}`);
  check('[feed] valid feed: hotfix hides .smoke-hotfix-box', ok.hotfixAd === 'none', `display=${ok.hotfixAd}`);
  check('[feed] valid feed: network rule blocks feed-block.test', ok.blocked === 'net::ERR_BLOCKED_BY_CLIENT', `failure=${ok.blocked ?? 'none'}`);
  check('[feed] valid feed: no update issue', !issues1.some((i) => i.kind === 'updates'), JSON.stringify(issues1));

  // 2. Wrong checksum -> rejected, previous rules stay, issue surfaced.
  setFeed({ ...feed, hotfixes: [`${FEED_HOST}##.other`] });
  const issues2 = await fetchNow();
  const bad = await visit('bad-hash', true);
  check('[feed] bad checksum: update issue reported', issues2.some((i) => i.kind === 'updates'), JSON.stringify(issues2));
  check('[feed] bad checksum: previous rules still active', bad.feedAd === 'none' && bad.hotfixAd === 'none' && bad.blocked === 'net::ERR_BLOCKED_BY_CLIENT', JSON.stringify(bad));
  const ext = await context.newPage();
  await ext.goto(`chrome-extension://${extensionId}/options.html`);
  const status = (await ext.evaluate(`chrome.runtime.sendMessage({ ns: 'app', type: 'getStatus' })`)) as {
    issues: Issue[]; updatesAvailable: boolean; rulesUpdatedAt: number | null;
  };
  check('[feed] getStatus: updatesAvailable, issue visible, last-updated kept', status.updatesAvailable && status.issues.some((i) => i.kind === 'updates') && status.rulesUpdatedAt !== null, JSON.stringify(status));

  // 3. Valid hash but JavaScript and scriptlet rules smuggled in -> neither runs.
  setFeed(await resign(feed, {
    hotfixes: [
      ...feed.hotfixes,
      `${FEED_HOST}#%#window.jsRan=true`,
      `${FEED_HOST}#%#//scriptlet('set-constant', 'feedFlag', 'true')`,
      `${FEED_HOST}##+js(set-constant, feedFlag, true)`,
    ],
  }));
  const issues3 = await fetchNow();
  const js = await visit('hostile', true);
  check('[feed] JS and scriptlet rules never run', js.jsRan === undefined && js.feedFlag === undefined, `jsRan=${JSON.stringify(js.jsRan)} feedFlag=${JSON.stringify(js.feedFlag)}`);
  check('[feed] a good fetch clears the earlier issue; legitimate rules still apply', !issues3.some((i) => i.kind === 'updates') && js.feedAd === 'none', `display=${js.feedAd} issues=${JSON.stringify(issues3)}`);

  // 3b. C1: rules joined to a hiding rule by a form feed (a line break to tsurlfilter). Control first: the
  // snippet as a (trusted) user rule does run on this page, so the negative check below is meaningful.
  // ABP snippet syntax: the substring checks miss it, FilterList converts it to a scriptlet (the original C1 hole).
  const FF_SNIPPET = `${FEED_HOST}#$#override-property-read ffFlag true`;
  const FF_SCRIPTLET = `${FEED_HOST}#%#//scriptlet('set-constant', 'ffFlag', 'true')`;
  await ext.evaluate(`chrome.runtime.sendMessage(${JSON.stringify({ ns: 'app', type: 'updateSettings', patch: { customRules: FF_SNIPPET } })})`);
  await ext.waitForTimeout(1500);
  const ctl = await visit('ff-control', true);
  check('[feed] control: the payload scriptlet runs as a user rule', ctl.ffFlag === true, `ffFlag=${JSON.stringify(ctl.ffFlag)}`);
  await ext.evaluate(`chrome.runtime.sendMessage(${JSON.stringify({ ns: 'app', type: 'updateSettings', patch: { customRules: '' } })})`);
  await ext.waitForTimeout(1500);
  setFeed(await resign(feed, {
    hotfixes: [
      ...feed.hotfixes,
      `${FEED_HOST}##.smoke-ff-box\f${FF_SNIPPET}`,
      `${FEED_HOST}##.smoke-ff-box\f${FF_SCRIPTLET}`,
      `${FEED_HOST}##.smoke-ff-box\f\f${FEED_HOST}##+js(set-constant, ffFlag, true)`,
      // Before the fix this half reached the user rules as its own rule and allowlisted the feed's block.
      `${FEED_HOST}##.smoke-ff-box\f@@||feed-block.test^$important`,
      `\f${FF_SNIPPET}\f`,
    ],
  }));
  const issues3b = await fetchNow();
  const ff = await visit('form-feed', true);
  check('[feed] form-feed-joined lines: nothing from them applies, no scriptlet runs', ff.ffFlag === undefined && ff.ffAd !== 'none', `ffFlag=${JSON.stringify(ff.ffFlag)} ffBox=${ff.ffAd}`);
  check('[feed] form-feed-joined lines: legitimate rules still apply, the smuggled @@ rule does not', ff.feedAd === 'none' && ff.hotfixAd === 'none' && ff.blocked === 'net::ERR_BLOCKED_BY_CLIENT' && !issues3b.some((i) => i.kind === 'updates'), JSON.stringify({ ...ff, issues3b }));

  // 4. Updates switched off -> feed rules gone on the next load.
  await ext.evaluate(`chrome.runtime.sendMessage({ ns: 'app', type: 'updateSettings', patch: { ruleUpdatesEnabled: false } })`);
  const off = await visit('off');
  check('[feed] updates off: feed rules no longer apply', off.feedAd !== 'none' && off.hotfixAd !== 'none' && off.blocked !== 'net::ERR_BLOCKED_BY_CLIENT', JSON.stringify(off));

  // Screenshots of the settings UI with updates available (on).
  await ext.evaluate(`chrome.runtime.sendMessage({ ns: 'app', type: 'updateSettings', patch: { ruleUpdatesEnabled: true } })`);
  await ext.setViewportSize({ width: 900, height: 700 });
  await ext.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  const OUT = path.resolve('smoke-output');
  for (const tab of ['general', 'about']) {
    await ext.goto(`chrome-extension://${extensionId}/options.html#${tab}`);
    await ext.reload(); // fresh load: the page's issue banner comes from getStatus
    await ext.waitForSelector(`#panel-${tab}:not([hidden]) h2`, { timeout: 5_000 });
    await ext.waitForTimeout(300);
    await ext.screenshot({ path: path.join(OUT, `options-${tab}-light.png`) });
    if (tab === 'general') check('[feed] settings: rule update toggle shown', (await ext.locator('text=Download rule updates').count()) === 1);
    if (tab === 'about') check('[feed] settings: About shows last-updated line', ((await ext.textContent('#panel-about')) ?? '').includes('Rules updated'));
  }
  await ext.close();
}

/** Relaxed / Standard / Strict on one site, set the way the popup does, checked in a real page. */
async function probeSiteLevels(context: BrowserContext, extensionId: string, port: number): Promise<void> {
  const ext = await context.newPage();
  await ext.goto(`chrome-extension://${extensionId}/options.html`);
  const setLevel = (level: string) =>
    ext.evaluate(`chrome.runtime.sendMessage(${JSON.stringify({ ns: 'app', type: 'setSiteLevel', domain: LEVELS_HOST, level })})`);
  const visit = async (expectHidden: boolean) => {
    const page = await context.newPage();
    const failures = new Map<string, string>();
    page.on('requestfailed', (r) => failures.set(r.url(), r.failure()?.errorText ?? '?'));
    await page.goto(`http://${LEVELS_HOST}:${port}/`, { waitUntil: 'load' });
    let display = '';
    for (let i = 0; i < (expectHidden ? 40 : 8); i++) {
      display = await page.$eval('#ad', (el) => getComputedStyle(el).display);
      if (display === 'none') break;
      await page.waitForTimeout(250);
    }
    const state = {
      adHidden: display === 'none',
      firstParty: (await page.evaluate('window.__ok')) === true,
      thirdParty: (await page.evaluate('window.__tp')) === true,
      tpFailure: failures.get(`http://${THIRD_PARTY_HOST}:${port}/tp.js`),
    };
    await page.close();
    return state;
  };

  const standard = await visit(true);
  check('[levels] standard: list hiding applies, third-party script runs', standard.adHidden && standard.firstParty && standard.thirdParty, JSON.stringify(standard));
  const relaxedRes = (await setLevel('relaxed')) as { ruleErrors?: unknown[]; issues?: unknown[] };
  check('[levels] relaxed: saved without rule errors or engine issues', (relaxedRes.ruleErrors ?? []).length === 0 && (relaxedRes.issues ?? []).length === 0, JSON.stringify({ ruleErrors: relaxedRes.ruleErrors, issues: relaxedRes.issues }).slice(0, 600));
  const relaxed = await visit(false);
  check('[levels] relaxed: page left untouched (no hiding), scripts run', !relaxed.adHidden && relaxed.firstParty && relaxed.thirdParty, JSON.stringify(relaxed));
  const strictRes = (await setLevel('strict')) as { ruleErrors?: unknown[]; issues?: unknown[] };
  check('[levels] strict: saved without rule errors or engine issues', (strictRes.ruleErrors ?? []).length === 0 && (strictRes.issues ?? []).length === 0, JSON.stringify({ ruleErrors: strictRes.ruleErrors, issues: strictRes.issues }).slice(0, 600));
  const strict = await visit(true);
  check('[levels] strict: third-party script blocked, first-party script and hiding kept', strict.tpFailure === 'net::ERR_BLOCKED_BY_CLIENT' && !strict.thirdParty && strict.firstParty && strict.adHidden, JSON.stringify(strict));
  await setLevel('standard');
  const back = await visit(true);
  check('[levels] back to standard: third-party script runs again', back.thirdParty && back.adHidden, JSON.stringify(back));
  await ext.close();
}

/** Cookie banners: "Reject all" is pressed when the switch is on, nothing is pressed when it is off. */
async function probeConsent(context: BrowserContext, extensionId: string, port: number): Promise<void> {
  const ext = await context.newPage();
  await ext.goto(`chrome-extension://${extensionId}/options.html`);
  const setAuto = (on: boolean) =>
    ext.evaluate(`chrome.runtime.sendMessage(${JSON.stringify({ ns: 'app', type: 'updateSettings', patch: { cookieAutoReject: on } })})`);
  const visit = async (waitMs: number) => {
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`http://${CONSENT_HOST}:${port}/`, { waitUntil: 'load' });
    let choice: unknown;
    for (let i = 0; i < waitMs / 250; i++) {
      choice = await page.evaluate('window.__choice');
      if (choice !== undefined) break;
      await page.waitForTimeout(250);
    }
    const bannerGone = (await page.$('#acceptricsCookieBanner')) === null;
    await page.close();
    return { choice, bannerGone, errors };
  };
  const on = await visit(15_000);
  check('[consent] cookie banner answered with "Reject all"', on.choice === 'reject' && on.bannerGone, JSON.stringify(on));
  await setAuto(false);
  const off = await visit(4_000);
  check('[consent] switch off: banner left alone', off.choice === undefined && !off.bannerGone, JSON.stringify(off));
  await setAuto(true);
  await ext.close();
}

async function main(): Promise<void> {
  const server = await startServer();
  const port = (server.address() as AddressInfo).port;
  console.log(`Building ${SMOKE_OUT}/ with the local feed at http://127.0.0.1:${port}...`);
  execFileSync('pnpm', ['build'], { stdio: 'inherit', shell: true, env: { ...process.env, DEV_FEED_BASE_URL: `http://127.0.0.1:${port}`, BUILD_OUT: SMOKE_OUT } });
  smokeVersion = (JSON.parse(await readFile(path.join(DIST, 'manifest.json'), 'utf8')) as { version: string }).version;
  const origin = `http://${HOST}:${port}`;
  const localRule = await pickLocalScriptRule();
  const userDataDir = await mkdtemp(path.join(os.tmpdir(), 'adblocker-smoke-'));
  const workerErrors: string[] = [];

  // channel 'chromium' = Playwright's Chromium in new headless mode, which supports extensions.
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: 'chromium',
    headless: true,
    args: [
      `--disable-extensions-except=${DIST}`,
      `--load-extension=${DIST}`,
      `--host-resolver-rules=MAP ${HOST} 127.0.0.1, MAP ${FEED_HOST} 127.0.0.1, MAP ${LEVELS_HOST} 127.0.0.1, MAP ${THIRD_PARTY_HOST} 127.0.0.1, MAP ${CONSENT_HOST} 127.0.0.1${localRule ? `, MAP ${localRule.host} 127.0.0.1` : ''}`,
    ],
  });
  context.on('serviceworker', (w) => watchWorker(w, workerErrors));

  try {
    const worker = context.serviceWorkers()[0] ?? (await withTimeout(context.waitForEvent('serviceworker'), 30_000, 'service worker'));
    watchWorker(worker, workerErrors);
    const scriptUrl = worker.url();
    const extensionId = new URL(scriptUrl).host;
    check('service worker started', true, scriptUrl);

    const t0 = Date.now();
    const issues = await withTimeout(readIssues(worker), 120_000, 'engine start');
    console.log(`engine ready after ${Date.now() - t0} ms; ${issues.length} issue(s)`);
    reportIssues('first boot', issues);

    const enabled = (await worker.evaluate('chrome.declarativeNetRequest.getEnabledRulesets()')) as string[];
    const available = await worker.evaluate('chrome.declarativeNetRequest.getAvailableStaticRuleCount()');
    console.log(`enabled rulesets: ${enabled.join(', ')}; available static rule count: ${available}`);

    await probePage(context, origin, 'first boot');

    // Review Focus 1: stop the worker, let a page event wake it, verify it re-applies the engine.
    await worker.evaluate('self.__smokeMarker = 1');
    const extPage = await context.newPage();
    await extPage.goto(`chrome-extension://${extensionId}/popup.html`);
    const cdp = await context.newCDPSession(extPage);
    await cdp.send('ServiceWorker.enable');
    const stopped = waitForRunningStatus(cdp, scriptUrl, 'stopped');
    await cdp.send('ServiceWorker.stopAllWorkers');
    await withTimeout(stopped, 15_000, 'worker stop');
    check('service worker stopped', true);
    const running = waitForRunningStatus(cdp, scriptUrl, 'running');

    // KNOWN_GAP (engine): tswebextension registers its webRequest/webNavigation listeners only
    // after start() finishes, so it misses the navigation that woke the worker; and on a restart
    // TabsCosmeticInjector skips re-injecting open tabs (session flag cosmeticsInjectedOnStartup).
    // Network blocking (DNR) and extended-CSS still apply; native CSS for that one page does not.
    await probePage(context, origin, 'after restart, waking load', { knownCosmeticGap: true });
    await withTimeout(running, 30_000, 'worker restart');
    // Playwright keeps the same Worker handle across a restart; a fresh global proves a new boot.
    const w2 = context.serviceWorkers().at(-1) ?? worker;
    const marker = await withTimeout(w2.evaluate('typeof self.__smokeMarker'), 15_000, 'evaluate restarted worker');
    check('service worker restarted (fresh global scope)', marker === 'undefined', `__smokeMarker is ${marker}`);
    reportIssues('after restart', await withTimeout(readIssues(w2), 120_000, 'engine re-apply'));
    await probePage(context, origin, 'after restart, next load');
    await extPage.close();

    await probePopup(context, extensionId);
    await probeOptions(context, extensionId, origin);
    await probePicker(context, extensionId, origin);
    await probeSiteLevels(context, extensionId, port);
    await probeConsent(context, extensionId, port);
    await probeLocalScriptRule(context, port, localRule);
    await probeFeed(context, extensionId, w2, port);

    const unexpected = workerErrors.filter((e) => !e.startsWith('[engine] '));
    check('no unexpected service worker console errors', unexpected.length === 0, unexpected.join(' | ').slice(0, 2000));
    console.log(`(${workerErrors.length - unexpected.length} engine-issue console.error line(s) — reported above as WARN/FAIL)`);
  } catch (e) {
    check('smoke run completed', false, e instanceof Error ? e.message : String(e));
    if (workerErrors.length) console.log(`worker errors: ${workerErrors.join(' | ').slice(0, 2000)}`);
  } finally {
    await context.close();
    await rm(userDataDir, { recursive: true, force: true }).catch(() => undefined);
  }

  try {
    await probeRuleBudget(origin);
  } catch (e) {
    check('[budget] run completed', false, e instanceof Error ? e.message : String(e));
  } finally {
    server.close();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${failed.length ? 'FAIL' : 'PASS'}: ${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}

void main();
