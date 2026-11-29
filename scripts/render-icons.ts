/**
 * Dev script (`pnpm icons`): renders src/static/icons/icon.svg to the toolbar/store PNGs with a
 * transparent background, and copies them to smoke-output/icons/ for review. Commit the PNGs.
 */
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';

const ICONS = 'src/static/icons';
const SIZES = [16, 32, 48, 128];

async function main(): Promise<void> {
  const svg = (await readFile(path.join(ICONS, 'icon.svg'), 'utf8')).replace(/<!--[\s\S]*?-->/g, '');
  const out = path.resolve('smoke-output', 'icons');
  await mkdir(out, { recursive: true });
  const browser = await chromium.launch();
  try {
    for (const size of SIZES) {
      const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
      const sized = svg.replace(/width="\d+" height="\d+"/, `width="${size}" height="${size}"`);
      await page.setContent(`<!doctype html><html><body style="margin:0;background:transparent">${sized}</body></html>`);
      const file = path.join(ICONS, `icon-${size}.png`);
      await page.locator('svg').screenshot({ path: file, omitBackground: true });
      await copyFile(file, path.join(out, `icon-${size}.png`));
      await page.close();
      console.log(`wrote ${file}`);
    }
    // A zoomed review sheet: each size scaled up 8x/4x with nearest-neighbour so pixels are visible.
    const page = await browser.newPage({ viewport: { width: 900, height: 320 } });
    const imgs = await Promise.all(SIZES.map(async (s) => `data:image/png;base64,${(await readFile(path.join(ICONS, `icon-${s}.png`))).toString('base64')}`));
    await page.setContent(`<body style="margin:0;padding:24px;background:#ddd;display:flex;gap:24px;align-items:flex-end">${
      SIZES.map((s, i) => `<img src="${imgs[i]}" style="flex:none;image-rendering:pixelated;width:${s <= 32 ? s * 8 : s === 48 ? 192 : 128}px">`).join('')
    }<div style="display:flex;flex-direction:column;gap:8px">${SIZES.map((s, i) => `<img src="${imgs[i]}" width="${s}" height="${s}">`).join('')}</div></body>`);
    await page.screenshot({ path: path.join(out, 'icons-sheet.png') });
  } finally {
    await browser.close();
  }
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
