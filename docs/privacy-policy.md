# Privacy Policy: AdBlocker

_Last updated: 2026-11-30_

**AdBlocker collects no personal data and no browsing data.**

- It makes **no network requests** of its own. There is no analytics, telemetry, crash reporting, account system or remote code. Filter lists are bundled inside the extension and are updated only by installing a new version from the store.
- Everything you set (enabled filter lists, distraction toggles, allowlist, custom rules, theme, and the running count of blocked requests) is stored **only in browser-local extension storage** (`chrome.storage` and IndexedDB, which also holds the bundled filter data). It is never transmitted anywhere and never leaves your device.
- Page content and the URLs of pages you visit are processed locally, in your browser, solely to decide what to block or hide. Nothing is recorded or sent.
- The extension does not sell, share or transfer any data, because it never has any.

## Permissions and why they are needed

| Permission | Purpose |
| --- | --- |
| `<all_urls>` (host access), `scripting`, content scripts | Apply blocking and element hiding on every site you visit. |
| `declarativeNetRequest` | Block ad and tracker requests using the bundled filter rules. |
| `declarativeNetRequestFeedback` | Read which rules matched so the popup can show how many requests were blocked on the page. |
| `webRequest` | Give the blocking engine request context (read-only; nothing is logged or sent). |
| `webNavigation` | Know about page and frame loads so the right rules apply to each frame. |
| `tabs` | Identify the current tab's address for per-site pause and the per-page blocked counter. |
| `storage`, `unlimitedStorage` | Save your settings and the bundled filter data in the browser. |
| `alarms` | Periodically roll up the blocked-request statistics stored locally. |
| `contextMenus` | Add the "Block this element" right-click entry. |
| `cookies` | Apply filter-list rules that strip or shorten tracking cookies (`$cookie` rules). Cookies are never read out or sent anywhere. |

## Open source

AdBlocker is open source under GPL-3.0, so all of the above can be verified in the source code.

## Contact

Questions: open an issue in the project's public repository (linked from the extension's About page and the store listing).
