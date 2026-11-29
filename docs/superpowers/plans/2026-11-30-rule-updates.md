# Background Rule Updates Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Installed extensions pick up new hiding and (capped) network rules from the owner's GitHub Pages feed every 6 hours, without a store release.

**Architecture:** A CI job diffs AdGuard's current MV3 list text against each release's bundled snapshot, adds `hotfixes.txt`, sanitises everything, and publishes `feed/v1/<version>.json`. The extension's `RuleUpdater` fetches that file, validates it, stores it, and `EngineController` adds it to the engine config as `customFilters` (converted like user rules), dropping feed network rules if Chrome's dynamic budget overflows.

**Tech Stack:** existing — TypeScript, esbuild build script, Vitest, Playwright smoke, `@adguard/tswebextension` 7.0.1 (`customFilters`), `@adguard/tsurlfilter` `FilterList`, WebCrypto SHA-256 (browser and Node 22).

**Spec:** `docs/superpowers/specs/2026-11-30-rule-updates-design.md` (v1.0 spec: `docs/superpowers/specs/2026-11-29-adblocker-design.md`)

## Global Constraints

- Feed carries hiding + network rules only (owner decision after Task 1 spike): scriptlet rules (`#%#//scriptlet(`, `##+js(`) are stripped/rejected like JS — the engine never runs them from custom filters.
- No remote code: feed rules are data; raw JS rules (`#%#`/`#@%#` not followed by `//scriptlet(`) are stripped by the builder and rejected again in the extension; all feed custom filters use `trusted: false`.
- Feed requests: `GET ${FEED_BASE_URL}/feed/v1/${version}.json`, `cache: 'no-store'`, `credentials: 'omit'`, no query string, 15 s timeout.
- `FEED_BASE_URL` lives in `src/shared/brand.ts`, default `''`; empty ⇒ feature inert (no alarm, no fetch, no UI toggle).
- Interval 6 h; boot fetch only when last attempt > 1 h AND last success > 6 h ago.
- Caps: feed file ≤ 2 MB (builder fails, extension rejects); network-rule lines ≤ 5,000 (hotfixes first, then lists in `RULESET_PRIORITY` order).
- Synthetic filter ids: `100000 + listId` for list diffs, `199999` for hotfixes.
- Feed supports the 3 most recent release versions; stored feed whose `version` ≠ manifest version is discarded.
- New issue kind `'updates'` is user-visible.
- No new manifest permissions. Privacy-policy promise is updated (Task 8), never silently broken.
- Existing tests stay green; commits end with your `Co-Authored-By` trailer; never push.

## Review Focus

1. **Extension updated to a new version while an old feed is stored** → old overlay never applied; fresh fetch. → Task 4 test `discards stored feed for another version`.
2. **Feed down / offline / 404 for many days** → extension keeps working on bundled rules; no user-visible error, no tight retry loop. → Task 4 tests `404 clears nothing but marks attempt` and `boot fetch respects attempt/success windows`.
3. **Malicious or corrupted feed** (JS rule, trusted scriptlet, bad hash, oversize, wrong shape) → nothing from it runs; previous overlay kept; `'updates'` issue. → Task 2 and Task 4 tests.
4. **Dynamic-rule budget exhausted by user rules** → user rules keep working; feed network rules dropped; issue explains. → Task 5 test `retries without feed network rules on dynamic limit`.
5. **User turns updates off** → overlay removed from engine immediately, no more requests; turning back on reapplies the stored feed without a fetch. → Task 6 tests.

---

## File Structure

```
src/shared/feed.ts            FeedFile type, rule classification, sanitiseRules, canonical JSON, sha256
src/background/updates.ts     validateFeed, buildOverlay, RuleUpdater (fetch/store/schedule decisions)
src/background/engine.ts      (modify) buildEngineConfig customFilters param, overlay provider, limit retry
src/background/index.ts       (modify) alarm + boot fetch wiring
src/shared/settings.ts        (modify) ruleUpdatesEnabled
src/shared/types.ts           (modify) 'updates' kind
src/shared/brand.ts           (modify) FEED_BASE_URL
src/shared/messages.ts, src/background/router.ts   (modify) getStatus gains rulesUpdatedAt/updatesAvailable
src/ui/options/tabs/General.tsx, About.tsx         (modify) toggle + "Rules updated"
scripts/feed/diff.ts          addedRules(current, snapshot)
scripts/build-feed.ts         CI entry: download lists, read snapshots + hotfixes, write public-feed/
scripts/fetch-filters.ts      (modify) export download + list URL helpers
scripts/package.ts            (modify) write filters snapshot zip
hotfixes.txt                  owner's hand-written fixes (starts with a comment header only)
.github/workflows/publish-feed.yml
docs/privacy-policy.md, docs/release-checklist.md, README.md   (modify)
tests/shared/feed.test.ts, tests/background/updates.test.ts, tests/scripts/feed-diff.test.ts, tests/scripts/build-feed.test.ts
```

---

### Task 1: Spike — custom filters reach the engine

**Files:** Modify `src/background/engine.ts`, `scripts/build.ts`, `scripts/smoke.ts`; Test `tests/background/engine.test.ts`

**Interfaces:**
- Produces: `buildEngineConfig(s: Settings, userrules: EngineUserrules, customFilters?: EngineCustomFilter[]): Configuration`; `type EngineCustomFilter = { filterId: number; content: string; conversionData: unknown; trusted: false }`; `toEngineCustomFilter(filterId: number, rules: string[]): EngineCustomFilter` (uses `FilterList` like `toEngineUserrules`).

- [ ] **Step 1: Failing tests** in engine.test.ts: `buildEngineConfig(DEFAULT_SETTINGS, ur).customFilters` equals `[]`; with `[toEngineCustomFilter(100002, ['example.org##.ad'])]` the config's `customFilters[0]` has `filterId: 100002`, `trusted: false`, non-empty `content`.
- [ ] **Step 2: Run** `pnpm test tests/background/engine.test.ts` → FAIL.
- [ ] **Step 3: Implement** the param (default `[]`) and `toEngineCustomFilter`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Smoke probe.** Add a dev-only esbuild define `__DEV_CUSTOM_FILTERS__` (JSON string, default `"[]"`, only honoured when not production) that `EngineController.run` passes through `toEngineCustomFilter`. Smoke builds once with a spike filter `100002` containing: `smoke-feed.test##.feed-ad`, `smoke-feed.test#%#//scriptlet('set-constant', 'feedFlag', 'true')`, `||feed-block.test^`; then on a local page at `smoke-feed.test` (use the existing `*.test` host mapping) asserts `.feed-ad` hidden, `window.feedFlag` stays undefined in the main world (scriptlets from custom filters never run), and a fetch to `https://feed-block.test/x.js` fails with `ERR_BLOCKED_BY_CLIENT`.
- [ ] **Step 6: Run** `pnpm build && pnpm smoke`. Expected: all previous checks + 3 new PASS. RESULT (recorded): hiding and network PASS, scriptlet does not run (engine policy). Owner chose hiding + network only: assert the scriptlet does NOT run (`window.feedFlag` undefined) as a documented limitation check.
- [ ] **Step 7: Commit** `feat(engine): pass custom filters to the engine (spike verified in smoke)`.

---

### Task 2: Feed core (shared)

**Files:** Create `src/shared/feed.ts`; Test `tests/shared/feed.test.ts`

**Interfaces:**
- Consumes: `validateCustomRules` (`src/shared/rules.ts`).
- Produces:
  ```ts
  export interface FeedFile { schema: 1; version: string; generatedAt: string; lists: Record<string, string[]>; hotfixes: string[]; sha256: string }
  export const FEED_MAX_BYTES = 2 * 1024 * 1024;
  export function isNetworkRule(rule: string): boolean;        // not cosmetic (##, #@#, #?#, #$#, #@$#, #%#, #@%#, $$, #$?#) and not comment
  export function isJsRule(rule: string): boolean;             // #%#/#@%# not followed by //scriptlet(
  export function isScriptletRule(rule: string): boolean;      // #%#//scriptlet(, #@%#//scriptlet(, ##+js(, #@#+js(
  export function sanitiseRules(lines: string[]): { rules: string[]; dropped: number };  // trims, drops blank/!-comments/JS/scriptlet/invalid, dedupes (order kept)
  export function canonicalFeedBody(f: Omit<FeedFile, 'sha256'>): string;  // JSON.stringify with keys in fixed order schema,version,generatedAt,lists(sorted keys),hotfixes
  export async function sha256Hex(text: string): Promise<string>;           // globalThis.crypto.subtle
  ```

- [ ] **Step 1: Failing tests:**
  - `isNetworkRule`: true for `||ads.example^`, `@@||ok.example^$document`, `/banner\d+/`; false for `example.com##.ad`, `example.com#%#//scriptlet('x')`, `example.com$$script`, `! comment`.
  - `isJsRule('a.com#%#alert(1)')` true; `isJsRule("a.com#%#//scriptlet('abort-on-property-read','x')")` false; `isJsRule('a.com#@%#x()')` true.
  - `isScriptletRule("a.com#%#//scriptlet('set-constant','a','1')")` true; uBO form `a.com##+js(set-constant, a, 1)` true; `a.com##.ad` false.
  - `sanitiseRules(['', '! c', '||a.com^', '||a.com^', 'b.com#%#alert(1)', "c.com#%#//scriptlet('set-constant','x','1')", '##', 'd.com##.ad'])` → `{ rules: ['||a.com^', 'd.com##.ad'], dropped: 4 }` (duplicate counted as dropped; blank and comment not counted).
  - `canonicalFeedBody` is identical for `lists: {'18': [...], '2': [...]}` and `{'2': [...], '18': [...]}`.
  - `sha256Hex('abc')` = `ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad`.
- [ ] **Step 2: Run → FAIL. Step 3: Implement** (reuse `validateCustomRules` per line for validity). **Step 4: Run → PASS.**
- [ ] **Step 5: Commit** `feat(feed): shared feed format, rule classification and sanitising`.

---

### Task 3: Feed builder (CI side) and release snapshots

**Files:** Create `scripts/feed/diff.ts`, `scripts/build-feed.ts`, `hotfixes.txt`; Modify `scripts/fetch-filters.ts` (export `download(url)` and `filterTextUrl(id)`), `scripts/package.ts`, `package.json` (`"feed": "tsx scripts/build-feed.ts"`), `.gitignore` (`public-feed/`, `feed-snapshots/`); Test `tests/scripts/feed-diff.test.ts`, `tests/scripts/build-feed.test.ts`

**Interfaces:**
- Consumes: Task 2 exports; `FILTER_CATALOG`.
- Produces: `addedRules(current: string, snapshot: string): string[]` (lines in current not in snapshot; ignores blank lines, `!` comments and `[Adblock…]` headers; order of current kept); `buildFeedFile(opts: { version: string; generatedAt: string; current: Record<number, string>; snapshot: Record<number, string>; hotfixesText: string }): Promise<{ feed: FeedFile; hotfixErrors: string[] }>`; CLI `pnpm feed` reads `feed-snapshots/<version>/filter_<id>.txt` for every version dir present (CI keeps only the 3 newest), downloads current list text, reads `hotfixes.txt`, writes `public-feed/feed/v1/<version>.json`, exits non-zero on any hotfix error or a file > `FEED_MAX_BYTES`. `pnpm release` additionally writes `release/filters-snapshot-<version>.zip` containing `dist/filters/filter_*.txt` at the zip root.

- [ ] **Step 1: Failing tests:**
  - `addedRules('! v2\n||a^\n||b^\n', '! v1\n||a^\n')` → `['||b^']`; changed rule `'||a^$third-party'` vs `'||a^'` → `['||a^$third-party']`; empty snapshot → all non-comment lines.
  - `buildFeedFile` with current `{2: '||a^\n||b^\nb.com#%#alert(1)\n'}`, snapshot `{2: '||a^\n'}`, hotfixes `'! mine\nx.com##.nag\n'` → `feed.lists['2']` = `['||b^']`, `feed.hotfixes` = `['x.com##.nag']`, `feed.sha256` = `await sha256Hex(canonicalFeedBody(feed without sha256))`, `hotfixErrors` empty; lists with no added rules are omitted from `lists`.
  - hotfixes `'x.com#%#alert(1)\n'` → `hotfixErrors` has one entry naming line 1.
  - snapshot zip test (extend `tests/scripts/package.test.ts`): `zipSnapshot(distDir, out)` includes only `filters/filter_*.txt` files, stored at zip root as `filter_<id>.txt`.
- [ ] **Step 2: Run → FAIL. Step 3: Implement. Step 4: Run → PASS.**
- [ ] **Step 5: `hotfixes.txt`** — comment header only: what it's for, syntax pointer ("same syntax as Custom rules; JavaScript rules are rejected"), "test in Settings → Custom rules first".
- [ ] **Step 6: Manual run** with a local snapshot: `pnpm release` → unzip `release/filters-snapshot-0.1.0.zip` into `feed-snapshots/0.1.0/` → `pnpm feed` → `public-feed/feed/v1/0.1.0.json` exists, < 2 MB, prints rule counts per list.
- [ ] **Step 7: Commit** `feat(feed): feed builder, list diffing and release snapshots`.

---

### Task 4: Extension-side updater

**Files:** Create `src/background/updates.ts`; Test `tests/background/updates.test.ts`

**Interfaces:**
- Consumes: Task 2 exports; `RULESET_PRIORITY` (`budget.ts`); `toEngineCustomFilter` (Task 1).
- Produces:
  ```ts
  export type FeedCheck = { ok: true; feed: FeedFile; droppedRules: number } | { ok: false; reason: string };
  export async function validateFeed(bodyText: string, expectedVersion: string): Promise<FeedCheck>;  // size, JSON, shape, version, sha256, re-sanitise each rule
  export interface Overlay { filters: EngineCustomFilter[]; droppedNetwork: number }
  export function buildOverlay(feed: FeedFile, enabledListIds: number[], opts?: { networkCap?: number; includeNetwork?: boolean }): Overlay;
  export interface StoredUpdates { version: string; feed: FeedFile | null; lastAttempt: number; lastSuccess: number }
  export interface UpdaterDeps {
    baseUrl: string; version: string; now(): number;
    fetchText(url: string): Promise<{ status: number; text: string }>;   // index.ts implements with fetch + 15s AbortController
    store: { get(): Promise<StoredUpdates | undefined>; set(v: StoredUpdates): Promise<void> };
  }
  export class RuleUpdater {
    constructor(deps: UpdaterDeps);
    current(): Promise<FeedFile | null>;          // null when stored version ≠ deps.version
    shouldFetchOnBoot(): Promise<boolean>;        // lastAttempt > 1h ago && lastSuccess > 6h ago
    fetchNow(): Promise<{ changed: boolean; issue?: EngineIssue }>;  // serialised; 404 → feed null, changed if it was non-null; invalid → keep previous, issue kind 'updates'
    lastSuccess(): Promise<number | null>;
  }
  ```

- [ ] **Step 1: Failing tests** (fake deps, fixed clock):
  - `validateFeed` rejects: non-JSON, `schema: 2`, version `'0.0.9'` vs expected `'0.1.0'`, wrong sha256, body > `FEED_MAX_BYTES`; accepts a correct file; a feed whose `lists['2']` contains `'a.com#%#alert(1)'` (hash recomputed to match) → ok with `droppedRules: 1` and the JS rule absent.
  - `buildOverlay(feed with lists {'2': ['||n1^','a.com##.x'], '19': ['||n2^']}, hotfixes ['||h^','h.com##.y'], enabled [2])` → filter ids `[100002, 199999]` (list 19 disabled → absent), all `trusted: false`; with `networkCap: 2` → hotfix `||h^` kept, list rule `||n1^` kept, nothing more; with `networkCap: 1` → only `||h^` network rule kept, `droppedNetwork: 1`, cosmetic rules all kept; `includeNetwork: false` → no network rules at all, cosmetic kept.
  - `discards stored feed for another version`: store has `{ version: '0.0.9', feed: F }`, deps.version `'0.1.0'` → `current()` is `null`.
  - `404 clears nothing but marks attempt`: no stored feed, fetch 404 → `changed: false`, store `lastAttempt` = now, `lastSuccess` unchanged; with a stored feed for this version, 404 → `feed: null`, `changed: true`.
  - invalid body with a stored good feed → stored feed unchanged, `issue.kind === 'updates'`.
  - `boot fetch respects attempt/success windows`: (attempt 30 min ago, success 7 h ago) → false; (attempt 2 h ago, success 7 h ago) → true; (attempt 2 h ago, success 3 h ago) → false; nothing stored → true.
  - concurrent `fetchNow()` ×2 → `fetchText` called once at a time (serialised; second call runs after first).
  - request URL is exactly `${baseUrl}/feed/v1/0.1.0.json`.
- [ ] **Step 2: Run → FAIL. Step 3: Implement. Step 4: Run → PASS.**
- [ ] **Step 5: Commit** `feat(updates): validate, store and overlay the rule feed`.

---

### Task 5: Engine integration and budget fallback

**Files:** Modify `src/background/engine.ts`, `src/shared/types.ts`; Test `tests/background/engine.test.ts`, `tests/shared/types.test.ts`

**Interfaces:**
- Consumes: `buildOverlay`, `RuleUpdater.current` (Task 4).
- Produces: `EngineController` constructor gains optional third param `overlay?: (s: Settings, includeNetwork: boolean) => Promise<Overlay | null>`; `EngineIssue['kind']` gains `'updates'` and it is in `USER_VISIBLE`. Task 1's dev define path is replaced by this provider (keep the define only as a smoke-time way to inject, implemented as an overlay provider in index.ts).

- [ ] **Step 1: Failing tests:**
  - overlay provider returning 1 filter → `engine.start` called with `customFilters.length === 1`.
  - `retries without feed network rules on dynamic limit`: fake engine's first `configure` resolves `{ dynamicRules: { limitations: [new Error('MAX_NUMBER_OF_DYNAMIC_RULES')] } }`, second resolves `{}` → provider called with `includeNetwork: true` then `false`; second config used; returned issues contain `{ kind: 'updates', message: "Some update rules were skipped (Chrome's rule limit)" }` and not the original limit issue.
  - overlay `droppedNetwork > 0` (cap) → same `'updates'` message in issues, no retry.
  - provider throws → apply proceeds with no custom filters; issue `{ kind: 'updates', ... }` logged and returned.
  - `userVisibleIssues([{kind:'updates',message:'m'}])` keeps it.
- [ ] **Step 2: Run → FAIL. Step 3: Implement** (retry at most once per apply, inside the serialised `run`). **Step 4: Run → PASS** (all engine/bootstrap tests).
- [ ] **Step 5: Commit** `feat(engine): apply feed overlay and fall back when the dynamic budget is full`.

---

### Task 6: Settings, scheduling and status

**Files:** Modify `src/shared/settings.ts`, `src/shared/brand.ts`, `src/background/index.ts`, `src/background/router.ts`, `src/shared/messages.ts`, `scripts/build.ts` (dev-only define `__DEV_FEED_BASE_URL__` overriding `FEED_BASE_URL` when not production); Test `tests/shared/settings.test.ts`, `tests/background/router.test.ts`, `tests/background/updates.test.ts`

**Interfaces:**
- Produces: `Settings.ruleUpdatesEnabled: boolean` (default `true`; `mergeSettings` fills it for old stored settings); `FEED_BASE_URL = ''`; `ensureUpdatesAlarm(alarms): Promise<void>` (alarm `'rule-updates'`, `periodInMinutes: 360`, create-if-absent / recreate on period mismatch — same pattern as `ensureStatsAlarm`); `getStatus` response becomes `{ issues: EngineIssue[]; updatesAvailable: boolean; rulesUpdatedAt: number | null }` (`updatesAvailable` = `FEED_BASE_URL !== ''`).

- [ ] **Step 1: Failing tests:**
  - `mergeSettings({})` has `ruleUpdatesEnabled: true`; `mergeSettings({ ruleUpdatesEnabled: 'no' })` → `true`; `false` kept.
  - router `getStatus` returns `updatesAvailable` and `rulesUpdatedAt` from injected deps.
  - `ensureUpdatesAlarm`: absent → created with 360; existing 360 → untouched; existing 60 → recreated.
- [ ] **Step 2: Run → FAIL. Step 3: Implement**, wiring in index.ts (all listeners stay synchronous at top level):
  - Construct `RuleUpdater` only when the effective base URL is non-empty; overlay provider returns `null` when `!settings.ruleUpdatesEnabled` or no updater.
  - `onAlarm('rule-updates')` → if enabled: `fetchNow()`; if `changed` → `applyAndRefresh(await loadSettings())`; if `issue` → surfaced via the controller's next apply (store it on the updater and have the overlay provider append it) — keep it simple and tested.
  - Boot: after bootstrap, if enabled and `shouldFetchOnBoot()` → same as alarm path.
  - Settings change toggling `ruleUpdatesEnabled` already re-applies through the mutator; turning on with no stored feed triggers `fetchNow()` once (from the mutator's after-apply hook in index.ts).
  - `ensureUpdatesAlarm` only when updater exists; clear the alarm when `FEED_BASE_URL` is empty.
- [ ] **Step 4: Run → PASS**, `pnpm typecheck`.
- [ ] **Step 5: Commit** `feat(updates): schedule feed fetches and expose update status`.

---

### Task 7: Settings UI

**Files:** Modify `src/ui/options/tabs/General.tsx`, `src/ui/options/tabs/About.tsx`, `src/ui/options/OptionsApp.tsx` (status fetch), `src/ui/options/logic.ts`; Test `tests/ui/optionsLogic.test.ts`

**Interfaces:**
- Consumes: `getStatus` (`updatesAvailable`, `rulesUpdatedAt`), `updateSettings({ ruleUpdatesEnabled })`.
- Produces: `formatUpdatedAt(ts: number | null, now: number): string` → `'Not yet updated'` for null; `'Updated just now'` (< 1 min), `'Updated 5 minutes ago'`, `'Updated 3 hours ago'`, `'Updated 2 days ago'`.

- [ ] **Step 1: Failing tests** for `formatUpdatedAt` with those exact strings (1 minute → "Updated 1 minute ago", 1 hour → "Updated 1 hour ago").
- [ ] **Step 2: Run → FAIL. Step 3: Implement**: General tab row (only when `updatesAvailable`) — label "Download rule updates", description "Gets new fixes for sites between releases. Downloads a small rules file from <host of FEED_BASE_URL>; sends nothing about you.", existing Toggle component; About tab line under the version (only when `updatesAvailable`): `formatUpdatedAt(...)`. Match the redesign's style (rows with hairlines, muted description).
- [ ] **Step 4: Run → PASS.**
- [ ] **Step 5: Smoke screenshots** `options-general-light.png` / `options-about-light.png` refreshed with a dev feed URL set (Task 8 sets up the smoke feed server; if doing this task first, temporarily build with `__DEV_FEED_BASE_URL__`).
- [ ] **Step 6: Commit** `feat(ui): rule update toggle and last-updated status`.

---

### Task 8: End-to-end smoke, CI workflow, docs

**Files:** Modify `scripts/smoke.ts`, `docs/privacy-policy.md`, `docs/release-checklist.md`, `README.md`; Create `.github/workflows/publish-feed.yml`

- [ ] **Step 1: Smoke (replaces Task 1's define-based probe):** the smoke server also serves `/feed/v1/<version>.json`. Build with `__DEV_FEED_BASE_URL__` pointing at it (dev build). Generate the feed with `buildFeedFile` (current = snapshot + spike rules from Task 1 Step 5, hotfixes = `smoke-feed.test##.hotfix-ad`). Trigger a fetch (worker eval: dispatch the alarm handler or call a read-only-safe debug hook `__fetchRuleUpdatesNow`, dev builds only) and assert: `.feed-ad` and `.hotfix-ad` hidden, `feed-block.test` blocked; then serve a feed whose hash is wrong → previous rules still active and `getStatus.issues` has kind `'updates'`; then serve a feed containing `smoke-feed.test#%#window.jsRan=true` and a scriptlet rule with a valid hash → neither runs (`window.jsRan`, `window.feedFlag` undefined); then turn `ruleUpdatesEnabled` off via `updateSettings` → `.feed-ad` visible after reload.
- [ ] **Step 2: Run** `pnpm build && pnpm smoke` → all PASS.
- [ ] **Step 3: Workflow** `publish-feed.yml`: `on: schedule '17 */6 * * *'`, `workflow_dispatch`, `push` to `main` with `paths: [hotfixes.txt]`; `permissions: { contents: read, pages: write, id-token: write }`; steps: checkout, pnpm/action-setup@v4, setup-node@v4 (22, cache pnpm), `pnpm install --frozen-lockfile`, download the 3 newest releases' `filters-snapshot-*.zip` assets with `gh release list/download` (env `GH_TOKEN: ${{ github.token }}`) into `feed-snapshots/<version>/`, `pnpm feed`, `actions/upload-pages-artifact@v3` (path `public-feed`), `actions/deploy-pages@v4`. Validate YAML parses (js-yaml from node_modules).
- [ ] **Step 4: Docs:**
  - privacy-policy.md: replace the "no network requests" statement with the spec §8 text (host shown as "the address set in the extension, a GitHub Pages site").
  - release-checklist.md: new "Rule updates" section — enable GitHub Pages (source: GitHub Actions); set `FEED_BASE_URL` (e.g. `https://<user>.github.io/<repo>`) before the first feed-capable release; attach `release/filters-snapshot-<version>.zip` to every GitHub Release; how to ship a hotfix (edit `hotfixes.txt`, push to main, live within minutes); the first end-to-end run once the repo exists.
  - README.md: feature paragraph + hotfix workflow.
- [ ] **Step 5: Final verification** `pnpm typecheck && pnpm test && pnpm filters && pnpm release && pnpm smoke` (release build: confirm no `__fetchRuleUpdatesNow` / dev define code and no feed requests when `FEED_BASE_URL` is empty — grep `dist/background.js`).
- [ ] **Step 6: Commit** `feat(updates): end-to-end smoke, feed publishing workflow and docs`.
