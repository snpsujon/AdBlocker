# Release checklist

## Cutting a release

1. Bump `version` in `package.json` (the manifest takes its version from it).
2. `pnpm install --frozen-lockfile`
3. `pnpm typecheck && pnpm test`
4. `pnpm filters && pnpm release` (production build, then zip; fetches fresh filter lists; writes `release/clearweb-<version>.zip`)
5. `pnpm smoke` (Playwright Chromium end-to-end checks; output goes to the gitignored `smoke-output/`)
6. Run the manual checks below in real Google Chrome, loading `dist/` unpacked in a clean profile.
7. Upload `release/clearweb-<version>.zip` in the Chrome Web Store dashboard.

## Weekly filter rebuild (`.github/workflows/rebuild-filters.yml`)

Every Monday CI downloads fresh filter lists and runs typecheck, unit tests, `pnpm filters` (which
fails if the default lists exceed Chrome's 300,000-rule static budget), `pnpm release` and
`pnpm smoke`. The artifact is named
`clearweb-<version>-filters-<run>-BUMP-VERSION-BEFORE-UPLOAD`: the zip inside still carries the
version committed in `package.json`, and the Chrome Web Store rejects an upload whose version is not
higher than the published one. To ship it:

1. Bump `version` in `package.json` and commit.
2. Rebuild locally (`pnpm filters && pnpm release && pnpm smoke`), or re-run the workflow on the
   bumped commit, and upload that zip, never the unbumped artifact.

## Rule updates (background rule feed)

Between releases the extension downloads `feed/v1/<version>.json` (element-hiding and network rules only) from the repo's `feed` branch via `raw.githubusercontent.com`. `.github/workflows/publish-feed.yml` rebuilds it every 6 hours and on every push to `main` that changes `hotfixes.txt`.

One-time setup:

1. Make the GitHub repository public. GitHub Pages is not used: an account-wide custom domain on `<user>.github.io` would redirect the feed (possibly to plain http), and the extension refuses redirects.
2. `FEED_BASE_URL` in `src/shared/brand.ts` is `https://raw.githubusercontent.com/snpsujon/AdBlocker/refs/heads/feed` (done). If the repo is renamed or moved, change it there and update the host in `docs/privacy-policy.md` in the same change.
3. Run the "Publish rule feed" workflow once (Actions, Run workflow) after the first GitHub Release exists, then check `https://raw.githubusercontent.com/snpsujon/AdBlocker/refs/heads/feed/feed/v1/<version>.json` loads. The workflow creates the `feed` branch itself; don't commit to it by hand (each run replaces it).

Every release:

- Attach `release/filters-snapshot-<version>.zip` (written by `pnpm release`) to the GitHub Release whose tag is `v<version>` (or `<version>`). The feed for a version is "today's lists minus what that release shipped". Attach exactly one such zip: the workflow fails when a release has none or several. The feed covers the 3 newest published releases (drafts and pre-releases are skipped); until the first release exists the workflow warns and deploys nothing.

Shipping a hotfix (a site broke, a new nag to hide):

1. Test the rule first in Settings, Custom rules.
2. Add it to `hotfixes.txt`, one rule per line (hiding or network rules only; JavaScript and scriptlet rules fail the build with the line number).
3. Push to `main`. The workflow republishes and installs pick it up within hours (at the next 6-hour check).

Note: feed exception rules (`@@` network exceptions and `#@#` hiding exceptions, from list diffs or hotfixes) apply like the bundled lists' own exceptions, so they can override a user's own Custom rules block or hiding rule for the same request or element. Review exception rules in `hotfixes.txt` with that in mind.

Before the first public release also run the smoke test (`pnpm smoke`), which exercises a real feed end to end against a local server.

## Store permission justifications

| Permission | Justification to paste |
| --- | --- |
| `<all_urls>` host access, `scripting`, content scripts | Apply blocking and element hiding on every site the user visits. |
| `declarativeNetRequest`, `declarativeNetRequestFeedback` | Block ad/tracker requests, and read matched rules to count blocks shown in the popup. |
| `webRequest`, `webNavigation`, `tabs` | The blocking engine needs request and frame context; `tabs` provides the current page address for pause-on-site and the per-page counter. |
| `storage`, `unlimitedStorage` | Store settings and the bundled filter data locally. |
| `alarms` | Periodic roll-up of blocked-request statistics, and the 6-hourly check for rule updates. |
| `contextMenus` | "Block this element" context-menu entry. |
| `cookies` | Filter lists include `$cookie` rules that remove or shorten tracking cookies; the engine needs the cookies API to apply them. No cookie data leaves the browser. |

Single-purpose statement: blocks ads, trackers, cookie banners and distractions on web pages. No data is collected (see `docs/privacy-policy.md`).

## Manual checks (real Google Chrome, load unpacked from `dist/`)

- [ ] News site: ads are gone and the page layout has no big empty holes.
- [ ] YouTube: 3 different videos play with no pre-roll ads.
- [ ] EU cookie-banner site (e.g. bbc.co.uk): banner hidden with "Cookie banners" on; banner reappears with it off.
- [ ] Popup-heavy blog: newsletter/survey popups and floating widgets are hidden per the Distractions toggles.
- [ ] Pause on a site, then resume; the pause covers subdomains (e.g. www.youtube.com and m.youtube.com).
- [ ] Element picker: pick a banner, it disappears, survives a page reload, and the rule appears under Custom rules.
- [ ] Settings persist across a full browser restart.
- [ ] Load unpacked in Chrome 121 (minimum supported, `minimum_chrome_version`): the extension loads, blocks ads and the popup and settings page open without errors.
- [ ] Dark mode follows the OS theme (and the manual override works).
- [ ] Popup count and lifetime total increase while browsing.

## Known limitations

- Right after the background service worker wakes from idle, the first page loaded gets network blocking but no generic cosmetic hiding (engine behaviour). The next load is fine.
- If another content blocker uses most of Chrome's shared static-rule space, lower-priority lists (regional first, then Tracking, Distractions, Security; Ads last) are turned off for as long as needed; the popup and the settings banner say which.
- `cspRules` warnings from AdGuard's own filter lists in the service worker console are expected.
- The bundle is large (about 124 MB unzipped, mostly converted filter rulesets).

## Store listing to-dos (owner)

- [x] Final extension name: **Clearweb**, tagline "See the web, not the ads." (`EXTENSION_NAME` / `TAGLINE` in `src/shared/brand.ts`). Icon: the vermilion struck-out-ad tile.
- [x] Screenshots, small promo tile and store icon: `pnpm build && pnpm store` writes them to `store/` (1280x800, 440x280, 128x128).
- [x] After creating the public GitHub repository, set `SOURCE_URL` in `src/shared/brand.ts` (done: `https://github.com/snpsujon/AdBlocker`).
- [ ] Paste the privacy policy URL into the listing: `https://github.com/snpsujon/AdBlocker/blob/main/docs/privacy-policy.md` (the repo must be public).
- [ ] Write store description copy (do not use other blockers' names or logos).
