# Nixman 1.0 — User Guide

Nixman is a local-first HTTP client. Collections, environments and settings are
plain JSON files on your machine; there are no accounts, no cloud sync, no AI and
no telemetry.

## 1. Install

### Windows

Download the NSIS installer (`Nixman_1.0.0_x64-setup.exe`) and run it. The
installer is **unsigned**, so Windows SmartScreen may show a warning:

1. Click **More info**.
2. Click **Run anyway**.

An MSI build is also produced when available. WebView2 is required; Windows 10/11
already includes it. On older systems the installer downloads the WebView2
bootstrapper.

### macOS / Linux

DMG, AppImage, DEB and RPM artifacts are produced by the release workflow. They
are unsigned; macOS may require **System Settings → Privacy & Security → Open
Anyway**. On Linux make the AppImage executable (`chmod +x`) or install the DEB.

## 2. First run

The app creates its library automatically:

| OS | Default library |
|---|---|
| Windows | `%APPDATA%\dev.nixman.app\library` |
| macOS | `~/Library/Application Support/dev.nixman.app/library` |
| Linux | `~/.local/share/dev.nixman.app/library` |

You can change the location in **Settings → Library → Change location**. Nixman
copies existing data to the new folder.

Create a collection, create a request, or import a Postman collection/environment
from the upload button or the empty workspace.

## 3. Send requests

1. Pick a method and enter a URL. `{{variable}}` tokens are highlighted and
   autocomplete from globals, collection, folder and environment scopes. Long URLs
   stay on one line and scroll horizontally inside the URL field. You can paste a
   `curl ...` command into the URL field to fill method, URL, headers, body and auth.
2. Use **Params**, **Headers**, **Body**, **Auth**, **Scripts** and **Settings**
   tabs above the request; the Body/Scripts option bars stay visible while scrolling.
3. Press `Ctrl+Enter` or **Send**. `Ctrl+Enter` is available even while editing.
4. Inspect the response in Body / Headers / Cookies / Tests / Console.
5. Response bodies have line numbers and JSON syntax highlighting. Use the Find
   button/`Ctrl+F`, fold JSON objects, or type a path in **JSON filter** such as
   `data.items[0].name` or `data.items[*].id`. Response text can be selected and copied
   with the mouse/keyboard while the viewer remains read-only.
   For JSON bodies, **Tree** lists one row per key with its type colour; a closed
   container shows only its size (`3 items`), and each row and each **Cookies** entry has
   a **Set as variable** action that opens the variable dialog with the value filled in
   and a name derived from the path (`data.items[0].id` becomes `item_id`). The tree
   follows the same **JSON filter** path.
   For HTML, images and PDF responses, choose **Preview**. HTML runs in a sandbox
   with scripts and network access blocked; images include zoom controls. Preview
   is limited to 10MB and can be saved to open externally. History only previews
   retained HTML text, not image/PDF bytes.
6. Request/folder context menus include **Duplicate** for quick copies (new IDs,
   name suffixed with “copy”).
7. Right-click a request tab for **Close**, **Close other tabs**, **Close all tabs**
   and **Force close**. Unsaved or running tabs are reported before closing; Force
   close skips the confirmation and cancels any in-flight request.
8. Use **Save** / **Save As** to choose a destination in the collection/folder tree.

Body modes: none, raw (JSON/XML/HTML/Text, Format JSON), URL encoded, form data
(text/file), binary file and GraphQL (query + variables JSON + operation name).
**Format JSON** keeps `{{variable}}` tokens intact, including unquoted values such as
`{"id": {{petId}}}`.

## 4. Variables and environments

Variable priority (low → high): globals → collection → folders (outer → inner) →
environment → runtime values set by scripts. Edit/Create Variable shows the same
scope hierarchy as a tree with colored Globals, Collection, Folder and Environment tags.

Enable **Settings → OS keychain** to store newly saved secret variables and auth
credentials in Windows Credential Manager, macOS Keychain or Linux Secret Service.
Protected values are replaced by device-local references; use **Reveal OS keychain
secret** when needed. Native/Postman exports never include the protected value.

For OAuth2, choose **Auth → OAuth2 + PKCE**, enter the authorization/token URLs and
client ID, then **Authorize with PKCE**. Nixman opens the system browser, validates the
loopback callback state and stores access/refresh tokens only in the OS keychain.

- **Globals** and environments are managed in the environment menu.
- Collection/folder variables are available from the collection/folder menu.
- Hover a token to see its resolved value; click to edit or create it.
- Script changes to environments/collections are kept in memory and marked with a
  warning dot. Open the matching variables editor and save to persist them.

## 5. Scripts and tests

Scripts can be defined at collection, folder and request level.

- **Pre-request** runs before sending; collection → outer folders → inner folders
  → request. It can change method, URL, headers and variable scopes.
- **Tests** runs after a successful response; request → inner folders → outer
  folders → collection. It can read `pm.response` and record `pm.test` results.
- Supported APIs include `pm.environment`, `pm.collectionVariables`, `pm.globals`,
  `pm.variables`, `pm.request`, `pm.response`, `pm.test`, `pm.expect`,
  `console.*`, `pm.sendRequest`.
- `pm.sendRequest` is capped at 10 calls per script and can be disabled in
  **Settings → Scripts**.
- If a script times out or throws, the response is preserved and the error is
  shown in the Tests/Console panel.
- Unsupported Postman APIs such as `require`, `setTimeout`, `pm.visualizer` and
  async `pm.test` callbacks are reported rather than silently emulated.
- Script editors provide line numbers, JSON/JS highlighting, find and autocomplete
  for `pm.*`, `pm.response.*`, `console.*` and `pm.sendRequest`; **Snippets…** inserts
  ready-to-use status/JSON/token/timestamp/request-id/health-check scripts. See
  [12-script-snippets.md](12-script-snippets.md). Format JSON and fold/unfold controls
  are available in the body editor.

## 6. History and cookies

- **History** records method, URL, status and timing. Auth/secret values are
  redacted before writing. Click an entry to reopen its draft and saved response
  preview. Full body, response headers and cookies are not retained in History.
- The cookie jar persists across restarts. Manage cookies in
  **Settings → Manage cookies**; the response Cookies tab lists cookies set by the
  current response.

## 7. WebSocket

- Create a WebSocket from the **+** menu, empty workspace or the collection/folder
  **New request → WebSocket** submenu. Enter a `ws://` or `wss://` URL; `wss://` is
  recommended for sensitive traffic.
- **Connect** performs the opening handshake with configured headers, inherited auth,
  subprotocols and TLS settings. The status pill shows connecting/open/closing/closed.
- Send text or base64-encoded binary frames from **Composer** (`Ctrl+Enter` sends).
  Composer stays pinned to the bottom while **Frames** and connection details scroll.
  **Frames** shows direction, type, size, timestamp and a bounded preview.
- **Clear** clears only the transcript. **Disconnect** sends close code 1000;
  **Reconnect** starts a new manual session. Frame logs are never saved to collections.
- Messages are limited to 10MB and the transcript to 5,000 frames. WebSocket scripts
  are not supported in v1.1.
- WebSocket requests are preserved in native collection JSON. Postman export skips
  them with an `UNSUPPORTED_PROTOCOL` warning.

## 8. Postman / OpenAPI import/export

- Import collection v2.1/v2.0, environments, OpenAPI 3.x and Swagger 2.0. Specs may
  be JSON or YAML. A report lists counts, unsupported fields and warnings (e.g.
  `SCRIPTS_PRESENT`, `OPENAPI_AUTH_UNSUPPORTED`).
- OpenAPI tags become folders, operations become requests, path/query/header
  parameters are mapped and JSON/urlencoded/multipart bodies are generated from
  schema examples. External `$ref` files are never fetched. See
  [11-openapi-import.md](11-openapi-import.md).
- Scripts never run on import; they only run when you press Send.
- Export collections/environments from their context menus/modal. **Export collection
  → Nixman JSON** preserves HTTP and WebSocket requests; **HTTP to Postman v2.1**
  exports HTTP only and warns about skipped protocols. Exported files are
  deterministic JSON; secrets are exported as plaintext with a confirmation.

## 9. Keyboard shortcuts

`Ctrl` means `Cmd` on macOS.

| Shortcut | Action |
|---|---|
| `Ctrl+Enter` | Send HTTP request; send a WebSocket frame when the composer is focused |
| `Ctrl+S` | Save / Save As |
| `Ctrl+N` | New request tab |
| `Ctrl+W` | Close current tab (confirms unsaved changes) |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Next / previous tab |
| `Ctrl+1…8` | Go to tab N; `Ctrl+9` goes to the last tab |
| `Ctrl+L` | Focus URL |
| `Ctrl+K` | Global search (requests + history) |
| `Ctrl+E` | Open environment menu |
| `Ctrl+B` | Show/hide sidebar |
| `Ctrl+Z` / `Ctrl+Shift+Z` / `Ctrl+Y` | Undo / redo draft edits |
| `Ctrl+,` | Settings |
| `F2` | Rename focused tree item |
| `Delete` | Delete focused tree item (confirm) |
| `Esc` | Close the topmost dialog |

Tree navigation: focus the collection tree, then use `↑/↓`, `→` to expand,
`←` to collapse, `Enter` to open and type letters to jump by name.

## 10. Layout and resizing

- On Windows, the custom title bar supports dragging, double-click maximize/restore,
  minimize and close; macOS/Linux keep their native title bars.
- Drag a request tab to reorder it. In the collection tree, drag a
  request/folder into a folder's middle to append, or over the upper/lower half of a
  row to place it before/after. Cross-collection moves are not supported yet.
- Collapse the sidebar with the button in its header, or the compact rail button when
  collapsed; `Ctrl+B` works from anywhere.
- Drag the splitter between request and response, or focus it and use `↑/↓`.
  Double-click resets the split to 45%.
- Collapse the response with the chevron in its header.
- The right **Request inspector** rail opens Variables (only variables actually used by
  the request/scripts; inline edit, reveal/secret, full editor) and cURL (generated from
  resolved variables; icon copies it).
  Drag its left edge to resize, use the chevron to collapse.
- Layout preferences persist between launches.

## 11. Data, downloads and backup

Everything is file-based under the library folder. To back up, copy the folder.
`settings.json`, `ui-state.json`, `history.jsonl` and cookies also live in the app data
directory. Invalid JSON is reported without overwriting backups (`.bak` files are
kept on writes). Collection schema v1 is migrated to v2 with `<id>.json.v1.bak`;
newer schemas are reported and skipped without modification.

In **Settings → Application data folder**, choose an existing empty folder to copy and
verify native app data, then restart Nixman. The original folder is never moved or
deleted and the Library folder is unchanged. Temporary responses, WebView data, window
state and logs remain OS-managed.

In **Settings → Downloads**, choose a default save folder and enable **Save
responses without asking**. Saved files get a timestamp suffix so existing files
are not overwritten; if the folder is empty, the save dialog is still shown.

To move machines: copy the library folder, install Nixman, then set the library
location to the copied folder.

## 12. Troubleshooting

| Symptom | Checks |
|---|---|
| SmartScreen/Gatekeeper warning | Expected for unsigned builds; use “More info → Run anyway” / Privacy & Security |
| Requests fail with `NETWORK` | Check DNS, proxy, firewall; manual proxy is in Settings → Network |
| TLS certificate error | Enable/disable **Verify TLS** intentionally in request/network settings |
| Script times out | Increase **Settings → Scripts → Timeout** (max 30s); check for infinite loops |
| Save error banner | Ensure the library folder is writable; Retry after fixing permissions |
| Data missing after moving | Verify the active library path and that `.bak` files were copied |

For bugs, include the app version, OS, reproduction steps and the relevant
collection/environment JSON with secrets removed.
