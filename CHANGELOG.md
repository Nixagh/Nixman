# Changelog

All notable changes to Nixman are documented here. Format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), versioning follows
[Semantic Versioning](https://semver.org/).

## [2.0.0] — 2026-12-26

### Added

- Streaming responses: a `text/event-stream` or NDJSON (`application/x-ndjson`,
  `application/stream+json`, `application/jsonl`) body now renders frame by frame while
  the request is still in flight, in a new **Events** view that the response pane selects
  automatically. Each frame shows its event name, `id`/`retry` metadata and a pretty-printed
  JSON payload; the frame that has not terminated yet is marked *in flight*.
- The events list follows the tail of the stream and stops following when you scroll up,
  with a **Jump to latest** control; SSE comments and keep-alives are listed as nothing
  (matching the spec, which never dispatches a frame without `data`).
- Live streaming is capped at 256KB of forwarded text per response; the pane says so, and
  the complete body still arrives from the normal (spill-to-disk) read path.
- **Cancel** on a stream keeps the frames already received visible under the cancellation
  note instead of discarding them.
- **Collection runner**: *Run collection…* and *Run folder…* in the collection tree menus
  open a dedicated runner screen in the main area instead of a dialog. The plan takes the
  sidebar slot — tick individual requests or a whole folder, or use *All*/*None*, and collapse
  or restore the column with the usual sidebar toggle (Ctrl+B) — and the selection is
  remembered per collection or folder across restarts. The screen executes the HTTP
  requests in that scope in tree order and reports them in the app: one row per step with
  status, time, size and `passed/total` assertions, a *Failures only* filter, and **View** to
  reopen any step's response in its own tab. Options cover iterations, delay between steps,
  retries per step and stop-on-failure; a run can be paused (without cancelling the request in
  flight) and stopped. Leaving the screen — or opening any request — keeps the run going in the
  background, with a status-bar pill for live progress and a way back to the report. Variables
  written by scripts persist for the remaining steps, exactly as a manual send does. Toasts lift
  above the runner footer while the screen is open so a notification never sits on the
  Run/Stop controls.
- The request executor behind the **Send** button (`src/lib/runRequest.ts`) is now shared
  with the runner, so a run inherits auth, per-scope variables, pre-request and test
  scripts through the same code path instead of a second implementation.
- The runner screen now splits **Report** and **Runs** into a header segment. **Report** adds a
  timing chip with **avg / p50 / p95** response time, computed over the steps that passed so a
  timeout cannot bend the average (failed steps are counted separately and reported as
  excluded). **Runs** lists the runs saved for that collection: start time, scope, steps,
  assertions, average, wall-clock duration and **Δ avg**. Tick two runs for a step-by-step
  comparison — average and p95 side by side, per-request status/time/test deltas, plus a note
  naming whatever differed between the two runs (environment, iterations, delay, retries,
  stop-on-failure, plan size, scope) — and delete one run from its row or clear them all behind
  a confirmation.
- Every finished or stopped run is now saved automatically as metadata only — names, methods,
  the URL exactly as the collection holds it, statuses, timings, sizes and assertion counts, with
  no response bodies, headers or resolved secret values — into `runs.jsonl` next to the history
  file. Retention keeps the newest *N* runs per collection or folder (default 30, capped by a
  5MB budget) and is configurable in **Settings → Runs**, where recording can also be switched
  off.
- The runner can now repeat the plan in parallel: **Parallel** sets how many iterations run at
  once, each lane walking the requests in plan order, so a slow step no longer blocks the other
  iterations. Lanes stop at 6 because that is how many in-flight HTTP sends the shell allows.
  The screen warns that variables are shared between lanes (a script in one iteration can change
  what another sends, so a chained flow should stay at 1), that timings widen under parallelism,
  and when there are fewer iterations than lanes. The footer counts the sends currently in flight,
  **Stop** cancels every lane rather than only the first, and each saved record carries the lane
  count the run actually used.
- Runs can be compared against a baseline: mark any saved run as the baseline and the report
  re-judges every step of the run on screen — a step turns red when it is both more than 20% and
  more than 150 ms slower than it was in the baseline, with the two thresholds editable per
  session, a chip summarising `N slower · M faster of K`, the baseline timing in the row's
  tooltip, and the same verdicts inside the two-run diff. Failed steps are never judged, so a
  timeout does not read as a regression.
- Run results export to **CSV** and **JSON** from both the report (the run on screen) and the
  **Runs** tab (the ticked runs, or the whole saved history when none is ticked). The CSV has one
  row per step with a byte-order mark and RFC 4180 quoting for spreadsheets; the JSON is a
  `nixman-run-export` document holding the same metadata-only record that is saved to disk — no
  response body, no headers, no resolved secret, and the URL as the collection stores it rather
  than the final redirected one. Files go through the same save rules as a response export,
  including **Settings → Save** one-click saving into a default folder.
- **gRPC requests**: *New request → gRPC* in the collection and folder menus opens a pane of
  its own instead of the HTTP body editor. `.proto` files belong to the **collection**, not to
  a request — the **Protos** tab lists them with the package, service and message counts each
  file compiles to, and files can be added empty (with a starter schema), imported from disk,
  renamed or deleted. Editing keeps the file *unsaved* until **Save & compile**, which compiles
  the whole set together so `import` between files resolves; the text is stored inside the
  collection file, so a collection stays portable without the original sources.
- A gRPC request picks a **service** (grouped by proto package) and a **method** from the
  compiled descriptors, and the method's kind — unary, server streaming, client streaming,
  bidirectional — comes from the schema rather than from a setting, so it cannot disagree with
  the server. The message editor starts from a sample built out of the method's input type and
  accepts template variables in the URL, the message and the metadata values. Client and
  bidirectional streaming methods are listed but disabled: this milestone sends unary and
  server-streaming calls only.
- **Invoke** shows a status pill (`0 OK`, `5 NOT_FOUND`, `DEADLINE_EXCEEDED`…), the reply count,
  bytes and duration, and separate **Messages / Headers / Trailers** views. A server stream
  renders each message while the call is still open and clicking a row shows the decoded
  protobuf as pretty JSON. A non-OK gRPC status is the server's answer, not a failure: the
  messages already received, the status message and the trailers all stay visible. **Cancel**
  replaces Invoke while a call runs and keeps the messages received so far; cancelling uses the
  same cancellation registry as HTTP and WebSocket.
- What is saved with a gRPC request is only `service`, `method`, `message`, `metadata` and
  `deadlineMs` (clamped to 100 ms–10 minutes, editable in the bar), so changing a `.proto` never
  invalidates stored requests.
- The new `grpc` UI-QA spec drives a real cleartext-HTTP/2 gRPC peer
  (`scripts/ui-qa/grpc-peer.mjs`) and checks each call against what that peer actually received —
  path, decoded payload, metadata, `grpc-timeout` — instead of trusting the rendered text.

### Fixed

- A unary call that was answered first and failed afterwards reported `0 OK` with no trailers.
  The client stopped reading once the reply was decoded, and a gRPC status that only exists in
  the trailer block was dropped, so a server that replied *and then* set `grpc-status: 5` looked
  like a success. The stream is now walked to its end, so the real status, its message and the
  server's trailers reach the response pane.
- The gRPC deadline field rewrote the number on every keystroke, which made short values
  impossible to type: entering `50` became `100`, then `1000`, because the clamp ran mid-edit.
  The typed digits now stay while the field has focus and snap into the allowed range when it is
  left; clearing the field abandons the edit and restores the stored deadline.
- **Clear** and a second **Invoke** on a running stream only stopped the UI from listening, so the
  call kept running on the server and held one of the six concurrency permits shared with HTTP —
  with no way to stop it, because the send id was gone. Both now cancel the call they replace, and
  Clear moves to a fresh generation, so late messages cannot refill the pane the user just emptied.
- Invoking while the `.proto` files were still compiling reported *"The protos did not compile"*
  even when the compile was about to succeed: a second caller got the empty catalog of the run in
  flight instead of waiting for it. One compile per scope is now shared with everyone who asks.
- A non-OK status showed its code but never its `grpc-message`, because the response pane only
  rendered the status pill. The server's text now appears beside it, truncated with the full
  message in a tooltip.
- Once the shell had compiled enough scopes to drop an earlier one's descriptors, requests in that
  scope failed forever with *"no protos are loaded"*: the interface still remembered the compile as
  valid and never asked again. The two caches now expire together.
- A settings write no longer reverts a change made moments earlier in the same interaction. Every
  section rebuilt the whole settings object from the render it was drawn with, so blurring the
  default save folder and then ticking *Save responses without asking* wrote the folder and
  immediately overwrote it with the empty value the checkbox still held. Sections now send only
  the fields they change, which the store applies to the settings it holds.

## [1.2.0] — 2026-12-12

### Added

- Composite values such as `{{cookie}}`, query strings, header blocks and
  `Authorization` can be broken into named fields in a dedicated editor from the
  variable dialog or a params/header row; separators, spacing and unparsed text
  are preserved, and saving writes the rebuilt value back into its own scope.
- JSON response filter now suggests valid object keys and wildcards from the
  current response, including child keys after `[*]`, with keyboard navigation
  and quoted-key support.
- Visual response preview renders sandboxed HTML, zoomable images and PDF files
  with a 10MB in-memory limit and external-save fallback.
- The JSON response filter is now tracked per request tab, so filtering one
  request no longer changes another request's view.
- Selecting a request auto-expands and scrolls to its folder in the collection
  tree, and the active request row is highlighted.
- Request tabs close with a middle click and no longer show a grab cursor.
- Dragging the response pane or inspector past their minimum size collapses them.
- Dev builds expose the cURL inspector for WebSocket requests.
- JSON responses have a **Tree** view: one row per key, colours by value type, closed
  containers reduced to `3 items`, 200 siblings per level, and it follows the JSON
  filter path, so a filter can be read as a subtree instead of text.
- Every tree row and every cookie in the response **Cookies** tab offers **Set as
  variable**, which opens the variable dialog with the value already filled in and a
  name derived from where it came from (`data.items[0].id` becomes `item_id`).
- `npm run verify:ui` builds an isolated release instance (`dev.nixman.qa`), drives its
  real WebView2 window over CDP and fails the run if the developer's own library changed;
  specs live in `scripts/ui-qa/specs` and screenshots in `target/ui-qa/shots`.

### Security

- Upgrade `serde_json` to 1.0.157 for RUSTSEC-2026-0649, RUSTSEC-2026-0650 and
  RUSTSEC-2026-0659. `deny.toml` keeps no advisory ignore list, so the vulnerable
  version is fixed rather than suppressed.

### Changed

- Sidebar, request tabs, URL bar, response header and related toolbars share one
  38px height token for consistent horizontal alignment.
- URL controls use compact 26px heights and the URL field now stretches to the
  available width (the previous maximum-width cap was removed).
- CodeMirror line-number gutters are harmonized to a shared 42px width with a
  14px fold gutter across body, script and response editors.
- Local library footer, response header/collapsed pane and WebSocket composer use a
  compact 26px row without outer overflow; Windows window controls use smaller
  rounded 24px targets.
- Sidebar, inspector and pane animations share motion tokens; pane/UI timings were
  eased slightly and the editor caret blink is fixed at 1.4s so release builds do
  not feel faster than dev.

### Fixed

- The JSON filter now completes root-level keys while typing (e.g. `l` suggests
  `latitude`); previously suggestions only appeared after a `.` or `[` separator.
- The read-only response viewer supports Ctrl+A, arrow/Home/End selection and
  Ctrl+C copy, which the non-editable view used to swallow.
- Request-tab dirty indicators now refresh after save without requiring tab
  creation or reordering.
- Send and Download now asks for the destination after receiving the response and
  derives the filename extension from Content-Type instead of always using `.bin`.
- The **Raw** response view could not be selected for JSON bodies: the preview
  fallback forced every text response back to Pretty. Only the preview choice is
  clamped now, and it falls back when the response cannot be previewed.

## [1.1.0] — 2026-11-29

### Added

- WebSocket client for `ws://` and `wss://` with a dedicated connection lifecycle,
  text/binary composer, frame transcript, close code/reason and manual reconnect.
- WebSocket handshake headers, inherited Basic/Bearer/API-key auth, subprotocols,
  connect timeout and TLS verification controls.
- Collection schema v2 with a `protocol` field. Existing v1 requests migrate to HTTP
  with a `.json.v1.bak` backup; newer schemas are rejected without being overwritten.
- Protocol badges in request tabs, collection tree and global search, plus WebSocket
  entries in new-request menus.
- WebSocket Composer is a compact, always-visible bottom row while frames/status
  scroll; collection and folder menus group HTTP/WebSocket choices under a New
  request submenu.
- Save Request uses a collection/folder destination tree with nested folders.
- Collection export now offers Nixman JSON, preserving HTTP/WebSocket requests and
  collection extras; Postman v2.1 export remains HTTP-only with warnings.
- Edit Variable uses a Globals/Collection/Folder scope tree with colored scope tags.
- Opt-in OS keychain storage for secret variables and Basic/Bearer/API-key credentials,
  with explicit reveal and reference-only native/Postman exports.
- OAuth2 authorization-code + PKCE with loopback callback, refresh rotation and
  keychain-backed access/refresh tokens.
- Reopening a History entry restores its saved response preview, status, timing and
  size; unavailable full-body/header/cookie actions are hidden.

### Security

- OAuth2 token bundles use a separate keychain namespace and are never returned by
  generic secret reveal/resolve commands or status responses.
- Scripts cannot modify protected variables or copy resolved keychain values into
  unprotected variables; referenced credentials are scrubbed from UI state even when
  keychain protection is later disabled.

### Changed

- WebSocket frame logs are session-only and capped at 5,000 entries; messages are
  limited to 10MB and frame previews are bounded before reaching the UI.
- Postman export skips WebSocket/gRPC requests with an `UNSUPPORTED_PROTOCOL` warning;
  native collection JSON preserves them.

### Fixed

- Release publishing now flattens only installer assets, excludes Debian
  `control.tar.gz`/`data.tar.gz`, writes valid `SHA256SUMS.txt` lines and verifies
  checksums before uploading.
- Release tags are validated for semantic version format, matching package/Cargo/
  Tauri versions, release notes and ancestry in `production` before bundling.
- The publish job now targets the protected `production` GitHub Environment.
- Release builds now include Intel and Apple Silicon macOS installers and run
  platform-specific installer/package smoke checks before upload.

## [1.0.1] — 2026-11-28

### Changed

- CI and Release now share a reusable quality gate; CI skips `production` and tags
  to avoid duplicate validation and bundle jobs. Release only runs on `v*` tags or
  manual dispatch, not on production branch pushes.
- Release jobs have explicit timeouts, reruns overwrite existing GitHub Release
  assets, and third-party Actions are pinned to commit SHAs.

### Security

- Upgrade `url` to 2.5.9 for RUSTSEC-2026-0592 and `cookie` to 0.18.3 for
  RUSTSEC-2026-0594.

### Added

- Right-click menu on request tabs with Close, Close other tabs, Close all tabs and
  Force close; confirmations summarize unsaved and running tabs.
- Format JSON preserves `{{variable}}` tokens, including bare values and keys.
- Request tabs overflow into a counted `+N` menu instead of a horizontal scrollbar.
- Consistent custom dropdowns for HTTP method, auth, form-data type, raw language and
  script snippets, with keyboard navigation and descriptions.
- Windows-only custom titlebar with drag, minimize, maximize/restore and close controls.
- Settings can change the native Application data folder using verified copy and restart;
  the library folder, WebView data, window state and logs are unchanged.
- Windows titlebar includes the brand icon and a deep drag region; request tabs and
  collection-tree requests/folders support drag-and-drop reordering/moving.
- Response bodies are selectable/copyable while remaining read-only; Body editors show
  a thin vertical scrollbar and a visible dark-mode caret.
- Search/filter focus uses one subtle rounded border; custom dropdowns use a lighter
  1px border.
- Settings opens Library/Application data through a validated app command that accepts
  normalized Windows verbatim/UNC paths and rejects unrelated folders.
- Request tabs use pointer-based drag reorder without a grip/tooltip; collection-tree
  drops now commit reliably on both dragenter and dragover, including before/after moves.
- Collection-tree dragging now uses pointer events end-to-end, avoiding WebView2 HTML5
  drag/drop inconsistencies while preserving click, auto-expand and before/after indicators.
- Editor selection now has a visible light accent background (16% native, 18% CodeMirror)
  instead of a transparent selection.
- App chrome is non-selectable by default to prevent accidental highlighting; editors,
  response content, cURL, paths, header/cookie values and error details remain selectable.
- Sidebar toggle moved out of the titlebar into the expanded Sidebar header and a compact
  collapsed-sidebar rail.
- URL stays on one horizontally scrollable line; URL/Params/Headers debounce high-frequency
  updates and allow text selection across variable tokens without opening the editor.

### Fixed

- Add row now focuses the trailing blank key cell instead of doing nothing when the
  table already has its editable blank row.
- Compact Params/Headers/Body editors now use an 18px line box centered in the 28px row,
  so caret and selection height match the text instead of filling the whole row.
- Empty Body editors no longer show a viewport-sized native selection/caret; Search
  input focus uses a thin rounded accent border.
- Release builds no longer lose CodeMirror layout and syntax colors: Tauri's injected
  `style-src` nonce is disabled so `'unsafe-inline'` stays effective for editor
  runtime styles.

## [1.0.0] — 2026-11-21

### Added

- Local-first HTTP client with method/URL bar, query params, headers, body modes
  (raw, urlencoded, multipart, binary, GraphQL), per-request network settings.
- Collections, folders, environments, globals, folder/collection variables,
  token-aware editors, autocomplete and quick variable editing.
- Auth inheritance at collection → folder → request with Basic, Bearer and API key.
- Cookie jar with persistence and response cookie viewer.
- History with redaction, filtering, reopen and retention controls.
- Postman v2.1/v2.0 collection import/export and environment import, with
  compatibility reports and round-trip tests.
- Boa-based script sandbox with collection/folder/request pre-request and test
  scripts, `pm.*` variable scopes, `pm.test`/`pm.expect`, console capture and
  bounded `pm.sendRequest`.
- Tests/Console response panels with per-source grouping and script error badges.
- Global search palette (`Ctrl+K`) across requests and history.
- Keyboard-first navigation: shortcuts for tabs, send/save, URL focus,
  environments, settings and sidebar; collections tree supports arrow keys,
  type-ahead, F2 rename and Delete.
- Resizable request/response splitter with persisted layout and keyboard resizing.
- Right-side request inspector with inline variable editing and generated cURL copy.
- Auto-wrapping URL bar (no horizontal scrollbar) and pasting a cURL command into
  the URL field to populate method, URL, headers, body and auth.
- JSON/code viewers with line numbers, search, syntax highlighting, fold/unfold and
  line-ending-safe token clicks for request bodies and responses.
- JSON filter paths (for example `data.items[0].name`, `data.items[*].id`).
- Duplicate actions for requests and folders, including nested folder copies.
- Default download folder plus save-without-prompt mode with timestamped filenames.
- Postman **and** OpenAPI 3.x / Swagger 2.0 import (JSON/YAML) with mapping,
  refs/body examples, auth detection and compatibility warnings.
- Sticky body/script option bars and `pm.*` code completions in script editors.
- Reusable script snippet library (status/JSON/content-type/token/timing/tracing/health-check).
- Project automation scripts: `verify`, `check:bindings`, `release:build`, `version:bump`.
- Dark-mode fixes for editor gutters, search panel checkboxes and completion tooltips;
  inspector animates and stays collapsible with the sidebar open on small windows.
- Lazy-loaded request workspace, search palette, settings and secondary modals.
- Release packaging: NSIS/MSI, DMG and AppImage/DEB/RPM metadata, checksum script
  and cross-platform release workflow.

### Changed

- Nixman version is now `1.0.0`.
- The empty-workspace bundle no longer loads the editor bundle up front.
- Modal dialogs trap keyboard focus, restore focus on close and close only the
  topmost dialog on Escape.

### Known limitations

- Installers are unsigned; Windows SmartScreen and macOS Gatekeeper warnings are
  expected. Code signing/notarization is planned after v1.0.
- OpenAPI import covers a pragmatic subset: OAuth2/OpenID, external `$ref`,
  callbacks, webhooks and per-operation security are reported as warnings rather
  than mapped. Generated credentials are empty placeholders.
- `pm.request.body` mutation, `pm.cookies`, async `pm.sendRequest` and automatic
  persistence of environment variables changed by scripts are not supported.
- Script timeout uses a loop-instruction budget plus remaining-time checks rather
  than a hard wall-clock interrupt.
- JSON filter is a path/wildcard subset rather than full JSONPath/JMESPath.
- Response bodies are rendered with CodeMirror for search/folding; extremely large
  collections and body virtualization remain deferred to v1.x.
- WebSocket, gRPC and SSE clients are planned for separate milestones.
