import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync, type Zippable } from 'fflate';

async function collect(root: string, dir: string, out: Zippable): Promise<void> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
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

async function main(): Promise<void> {
  const pkg = JSON.parse(await readFile('package.json', 'utf8')) as { version: string };
  const outFile = path.join('release', `adblocker-${pkg.version}.zip`);
  await zipDist('dist', outFile);
  console.log(`Wrote ${outFile}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
