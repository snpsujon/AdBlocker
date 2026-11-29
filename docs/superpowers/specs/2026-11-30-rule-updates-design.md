# Background Rule Updates — Design

Date: 2026-11-30
Status: Draft, awaiting approval
Builds on: `2026-11-29-adblocker-design.md` (v1.0)

## 1. Intent and why

Sites that detect ad blockers (and YouTube) change their detection every few days. Today a fix reaches users only through a Chrome Web Store release (1–3 days of review plus the owner's release cadence). This feature lets new **hiding rules and network-blocking rules** reach installed extensions within hours (owner decision 2026-11-30 after the engine spike: downloaded scriptlet rules never run — see §5), and lets the owner push a hand-written fix for a broken site in minutes.

## 2. Goals

1. Installed extensions pick up rules that AdGuard added to the enabled lists since the extension's release, within ~6 hours.
2. The owner can publish hand-written fixes (`hotfixes.txt` in the repo) that reach users within ~6 hours, with no store release.
3. Users can turn updates off (Settings → General), and see when rules were last updated (About).
4. Nothing breaks when the feed is down, slow, malformed or tampered with: the extension keeps its last good update, or the bundled rules.

## 3. Non-goals

- Removing or changing rules that shipped inside the extension (still needs a store release).
- Running downloaded JavaScript (forbidden by Chrome Web Store policy; also an anti-goal).
- Downloading full lists to the browser, or contacting AdGuard's servers from the browser.
- Per-user anything: the feed is the same static file for everyone.

## 4. Anti-goals

- **Sending anything about the user or their browsing.** The request is a plain GET of a static file; no query parameters, cookies, identifiers or analytics.
- **Remote code.** Downloaded content is filter-rule data only. Raw JS rules (`#%#` not followed by `//scriptlet(`, and `#@%#` likewise) are stripped by the feed builder AND rejected again by the extension. Trusted scriptlets (`trusted-*`) are not allowed from the feed (custom filter `trusted: false`).
- **A broken feed breaking blocking.** Validation failure → ignore the download, keep the previous overlay.

## 5. Constraints

- **Scriptlets are excluded from the feed.** The engine (7.0.1) treats scriptlet and JS rules from custom filters as remote code and applies nothing without the `chrome.userScripts` API; the owner chose not to add that permission. The feed builder strips scriptlet rules and the extension rejects them, so the feed only carries what actually takes effect. Script fixes keep shipping with store releases.

- Manifest V3; the engine (`@adguard/tswebextension` 7.0.1) takes extra lists via the configuration's `customFilters: { filterId, content, trusted, conversionData? }[]`. Network rules from custom filters become **dynamic DNR rules**, which share Chrome's ~30,000 safe dynamic-rule budget with the user's allowlist and custom rules.
- The feed's network rules are capped at **5,000** total; beyond that, network rules are dropped (hiding rules are never dropped for this reason) and a `'limit'` issue is reported.
- Feed lives on GitHub Pages of the owner's public repo; until the repo exists, `FEED_BASE_URL` in `src/shared/brand.ts` is empty and the feature is fully inert (no requests, setting hidden).
- Host access: the manifest already has `<all_urls>`, so no new permission is needed. No new manifest permissions are added.

## 6. Approaches considered

| Approach | Trade-off | Decision |
|---|---|---|
| **A. Owner's GitHub feed** — scheduled GitHub Action diffs AdGuard's current lists against what each release bundled, adds `hotfixes.txt`, publishes small per-release files on GitHub Pages | Small downloads; owner can push own fixes in minutes; owner controls the source. Needs the public repo + Pages + a scheduled job | **Chosen by owner** |
| B. AdGuard's filter servers directly from the browser | No hosting; but MB-sized downloads per update, no own fixes, depends on a third party's servers that may rate-limit third-party extensions | Rejected |

## 7. How it works

### 7.1 Release snapshots (so the feed knows what each version shipped)

- `pnpm release` additionally writes `release/filters-snapshot-<version>.zip` containing the exact `filter_<id>.txt` files bundled into that version.
- The owner attaches it to the GitHub Release for that version (release checklist step). The feed job downloads snapshots from GitHub Releases; it supports the **3 most recent** release versions.

### 7.2 Feed builder (CI, `.github/workflows/publish-feed.yml`)

- Schedule: every 6 hours + manual dispatch; also runs when `hotfixes.txt` changes on `main`.
- Steps: download current AdGuard MV3 list text for every catalog filter id (reuse the `fetch-filters` download code, text only — no DNR conversion) → for each supported version, load its snapshot → per filter id, **added rules** = lines in current list not in the snapshot (ignoring comments, blank lines, `!` metadata) → strip JS rules → parse every rule with the same validator the extension uses (`validateCustomRules` logic); drop invalid ones → read `hotfixes.txt` (same stripping/validation; invalid lines fail the job so the owner sees them) → write one file per version.
- Output: `feed/v1/<version>.json` on GitHub Pages:
  ```json
  {
    "schema": 1,
    "version": "0.1.0",
    "generatedAt": "2026-12-01T06:00:00Z",
    "lists": { "2": ["rule", "..."], "18": ["..."] },
    "hotfixes": ["rule", "..."],
    "sha256": "<hex of canonical JSON of {schema,version,generatedAt,lists,hotfixes}>"
  }
  ```
- Size guard: the job fails if any file exceeds 2 MB.
- The weekly `rebuild-filters.yml` (store zip) is unchanged.

### 7.3 Extension side

- **Schedule:** `chrome.alarms` alarm `'rule-updates'` every 6 hours (create-if-absent, like the stats alarm), plus a check on worker boot if the last successful fetch is older than 6 hours.
- **Fetch:** `GET ${FEED_BASE_URL}/feed/v1/${manifest.version}.json` with `cache: 'no-store'`, `credentials: 'omit'`, 15 s timeout. 404 = no feed for this version (fine, keep current overlay).
- **Validate:** JSON shape (schema 1, matching version), size ≤ 2 MB, `sha256` matches, every rule passes `validateCustomRules` (no JS, parseable); invalid rules dropped individually and counted. Any structural failure → ignore the whole download.
- **Store:** last good feed in `chrome.storage.local` key `ruleUpdates` (`{ generatedAt, fetchedAt, lists, hotfixes }`).
- **Apply:** `buildEngineConfig` adds `customFilters`: one entry per **enabled** catalog list that has feed rules (synthetic filterId = `100000 + listId`), plus one for hotfixes (`filterId 199999`), each `trusted: false`, content = joined rules. Applied through the existing serialised `EngineController.apply`; the network-rule cap (5,000, counted by rule type before handing to the engine) is enforced here.
- **Settings:** new `ruleUpdatesEnabled: boolean` (default `true`) in `Settings` (mergeSettings handles old stored settings). Off → no alarm fetches, overlay not applied (stored feed kept, so turning it on again applies instantly). Hidden when `FEED_BASE_URL` is empty.
- **UI:** General tab: toggle "Download rule updates" with one-line explanation ("Gets new fixes for sites between releases. Downloads a small rules file from <host>; sends nothing about you."). About tab: "Rules updated <relative time>" (or "Not yet updated"). Issues from the overlay (cap hit, invalid feed) surface through the existing user-visible issue path.

## 8. Privacy policy and docs

- Privacy policy: replace "makes no network requests" with: "Every few hours, if 'Download rule updates' is on, the extension downloads a public file of filter rules from `<FEED_BASE_URL host>`. The request contains no information about you or the pages you visit; like any web request it reveals your IP address to GitHub, which hosts the file."
- Store listing data disclosure unchanged (no user data collected).
- Release checklist: attach the snapshot zip to each GitHub Release; set `FEED_BASE_URL`; enable Pages; how to write `hotfixes.txt` (syntax, test locally with Custom rules first).
- README: feature + how hotfixes work.

## 9. Testing expectations

- Unit: feed diffing (added lines only, comments ignored, JS stripped), feed validation (shape, version mismatch, oversize, bad hash, mixed valid/invalid rules), network-rule cap, config assembly (customFilters only for enabled lists; none when setting off or URL empty), settings migration, alarm creation idempotent.
- Smoke: serve a feed file from the local smoke server (override `FEED_BASE_URL` at build time via a dev-only define), verify a hiding rule and a network rule from the feed take effect without rebuilding, and that scriptlet/JS rules in a feed are not executed.

## 10. Decided by the owner

- Updates come from the owner's GitHub Pages feed (approach A).

## 11. My calls (owner can override)

- 6-hour interval; 3 supported versions; 5,000 network-rule cap; 2 MB size cap; `trusted: false` for all feed content; setting default on; synthetic filter ids `100000+id` / `199999`.
- SHA-256 inside the file guards against truncation/corruption, not against a compromised repo (an attacker with repo access could publish rules, but rules are data and cannot run code; worst case is hidden or blocked page content until fixed).

## 11a. Builder-check answers (my calls)

1. **Network cap and the shared dynamic budget.** The 5,000 cap counts network-rule *lines* in feed text (any line that isn't a cosmetic/scriptlet/HTML rule), not converted DNR rules — simple and predictable. User rules win: if an apply with the overlay returns a dynamic-rules `limit` issue, re-apply once with the overlay's network rules removed (hiding rules kept) and report "Some update rules were skipped (Chrome's rule limit)".
2. **Extension updates.** The stored feed records the `version` it was fetched for. On boot, if it differs from `chrome.runtime.getManifest().version`, the stored overlay is discarded (not applied) and a fetch is triggered. A 404 for the current version means "no overlay", not "keep the old one".
3. **Feed rules → engine.** Each feed list is converted exactly like user rules (`new FilterList(text)` → `{ content, conversionData }`, see `toEngineUserrules`). Whatever the engine's runtime conversion can't express is dropped by the engine; that's accepted. Scriptlets work only if the scriptlet exists in the bundled engine (always true for AdGuard list scriptlets). **The plan's first task is a spike**: feed a custom filter containing one hiding rule, one scriptlet rule and one `||host^` network rule through `customFilters` (result: hiding and network take effect; scriptlet does not — hence the exclusion above) in the smoke browser, before building the rest.
4. **Snapshot contents.** The snapshot is the exact raw `filter_<id>.txt` files that were bundled (downloaded from `filters.adtidy.org/extension/chromium-mv3/filters/<id>.txt`); the feed job diffs the same URLs. A rule AdGuard *changed* appears as an added line while the old bundled line stays active — accepted (non-goal: removals).
5. **Bootstrapping.** The first feed-capable release is the first version containing this feature (expected 0.2.0); `FEED_BASE_URL` is set in that release. Without a GitHub repo here, the workflow is verified by unit tests of its scripts plus YAML parsing; end-to-end runs happen once the repo exists (release checklist item).
6. **Hotfixes.** One `hotfixes.txt` applies to every supported version, regardless of which lists are enabled (it's the owner's own fixes). Hotfix network rules count toward the 5,000 cap and take priority over list rules when trimming.
7. **Fetch policy.** No extra backoff: fetch on the 6-hour alarm, and on worker boot only if the last *attempt* is over 1 hour old and the last *success* is over 6 hours old. 404 and network errors are logged, not shown to users. An invalid feed (bad shape/hash/size) is shown as a new user-visible issue kind `'updates'` ("Rule update was rejected; using previous rules"). The fetch runs outside the settings mutator; applying goes through `EngineController.apply` with current settings, so it's serialised with settings changes.
8. **Stats, allowlist, global off.** Overlay rules are dynamic rules, so stats already classify them by action type via the existing dynamic-rule refresh (`countsAsBlock`). The allowlist, per-site pause and global off apply to overlay rules exactly as to bundled lists.

## 12. Left to the builder

- Module boundaries, exact JSON canonicalisation, how the feed job shares code with `scripts/fetch-filters.ts`, UI copy polish within the redesign's style.
