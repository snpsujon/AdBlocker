import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync, type Zippable } from 'fflate';

/**
 * M2: Chrome reserves top-level names starting with "_" (it writes _metadata/ into unpacked
 * extensions it has loaded, and the store rejects packages containing it). Only _locales is valid.
 */
export function isPackagedTopLevel(name: string): boolean {
  return !name.startsWith('_') || name === '_locales';
}

async function collect(root: string, dir: string, out: Zippable): Promise<void> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (dir === root && !isPackagedTopLevel(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await collect(root, full, out);
    } else if (entry.isFile()) {
      const rel = path.relative(root, full).split(path.sep).join('/');
      out[rel] = new Uint8Array(await readFile(full));
    }
  }
}

/** Zips the contents of distDir (no dist/ prefix) into outFile, creating its folder. */
export async function zipDist(distDir: string, outFile: string): Promise<void> {
  const files: Zippable = {};
  await collect(distDir, distDir, files);
  if (!files['manifest.json']) throw new Error(`${distDir} has no manifest.json; run pnpm build first`);
  await mkdir(path.dirname(outFile), { recursive: true });
  await writeFile(outFile, zipSync(files, { level: 6 }));
}

/** Zips dist/filters/filter_<id>.txt at the archive root: the baseline the feed builder diffs against. */
export async function zipSnapshot(distDir: string, outFile: string): Promise<void> {
  const files: Zippable = {};
  const dir = path.join(distDir, 'filters');
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isFile() && /^filter_\d+\.txt$/.test(entry.name)) {
      files[entry.name] = new Uint8Array(await readFile(path.join(dir, entry.name)));
    }
  }
  if (Object.keys(files).length === 0) throw new Error(`${dir} has no filter_<id>.txt files`);
  await mkdir(path.dirname(outFile), { recursive: true });
  await writeFile(outFile, zipSync(files, { level: 6 }));
}

/** Throws unless build-info JSON text (or undefined when missing) says the last build was production. */
export function assertProductionBuild(buildInfo: string | undefined): void {
  const msg = 'dist/ is a development build - run pnpm release';
  if (buildInfo === undefined) throw new Error(msg);
  let mode: unknown;
  try {
    mode = (JSON.parse(buildInfo) as { mode?: unknown }).mode;
  } catch {
    throw new Error(msg);
  }
  if (mode !== 'production') throw new Error(msg);
}

async function main(): Promise<void> {
  assertProductionBuild(await readFile('build-cache/build-info.json', 'utf8').catch(() => undefined));
  const pkg = JSON.parse(await readFile('package.json', 'utf8')) as { version: string };
  const outFile = path.join('release', `adblocker-${pkg.version}.zip`);
  await zipDist('dist', outFile);
  console.log(`Wrote ${outFile}`);
  const snapFile = path.join('release', `filters-snapshot-${pkg.version}.zip`);
  await zipSnapshot('dist', snapFile);
  console.log(`Wrote ${snapFile}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
