# QA & Release Checklist — v1.0.0

## v1.1.0 WebSocket and security addendum

- [x] Rust echo text/binary, ping/pong, close/reconnect and terminal-state tests
- [x] TLS self-signed rejection/verification-disabled acceptance
- [x] 10MB message limit and 5,000-frame cap tests
- [x] Collection v1→v2 migration/backup, future-schema rejection and native WS roundtrip
- [x] Postman export skips WS/gRPC with `UNSUPPORTED_PROTOCOL`
- [x] Frontend typecheck, lint, Vitest and production build
- [x] Real WebView2 connect/send/receive/disconnect/reconnect at 1280×720 and 800×600
- [x] Confirm tab close cancels the connection and restored WS tabs start disconnected
- [x] Real pointer drag resizes the WebSocket response pane
- [x] Composer remains fixed at 800×600 while frame/status content scrolls
- [x] Collection/folder New request submenu creates HTTP and WebSocket items
- [x] Keychain canary, reveal, reference-only snapshots and clean native/Postman exports
- [x] OAuth2 PKCE/state/callback, refresh rotation, cancellation and namespace-isolation tests
- [x] Real WebView2 keychain settings and OAuth2 form at 1280×720 and 800×600
- [ ] End-to-end OAuth2 authorization/token exchange against a real HTTPS staging provider
- [ ] Clean-VM install/uninstall and dogfood before tagging

## Response tree addendum (2026-12-12)

Verified with `npm run verify:ui` on a release build driven over WebView2 CDP
(43/43 checks) plus `npm run check` (168 Vitest tests).

- [x] Tree view on a real loopback JSON response: nested expand, collapsed containers
      reduced to `1 keys`, type colours, no layout shift for the hover action
- [x] **Set as variable** from a tree row keeps the name editable, prefills the value and
      writes to `library/globals.json`
- [x] **Set as variable** from a response `Set-Cookie` row reaches the same file
- [x] **JSON filter** drives the tree root and clearing it restores the whole tree
- [x] **Raw** view selectable for a JSON body (previously forced back to Pretty)
- [x] Real `%APPDATA%\dev.nixman.app` unchanged (22 files, hash-equal before/after)
- [ ] Tree behaviour on a large real response (10k+ keys) and wildcard `[*]` filters

Use this checklist on a clean Windows VM (primary) and smoke-test macOS/Linux
before publishing. Mark each item with date, OS and result.

## 1. Automated gates

- [ ] `npm ci`
- [ ] `npm run check` (typecheck, lint, full Vitest suite, production build)
- [ ] `cargo fmt --all --check`
- [ ] `cargo clippy --workspace --all-targets -- -D warnings`
- [ ] `cargo test --workspace`
- [ ] `cargo deny check`
- [ ] `npm run gen:bindings` produces no diff
- [ ] CI green on Windows + Linux; release workflow builds bundles

## 2. Clean install (Windows)

- [ ] Install NSIS package on clean VM; WebView2 bootstrapper path works
- [ ] Unsigned SmartScreen instructions reachable from README/user guide
- [ ] App opens to interactive UI; no crash on second launch
- [ ] Uninstall removes app binaries but leaves user library intact

## 3. Core flows

- [ ] Create collection/folder/request; rename; delete with confirm
- [ ] Send GET/POST; query/header variables resolve; unresolved token warning
- [ ] Auth Basic/Bearer/API key; inheritance and manual header override warning
- [ ] Body raw/urlencoded/form-data/binary/GraphQL round-trip
- [ ] Cookies persist across restart; cookie manager delete
- [ ] History records, filters, reopens, redacts secrets; clear works
- [ ] Save response text/binary byte-exact; Send and Download
- [ ] Proxy/manual, redirects, TLS warning, per-request timeout

## 4. Collections, variables and scripts

- [ ] Environment/globals/collection/folder variables priority and token colors
- [ ] Scripts: pre/tests at 3 levels, console, test summary, script error keeps response
- [ ] `pm.sendRequest` works; disabled setting produces a test failure without losing response
- [ ] Runaway script stops within 5.5s
- [ ] Script-changed environment shows warning dot; Save persists, restart keeps values
- [ ] Import collection with scripts shows `SCRIPTS_PRESENT`; scripts do not auto-run

## 5. M6 polish

- [ ] `Ctrl+K` searches requests/history; arrows/Enter open; Escape closes
- [ ] `Ctrl+W`, `Ctrl+Tab`, `Ctrl+1…9`, `Ctrl+L`, `Ctrl+E`, `Ctrl+,`, `Ctrl+B`
- [ ] Modal focus trap, Tab cycle, Escape closes only topmost, focus returns
- [ ] Tree arrows expand/collapse, Enter opens, type-ahead, F2 rename, Delete confirm
- [ ] Splitter drag and keyboard resize persist across restart; collapse response
- [ ] 800×600 and 1280×720 layouts usable; no clipped critical controls
- [ ] Lazy-loaded settings/search/workspace load without blank screen
- [ ] Theme dark/light/system; reduced-motion preference respected

## 6. Import/export and data safety

- [ ] Import v2.1/v2.0 collection, environment; report counts/warnings
- [ ] Round-trip supported subset; 500 requests import ≤ 2s
- [ ] Export secret confirmation; exported JSON valid and deterministic
- [ ] Invalid JSON/v1/globals/oversized files show clear errors
- [ ] Change library location copies data and survives restart
- [ ] Read-only library shows save error banner; no draft loss

## 7. Performance measurements

| Metric | Target | Measured | Notes |
|---|---|---|---|
| Cold start to interactive (Windows SSD, median of 10) | ≤ 1.5s | TBD | Measure with release build |
| Initial JS bundle gzip | ≤ 700KB | 146.67KB (+8.58KB CSS) | Main `index-*.js`, empty workspace, v1.1.0 |
| Core overhead per request | ≤ 10ms p95 | TBD | Criterion/httpmock |
| Simple script (5 assertions) | ≤ 50ms | 49ms dev | Release bench M6/M7 |
| Import 500 requests | ≤ 2s | ~0.1s | M4 fixture |
| Search 10,000 history entries | ≤ 100ms | TBD | Palette fetches 1,000 recent |
| Windows installer size | ≤ 15MB | NSIS 8.23 MiB; MSI 11.60 MiB | `target/release/bundle`, v1.0.0 |
| RAM with 10MB response | ≤ 250MB | TBD | Task Manager |
| P0/P1 bugs | 0 | TBD | After dogfood |

## 8. Release

- [x] Version `1.0.0` in `package.json`, `Cargo.toml`, `tauri.conf.json`
- [x] CHANGELOG and release notes updated
- [x] Release build (CSP active): line numbers render left of code, variable colors
      and dark editor surfaces are visible, and the tab right-click menu opens
      (verified 2026-11-21 with isolated `dev.nixman.qa1` binary)
- [x] Artifacts built locally: NSIS/MSI; release workflow configured for DMG/AppImage/DEB
- [ ] `production` branch updated and tag pushed from it; GitHub Release contains
      installers and `SHA256SUMS.txt`
- [x] `SHA256SUMS.txt` generated next to local artifacts
- [ ] Tag `v1.0.0` after dogfood sign-off
- [ ] Release marked unsigned with install instructions

## 9. E2E evidence (2026-11-21, isolated identifier)

- Ctrl+K palette: input focused, request search opened `Get users`, history result
  search opened a history tab.
- Ctrl+L focused URL; Ctrl+N created a tab and focused URL; Ctrl+W confirmed and
  closed it; Ctrl+1/2/Ctrl+Tab/Ctrl+Shift+Tab switched active tab indices.
- Ctrl+B hid/showed sidebar; Ctrl+E opened the environment menu; Ctrl+, opened
  Settings with focus trapped and restored to the splitter on Escape.
- Tree: ArrowLeft/Right collapsed/expanded, ArrowDown moved focus, type-ahead
  jumped to `Get users`, F2 opened Rename and restored focus on cancel, Delete
  opened the confirm dialog.
- Splitter drag changed response height from 253.8px to 366.6px; persisted
  `responseRatio: 0.65`; two tabs and splitter restored after restart/reload.
- Search, response and 800×600/1280×720 window screenshots captured.

## 10. M6b feature evidence (2026-11-21, isolated identifier)

- OpenAPI 3 import created `Pet Store` with 3 requests/1 folder; `baseUrl` and
  path variables were generated.
- Right inspector edited `baseUrl` inline; cURL updated to
  `http://127.0.0.1:8787/pets?limit=10`; copy button present.
- Response viewer showed line numbers, JSON filter `data.items[0].name` returned
  `"one"`, Fold all produced a fold placeholder, find panel opened.
- Long URL auto-wrapped to 48px at 1280 (no horizontal scroller); cURL paste
  populated POST URL/body; request body had line numbers and find.
- Script completion listed `pm.*`, `pm.response.*`, `console.*`, `pm.sendRequest`.
- Folder/request Duplicate produced `pets copy` / `List pets copy`.
- Save without prompt wrote `pets-YYYYMMDD-HHmmssSSS.json` into the configured folder.
- Clicking after a trailing `{{token}}` no longer opened the variable dialog.
- OpenAPI integration tests: 4 passed; frontend unit tests: 56 passed.
- Bundle after editor upgrade: initial JS 137.64KB gzip; workspace/editor shared
  chunk 164.30KB gzip (loaded only when a request/script editor opens).

## 11. M6c UI regression evidence (2026-11-21)

- 800×600, sidebar + inspector open: collapse button inside viewport; panel width
  300px → 36px after click.
- Inspector listed only `baseUrl` for the imported request (petId not used).
- `.cm-gutters` backgrounds dark (`rgb(22,26,32)`); autocomplete/variable tooltip dark
  (`rgb(29,35,43)`) instead of white.
- Search labels and 12px checkboxes have 0px vertical center delta.
- Body/Scripts fixed headers: gap 0 to content container; editor scrollers moved (body
  1423/1664px, scripts 1433/1624px) while window scroll stayed 0; snippets menu inserts
  status test.
- Frontend tests: 60; OpenAPI/Rust suites unchanged.

## 12. UI and Application data evidence (2026-11-28, isolated `dev.nixman.qa2`)

- Add row focused `Param key 1`, `Header key 1` and `URL encoded key 1`; no duplicate
  trailing blank rows were created.
- Body caret measured 1×13px inside a 192.66px editor after CodeMirror custom selection
  drawing was enabled; Search focus measured 1px border, 6px radius and no outline.
- Method, auth type, form-data type and snippet dropdowns opened by keyboard and preserved
  selected values; snippet insertion switched to the correct script phase.
- Request tabs showed `+7` at 1280×720 and `+3` at 800×600 with no horizontal tab scroll;
  Windows titlebar minimize/maximize/close controls were visible.
- Application data migration copied settings/UI state/history/cookies, wrote a pending
  pointer, restarted, promoted the pointer and preserved source data. A second migration
  preserved all 5 open tabs; the external library stayed in its original folder.
- Frontend: 69 tests passed; Rust workspace: 74 tests passed; Clippy passed with warnings
  denied; production frontend and isolated release binary built successfully.

## 13. Drag, editor and folder-opener evidence (2026-11-28, isolated `dev.nixman.qa3`)

- Windows titlebar rendered the brand icon and deep drag region; native mousedown was
  prevented by Tauri's drag handler and `start_dragging` was permitted.
- Native mouse drag changed request-tab order; tree drop moved `request-a` into
  `Folder B`, and a before-drop moved `request-b` ahead of `Folder A` in persisted data.
- Body caret measured `rgb(230,233,238)` at 1px; editor scrollbar was `thin`.
- Response viewer had `contenteditable=false`, selected/copied response text, and rejected
  an attempted edit without changing the body.
- Search/filter focus measured 1px rounded border with no stacked outline; dropdown
  content measured 1px light border.
- Safe folder opener accepted the normalized Application data path and rejected an
  unrelated `C:\\Windows` path; Settings Open produced no “Not allowed” toast.
- Frontend: 91 tests passed; Rust workspace: 74 tests passed; Clippy passed with warnings
  denied; production frontend and isolated release binary built successfully.

## 14. Drag reliability and input responsiveness evidence (2026-11-28, isolated `dev.nixman.qa4`)

- Request tabs had no grip icon or drag tooltip; native pointer drag changed tab order.
- Tree native drag moved `request-a` into `Folder B`; a native before-drop on `Folder A`
  emitted `drop` and persisted `request-b` ahead of the folder.
- Long URL rendered one `.cm-line`, 30px editor height, `white-space: pre`, with internal
  horizontal scroll; a 360+ character insert produced no long tasks.
- URL, Params and Headers selected `{{...}}` tokens by mouse without opening the variable
  dialog; URL token was verified after scrolling the single-line editor to its start.
- Frontend: 91 tests passed; production frontend and isolated release binary built.

## 15. Pointer tree and selection background evidence (2026-11-28, isolated `dev.nixman.qa5`)

- Native mouse pointer drag moved `request-a` into `Folder B` and moved `request-b`
  before `Folder A`; persisted snapshot matched both operations.
- URL/Params/Headers selection remained functional; native selection background measured
  `color(srgb ... / 0.16)` and no variable dialog opened while dragging.
- CodeMirror custom selection opacity reduced from 30% to 18%; native selection from
  transparent to 16% accent.
- Frontend: 91 tests passed; typecheck/lint/build and isolated release binary passed.

## 16. Compact editor caret evidence (2026-11-28, isolated `dev.nixman.qa6`)

- Params, Headers and URL-encoded Body editors measured `.cm-line` height 18px inside
  a 28px content row with 5px top/bottom padding; selection background remained the
  light 16% accent.
- Frontend: 91 tests passed; production frontend and isolated release binary built.

## 17. Selection zones and sidebar toggle evidence (2026-11-28, isolated `dev.nixman.qa7`)

- App body/sidebar labels/request tabs computed `user-select: none`; mouse drag on UI
  labels produced no text selection.
- Compact inputs computed `user-select: text` and selected populated text successfully.
- Expanded state placed Hide sidebar inside the Sidebar header; collapsed state showed
  Show sidebar in a 32px rail, with Sidebar width 0 and no titlebar toggle.
- Frontend: 91 tests passed; typecheck/lint/build and isolated release binary passed.
