import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FILTER_CATALOG } from '../src/shared/filters';
import { canonicalFeedBody, FEED_MAX_BYTES, feedRuleKind, sanitiseRules, sha256Hex, type FeedFile } from '../src/shared/feed';
import { addedRules } from './feed/diff';
import { download, filterTextUrl } from './fetch-filters';

export interface BuildFeedOptions {
  version: string;
  generatedAt: string;
  current: Record<number, string>;
  snapshot: Record<number, string>;
  hotfixesText: string;
}

const SNAPSHOT_DIR = 'feed-snapshots';
const OUT_DIR = 'public-feed/feed/v1';

/** Pure: diffs each list against its release snapshot and validates hotfixes. */
export async function buildFeedFile(
  opts: BuildFeedOptions,
): Promise<{ feed: FeedFile; hotfixErrors: string[] }> {
  const lists: Record<string, string[]> = {};
  for (const key of Object.keys(opts.current)) {
    const id = Number(key);
    const snap = opts.snapshot[id];
    if (snap === undefined) continue; // no baseline for this list in the release: nothing to diff against
    const { rules } = sanitiseRules(addedRules(opts.current[id], snap));
    if (rules.length > 0) lists[String(id)] = rules;
  }

  const hotfixErrors: string[] = [];
  opts.hotfixesText.split('\n').forEach((raw, i) => {
    const line = raw.replace(/\r$/, '').trim();
    if (line === '' || line.startsWith('!')) return;
    if (feedRuleKind(line) === 'rejected') {
      hotfixErrors.push(
        `line ${i + 1}: ${line} (not an allowed hiding or network rule; JavaScript, scriptlets, CSS injection, HTML filtering and $replace are rejected)`,
      );
    }
  });
  const hotfixes = sanitiseRules(opts.hotfixesText.split('\n')).rules;

  const body = { schema: 1 as const, version: opts.version, generatedAt: opts.generatedAt, lists, hotfixes };
  const feed: FeedFile = { ...body, sha256: await sha256Hex(canonicalFeedBody(body)) };
  return { feed, hotfixErrors };
}

async function main(): Promise<void> {
  const versions = (await readdir(SNAPSHOT_DIR, { withFileTypes: true }).catch(() => []))
    .filter((e) => e.isDirectory())
    .map((e) => e.name);
  if (versions.length === 0) throw new Error(`No snapshots found under ${SNAPSHOT_DIR}/<version>/`);

  const current: Record<number, string> = {};
  for (const { id } of FILTER_CATALOG) current[id] = await download(filterTextUrl(id));
  const hotfixesText = await readFile('hotfixes.txt', 'utf8').catch(() => '');
  const generatedAt = new Date().toISOString();

  await mkdir(OUT_DIR, { recursive: true });
  let failed = false;
  for (const version of versions) {
    const snapshot: Record<number, string> = {};
    for (const { id } of FILTER_CATALOG) {
      const text = await readFile(path.join(SNAPSHOT_DIR, version, `filter_${id}.txt`), 'utf8').catch(() => undefined);
      if (text !== undefined) snapshot[id] = text;
    }
    const { feed, hotfixErrors } = await buildFeedFile({ version, generatedAt, current, snapshot, hotfixesText });
    for (const e of hotfixErrors) console.error(`hotfixes.txt ${e}`);
    if (hotfixErrors.length > 0) failed = true;

    const json = JSON.stringify(feed);
    const bytes = Buffer.byteLength(json);
    if (bytes > FEED_MAX_BYTES) {
      console.error(`${version}: feed is ${bytes} bytes, over the ${FEED_MAX_BYTES} byte limit`);
      failed = true;
    }
    await writeFile(path.join(OUT_DIR, `${version}.json`), json);
    const counts = Object.entries(feed.lists).map(([id, r]) => `${id}=${r.length}`).join(' ') || 'none';
    console.info(`${version}: ${bytes} bytes; list additions: ${counts}; hotfixes: ${feed.hotfixes.length}`);
  }
  if (failed) process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
