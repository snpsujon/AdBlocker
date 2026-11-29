import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { build, type Plugin } from 'esbuild';
import { EXTENSION_NAME } from '../src/shared/brand';
import { FILTER_CATALOG } from '../src/shared/filters';
import { findBrandLeaks, rebrandAssistant } from './assistant-brand';
import { buildManifest } from './manifest';

const DIST = 'dist';
const FILTERS_CACHE = 'build-cache/filters';
const WAR_CACHE = 'build-cache/web-accessible-resources';

const ENTRIES: Record<string, string> = {
  background: 'src/background/index.ts',
  'content-script': 'src/content/content-script.ts',
  'assistant-inject': 'src/inject/assistant-inject.ts',
  gpc: 'src/inject/gpc.ts',
  'hide-document-referrer': 'src/inject/hide-document-referrer.ts',
  popup: 'src/ui/popup/popup.tsx',
  options: 'src/ui/options/options.tsx',
};

/** C1: the element picker (@adguard/assistant) must show our name, never another blocker's. */
const rebrandAssistantPlugin: Plugin = {
  name: 'rebrand-assistant',
  setup(b) {
    b.onLoad({ filter: /[\\/]@adguard[\\/]assistant[\\/]dist[\\/]assistant\.js$/ }, async (args) => ({
      contents: rebrandAssistant(await readFile(args.path, 'utf8'), EXTENSION_NAME),
      loader: 'js',
    }));
  },
};

async function exists(p: string): Promise<boolean> {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

async function findFiles(dir: string, pred: (name: string) => boolean): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await findFiles(p, pred)));
    else if (pred(e.name)) out.push(p);
  }
  return out;
}

async function main(): Promise<void> {
  if (!(await exists(FILTERS_CACHE)) || !(await exists(WAR_CACHE))) {
    throw new Error(`${FILTERS_CACHE} or ${WAR_CACHE} is missing — run pnpm filters first`);
  }
  const production = process.env.NODE_ENV === 'production' || process.argv.includes('--production');

  await rm(DIST, { recursive: true, force: true });
  await mkdir(DIST, { recursive: true });

  await build({
    entryPoints: ENTRIES,
    outdir: DIST,
    bundle: true,
    format: 'iife',
    target: 'chrome121',
    minify: production,
    define: { 'process.env.NODE_ENV': JSON.stringify(production ? 'production' : 'development') },
    logLevel: 'warning',
    plugins: [rebrandAssistantPlugin],
  });

  const leaks = findBrandLeaks(await readFile(path.join(DIST, 'assistant-inject.js'), 'utf8'));
  if (leaks.length > 0) throw new Error(`dist/assistant-inject.js still shows AdGuard branding:\n  ${leaks.join('\n  ')}`);

  // R1: UI pages and theme are flattened to the dist root.
  for (const html of await findFiles('src/ui', (n) => n.endsWith('.html'))) {
    const text = (await readFile(html, 'utf8')).replaceAll('__EXTENSION_NAME__', EXTENSION_NAME);
    await writeFile(path.join(DIST, path.basename(html)), text);
  }
  const seenCss = new Map<string, string>();
  for (const css of await findFiles('src/ui', (n) => n.endsWith('.css'))) {
    const base = path.basename(css);
    const prior = seenCss.get(base);
    if (prior) throw new Error(`CSS basename collision: ${prior} and ${css} both flatten to dist/${base}`);
    seenCss.set(base, css);
    await cp(css, path.join(DIST, base));
  }

  await cp('src/static/icons', path.join(DIST, 'icons'), { recursive: true });
  await cp(FILTERS_CACHE, path.join(DIST, 'filters'), { recursive: true });
  // Rulesets reference /web-accessible-resources/redirects/<file>: copy the tree as-is.
  await cp(WAR_CACHE, path.join(DIST, 'web-accessible-resources'), { recursive: true });

  const pkg = JSON.parse(await readFile('package.json', 'utf8')) as { version: string };
  const manifest = buildManifest({ version: pkg.version, rulesetIds: FILTER_CATALOG.map((f) => f.id) });
  await writeFile(path.join(DIST, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  await writeFile('build-cache/build-info.json', JSON.stringify({ mode: production ? 'production' : 'development', builtAt: new Date().toISOString() }));

  console.log(`Built ${DIST}/ (${production ? 'production' : 'development'})`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
