# Ad Blocker Extension — Design

Date: 2026-11-29
Status: Draft, awaiting approval
Working name: **TBD** (placeholder `AdBlocker` in code until the owner picks a name; must not resemble Adblock Plus / AdBlock / AdGuard / uBlock branding)

## 1. Intent and why

A Chrome (then Edge) ad-blocking extension, published on the Chrome Web Store, that competes with Adblock Plus, AdBlock, AdGuard and uBlock Origin Lite.

**The pitch: every feature competitors put behind "Premium" is free here.** Users switch because they get cookie-banner blocking, distraction control and the rest without paying. The owner already has a Chrome Web Store developer account.

## 2. Goals

Launch (v1.0):

1. **Core blocking** — ads, trackers, malware/phishing domains, on by default, from community filter lists.
2. **YouTube and major-site ads** blocked via the lists' scriptlet rules.
3. **Cosmetic hiding** — collapse empty ad slots and hide ad elements.
4. **Cookie-banner blocking** (free; paid in ABP Premium). **v1.0 hides banners only** via cookie-notice filter lists (owner delegated; my call), including rules that undo scroll-locks the hidden banner leaves behind. Automatic "Reject all" clicking is deferred to a later version as a headline feature.
5. **Distraction control** (free; paid in ABP/AdBlock Premium) — newsletter/subscribe popups, floating autoplay videos, survey prompts, social widgets. Individually toggleable categories.
6. **Toolbar popup** — blocked count for the current page and a running total; one-click "pause on this site"; global on/off.
7. **Allowlist** — sites the user chooses to support; manageable in settings.
8. **Settings page** — enable/disable filter lists, write custom rules, manage allowlist.
9. **Dark mode** — follows system theme, with manual override.
10. **Element picker** ("block this element") — right-click or popup button, generates a custom cosmetic rule. *(My call: competitors give this free too, but it's expected in a blocker people switch to; cut to v1.1 if it threatens the launch.)*

Fast-follow (v1.1):

- **Backup & sync** of settings, allowlist and custom rules via `chrome.storage.sync` (no server), plus export/import to a JSON file.
- Edge Add-ons store submission.
- Runtime downloads of cosmetic/scriptlet rules, if needed (see §7 Freshness).

Later: automatic cookie-consent "Reject all".

## 3. Non-goals

- Firefox (different engine path; revisit after Chrome/Edge are stable).
- Acceptable Ads or any paid allowlisting of advertisers.
- Image swap (replacing ads with pictures) — judged a gimmick.
- Our own servers, accounts or backend of any kind.
- Writing our own filter-matching engine.
- Mobile.

## 4. Anti-goals (failure even if it "works")

- **Collecting or sending any browsing data.** No analytics, no telemetry, no remote requests of any kind in v1.0. "Nothing leaves your browser" is a selling point and a store-review requirement.
- **Remotely loaded code.** Chrome Web Store forbids it; only filter-list *data* may be fetched.
- **Breaking sites** to the point users uninstall — the per-site pause must always be one click away.
- **Upsells, nags or "premium" tiers** of our own — that contradicts the pitch.
- Copying a competitor's name, logo or visual identity.

## 5. Constraints

- **Manifest V3 only** (Chrome Web Store requirement). Network blocking goes through `declarativeNetRequest` (DNR), which caps rule counts:
  - Static rulesets are bundled in the extension package; changing them requires a store update.
  - Dynamic rules (~30,000 safe-rule budget) can be updated at runtime — used for custom rules, allowlist and per-site pause.
  - Cosmetic rules and scriptlets are data the engine applies via content scripts and can be refreshed without a store update.
- **Minimum Chrome version 121** (engine requirement).
- **License: GPL-3.0-only**, inherited from the engine. The extension's source must be public (a public GitHub repo); the store listing links to it.
- **Permissions**: needs `declarativeNetRequest`, `declarativeNetRequestFeedback`, `storage`, `scripting`, `tabs`/`webNavigation` and host access to all sites. The listing must justify each one clearly to pass review.
- **Privacy policy** page required for the store listing (can be a static page in the repo / GitHub Pages). It states: no data collected.
- Toolchain: Node ≥ 22, pnpm (engine requirement).

## 6. Approaches considered

| Approach | Trade-off | Decision |
|---|---|---|
| **A. Build on an open-source engine, own UI and features on top** | Fast, mature blocking and YouTube handling maintained by others; must be GPL and open source | **Chosen** |
| B. Fork uBlock Origin Lite and rebrand | Fastest to launch, but we'd be maintaining someone else's minimalist codebase that's hard to extend with our features | Rejected |
| C. Write our own engine | Full ownership, no GPL; months of work to reach parity and we'd fight YouTube's changes alone | Rejected |

**Engine choice within A:** AdGuard's `@adguard/tswebextension` (MV3 entry point `@adguard/tswebextension/mv3`) over eyeo's `webext-ad-filtering-solution`.
- eyeo's standalone SDK repo was archived on 2024-01-23 and merged into eyeo's internal extensions monorepo — not a practical dependency.
- `tswebextension` is actively released (7.0.1, 2026-11-17), GPL-3.0, supports Chromium MV3 from 121, and bundles scriptlets (`@adguard/scriptlets`), cosmetic/extended CSS (`@adguard/extended-css`), user rules, custom filters and allowlist (`allowlist`, `allowlistEnabled`, `allowlistInverted`).
- Risk: it is AdGuard's internal engine published openly, not a product built for third parties. API changes between versions are possible; we pin versions and upgrade deliberately.

## 7. How it works (decided parts)

### Blocking pipeline

1. **Build time:** filter lists are converted to DNR static rulesets with AdGuard's converter tooling (`@adguard/dnr-converter` / prebuilt `@adguard/dnr-rulesets`, built with `exclude-unsafe-rules`). Rulesets are bundled in the package. The engine's web-accessible redirect resources are copied in during the build (`tswebextension war`).
2. **Runtime:** the background service worker calls `initStorage()` then `start(config)`; later changes go through `configure(config)`. Config carries enabled `staticFiltersIds`, `rulesetsPath`, `filtersPath`, `userrules`, `customFilters`, `allowlist` and settings. **Errors are returned, not thrown — every `start`/`configure` result must be checked** and surfaced (e.g. "rule limit reached").
3. **Freshness (owner delegated; my call):** **v1.0 makes no runtime downloads at all.** Every rule type (network, cosmetic, scriptlet) is bundled at build time and changes only through a store update. A scheduled CI job rebuilds everything from the latest lists; the owner publishes a store update every 1–2 weeks, and immediately when YouTube or another major site breaks. Network and cosmetic rules therefore never drift apart. Runtime downloading of cosmetic/scriptlet rules is a v1.1 candidate, adopted only if store-review delay proves too slow for YouTube fixes.

### Default filter lists

Lists come from AdGuard's Chromium-MV3 filter catalog (filters.adtidy.org), converted at build time with `@adguard/dnr-converter`, the same converter version the engine depends on. EasyList is included inside AdGuard Base (ID 2); EasyPrivacy has no MV3 build, so AdGuard Tracking Protection (ID 3) covers tracking. On by default: an ads list (AdGuard Base), a tracking list (AdGuard Tracking Protection + URL Tracking), a malware/phishing list, a cookie-notice list, and the annoyance lists backing distraction control. Each distraction category in the UI maps to one list or list section so users toggle categories, not raw lists. Regional lists available off-by-default in settings. *(Exact list set is the builder's call, constrained by which lists convert cleanly and fit the DNR budget, and each list's license permitting redistribution.)*

### UI surfaces

- **Popup:** site name, blocked-on-this-page count, total blocked, big "pause on this site" toggle, global on/off, "block an element", link to settings.
- **Settings page** (tabs): General (theme, counter badge on/off), Filter lists, Distractions (category toggles incl. cookie banners), Allowlist, Custom rules (text editor with validation errors shown), About (version, source link, privacy statement).
- **Badge:** per-tab blocked count on the toolbar icon.

Text sketch of the popup:

```
┌──────────────────────────────┐
│ [logo] AdBlocker        ⚙   │
│ youtube.com                  │
│                              │
│   37 blocked on this page    │
│   12,480 blocked total       │
│                              │
│ [ ● Blocking on this site ]  │
│  🎯 Block an element         │
│ ──────────────────────────── │
│ Global protection     [ON]   │
└──────────────────────────────┘
```

### Pause vs allowlist *(my call)*

One list, not two. "Pause on this site" in the popup adds the site's registrable domain (covering its subdomains) to the allowlist permanently; turning it back on removes it. The Allowlist tab shows the same entries. Implemented with dynamic rules plus the engine's `allowlist` config.

### Blocked counters *(my call)*

Add the `declarativeNetRequestFeedback` permission so `getMatchedRules` can give accurate per-page counts; the lifetime total accumulates those per-tab counts in `chrome.storage.local`. Only network blocks count; elements hidden by cosmetic rules do not. Rate limits are handled by batching (e.g. reading counts on tab update/close rather than polling).

### Custom rules *(my call)*

The editor accepts AdGuard syntax plus whatever uBO/ABP syntax the AdGuard converter already understands; anything it rejects is shown as a per-line error. Scriptlet rules are allowed only when they name scriptlets bundled with the engine (no arbitrary JS). **No subscribe-to-list-by-URL in v1.0**, to keep outbound hosts fixed and the dynamic-rule budget for the allowlist and custom rules.

### Storage

All settings in `chrome.storage.local` (engine state via `initStorage`). v1.1 mirrors user-owned settings (allowlist, custom rules, toggles) to `chrome.storage.sync`, chunked to respect its size quotas.

### Stack (my calls)

TypeScript throughout; an esbuild-based build script (one tool for the service worker, content scripts and React pages — Vite's single-format output fights the IIFE content scripts); React for popup and settings; pnpm; public GitHub repo with CI (lint, unit tests, ruleset build, packaged zip as an artifact).

## 8. Testing expectations

- Unit tests for settings logic, allowlist/pause handling, config assembly and error surfacing.
- A manual/automated smoke suite of real sites (news site, YouTube, a cookie-banner-heavy EU site, a popup-heavy blog) checked before each store release.
- Load-unpacked testing in Chrome stable and the minimum supported version (121).

## 9. Left to the builder

- Exact filter lists and how distraction categories map to them (within the constraints above).
- Project structure, bundler configuration, state management in the UI.
- Visual design details beyond the popup sketch (colors, icon) — subject to owner review before release.
- How the element picker is implemented.
- Store listing copy, screenshots and privacy-policy wording (owner reviews before submission).

## 10. Open items for the owner

- Extension name and icon (placeholder until chosen; not blocking the build).
