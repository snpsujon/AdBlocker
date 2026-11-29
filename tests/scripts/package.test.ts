import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { unzipSync } from 'fflate';
import { zipDist, zipSnapshot, assertProductionBuild, isPackagedTopLevel } from '../../scripts/package';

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

test('skips _metadata and other reserved top-level _ entries, keeps _locales and nested _ files', async () => {
  const tmp = await mkdtemp(path.join(tmpdir(), 'zipdist-'));
  try {
    const dist = path.join(tmp, 'dist');
    for (const d of ['_metadata', '_locales/en', '_other', 'a/_nested']) await mkdir(path.join(dist, d), { recursive: true });
    await writeFile(path.join(dist, 'manifest.json'), '{}');
    await writeFile(path.join(dist, '_metadata', 'verified_contents.json'), '{}');
    await writeFile(path.join(dist, '_other', 'x.txt'), 'x');
    await writeFile(path.join(dist, '_top.txt'), 'x');
    await writeFile(path.join(dist, '_locales', 'en', 'messages.json'), '{}');
    await writeFile(path.join(dist, 'a', '_nested', 'ok.js'), '1');
    const out = path.join(tmp, 'x.zip');
    await zipDist(dist, out);
    expect(Object.keys(unzipSync(new Uint8Array(await readFile(out)))).sort()).toEqual([
      '_locales/en/messages.json', 'a/_nested/ok.js', 'manifest.json',
    ]);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});

test('isPackagedTopLevel', () => {
  expect(isPackagedTopLevel('_metadata')).toBe(false);
  expect(isPackagedTopLevel('_locales')).toBe(true);
  expect(isPackagedTopLevel('filters')).toBe(true);
});

test('package error message is plain ASCII', () => {
  expect(() => assertProductionBuild(undefined)).toThrow('dist/ is a development build - run pnpm release');
});

test('assertProductionBuild accepts production, rejects development or missing', () => {
  expect(() => assertProductionBuild('{"mode":"production","builtAt":"x"}')).not.toThrow();
  expect(() => assertProductionBuild('{"mode":"development"}')).toThrow(/pnpm release/);
  expect(() => assertProductionBuild(undefined)).toThrow(/pnpm release/);
  expect(() => assertProductionBuild('not json')).toThrow(/pnpm release/);
});

test('zipSnapshot stores only filters/filter_*.txt at the zip root', async () => {
  const tmp = await mkdtemp(path.join(tmpdir(), 'zipsnap-'));
  try {
    const dist = path.join(tmp, 'dist');
    await mkdir(path.join(dist, 'filters', 'declarative'), { recursive: true });
    await writeFile(path.join(dist, 'manifest.json'), '{}');
    await writeFile(path.join(dist, 'filters', 'filter_2.txt'), '||a^');
    await writeFile(path.join(dist, 'filters', 'filter_14.txt'), '||b^');
    await writeFile(path.join(dist, 'filters', 'filters.json'), '{}');
    await writeFile(path.join(dist, 'filters', 'declarative', 'filter_9.txt'), 'x');
    const out = path.join(tmp, 'out', 's.zip');
    await zipSnapshot(dist, out);
    const entries = unzipSync(new Uint8Array(await readFile(out)));
    expect(Object.keys(entries).sort()).toEqual(['filter_14.txt', 'filter_2.txt']);
    expect(Buffer.from(entries['filter_2.txt']).toString()).toBe('||a^');
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});
