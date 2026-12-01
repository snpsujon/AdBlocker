/**
 * Dev script (`pnpm store`): renders the Chrome Web Store listing images into store/.
 *
 *  - store-icon-128.png   128x128, 96x96 mark with 16px transparent padding (store guideline)
 *  - promo-small-440x280.png
 *  - screenshot-1..5.png  1280x800
 *
 * Needs a development build in dist/ (`pnpm build`): the popup's `?preview=` states are dev-only.
 * Every UI capture is the real extension running in Playwright's Chromium; the before/after page is a
 * local mock article whose ad slots use class names the bundled AdGuard Base list hides, loaded once
 * without and once with the extension.
 */
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { EXTENSION_NAME, TAGLINE } from '../src/shared/brand';

const DIST = path.resolve('dist');
const OUT = path.resolve('store');
const HOST = 'dailyledger.test';

const BG = '#f3efe6';
const SURFACE = '#eae5d9';
const TEXT = '#191814';
const MUTED = '#635f57';
const SIGNAL = '#d9431e';
const DARK_BG = '#191814';

// A fictional news article. Ad slots use generic classes hidden by AdGuard Base (##.ad-leaderboard,
// ##.sidebar-ad, ##.ad-slot, ##.ad-banner-300).
const AD = (cls: string, h: number, label: string): string =>
  `<div class="${cls}" style="height:${h}px;margin:16px 0;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:6px;background:repeating-linear-gradient(45deg,#ffd84d,#ffd84d 14px,#ffcc1f 14px,#ffcc1f 28px);border:2px solid #e0a800;color:#5a4200;font:700 20px system-ui">${label}<span style="font:500 12px system-ui">Advertisement</span></div>`;
const PARA = (n: number): string => Array.from({ length: n }, () =>
  '<p>City officials unveiled a plan on Tuesday to turn three disused rail yards into public parks, with planting due to start next spring. The proposal, which still needs a council vote, would add almost forty acres of green space to the riverside districts.</p>').join('');
const ARTICLE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>The Daily Ledger</title>
<style>body{margin:0;font:17px/1.6 Georgia,serif;color:#222;background:#fff}
header{display:flex;align-items:center;justify-content:space-between;padding:14px 40px;border-bottom:3px solid #222}
header b{font:700 28px Georgia,serif}nav{font:500 14px system-ui;color:#555;display:flex;gap:18px}
.wrap{display:flex;gap:36px;padding:0 40px}main{flex:1;min-width:0}aside{width:300px;flex:none}
h1{font:700 34px/1.2 Georgia,serif;margin:20px 0 8px}.by{font:13px system-ui;color:#777}
.story{font:600 15px system-ui;padding:10px 0;border-bottom:1px solid #ddd}</style></head><body>
<header><b>The Daily Ledger</b><nav><span>World</span><span>City</span><span>Business</span><span>Culture</span></nav></header>
<div style="padding:0 40px">${AD('ad-leaderboard', 90, 'BIG SUMMER SALE - 70% OFF')}</div>
<div class="wrap"><main><h1>Rail yards to become riverside parks</h1><div class="by">By Staff Reporter · 4 min read</div>
${PARA(1)}${AD('ad-slot', 120, 'You won’t believe these deals')}${PARA(2)}</main>
<aside><div class="story">Bridge repairs finish early</div><div class="story">Library opens late on Fridays</div>
${AD('sidebar-ad', 250, 'CLICK HERE')}${AD('ad-banner-300', 250, 'Win a free cruise')}</aside></div></body></html>`;

function startServer(): Promise<Server> {
  const server = createServer((_req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(ARTICLE));
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

const fontFace = async (): Promise<string> => {
  const face = async (family: string, file: string, weight: number): Promise<string> =>
    `@font-face{font-family:"${family}";font-weight:${weight};src:url(data:font/woff2;base64,${(await readFile(path.join(DIST, 'fonts', file))).toString('base64')}) format("woff2")}`;
  return (await Promise.all([
    face('Plex', 'ibm-plex-sans-latin-400-normal.woff2', 400),
    face('Plex', 'ibm-plex-sans-latin-600-normal.woff2', 600),
    face('PlexMono', 'ibm-plex-mono-latin-500-normal.woff2', 500),
  ])).join('');
};

const dataUrl = (png: Buffer): string => `data:image/png;base64,${png.toString('base64')}`;

const MARK = (size: number): string =>
  `<svg viewBox="0 0 16 16" width="${size}" height="${size}"><rect width="16" height="16" rx="3.5" fill="${SIGNAL}"/><rect x="3" y="6" width="10" height="4" fill="${BG}"/></svg>`;

async function capture(page: Page, url: string, w: number, h: number, scheme: 'light' | 'dark', ready: string): Promise<Buffer> {
  await page.setViewportSize({ width: w, height: h });
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
  await page.goto(url);
  await page.waitForSelector(ready, { timeout: 15_000 });
  await page.waitForTimeout(400);
  return page.screenshot({ fullPage: false });
}

async function render(browser: Browser, html: string, w: number, h: number, file: string, transparent = false): Promise<void> {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  await page.setContent(html, { waitUntil: 'load' });
  await page.evaluate('document.fonts.ready');
  await page.screenshot({ path: path.join(OUT, file), omitBackground: transparent });
  await page.close();
  console.log(`wrote store/${file}`);
}

/** A 1280x800 slide: headline + copy on the left, a framed image on the right. */
function slide(fonts: string, o: { kicker: string; title: string; body: string; img: string; imgW: number; dark?: boolean; full?: string }): string {
  const bg = o.dark ? DARK_BG : BG;
  const fg = o.dark ? BG : TEXT;
  const muted = o.dark ? '#a8a296' : MUTED;
  const shot = o.full ?? `<img src="${o.img}" style="width:${o.imgW}px;border-radius:10px;box-shadow:0 24px 60px rgba(25,24,20,.28),0 0 0 1px rgba(25,24,20,.12)">`;
  return `<!doctype html><html><head><style>${fonts}*{box-sizing:border-box}body{margin:0;width:1280px;height:800px;background:${bg};color:${fg};font-family:Plex,sans-serif;display:flex;align-items:center;overflow:hidden}
.copy{width:440px;flex:none;padding:0 0 0 72px}.k{display:flex;align-items:center;gap:12px;font:600 15px PlexMono,monospace;letter-spacing:.08em;text-transform:uppercase;color:${SIGNAL}}
h1{font:600 46px/1.12 Plex,sans-serif;margin:22px 0 20px;letter-spacing:-.01em}p{font:400 20px/1.5 Plex,sans-serif;color:${muted};margin:0}
.art{flex:1;display:flex;justify-content:center;align-items:center;padding:0 56px}</style></head><body>
<div class="copy"><div class="k">${MARK(28)}${o.kicker}</div><h1>${o.title}</h1><p>${o.body}</p></div><div class="art">${shot}</div></body></html>`;
}

async function main(): Promise<void> {
  const info = JSON.parse(await readFile('build-cache/build-info.json', 'utf8').catch(() => '{}')) as { mode?: string };
  if (info.mode !== 'development') throw new Error('dist/ must be a development build: run pnpm build first');
  await mkdir(OUT, { recursive: true });
  const server = await startServer();
  const port = (server.address() as AddressInfo).port;
  const articleUrl = `http://${HOST}:${port}/`;

  const ctx: BrowserContext = await chromium.launchPersistentContext(await mkdtemp(path.join(os.tmpdir(), 'clearweb-store-')), {
    channel: 'chromium',
    headless: true,
    deviceScaleFactor: 2,
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`, `--host-resolver-rules=MAP ${HOST} 127.0.0.1`],
  });
  const plain = await chromium.launch();
  try {
    const worker = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker', { timeout: 30_000 }));
    await worker.evaluate('self.__engineReady');
    const id = new URL(worker.url()).host;
    const ext = await ctx.newPage();
    const popupUrl = (state: string) => `chrome-extension://${id}/popup.html?preview=${state}`;
    const opts = (tab: string) => `chrome-extension://${id}/options.html#${tab}`;
    const popupLight = await capture(ext, popupUrl('blocking'), 320, 446, 'light', '.stats');
    const popupDark = await capture(ext, popupUrl('blocking'), 320, 446, 'dark', '.stats');
    const panel = (tab: string) => `#panel-${tab}:not([hidden]) h2`;
    const generalDark = await capture(ext, opts('general'), 1000, 640, 'dark', panel('general'));
    const lists = await capture(ext, opts('lists'), 1000, 640, 'light', panel('lists'));
    const distractions = await capture(ext, opts('distractions'), 1000, 640, 'light', panel('distractions'));

    // After: the article with the extension (load twice: the page that wakes the worker may miss generic CSS).
    const after = await ctx.newPage();
    await after.setViewportSize({ width: 1100, height: 760 });
    await after.goto(articleUrl);
    await after.reload();
    await after.waitForFunction("['.ad-leaderboard','.ad-slot','.sidebar-ad','.ad-banner-300'].every(s => getComputedStyle(document.querySelector(s)).display === 'none')", null, { timeout: 20_000 });
    const afterPng = await after.screenshot();
    const beforePage = await plain.newPage({ viewport: { width: 1100, height: 760 }, deviceScaleFactor: 2 });
    await beforePage.goto(articleUrl.replace(HOST, '127.0.0.1'));
    const beforePng = await beforePage.screenshot();

    const fonts = await fontFace();
    const r = chromium.launch();
    const browser = await r;
    try {
      // Store icon: 96x96 mark centred in 128x128, transparent padding.
      await render(browser, `<body style="margin:0;width:128px;height:128px;display:flex;align-items:center;justify-content:center;background:transparent">${MARK(96)}</body>`, 128, 128, 'store-icon-128.png', true);

      await render(browser, `<!doctype html><html><head><style>${fonts}</style></head><body style="margin:0;width:440px;height:280px;background:${BG};font-family:Plex,sans-serif;display:flex;flex-direction:column;justify-content:center;padding:0 36px;box-sizing:border-box;border-bottom:10px solid ${SIGNAL}">
<div style="display:flex;align-items:center;gap:16px">${MARK(64)}<span style="font:600 46px Plex,sans-serif;color:${TEXT}">${EXTENSION_NAME}</span></div>
<div style="font:400 23px/1.35 Plex,sans-serif;color:${MUTED};margin-top:20px">${TAGLINE}</div></body></html>`, 440, 280, 'promo-small-440x280.png');

      await render(browser, slide(fonts, {
        kicker: EXTENSION_NAME, title: TAGLINE,
        body: 'Blocks ads, trackers and cookie banners on every site. One click pauses it where you need to.',
        img: dataUrl(popupLight), imgW: 320,
      }), 1280, 800, 'screenshot-1.png');

      const pane = (label: string, png: Buffer, on: boolean) =>
        `<figure style="margin:0;width:552px"><figcaption style="font:600 15px PlexMono,monospace;letter-spacing:.08em;text-transform:uppercase;color:${on ? SIGNAL : MUTED};margin-bottom:12px">${label}</figcaption><img src="${dataUrl(png)}" style="display:block;width:552px;border-radius:8px;box-shadow:0 18px 44px rgba(25,24,20,.22),0 0 0 1px rgba(25,24,20,.12)"></figure>`;
      // Stacked layout (headline above, pages side by side) so both pages are large enough to read.
      await render(browser, `<!doctype html><html><head><style>${fonts}body{margin:0;width:1280px;height:800px;background:${BG};color:${TEXT};font-family:Plex,sans-serif;padding:64px 72px 0;box-sizing:border-box;overflow:hidden}
.k{display:flex;align-items:center;gap:12px;font:600 15px PlexMono,monospace;letter-spacing:.08em;text-transform:uppercase;color:${SIGNAL}}
.h{display:flex;align-items:baseline;gap:40px;margin:18px 0 40px}h1{font:600 44px/1.1 Plex,sans-serif;margin:0;letter-spacing:-.01em;flex:none}p{font:400 20px/1.45 Plex,sans-serif;color:${MUTED};margin:0}</style></head><body>
<div class="k">${MARK(28)}Before / after</div><div class="h"><h1>Just the page you came for</h1><p>Banners, sidebars and in-article ads are removed, and the layout closes up around them.</p></div>
<div style="display:flex;gap:32px">${pane('Without', beforePng, false)}${pane('With ' + EXTENSION_NAME, afterPng, true)}</div></body></html>`, 1280, 800, 'screenshot-2.png');

      await render(browser, slide(fonts, {
        kicker: 'Distractions', title: 'Cookie banners and popups, gone',
        body: 'Automatically rejects cookie consent where it can, and hides newsletter popups and chat widgets.',
        img: dataUrl(distractions), imgW: 700,
      }), 1280, 800, 'screenshot-3.png');

      await render(browser, slide(fonts, {
        kicker: 'Filter lists', title: 'Trusted lists, updated for you',
        body: 'Ads, tracking, security and regional lists, with rule fixes delivered between releases.',
        img: '', imgW: 0,
        // The list is longer than the frame: fade it out instead of cutting a row in half.
        full: `<div style="width:700px;border-radius:10px;box-shadow:0 24px 60px rgba(25,24,20,.28),0 0 0 1px rgba(25,24,20,.12);overflow:hidden;background:${BG}"><img src="${dataUrl(lists)}" style="display:block;width:700px;-webkit-mask-image:linear-gradient(to bottom,#000 72%,transparent 97%)"></div>`,
      }), 1280, 800, 'screenshot-4.png');

      await render(browser, slide(fonts, {
        kicker: 'Private by design', title: 'Nothing about you leaves the browser',
        body: 'No accounts, no analytics. Follows your system theme, light or dark.',
        img: '', imgW: 0, dark: true,
        full: `<div style="display:flex;align-items:center;gap:20px"><img src="${dataUrl(generalDark)}" style="width:500px;border-radius:10px;box-shadow:0 0 0 1px rgba(243,239,230,.16)"><img src="${dataUrl(popupDark)}" style="width:216px;border-radius:10px;box-shadow:0 24px 60px rgba(0,0,0,.5),0 0 0 1px rgba(243,239,230,.2)"></div>`,
      }), 1280, 800, 'screenshot-5.png');
    } finally {
      await browser.close();
    }
  } finally {
    await plain.close();
    await ctx.close();
    server.close();
  }
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
