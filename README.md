# AdBlocker

A free, open-source ad blocker for Chrome (Manifest V3). *AdBlocker* is a working name.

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
- No data collected and no network requests from the extension ([privacy policy](docs/privacy-policy.md))

## Build

Requires Node 22 and pnpm.

```sh
pnpm install
pnpm filters   # download and convert filter lists (needs network)
pnpm build     # builds dist/
```

Then open `chrome://extensions`, enable Developer mode, choose "Load unpacked" and select `dist/`.

`pnpm release` makes a production build and writes `release/adblocker-<version>.zip` for store upload (`pnpm package` alone refuses a development build). See [docs/release-checklist.md](docs/release-checklist.md).

## Tests

```sh
pnpm typecheck
pnpm test    # unit tests
pnpm smoke   # end-to-end in Playwright Chromium (run `pnpm exec playwright install chromium` once)
```

## License

GPL-3.0-only. See [LICENSE](LICENSE). This program comes with ABSOLUTELY NO WARRANTY; it is free software and you are welcome to redistribute it under the terms of the GPL.

## Credits

Blocking is powered by [AdGuard](https://adguard.com)'s open-source engine (`@adguard/tswebextension`, GPL-3.0) and its filter lists, also GPL-3.0. AdBlocker is an independent project and is not affiliated with or endorsed by AdGuard.
