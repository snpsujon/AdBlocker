import { access, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { convertFilters } from '@adguard/dnr-converter/cli';
import { copyWar } from '@adguard/tswebextension/cli';
import { getFilterName } from '@adguard/tswebextension/mv3/utils';
import { DEFAULT_FILTER_IDS, FILTER_CATALOG } from '../src/shared/filters';
import { extractNonBlockIds } from './non-block-ids';
import { extractScriptRules, renderLocalScriptRules } from './local-script-rules';
import { assertDefaultBudget, DEFAULT_SET_LIMIT } from './rule-counts';
import { collectRedirectPaths } from './redirects';

const BASE_URL = 'https://filters.adtidy.org/extension/chromium-mv3';
const METADATA_URL = `${BASE_URL}/filters.js`; // .js for CDN caching; the body is JSON
const FILTERS_DIR = 'build-cache/filters';
const DECLARATIVE_DIR = `${FILTERS_DIR}/declarative`;
const WAR_DIR = 'build-cache/web-accessible-resources';
const WAR_REDIRECTS_DIR = `${WAR_DIR}/redirects`;
const RESOURCES_DIR = '/web-accessible-resources/redirects';
const LOCAL_SCRIPT_RULES = 'build-cache/local-script-rules.js';

export function filterTextUrl(id: number): string {
  return `${BASE_URL}/filters/${id}.txt`;
}

/**
 * Download a URL as text; abort on non-200 or empty body so a partial list never ships.
 * Network errors, 429 and 5xx are retried (filters.adtidy.org drops connections now and then);
 * other statuses and empty bodies fail at once.
 */
export async function download(
  url: string,
  opts: { attempts?: number; delayMs?: number; fetchImpl?: typeof fetch } = {},
): Promise<string> {
  const { attempts = 4, delayMs = 3000, fetchImpl = fetch } = opts;
  for (let attempt = 1; ; attempt++) {
    let res: Response;
    try {
      res = await fetchImpl(url);
    } catch (e) {
      if (attempt >= attempts) throw new Error(`Download failed after ${attempts} attempts (${e instanceof Error ? e.message : String(e)}): ${url}`);
      console.warn(`Download attempt ${attempt} failed (${e instanceof Error ? e.message : String(e)}), retrying: ${url}`);
      await new Promise((r) => setTimeout(r, delayMs * attempt));
      continue;
    }
    if ((res.status === 429 || res.status >= 500) && attempt < attempts) {
      console.warn(`Download attempt ${attempt} got HTTP ${res.status}, retrying: ${url}`);
      await new Promise((r) => setTimeout(r, delayMs * attempt));
      continue;
    }
    if (res.status !== 200) throw new Error(`Download failed (HTTP ${res.status}): ${url}`);
    const body = await res.text();
    if (!body.trim()) throw new Error(`Download returned an empty body: ${url}`);
    return body;
  }
}

/**
 * convertFilters() runs path.resolve(cwd, resourcesDir) on the web-accessible-resources
 * path and then requires a leading '/'. On Windows that yields 'C:\web-accessible-resources...'
 * and the converter throws. The value is only embedded in redirect rules as a URL path, so
 * keep it verbatim while the converter runs.
 */
async function withPosixResourcesPath<T>(fn: () => Promise<T>): Promise<T> {
  const original = path.resolve;
  path.resolve = ((...segments: string[]) =>
    segments[segments.length - 1] === RESOURCES_DIR ? RESOURCES_DIR : original(...segments)) as typeof path.resolve;
  try {
    return await fn();
  } finally {
    path.resolve = original;
  }
}

async function main(): Promise<void> {
  // Start clean so a failed run can't leave a mix of old and new lists.
  await rm(FILTERS_DIR, { recursive: true, force: true });
  await rm(WAR_DIR, { recursive: true, force: true });
  await rm(LOCAL_SCRIPT_RULES, { force: true });
  await mkdir(FILTERS_DIR, { recursive: true });

  console.info(`Downloading filter metadata ${METADATA_URL}`);
  const metadataText = await download(METADATA_URL);
  const metadata = JSON.parse(metadataText) as { filters?: Array<{ filterId: number }> };
  const known = new Set((metadata.filters ?? []).map(f => f.filterId));
  const missing = FILTER_CATALOG.map(f => f.id).filter(id => !known.has(id));
  if (missing.length > 0) {
    throw new Error(`Filter ids missing from AdGuard metadata: ${missing.join(', ')}`);
  }
  await writeFile(path.join(FILTERS_DIR, 'filters.json'), metadataText);

  for (const { id } of FILTER_CATALOG) {
    const url = filterTextUrl(id);
    console.info(`Downloading ${url}`);
    await writeFile(path.join(FILTERS_DIR, getFilterName(id)), await download(url));
  }

  // I1: JS rules of the bundled lists become local functions the engine is allowed to run.
  const scripts: string[] = [];
  for (const { id } of FILTER_CATALOG) {
    scripts.push(...extractScriptRules(await readFile(path.join(FILTERS_DIR, getFilterName(id)), 'utf8')));
  }
  const local = renderLocalScriptRules(scripts);
  await writeFile(LOCAL_SCRIPT_RULES, local.source);
  console.info(`Local script rules: ${local.included} bundled, ${local.skipped.length} skipped (not valid strict-mode JS).`);
  for (const s of local.skipped) console.warn(`  skipped: ${s.slice(0, 120)}`);

  await withPosixResourcesPath(() =>
    convertFilters(FILTERS_DIR, RESOURCES_DIR, DECLARATIVE_DIR, { debug: false, prettifyJson: false }),
  );

  const nonBlockIds: Record<string, number[]> = {};
  const ruleCounts: Record<number, number> = {};
  const redirectPaths = new Set<string>();
  for (const { id } of FILTER_CATALOG) {
    const key = `ruleset_${id}`;
    const file = path.join(DECLARATIVE_DIR, key, `${key}.json`);
    const rules = JSON.parse(await readFile(file, 'utf8')) as Array<{
      id: number;
      action: { type: string; redirect?: { extensionPath?: string; transform?: unknown; regexSubstitution?: string; url?: string } };
    }>;
    nonBlockIds[key] = extractNonBlockIds(rules);
    ruleCounts[id] = rules.length;
    for (const p of collectRedirectPaths(rules)) redirectPaths.add(p);
  }
  // M1: stats count only real blocks; these rule ids (allow, header/URL changes...) are skipped.
  await writeFile(path.join(FILTERS_DIR, 'non-block-ids.json'), JSON.stringify(nonBlockIds));
  // C2: the worker trims lists to Chrome's live static rule budget using these counts.
  await writeFile(path.join(FILTERS_DIR, 'rule-counts.json'), JSON.stringify(ruleCounts));
  const defaultTotal = assertDefaultBudget(ruleCounts, DEFAULT_FILTER_IDS);
  console.info(`Rule budget: default lists use ${defaultTotal} static rules (limit ${DEFAULT_SET_LIMIT}).`);

  // copyWar writes <dest>/redirects.yml and <dest>/redirects/<files>, which matches the
  // '/web-accessible-resources/redirects/<file>' paths embedded in the rulesets.
  await copyWar(WAR_DIR);
  const redirects = await readdir(WAR_REDIRECTS_DIR);
  if (redirects.length === 0) throw new Error(`copyWar produced no files in ${WAR_REDIRECTS_DIR}`);
  const missingPaths: string[] = [];
  for (const p of redirectPaths) {
    try {
      await access(path.join('build-cache', p));
    } catch {
      missingPaths.push(p);
    }
  }
  if (missingPaths.length > 0) {
    throw new Error(`Redirect resources referenced by rulesets but missing under build-cache/: ${missingPaths.join(", ")}`);
  }
  console.info(`Redirect check: ${redirectPaths.size} distinct extensionPaths all present.`);
  console.info(`Done: ${FILTER_CATALOG.length} filters, ${redirects.length} redirect resources.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(err => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
