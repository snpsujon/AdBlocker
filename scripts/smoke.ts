/**
 * Dev-only walking-skeleton smoke test (`pnpm build && pnpm smoke`). Not used by unit tests.
 *
 * Loads dist/ into Playwright's bundled Chromium (branded Chrome 137+ ignores --load-extension)
 * and checks end to end:
 *  - the service worker starts and the engine reports no static-ruleset / limit issues with
 *    DEFAULT_SETTINGS (per-rule conversion errors are printed as warnings),
 *  - a request blocked by AdGuard Base fails with net::ERR_BLOCKED_BY_CLIENT,
 *  - a generic cosmetic rule hides an element (worker CSS injection + content-script messaging),
 *  - after the worker is stopped (CDP ServiceWorker.stopAllWorkers) it boots again, re-applies
 *    the engine, and blocking + cosmetics still work (Review Focus 1).
 *
 * The test page is served locally but under a mapped *.test hostname: AdGuard Base disables
 * generic cosmetics on localhost/127.0.0.1 (`@@://127.0.0.1$generichide`).
 * Set SMOKE_VERBOSE=1 to echo all service-worker console output.
 */
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { chromium, type BrowserContext, type CDPSession, type Worker } from 'playwright';
import { EXTENSION_NAME } from '../src/shared/brand';

const DIST = path.resolve('dist');
const HOST = 'smoke.adblocker.test';
const BLOCKED_URL = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js'; // `||pagead2.googlesyndication.com^`
const HIDDEN_CLASS = 'ad-banner-300'; // AdGuard Base: `##.ad-banner-300`
const FATAL_KINDS = new Set(['staticFilters', 'limit']);

type Issue = { kind: string; message: string };

const results: { name: string; ok: boolean; detail: string }[] = [];
const check = (name: string, ok: boolean, detail = ''): void => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const PAGE_HTML = `<!doctype html><html><head><title>smoke</title></head><body>
<div id="ad" class="${HIDDEN_CLASS}">ad</div><div id="content">content</div>
<script src="${BLOCKED_URL}"></script><script src="/ok.js"></script></body></html>`;

function startServer(): Promise<Server> {
  const server = createServer((req, res) => {
    if (req.url === '/ok.js') res.writeHead(200, { 'content-type': 'text/javascript' }).end('window.__ok = true;');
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
    await popup.emulateMedia({ colorScheme: scheme });
    await popup.screenshot({ path: path.join(OUT, `popup-${scheme}.png`) });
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
  await page.emulateMedia({ colorScheme: 'light' });
  const base = `chrome-extension://${extensionId}/options.html`;
  await page.goto(`${base}#general`);
  await page.waitForSelector('[role="tabpanel"]:not([hidden]) h2', { timeout: 10_000 });
  for (const tab of ['general', 'lists', 'distractions', 'allowlist', 'rules', 'about']) {
    await page.evaluate(`location.hash = '${tab}'`);
    await page.waitForSelector(`#panel-${tab}:not([hidden]) h2`, { timeout: 5_000 });
    await page.screenshot({ path: path.join(OUT, `options-${tab}-light.png`) });
    if (tab === 'general') {
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.screenshot({ path: path.join(OUT, 'options-general-dark.png') });
      await page.emulateMedia({ colorScheme: 'light' });
    }
  }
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

async function main(): Promise<void> {
  const server = await startServer();
  const origin = `http://${HOST}:${(server.address() as AddressInfo).port}`;
  const userDataDir = await mkdtemp(path.join(os.tmpdir(), 'adblocker-smoke-'));
  const workerErrors: string[] = [];

  // channel 'chromium' = Playwright's Chromium in new headless mode, which supports extensions.
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: 'chromium',
    headless: true,
    args: [
      `--disable-extensions-except=${DIST}`,
      `--load-extension=${DIST}`,
      `--host-resolver-rules=MAP ${HOST} 127.0.0.1`,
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

    const unexpected = workerErrors.filter((e) => !e.startsWith('[engine] '));
    check('no unexpected service worker console errors', unexpected.length === 0, unexpected.join(' | ').slice(0, 2000));
    console.log(`(${workerErrors.length - unexpected.length} engine-issue console.error line(s) — reported above as WARN/FAIL)`);
  } catch (e) {
    check('smoke run completed', false, e instanceof Error ? e.message : String(e));
    if (workerErrors.length) console.log(`worker errors: ${workerErrors.join(' | ').slice(0, 2000)}`);
  } finally {
    await context.close();
    server.close();
    await rm(userDataDir, { recursive: true, force: true }).catch(() => undefined);
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${failed.length ? 'FAIL' : 'PASS'}: ${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}

void main();
