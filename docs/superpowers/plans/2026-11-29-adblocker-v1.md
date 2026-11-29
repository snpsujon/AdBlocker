# AdBlocker v1.0 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Chrome Manifest V3 ad blocker with every "premium" competitor feature free — ads/trackers/malware blocking, cookie-banner hiding, distraction control, popup with counts and per-site pause, allowlist, custom rules, element picker, dark mode — ready to submit to the Chrome Web Store.

**Architecture:** AdGuard's `@adguard/tswebextension/mv3` engine runs in the service worker and does all filtering. Filter lists are downloaded and converted to DNR rulesets **at build time only**; the shipped extension makes no network requests of its own. Our code is a thin layer: a `Settings` object in `chrome.storage.local` is the single source of truth, a pure `buildEngineConfig(settings)` turns it into the engine's `Configuration`, and React pages talk to the service worker through a typed message protocol.

**Tech Stack:** TypeScript 5, Node ≥ 22, pnpm, esbuild (build script run with `tsx`), React 18.3.1, Vitest, `@adguard/tswebextension` 7.0.1, `@adguard/dnr-converter` (the version `tswebextension` depends on, ^2.1.1), `tldts` for domains.

**Spec:** `docs/superpowers/specs/2026-11-29-adblocker-design.md`

## Global Constraints

- Manifest V3 only; `minimum_chrome_version: "121"`.
- License GPL-3.0-only; `LICENSE` file at repo root; `"license": "GPL-3.0-only"` in package.json.
- **No runtime network requests** by our code in v1.0. No analytics, telemetry or remote code. Only the build scripts touch the network.
- Working name `AdBlocker` everywhere (manifest `name`, page titles) — must stay a single constant `EXTENSION_NAME` in `src/shared/brand.ts` so the owner's final name is a one-line change. Never use Adblock Plus / AdBlock / AdGuard / uBlock names or logos in UI or listing (crediting AdGuard as the engine in About/README is fine and required by attribution).
- Pin exact versions in package.json (no `^`/`~`) for `@adguard/*` packages.
- Engine `start`/`configure` errors are **returned, not thrown** — every call's result goes through `summarizeResult` (Task 4).
- English only in v1.0; no `_locales`.
- Errors in background code are logged with `console.error` and surfaced to UI as `EngineIssue`s; never swallowed silently.

## Review Focus

1. **Service worker restarts** (Chrome kills idle MV3 workers after ~30 s): the engine must be started on *every* worker boot, not only `onInstalled`, and no state may live only in memory. → Task 4 test `bootstrap starts engine without an install event`.
2. **Popup on pages the extension can't touch** (`chrome://`, the Web Store, `file://`, new tab): popup must show "Not available on this page" and disable the site toggle, not throw. → Task 3 test `getRegistrableDomain returns null for non-http URLs`; Task 8 handles `domain: null`.
3. **Domains that aren't simple** (`news.bbc.co.uk`, `192.168.1.1`, `localhost:3000`, IDN): pause covers the registrable domain and its subdomains; IPs and localhost are used as-is. → Task 3 tests.
4. **Rule limits hit** (many lists or a huge custom rule set): settings still save, the UI shows which limit was hit, protection keeps running with what fits. → Task 4 `summarizeResult` tests; Task 9 shows issues.
5. **Old or corrupt stored settings** (missing fields, unknown filter IDs from a future build, wrong types): load must fall back to defaults field-by-field and never crash the worker. → Task 3 `mergeSettings` tests.

---

## File Structure

```
package.json, pnpm-lock.yaml, tsconfig.json, vitest.config.ts, .gitignore, LICENSE, README.md
scripts/
  build.ts              esbuild bundling, static copy, writes dist/manifest.json
  manifest.ts           buildManifest(rulesetIds) → manifest object (pure)
  fetch-filters.ts      download filter text + metadata, convert to DNR rulesets, write allow-id index
  allow-ids.ts          extractAllowIds(rules) (pure)
  package.ts            zips dist/ into release/adblocker-<version>.zip
src/
  shared/
    brand.ts            EXTENSION_NAME
    filters.ts          FILTER_CATALOG, DISTRACTION_CATEGORIES, DEFAULT_FILTER_IDS
    settings.ts         Settings type, DEFAULT_SETTINGS, mergeSettings
    domain.ts           getRegistrableDomain
    messages.ts         AppRequest/AppResponse types, sendApp()
    rules.ts            validateCustomRules
  background/
    index.ts            entry: bootstrap + listeners
    bootstrap.ts        bootstrap(deps)
    engine.ts           buildEngineConfig, toEngineUserrules, summarizeResult, EngineController
    storage.ts          loadSettings, saveSettings
    allowlist.ts        setSiteEnabled, isSiteEnabled
    stats.ts            StatsTracker
    router.ts           createRouter
    picker.ts           startPicker, onPickerRule
  content/content-script.ts
  inject/assistant-inject.ts, gpc.ts, hide-document-referrer.ts
  ui/
    theme.css, theme.ts
    popup/popup.html, popup.tsx, Popup.tsx
    options/options.html, options.tsx, Options.tsx, tabs/*.tsx
  static/icons/icon-16.png, icon-32.png, icon-48.png, icon-128.png
tests/                  mirrors src/ and scripts/ (Vitest)
docs/privacy-policy.md, docs/release-checklist.md
.github/workflows/ci.yml, .github/workflows/rebuild-filters.yml
```

Generated (git-ignored): `dist/`, `release/`, `build-cache/filters/`.

---

### Task 1: Project scaffold and manifest generator

**Files:**
- Create: `package.json`, `tsconfig.json`, `vitest.config.ts`, `.gitignore`, `LICENSE`, `src/shared/brand.ts`, `scripts/manifest.ts`
- Test: `tests/scripts/manifest.test.ts`

**Interfaces:**
- Produces: `EXTENSION_NAME: string` (`src/shared/brand.ts`); `buildManifest(opts: { version: string; rulesetIds: number[] }): chrome.runtime.ManifestV3` (`scripts/manifest.ts`).

- [ ] **Step 1: Initialise repo and tooling**

`git init`; `pnpm init`; set `"type": "module"`, `"license": "GPL-3.0-only"`, `"private": true`, `"version": "0.1.0"`, `"engines": { "node": ">=22" }`. Install exact: `pnpm add -E @adguard/tswebextension@7.0.1 react@18.3.1 react-dom@18.3.1 tldts`; dev: `pnpm add -D -E typescript esbuild tsx vitest @types/chrome @types/react @types/react-dom`. Add `@adguard/dnr-converter` as a dev dependency pinned to the exact version listed in `node_modules/@adguard/tswebextension/package.json` dependencies. Scripts: `"test": "vitest run"`, `"typecheck": "tsc --noEmit"`, `"filters": "tsx scripts/fetch-filters.ts"`, `"build": "tsx scripts/build.ts"`, `"package": "tsx scripts/package.ts"`. `tsconfig`: `strict`, `jsx: react-jsx`, `module/moduleResolution: bundler`, `types: ["chrome"]`. `.gitignore`: `node_modules/ dist/ release/ build-cache/`.
Copy `node_modules/@adguard/tswebextension/LICENSE` to `LICENSE` and confirm it is the GPLv3 text (first line contains "GNU GENERAL PUBLIC LICENSE", "Version 3").

- [ ] **Step 2: Write the failing test**

```ts
// tests/scripts/manifest.test.ts
import { buildManifest } from '../../scripts/manifest';
import { EXTENSION_NAME } from '../../src/shared/brand';

test('builds an MV3 manifest with engine requirements', () => {
  const m = buildManifest({ version: '0.1.0', rulesetIds: [2, 3] });
  expect(m.manifest_version).toBe(3);
  expect(m.name).toBe(EXTENSION_NAME);
  expect(m.minimum_chrome_version).toBe('121');
  expect(m.background).toEqual({ service_worker: 'background.js' });
  expect(m.host_permissions).toEqual(['<all_urls>']);
  expect(m.permissions).toEqual(expect.arrayContaining([
    'declarativeNetRequest', 'declarativeNetRequestFeedback', 'storage', 'unlimitedStorage',
    'scripting', 'tabs', 'webNavigation', 'webRequest', 'activeTab', 'alarms', 'contextMenus',
  ]));
  expect(m.permissions).not.toContain('cookies');
  expect(m.permissions).not.toContain('privacy');
  expect(m.declarative_net_request!.rule_resources).toEqual([
    { id: 'ruleset_2', enabled: false, path: 'filters/declarative/ruleset_2/ruleset_2.json' },
    { id: 'ruleset_3', enabled: false, path: 'filters/declarative/ruleset_3/ruleset_3.json' },
  ]);
  expect(m.content_scripts).toEqual([{
    js: ['content-script.js'], all_frames: true, match_about_blank: true,
    matches: ['http://*/*', 'https://*/*'], run_at: 'document_start',
  }]);
  expect(m.web_accessible_resources).toEqual([{
    resources: ['/web-accessible-resources/*'], matches: ['http://*/*', 'https://*/*'], use_dynamic_url: true,
  }]);
  expect(m.action!.default_popup).toBe('popup.html');
  expect(m.options_page).toBe('options.html');
});

test('manifest declares no remote code or external hosts', () => {
  const json = JSON.stringify(buildManifest({ version: '0.1.0', rulesetIds: [2] }));
  expect(json).not.toMatch(/https?:\/\/(?!\*)/);
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `pnpm test tests/scripts/manifest.test.ts` — Expected: FAIL, cannot find module `scripts/manifest`.

- [ ] **Step 4: Implement `brand.ts` (`export const EXTENSION_NAME = 'AdBlocker'`) and `buildManifest`**

Also set `description` ("Blocks ads, trackers, cookie banners and distractions. Free, open source, no data collected."), `version`, and `icons`/`action.default_icon` pointing at `icons/icon-{16,32,48,128}.png`. `cookies`/`privacy` are excluded because stealth mode is off (Task 4); if Task 4's manual check shows the engine needs them, add them back there with a justification line in `docs/release-checklist.md`.

- [ ] **Step 5: Run test to verify it passes**

Run: `pnpm test tests/scripts/manifest.test.ts` — Expected: PASS. Also `pnpm typecheck` — no errors.

- [ ] **Step 6: Commit**

`git add -A && git commit -m "chore: scaffold extension project and manifest generator"`

---

### Task 2: Filter catalog and build-time filter pipeline

**Files:**
- Create: `src/shared/filters.ts`, `scripts/allow-ids.ts`, `scripts/fetch-filters.ts`
- Test: `tests/shared/filters.test.ts`, `tests/scripts/allow-ids.test.ts`

**Interfaces:**
- Produces:
  ```ts
  type FilterGroup = 'ads' | 'privacy' | 'security' | 'distractions' | 'regional';
  interface FilterDef { id: number; title: string; group: FilterGroup; defaultOn: boolean }
  interface DistractionCategory { key: 'cookies'|'popups'|'widgets'|'appBanners'|'other'; title: string; description: string; filterId: number }
  export const FILTER_CATALOG: readonly FilterDef[];
  export const DISTRACTION_CATEGORIES: readonly DistractionCategory[];
  export const DEFAULT_FILTER_IDS: readonly number[];   // ids with defaultOn
  export function extractAllowIds(rules: Array<{ id: number; action: { type: string } }>): number[];
  ```
- Build outputs consumed by Tasks 4/6: `build-cache/filters/filter_<id>.txt`, `build-cache/filters/declarative/ruleset_<id>/ruleset_<id>.json`, `build-cache/filters/allow-ids.json` (`Record<string, number[]>`, key `ruleset_<id>`).

- [ ] **Step 1: Write failing tests**

```ts
// tests/shared/filters.test.ts
import { FILTER_CATALOG, DISTRACTION_CATEGORIES, DEFAULT_FILTER_IDS } from '../../src/shared/filters';

test('catalog ids are unique', () => {
  const ids = FILTER_CATALOG.map(f => f.id);
  expect(new Set(ids).size).toBe(ids.length);
});
test('defaults: ads, tracking, url tracking, malware, phishing and every distraction list', () => {
  expect([...DEFAULT_FILTER_IDS].sort((a, b) => a - b)).toEqual([2, 3, 17, 18, 19, 20, 21, 22, 208, 255]);
});
test('each distraction category maps to a catalog entry in the distractions group', () => {
  expect(DISTRACTION_CATEGORIES.map(c => [c.key, c.filterId])).toEqual([
    ['cookies', 18], ['popups', 19], ['widgets', 22], ['appBanners', 20], ['other', 21],
  ]);
  for (const c of DISTRACTION_CATEGORIES)
    expect(FILTER_CATALOG.find(f => f.id === c.filterId)?.group).toBe('distractions');
});

// tests/scripts/allow-ids.test.ts
import { extractAllowIds } from '../../scripts/allow-ids';
test('keeps only allow and allowAllRequests rule ids', () => {
  expect(extractAllowIds([
    { id: 1, action: { type: 'block' } }, { id: 2, action: { type: 'allow' } },
    { id: 3, action: { type: 'allowAllRequests' } }, { id: 4, action: { type: 'redirect' } },
  ])).toEqual([2, 3]);
});
```

- [ ] **Step 2: Run tests to verify they fail** — `pnpm test tests/shared/filters.test.ts tests/scripts/allow-ids.test.ts` → FAIL (modules missing).

- [ ] **Step 3: Implement `filters.ts` and `allow-ids.ts`**

Catalog (id → title, group, defaultOn):
ads: 2 "Ads (AdGuard Base, includes EasyList)" on; 11 "Mobile ads" off.
privacy: 3 "Tracking protection" on; 17 "Tracking parameters in links" on; 4 "Social media buttons" off.
security: 208 "Malicious sites" on; 255 "Phishing sites" on; 256 "Scam sites" off.
distractions: 18 "Cookie banners" on; 19 "Popups & subscribe nags" on; 22 "Chat bubbles & social widgets" on; 20 "'Open in app' banners" on; 21 "Other annoyances (floating videos, surveys)" on.
regional (all off): 1 Russian, 6 German, 7 Japanese, 8 Dutch, 9 Spanish/Portuguese, 13 Turkish, 16 French, 23 Ukrainian, 224 Chinese.
Category titles/descriptions are the UI copy for Task 9; reuse the catalog titles.

- [ ] **Step 4: Run tests to verify they pass** — same command → PASS.

- [ ] **Step 5: Implement `scripts/fetch-filters.ts`**

Follows AdGuard's own MV3 example (`packages/examples/tswebextension-mv3/scripts/precompile-rules.ts` in tsurlfilter):
1. Download `https://filters.adtidy.org/extension/chromium-mv3/filters.js` → `build-cache/filters/filters.json`. **Fail the script** (non-zero exit, message listing ids) if any `FILTER_CATALOG` id is absent from its metadata.
2. For each catalog id download `https://filters.adtidy.org/extension/chromium-mv3/filters/<id>.txt` into `build-cache/filters/`, naming files with `getFilterName(id)` from `@adguard/tswebextension/mv3/utils`.
3. `convertFilters('build-cache/filters', '/web-accessible-resources/redirects', 'build-cache/filters/declarative', { debug: false, prettifyJson: false })` from `@adguard/dnr-converter/cli`.
4. For each `ruleset_<id>.json`, write `extractAllowIds(rules)` into `allow-ids.json`.
5. Run the engine's redirect-resource CLI: `copyWar('build-cache/web-accessible-resources/redirects')` from `@adguard/tswebextension/cli`.
Wrap every download in a check that status is 200 and body non-empty; abort otherwise (a half-downloaded list must never ship).

- [ ] **Step 6: Run the pipeline**

Run: `pnpm filters` — Expected: exit 0; `build-cache/filters/declarative/ruleset_2/ruleset_2.json` exists; `allow-ids.json` has a key per catalog id; `build-cache/web-accessible-resources/redirects` is non-empty.

- [ ] **Step 7: Commit** — `git commit -am "feat: filter catalog and build-time ruleset pipeline"` (add new files first).

---

### Task 3: Settings, storage, domains, allowlist

**Files:**
- Create: `src/shared/settings.ts`, `src/shared/domain.ts`, `src/background/storage.ts`, `src/background/allowlist.ts`
- Test: `tests/shared/settings.test.ts`, `tests/shared/domain.test.ts`, `tests/background/allowlist.test.ts`

**Interfaces:**
- Produces:
  ```ts
  type Theme = 'system' | 'light' | 'dark';
  interface Settings {
    version: 1; protectionEnabled: boolean; enabledFilterIds: number[];
    allowlist: string[]; customRules: string; theme: Theme; showBadgeCount: boolean;
  }
  const DEFAULT_SETTINGS: Settings;   // enabledFilterIds = [...DEFAULT_FILTER_IDS], allowlist [], customRules '', theme 'system', showBadgeCount true
  function mergeSettings(raw: unknown): Settings;
  function getRegistrableDomain(url: string): string | null;
  function setSiteEnabled(s: Settings, domain: string, enabled: boolean): Settings;
  function isSiteEnabled(s: Settings, domain: string): boolean;
  function loadSettings(): Promise<Settings>;            // chrome.storage.local key 'settings', via mergeSettings
  function saveSettings(s: Settings): Promise<void>;
  ```

- [ ] **Step 1: Write failing tests**

```ts
// settings.test.ts
test('undefined / garbage → defaults', () => {
  expect(mergeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
  expect(mergeSettings('nope')).toEqual(DEFAULT_SETTINGS);
});
test('keeps valid fields, replaces wrong types field-by-field', () => {
  const s = mergeSettings({ protectionEnabled: false, theme: 'neon', allowlist: ['a.com', 5], customRules: 7 });
  expect(s.protectionEnabled).toBe(false);
  expect(s.theme).toBe('system');
  expect(s.allowlist).toEqual(['a.com']);
  expect(s.customRules).toBe('');
});
test('drops filter ids not in the catalog, dedupes', () => {
  expect(mergeSettings({ enabledFilterIds: [2, 2, 99999, 3] }).enabledFilterIds).toEqual([2, 3]);
});

// domain.test.ts
test.each([
  ['https://www.youtube.com/watch?v=x', 'youtube.com'],
  ['https://news.bbc.co.uk/a', 'bbc.co.uk'],
  ['http://192.168.1.1/admin', '192.168.1.1'],
  ['http://localhost:3000/', 'localhost'],
  ['https://xn--bcher-kva.example/', 'xn--bcher-kva.example'],
])('%s → %s', (u, d) => expect(getRegistrableDomain(u)).toBe(d));
test.each(['chrome://extensions', 'chrome-extension://abc/popup.html', 'file:///C:/a.html', 'about:blank', 'not a url', 'https://chromewebstore.google.com/detail/x'])
  ('getRegistrableDomain returns null for non-http URLs and the Web Store: %s', u => expect(getRegistrableDomain(u)).toBeNull());

// allowlist.test.ts
test('pausing adds domain once; resuming removes it', () => {
  let s = setSiteEnabled(DEFAULT_SETTINGS, 'youtube.com', false);
  s = setSiteEnabled(s, 'youtube.com', false);
  expect(s.allowlist).toEqual(['youtube.com']);
  expect(isSiteEnabled(s, 'youtube.com')).toBe(false);
  expect(setSiteEnabled(s, 'youtube.com', true).allowlist).toEqual([]);
});
test('does not mutate input', () => {
  const s = { ...DEFAULT_SETTINGS, allowlist: [] };
  setSiteEnabled(s, 'a.com', false);
  expect(s.allowlist).toEqual([]);
});
```

(The Web Store host is listed because Chrome blocks extensions there; treat `chromewebstore.google.com` and `chrome.google.com/webstore` as unavailable.)

- [ ] **Step 2: Run to verify fail** — `pnpm test tests/shared tests/background/allowlist.test.ts` → FAIL.

- [ ] **Step 3: Implement**. `getRegistrableDomain` uses `tldts.parse(url)`: `domain ?? hostname` when `isIp` or hostname is `localhost`; only `http:`/`https:` protocols. The engine's allowlist matches subdomains of an entry, so storing the registrable domain covers subdomains (verify once manually in Task 8: pausing on `www.youtube.com` also pauses `m.youtube.com`).

- [ ] **Step 4: Run to verify pass** → PASS.

- [ ] **Step 5: Commit** — `git commit -m "feat: settings model, domain parsing, allowlist"`

---

### Task 4: Engine wiring, build script, walking skeleton

**Files:**
- Create: `src/background/engine.ts`, `src/background/bootstrap.ts`, `src/background/index.ts`, `src/content/content-script.ts`, `src/inject/assistant-inject.ts`, `src/inject/gpc.ts`, `src/inject/hide-document-referrer.ts`, `scripts/build.ts`, `src/static/icons/*` (placeholder PNGs: a plain shield on a solid color)
- Test: `tests/background/engine.test.ts`, `tests/background/bootstrap.test.ts`

**Interfaces:**
- Consumes: `Settings`, `DEFAULT_SETTINGS`, `loadSettings` (Task 3), `buildManifest` (Task 1), build-cache outputs (Task 2).
- Produces:
  ```ts
  type EngineIssue = { kind: 'staticFilters'|'dynamicRules'|'cspRules'|'sessionRules'|'limit'; message: string };
  interface RuleError { line: number; message: string }
  function buildEngineConfig(s: Settings, userrules: { content: string; conversionData: unknown }): Configuration;
  function toEngineUserrules(raw: string): { content: string; conversionData: unknown };
  function summarizeResult(r: unknown): EngineIssue[];
  class EngineController {
    constructor(engine: Pick<TsWebExtension, 'initStorage'|'start'|'configure'|'stop'|'getMessageHandler'|'openAssistant'|'onAssistantCreateRule'>);
    apply(s: Settings): Promise<EngineIssue[]>;   // start if not started, else configure
    readonly ready: Promise<void>;                // resolves after first apply
    get lastIssues(): EngineIssue[];
  }
  function bootstrap(deps: { controller: EngineController; loadSettings: () => Promise<Settings> }): Promise<void>;
  ```

- [ ] **Step 1: Write failing tests**

```ts
// tests/background/engine.test.ts
import { buildEngineConfig, summarizeResult } from '../../src/background/engine';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';
const ur = { content: '', conversionData: {} };

test('maps settings onto the engine configuration', () => {
  const c = buildEngineConfig({ ...DEFAULT_SETTINGS, allowlist: ['example.com'] }, ur);
  expect(c.staticFiltersIds).toEqual(DEFAULT_SETTINGS.enabledFilterIds);
  expect(c.allowlist).toEqual(['example.com']);
  expect(c.filtersPath).toBe('filters');
  expect(c.rulesetsPath).toBe('filters/declarative');
  expect(c.customFilters).toEqual([]);
  expect(c.settings.filteringEnabled).toBe(true);
  expect(c.settings.allowlistEnabled).toBe(true);
  expect(c.settings.allowlistInverted).toBe(false);
  expect(c.settings.stealthModeEnabled).toBe(false);
  expect(c.settings.collectStats).toBe(false);
  expect(c.settings.assistantUrl).toBe('assistant-inject.js');
  expect(c.settings.gpcScriptUrl).toBe('gpc.js');
  expect(c.settings.hideDocumentReferrerScriptUrl).toBe('hide-document-referrer.js');
});
test('global off maps to filteringEnabled false', () => {
  expect(buildEngineConfig({ ...DEFAULT_SETTINGS, protectionEnabled: false }, ur).settings.filteringEnabled).toBe(false);
});
test('summarizeResult reports errors and limitations, empty for a clean result', () => {
  expect(summarizeResult({ staticFiltersStatus: { errors: [] }, dynamicRules: { errors: [], limitations: [] } })).toEqual([]);
  const issues = summarizeResult({
    staticFiltersStatus: { errors: [new Error('ruleset_19 too large')] },
    dynamicRules: { errors: [], limitations: [new Error('MAX_NUMBER_OF_DYNAMIC_RULES exceeded')] },
  });
  expect(issues).toEqual([
    { kind: 'staticFilters', message: 'ruleset_19 too large' },
    { kind: 'limit', message: 'MAX_NUMBER_OF_DYNAMIC_RULES exceeded' },
  ]);
});
test('summarizeResult tolerates missing sections', () => {
  expect(summarizeResult({})).toEqual([]);
  expect(summarizeResult(undefined)).toEqual([]);
});

// tests/background/bootstrap.test.ts
test('bootstrap starts engine without an install event', async () => {
  const apply = vi.fn().mockResolvedValue([]);
  await bootstrap({ controller: { apply } as any, loadSettings: async () => DEFAULT_SETTINGS });
  expect(apply).toHaveBeenCalledWith(DEFAULT_SETTINGS);
});
test('EngineController calls start once then configure', async () => { /* fake engine: start/configure spies returning {} ; apply twice; expect start×1, configure×1, initStorage before start */ });
```

(Fill the second bootstrap test with a fake engine object whose methods are `vi.fn()` resolving `{}`; assert call order with `mock.invocationCallOrder`.)

- [ ] **Step 2: Run tests to verify they fail** — `pnpm test tests/background` → FAIL.

- [ ] **Step 3: Implement `engine.ts` and `bootstrap.ts`**

`buildEngineConfig`: `logLevel: 'error'`, `trustedDomains: []`, `declarativeLogEnabled: false`, `userrules` as passed, stealth settings all `false` with `selfDestruct*Time: 0`. Before writing, open `node_modules/@adguard/tswebextension/dist/types/**/configuration*.d.ts` to confirm whether the stealth key is `stealth` or `stealthConfig` (the README and example disagree) — use whatever the installed types require; the test above doesn't depend on it.
`toEngineUserrules`: wraps the `FilterList` export of `@adguard/tswebextension/mv3` (the example uses `FilterList.createEmpty()`, `.getContent()`, `.getConversionData()`; find the raw-text factory in its `.d.ts`).
`summarizeResult`: reads `staticFiltersStatus.errors`, `dynamicRules.errors`, `dynamicRules.limitations`, `cspRules.errors`, `sessionRules.limitations`; limitations → kind `'limit'`; each `console.error`s.
`EngineController.apply`: serialises calls (a promise queue — concurrent `apply`s must not interleave `start`/`configure`).
`bootstrap`: `await controller.apply(await loadSettings())`.

- [ ] **Step 4: Run tests to verify they pass** — `pnpm test tests/background` → PASS.

- [ ] **Step 5: Implement entries and `scripts/build.ts`**

`background/index.ts`: `const engine = new TsWebExtension('/web-accessible-resources/redirects')`; construct `EngineController`; register `chrome.runtime.onMessage` synchronously at top level (router comes in Task 7 — for now forward everything to `engine.getMessageHandler()` and `return true`); call `bootstrap(...)` at top level (every worker boot).
`content/content-script.ts`: `import '@adguard/tswebextension/mv3/content-script';`
`inject/gpc.ts`: `import '@adguard/tswebextension/mv3/gpc';` — `inject/hide-document-referrer.ts`: `import '@adguard/tswebextension/mv3/hide-document-referrer';` — `inject/assistant-inject.ts`: copy the entry the AdGuard example builds as `assistant-inject` (`packages/examples/tswebextension-mv3/extension/src/`), adding whatever package it imports as a pinned dependency.
`build.ts`: esbuild `format: 'iife'`, `bundle: true`, `target: 'chrome121'`, `minify` when `NODE_ENV=production`, entries → `dist/background.js`, `content-script.js`, `assistant-inject.js`, `gpc.js`, `hide-document-referrer.js`, `popup.js`, `options.js`; copy `src/ui/**/*.html` and `theme.css` to `dist/`, `src/static/icons` → `dist/icons`, `build-cache/filters` → `dist/filters`, `build-cache/web-accessible-resources` → `dist/web-accessible-resources`; write `dist/manifest.json` from `buildManifest({ version: pkg.version, rulesetIds: FILTER_CATALOG.map(f => f.id) })`. Fail if `build-cache/filters` is missing ("run pnpm filters first"). Popup/options entries may be stubs (`<p>AdBlocker</p>`) until Tasks 8–9.

- [ ] **Step 6: Manual walking-skeleton check**

Run: `pnpm filters && pnpm build`. Load `dist/` via chrome://extensions → Developer mode → Load unpacked. Expected: no errors on the extension card; service worker console shows no errors; on a news site (e.g. cnn.com) ads are gone; a YouTube video plays without a pre-roll ad (retry 3 videos); `https://www.reddit.com` sidebar promoted posts hidden (cosmetic rules working). Stop the worker from chrome://serviceworker-internals and reload a page — blocking still works (Review Focus 1). If the console shows errors about `chrome.cookies`/`chrome.privacy`, add those permissions to `buildManifest` + its test and note the justification in `docs/release-checklist.md`.

- [ ] **Step 7: Commit** — `git add -A && git commit -m "feat: wire AdGuard engine, build script, walking skeleton"`

---

### Task 5: Custom rules validation

**Files:**
- Create: `src/shared/rules.ts`
- Test: `tests/shared/rules.test.ts`

**Interfaces:**
- Consumes: `RuleError` (Task 4).
- Produces: `validateCustomRules(raw: string): RuleError[]` (1-based line numbers; blank lines and `!` comments ignored).

- [ ] **Step 1: Write failing tests**

```ts
test('accepts common AdGuard / ABP / uBO rules', () => {
  expect(validateCustomRules([
    '||ads.example.com^', '@@||good.example.com^$document', 'example.com##.ad-banner',
    'example.com##+js(set-constant, foo, true)', "example.com#%#//scriptlet('abort-on-property-read', 'x')",
    '! comment', '',
  ].join('\n'))).toEqual([]);
});
test('rejects arbitrary JavaScript rules', () => {
  expect(validateCustomRules('example.com#%#alert(1)')).toEqual([{ line: 1, message: 'Custom JavaScript rules are not allowed' }]);
});
test('reports unparsable lines with their line number', () => {
  const errs = validateCustomRules('||ok.com^\n##\n||also-ok.com^');
  expect(errs).toHaveLength(1);
  expect(errs[0].line).toBe(2);
});
```

- [ ] **Step 2: Run to verify fail** → FAIL.

- [ ] **Step 3: Implement** using `RuleParser.parse` from `@adguard/agtree` (add it pinned to the version `tswebextension` depends on) inside try/catch per line; reject JS-injection rules (`#%#` / `#@%#` not followed by `//scriptlet(`) with the exact message above. uBO `+js(...)` passes if agtree parses it (the engine converts it).

- [ ] **Step 4: Run to verify pass** → PASS.

- [ ] **Step 5: Commit** — `git commit -m "feat: custom rule validation"`

---

### Task 6: Blocked-request stats and badge

**Files:**
- Create: `src/background/stats.ts`
- Test: `tests/background/stats.test.ts`

**Interfaces:**
- Produces:
  ```ts
  interface MatchedRule { rule: { ruleId: number; rulesetId: string }; tabId: number; timeStamp: number }
  interface StatsDeps {
    getMatchedRules: (f: { tabId?: number; minTimeStamp?: number }) => Promise<{ rulesInfo: MatchedRule[] }>;
    isAllowRule: (rulesetId: string, ruleId: number) => boolean;
    storage: { get(): Promise<{ total: number; lastPoll: number } | undefined>; set(v: { total: number; lastPoll: number }): Promise<void> };
    now: () => number;
  }
  class StatsTracker {
    constructor(deps: StatsDeps);
    poll(): Promise<void>;                        // adds new non-allow matches since lastPoll to total
    pageCount(tabId: number): Promise<number>;    // non-allow matches for tab since its last navigation
    total(): Promise<number>;
    onNavigate(tabId: number): void;              // main-frame commit resets that tab's baseline
  }
  function makeIsAllowRule(allowIds: Record<string, number[]>, dynamicAllowIds: Set<number>): (rulesetId: string, ruleId: number) => boolean;
  ```

- [ ] **Step 1: Write failing tests**

```ts
const m = (ruleId: number, rulesetId: string, tabId: number, timeStamp: number) => ({ rule: { ruleId, rulesetId }, tabId, timeStamp });
test('poll counts only non-allow matches newer than lastPoll and persists', async () => { /* store {total:10,lastPoll:100}; getMatchedRules returns [m(1,'ruleset_2',5,150), m(9,'ruleset_2',5,160) (allow), m(2,'ruleset_3',6,90)]; after poll total()==11, storage.set called with {total:11,lastPoll:now()} and getMatchedRules called with {minTimeStamp:100} */ });
test('pageCount excludes allow rules and resets on navigation', async () => { /* tab 5 matches at t=10,20; onNavigate(5) at now=15 → pageCount(5)==1 */ });
test('poll never throws when quota is exceeded; total unchanged', async () => { /* getMatchedRules rejects Error('quota'); await poll() resolves; total unchanged */ });
test('makeIsAllowRule checks static index and dynamic set', () => {
  const f = makeIsAllowRule({ ruleset_2: [9] }, new Set([77]));
  expect(f('ruleset_2', 9)).toBe(true); expect(f('ruleset_2', 1)).toBe(false); expect(f('_dynamic', 77)).toBe(true);
});
```

(Write the commented scenarios as full tests with those exact values.)

- [ ] **Step 2: Run to verify fail** → FAIL.

- [ ] **Step 3: Implement**. In `background/index.ts`: create tracker with `chrome.declarativeNetRequest.getMatchedRules`, `allow-ids.json` loaded via `fetch(chrome.runtime.getURL('filters/allow-ids.json'))` (local file, not network), dynamic allow ids refreshed from `chrome.declarativeNetRequest.getDynamicRules()` after each `EngineController.apply`; storage key `'stats'`. `chrome.alarms.create('stats', { periodInMinutes: 1 })` → `poll()`; `chrome.webNavigation.onCommitted` (frameId 0) → `onNavigate`. Chrome allows 20 `getMatchedRules` calls per 10 minutes: the 1-minute poll uses 10, leaving 10 for popup opens; on quota error fall back to the last cached page count. Badge: `chrome.declarativeNetRequest.setExtensionActionOptions({ displayActionCountAsBadgeText: settings.showBadgeCount })` after every settings change.

- [ ] **Step 4: Run to verify pass** → PASS.

- [ ] **Step 5: Commit** — `git commit -m "feat: blocked-request stats and badge"`

---

### Task 7: Message protocol and router

**Files:**
- Create: `src/shared/messages.ts`, `src/background/router.ts`
- Modify: `src/background/index.ts` (use router)
- Test: `tests/background/router.test.ts`

**Interfaces:**
- Consumes: `EngineController`, `StatsTracker`, `loadSettings/saveSettings`, `setSiteEnabled/isSiteEnabled`, `getRegistrableDomain`, `validateCustomRules`, `toEngineUserrules`.
- Produces:
  ```ts
  interface PopupState { domain: string | null; siteEnabled: boolean; protectionEnabled: boolean; pageBlocked: number; totalBlocked: number; theme: Theme }
  interface UpdateResult { settings: Settings; issues: EngineIssue[]; ruleErrors: RuleError[] }
  type AppRequest =
    | { ns: 'app'; type: 'getPopupState'; tabId: number; url: string }
    | { ns: 'app'; type: 'setSiteEnabled'; domain: string; enabled: boolean }
    | { ns: 'app'; type: 'getSettings' }
    | { ns: 'app'; type: 'updateSettings'; patch: Partial<Omit<Settings, 'version'>> }
    | { ns: 'app'; type: 'openPicker'; tabId: number }
    | { ns: 'app'; type: 'getStatus' };                       // → { issues: EngineIssue[] }
  function sendApp<T>(req: AppRequest): Promise<T>;           // chrome.runtime.sendMessage wrapper (UI side)
  function createRouter(deps: {...}): (msg: unknown, sender: chrome.runtime.MessageSender) => Promise<unknown> | undefined;
  ```
  Returns `undefined` for non-`ns:'app'` messages so `index.ts` passes them to the engine's message handler.

- [ ] **Step 1: Write failing tests** (deps faked with `vi.fn()`):
  - `routes engine messages away`: `createRouter(deps)({ type: 'whatever' }, {})` → `undefined`.
  - `waits for engine ready before answering`: `ready` is an unresolved promise; `getSettings` result stays pending until it resolves.
  - `setSiteEnabled saves, reapplies, returns UpdateResult`: `saveSettings` called with allowlist `['a.com']`, `controller.apply` called once.
  - `updateSettings with invalid custom rules does not save and returns ruleErrors`: patch `{ customRules: 'x.com#%#alert(1)' }` → `ruleErrors.length === 1`, `saveSettings` not called.
  - `updateSettings returns engine issues but still saves` (Review Focus 4): `apply` resolves `[{kind:'limit',message:'m'}]` → saved, `issues` equals that array.
  - `getPopupState on chrome:// url`: `domain: null`, `siteEnabled: false`, no throw (Review Focus 2).

- [ ] **Step 2: Run to verify fail** → FAIL.
- [ ] **Step 3: Implement**; in `index.ts` the listener does `const r = router(msg, sender); if (r) { r.then(sendResponse); return true; } return engineHandler(msg, sender)…` (follow the example's `proxyHandler(...).then(sendResponse); return true` shape for the engine branch).
- [ ] **Step 4: Run to verify pass** → PASS; `pnpm typecheck` clean.
- [ ] **Step 5: Commit** — `git commit -m "feat: typed message protocol and router"`

---

### Task 8: Theme and popup

**Files:**
- Create: `src/ui/theme.css`, `src/ui/theme.ts`, `src/ui/popup/popup.html`, `src/ui/popup/popup.tsx`, `src/ui/popup/Popup.tsx`
- Test: `tests/ui/theme.test.ts`

**Interfaces:**
- Consumes: `sendApp`, `PopupState`, `UpdateResult`, `EXTENSION_NAME`.
- Produces: `applyTheme(theme: Theme, root?: HTMLElement): void` — sets `data-theme="light"|"dark"` for explicit themes, removes the attribute for `'system'`.

- [ ] **Step 1: Failing test** (Vitest `environment: 'jsdom'` for `tests/ui/**`; add `jsdom` dev dep):
  `applyTheme('dark', el)` → `el.dataset.theme === 'dark'`; `applyTheme('system', el)` → no `data-theme` attribute.
- [ ] **Step 2: Run → FAIL.** **Step 3: Implement** `theme.ts`; `theme.css` defines color tokens on `:root`, dark values under `@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) {…} }` and `:root[data-theme="dark"] {…}`. **Step 4: Run → PASS.**
- [ ] **Step 5: Build the popup** to the spec's sketch (spec §7 "UI surfaces"): header with `EXTENSION_NAME` and a gear opening `chrome.runtime.openOptionsPage()`; current domain; "N blocked on this page" / "N blocked total" (thousands-separated with `toLocaleString()`); large site toggle (`setSiteEnabled`, then `chrome.tabs.reload(tabId)`); "Block an element" (`openPicker`, then `window.close()`); "Global protection" switch (`updateSettings { protectionEnabled }`). When `domain === null`: show "Not available on this page", disable toggle and picker. Width 320px. Get the tab via `chrome.tabs.query({ active: true, currentWindow: true })`.
- [ ] **Step 6: Manual check** — `pnpm build`, reload extension: counts appear on a news site; pausing reloads the page with ads visible and the badge shows 0; pausing on `www.youtube.com` also pauses `m.youtube.com`; popup on `chrome://extensions` shows the unavailable state; dark mode follows the OS.
- [ ] **Step 7: Commit** — `git commit -m "feat: popup and theming"`

---

### Task 9: Settings page

**Files:**
- Create: `src/ui/options/options.html`, `options.tsx`, `Options.tsx`, `tabs/General.tsx`, `tabs/FilterLists.tsx`, `tabs/Distractions.tsx`, `tabs/Allowlist.tsx`, `tabs/CustomRules.tsx`, `tabs/About.tsx`
- Test: none automated (all logic is in Tasks 2–7); manual checklist below.

**Interfaces:**
- Consumes: `sendApp` (`getSettings`, `updateSettings`, `getStatus`), `FILTER_CATALOG`, `DISTRACTION_CATEGORIES`, `getRegistrableDomain`, `applyTheme`, `EXTENSION_NAME`.

- [ ] **Step 1: Shell** — left-side tab nav (top tabs under 600px width), selected tab in the URL hash (`#lists`), a banner area that shows `issues` from `getStatus`/`UpdateResult` ("Some rules couldn't be applied: <message>").
- [ ] **Step 2: General** — theme select (System/Light/Dark, applied immediately), "Show blocked count on icon" toggle, global protection toggle.
- [ ] **Step 3: Filter lists** — grouped by `FilterGroup` (Ads, Privacy, Security, Regional), one toggle per catalog entry excluding the `distractions` group.
- [ ] **Step 4: Distractions** — one toggle per `DISTRACTION_CATEGORIES` entry with title + description; maps to adding/removing `filterId` in `enabledFilterIds`.
- [ ] **Step 5: Allowlist** — list with remove buttons; add field that accepts a domain or URL, normalised via `getRegistrableDomain` (prefix `https://` when no scheme); reject with inline error when it returns `null`.
- [ ] **Step 6: Custom rules** — monospace textarea, Save button; show `ruleErrors` as "Line N: message" list; unsaved-changes indicator; a short syntax hint linking nowhere external (no remote links needed — plain text examples).
- [ ] **Step 7: About** — version (`chrome.runtime.getManifest().version`), "Free and open source (GPL-3.0)", link placeholder for the GitHub repo URL constant `SOURCE_URL` in `brand.ts` (empty until the owner creates the repo; hide link when empty), credit "Filtering engine and filter lists by AdGuard (GPL-3.0)", privacy statement "This extension collects no data and makes no network requests."
- [ ] **Step 8: Manual check** — every toggle persists across browser restart; disabling Cookie banners makes a cookie banner reappear on an EU site (e.g. bbc.co.uk) after reload; invalid custom rule shows its line error and doesn't save; adding `||example.com^` blocks example.com; theme switch works on both pages.
- [ ] **Step 9: Commit** — `git commit -m "feat: settings page"`

---

### Task 10: Element picker

**Files:**
- Create: `src/background/picker.ts`
- Modify: `src/background/index.ts`
- Test: `tests/background/picker.test.ts`

**Interfaces:**
- Consumes: `EngineController`, `loadSettings`, `saveSettings`, engine `openAssistant(tabId)`, `onAssistantCreateRule.subscribe(cb)`.
- Produces: `appendRule(s: Settings, rule: string): Settings` (appends on a new line, no duplicate, no leading blank line); `startPicker(tabId: number): void`.

- [ ] **Step 1: Failing tests** — `appendRule({...DEFAULT_SETTINGS, customRules: ''}, 'a.com##.x').customRules === 'a.com##.x'`; appending to `'r1'` gives `'r1\na.com##.x'`; appending an existing rule leaves it unchanged.
- [ ] **Step 2: Run → FAIL.** **Step 3: Implement**; in `index.ts` subscribe `onAssistantCreateRule` → load, `appendRule`, save, `controller.apply`. Add a `contextMenus` item "Block this element" (`contexts: ['all']`, created in `onInstalled`) calling `startPicker(tab.id)`. **Step 4: Run → PASS.**
- [ ] **Step 5: Manual check** — on a page, popup → Block an element → pick a banner → it disappears, survives reload, and appears in Custom rules.
- [ ] **Step 6: Commit** — `git commit -m "feat: element picker"`

---

### Task 11: Release readiness

**Files:**
- Create: `scripts/package.ts`, `docs/privacy-policy.md`, `docs/release-checklist.md`, `README.md`, `.github/workflows/ci.yml`, `.github/workflows/rebuild-filters.yml`
- Test: `tests/scripts/package.test.ts`

**Interfaces:**
- Produces: `zipDist(distDir: string, outFile: string): Promise<void>` (`scripts/package.ts`), CLI writes `release/adblocker-<version>.zip`.

- [ ] **Step 1: Failing test** — zipping a temp dir with `manifest.json` and `a/b.js` yields a zip whose entries are exactly `manifest.json`, `a/b.js` at the root (no `dist/` prefix). Use `fflate` (pinned dev dep) for both writing and reading in the test.
- [ ] **Step 2: Run → FAIL.** **Step 3: Implement.** **Step 4: Run → PASS.**
- [ ] **Step 5: Docs** — `privacy-policy.md`: collects no personal or browsing data, makes no network requests, settings stored only in the browser, permissions list each with one-line purpose. `release-checklist.md`: per-permission store justifications (`<all_urls>`/`scripting`/content scripts: apply blocking and element hiding on every site; `declarativeNetRequest(+Feedback)`: block requests and count blocks; `webRequest`/`webNavigation`/`tabs`: engine needs request/frame context and the per-page counter; `storage`/`unlimitedStorage`: settings and filter data; `alarms`: periodic stat roll-up; `contextMenus`: "Block this element"), the manual smoke list from Tasks 4/8/9/10 (news site, YouTube ×3, EU cookie site, popup-heavy blog), version bump, `pnpm filters && pnpm build && pnpm package`. `README.md`: what it is, build steps, GPL notice, AdGuard credit.
- [ ] **Step 6: CI** — `ci.yml` on push/PR: Node 22, pnpm, `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm test`, `pnpm filters`, `pnpm build`, `pnpm package`, upload `release/*.zip` artifact. `rebuild-filters.yml`: `schedule: cron '0 6 * * 1'` (weekly) + `workflow_dispatch`, same build, uploads the zip so the owner can submit it.
- [ ] **Step 7: Final verification** — `pnpm typecheck && pnpm test && pnpm filters && pnpm build && pnpm package` all succeed; load `dist/` fresh in a clean Chrome profile and run the full release checklist.
- [ ] **Step 8: Commit** — `git commit -m "chore: packaging, privacy policy, CI"`
