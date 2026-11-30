# Clearweb

**See the web, not the ads.** A free, open-source ad blocker for Chrome (Manifest V3): every feature other blockers charge for, free.

**Every feature other blockers lock behind "Premium" is free here.**

## Features

- Blocks ads, trackers and malware/phishing domains out of the box
- YouTube and major-site ad blocking via scriptlet rules
- Cosmetic hiding that collapses empty ad slots
- Cookie-banner blocking
- Distraction control: newsletter popups, floating videos, surveys, social widgets, each toggleable
- Toolbar popup with per-page and lifetime blocked counts, pause on this site, global on/off
- Allowlist, custom rules, and per-list filter control
- Element picker ("Block this element")
- Dark mode following the system theme, with manual override
- Background rule updates: new hiding and blocking rules between releases, from a public file in this repo's `feed` branch (optional, one toggle in Settings; element-hiding and network rules only, never code)
- No data collected; the only network request is that optional rules download ([privacy policy](docs/privacy-policy.md))

## Build

Requires Node 22 and pnpm.

```sh
pnpm install
pnpm filters   # download and convert filter lists (needs network)
pnpm build     # builds dist/
```

Then open `chrome://extensions`, enable Developer mode, choose "Load unpacked" and select `dist/`.

`pnpm release` makes a production build and writes `release/clearweb-<version>.zip` for store upload (`pnpm package` alone refuses a development build). See [docs/release-checklist.md](docs/release-checklist.md).

## Rule updates and hotfixes

`FEED_BASE_URL` (`src/shared/brand.ts`) points at the `feed` branch on raw.githubusercontent.com; installs check `feed/v1/<version>.json` every 6 hours. `pnpm feed` builds those files from the release snapshots (`feed-snapshots/<version>/`) and `hotfixes.txt`; the `publish-feed.yml` workflow runs it on a schedule and force-pushes the result to the `feed` branch. To ship a quick fix between releases, add a rule to `hotfixes.txt` and push to `main`. Setup details: [docs/release-checklist.md](docs/release-checklist.md).

Feed exception rules (`@@` and `#@#`) behave like the bundled lists' exceptions: they can override a user's own custom block or hiding rule for the same request or element.

## Tests

```sh
pnpm typecheck
pnpm test    # unit tests
pnpm smoke   # end-to-end in Playwright Chromium (run `pnpm exec playwright install chromium` once)
```

## License

GPL-3.0-only. See [LICENSE](LICENSE). This program comes with ABSOLUTELY NO WARRANTY; it is free software and you are welcome to redistribute it under the terms of the GPL.

## Credits

Blocking is powered by [AdGuard](https://adguard.com)'s open-source engine (`@adguard/tswebextension`, GPL-3.0) and its filter lists, also GPL-3.0. Cookie-popup handling uses DuckDuckGo's open-source [autoconsent](https://github.com/duckduckgo/autoconsent) (MPL-2.0). Clearweb is an independent project and is not affiliated with or endorsed by AdGuard.
