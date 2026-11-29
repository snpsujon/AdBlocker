import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { unzipSync } from 'fflate';
import { zipDist, assertProductionBuild } from '../../scripts/package';

test('zips dist contents at the archive root with no dist/ prefix', async () => {
  const tmp = await mkdtemp(path.join(tmpdir(), 'zipdist-'));
  try {
    const dist = path.join(tmp, 'dist');
    await mkdir(path.join(dist, 'a'), { recursive: true });
    await writeFile(path.join(dist, 'manifest.json'), '{"name":"x"}');
    await writeFile(path.join(dist, 'a', 'b.js'), 'console.log(1);');
    const out = path.join(tmp, 'out', 'x.zip');
    await zipDist(dist, out);
    const entries = unzipSync(new Uint8Array(await readFile(out)));
    expect(Object.keys(entries).sort()).toEqual(['a/b.js', 'manifest.json']);
    expect(Buffer.from(entries['a/b.js']).toString()).toBe('console.log(1);');
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});

test('assertProductionBuild accepts production, rejects development or missing', () => {
  expect(() => assertProductionBuild('{"mode":"production","builtAt":"x"}')).not.toThrow();
  expect(() => assertProductionBuild('{"mode":"development"}')).toThrow(/pnpm release/);
  expect(() => assertProductionBuild(undefined)).toThrow(/pnpm release/);
  expect(() => assertProductionBuild('not json')).toThrow(/pnpm release/);
});
