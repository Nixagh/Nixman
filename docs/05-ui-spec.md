# 05 — UI/UX Specification

## 1. Nguyên tắc thiết kế

1. **Dày thông tin nhưng yên tĩnh.** Ưu tiên nội dung; không gradient/shadow nặng, không
   banner quảng cáo, không "AI assistant".
2. **Keyboard-first.** Mọi hành động chính có shortcut; chuột là phương án phụ.
3. **Trạng thái rõ ràng.** Mọi thứ bất đồng bộ (request đang chạy, autosave, dirty) đều có
   indicator; không có hành vi ngầm.
4. **Không mất dữ liệu.** Draft tự lưu; xóa có confirm; export trước khi thao tác phá hủy.
5. **Một theme tối mặc định**, theme sáng đầy đủ; tôn trọng `prefers-color-scheme` và
   `prefers-reduced-motion`.

## 2. Layout tổng thể

```
┌──────────────────────────────────────────────────────────────────────────────────────┐
│ Native titlebar (OS)   Nixman                                          —  □  ×       │
├──────────────────────────────────────────────────────────────────────────────────────┤
│ TopBar 44px           [🔍 Search Ctrl+K]                  [Staging ▾] [☾] [⚙]        │
├──────────────┬───────────────────────────────────────────────────────────────────────┤
│ Sidebar      │ TabBar   [GET users ×] [POST login ×] [draft ×] [+]                    │
│ 260–360px    ├───────────────────────────────────────────────────────────────────────┤
│              │ URLBar   [GET ▾] [{{baseUrl}}/users            ] [Send ▾] [Cancel]    │
│ [+ New ▾]    ├───────────────────────────────────────────────────────────────────────┤
│ [Filter…]    │ ReqTabs  Params | Headers | Body | Auth | Scripts | Settings           │
│              │ ┌───────────────────────────────────────────────────────────────────┐   │
│ ▾ Payments   │ │  KeyValueTable / CodeMirror editor / forms                        │   │
│   ▸ Users    │ │                                                                   │   │
│   ▸ Charges  ├───────────────────────────────────────────────────────────────────────┤
│ ▸ History    │ Response  200 OK · 124 ms · 2.3 KB · https://…        [Save ▾]        │
│              │ RespTabs  Body | Headers | Cookies | Tests (2/2) | Console | Timeline│
│              │ ┌───────────────────────────────────────────────────────────────────┐   │
│              │ │  Pretty / Tree / Raw / Preview · wrap · search · copy              │   │
│              │ │  { "id": 42, ... }                                                 │   │
│              │ └───────────────────────────────────────────────────────────────────┘   │
└──────────────┴───────────────────────────────────────────────────────────────────────┘
```

- Sidebar và response pane đều resizable; kích thước response split lưu cùng layout
  preferences (`localStorage`), tabs/drafts/sidebar expanded lưu trong `ui-state.json`.
- Inspector bên phải (thu gọn thành rail icon hoặc mở rộng 240–520px) chứa
  Variables của request hiện tại và cURL sinh sẵn; trạng thái được lưu.
- Request pane / response pane chia dọc, mặc định 55/45, min 160px mỗi pane; có nút collapse.
- Window mặc định **1280×720**, tối thiểu **800×600**; layout tối ưu desktop, không thiết kế cho mobile.
- Dùng titlebar native của OS ở v1 (không custom titlebar) để giảm rủi ro platform.
- **Branding chỉ nằm ở native titlebar.** Webview TopBar là toolbar (toggle sidebar, search,
  environment, theme, settings) — không lặp logo/tên app để tránh trùng icon giữa titlebar
  và webview. Custom titlebar (decorations: false) là hạng mục polish của M6.

### 2.1 Collapse & responsive

- **Sidebar collapse (đã có ở M0):** nút `PanelLeft` ở TopBar hoặc `Ctrl+B`; trạng thái được
  persist (`localStorage` ở M0, chuyển vào `ui-state.json` ở M2).
- **Breakpoints:**
  - ≥1280px: sidebar 280px, hiển thị đầy đủ label environment.
  - 1024–1279px: sidebar 260px.
  - 800–1023px: TopBar compact — ẩn label "No environment" (chỉ dot + chevron), ẩn `Ctrl K`
    hint và bớt text ở status bar; search co còn 42vw.
  - <800px: ngoài scope (min window 800×600).
- **Request/Response split (M1):** splitter dọc + nút collapse từng pane; kích thước lưu vào
  `ui-state.json`.
- **Section trong request builder (M3):** Params/Headers/Body/Auth/Scripts giữ scroll riêng;
  collapse từng section là tùy chọn, chốt sau khi có UI thật.
- WebSocket/gRPC panes (M5b/M7) dùng chung cơ chế split/collapse — xem
  [08-protocols.md](08-protocols.md) §5.

### 2.2 Motion & loading

- **Boot splash:** HTML tĩnh hiển thị ngay khi webview mở, trước khi React mount.
  `public/boot.js` đọc theme đã lưu và set `data-theme` trước first paint để không nháy
  trắng/sai theme. Splash giữ tối thiểu ~300ms rồi fade 240ms.
- **Micro-motion:** card empty-state rise-in 260ms, menu pop-in 140ms, sidebar width 200ms
  ease-out, theme chuyển màu 180–200ms. Không animation lặp gây phân tâm.
- **Reduced motion:** mọi animation bị vô hiệu khi `prefers-reduced-motion: reduce`.
- **Loading:** status bar pulse ở trạng thái "Connecting…"; request/response skeleton dùng
  từ M1 — không hiển thị vùng trống trong lúc chờ.

## 3. Component inventory

| Component | Trách nhiệm | Ghi chú |
|---|---|---|
| `AppShell` | Layout, splitters, theme | |
| `TopBar` | Search, env switcher, import/export entry, settings | |
| `Sidebar` | Segment Collections/History, filter | |
| `CollectionTree` + `TreeNode` | Cây, expand/collapse, context menu, keyboard/type-ahead | Virtualize khi > 500 node (v1.x) |
| `HistoryList` | Danh sách history, group theo ngày | Virtualize |
| `TabBar` + `RequestTab` | Tab request/draft, dirty dot, close | |
| `UrlBar` | Method select, URL input, Send split, Cancel | |
| `KeyValueTable` | Bảng dùng chung cho params/headers/urlencoded | Xem §5 |
| `BodyEditor` | Chọn mode + editor tương ứng | CodeMirror 6 (template tokens) |
| `AuthEditor` | Chọn type + fields + trạng thái inherit | |
| `ScriptEditor` | CM6 JS + snippet + lint-lite | |
| `RequestSettingsForm` | Timeout/redirect/TLS/HTTP2 | |
| `ResponsePane` | Status row + tabs + nội dung | |
| `ResponseBodyView` | Pretty/Tree/Raw, line numbers, search, JSON folding/filter, copy, save | |
| `JsonTree` | Cây JSON response: expand/collapse theo path, màu theo type, "Set as variable" mỗi row | |
| `HeadersTable`, `CookiesTable` | Bảng read-only | |
| `TestResultsList` | Summary + list theo source | |
| `ConsoleList` | Log levels, copy/clear | |
| `TimingView` | Bar ttfb/download + size | |
| `EnvironmentSwitcher` | Dropdown chọn env + edit; dot màu theo env | |
| `EnvironmentModal` | CRUD environment + values + token color | |
| `CollectionScriptsModal` | Sửa scripts cấp collection/folder | |
| `ImportDialog` | Chọn file, preview report, confirm | |
| `ExportDialog` | Chọn đích, cảnh báo secret | |
| `SettingsModal` | General/Network/Scripts/Data/About | |
| `ConfirmDialog`, `Toast`, `EmptyState` | Feedback chuẩn | Radix |

Libraries: Radix primitives (Dialog, Dropdown, ContextMenu, Tooltip, Popover, Tabs),
`@tanstack/react-virtual`, CodeMirror 6 (`@codemirror/state`, `view`, `autocomplete`,
`commands`; language packages JSON/JS thêm khi cần), `lucide-react` icons.

## 4. Sidebar

### Collections

- Header: nút `+ New` (dropdown: Request / Collection / Folder / Import) và ô filter.
- Tree: collection → folder → request; request hiện method chip màu + tên.
- Click request → mở tab (hoặc focus tab đã mở). Double-click/Enter để rename inline.
- Context menu:
  - Collection: New Request, New Folder, Edit Scripts…, Rename, Export, Delete.
  - Folder: New Request, New Folder, Edit Scripts…, Rename, Delete.
  - Request: Open, Duplicate, Save As…, Copy as cURL, Delete.
- Drag-drop: sắp xếp trong cùng cấp, kéo vào folder; indicator rõ trước/sau/inside;
  optimistic update + rollback nếu lưu lỗi.
- Delete: confirm, hiển thị số item con sẽ xóa.
- Badge dirty (draft chưa lưu) hiển thị chấm nhỏ cạnh tên request.

### History

- Segment toggle Collections / History ở đầu sidebar; history load 1.000 entry gần nhất.
- Filter theo text, method, status; group theo ngày (Today/Yesterday/date).
- Item: method chip, status/error, tên, thời gian, URL đã redact. Click → mở tab draft
  "From history" (không tự lưu vào collection; Save mở dialog chọn đích).
- Header có Refresh và "Clear history" (confirm). Bật/tắt record và max entries ở Settings →
  History; retention/compaction áp dụng ở lần khởi động kế tiếp.

## 5. KeyValueTable (component quan trọng nhất)

Dùng cho: Query Params, Headers, Urlencoded, Form-data.

```
┌───┬──────────────────────┬────────────────────────────┬─────┐
│ ☑ │ Key                  │ Value                      │  ✕  │
├───┼──────────────────────┼────────────────────────────┼─────┤
│ ☑ │ Accept               │ application/json           │  ✕  │
│ ☐ │ X-Debug              │ 1                          │  ✕  │
│   │ + Add row…           │                            │     │
└───┴──────────────────────┴────────────────────────────┴─────┘
```

- Checkbox = `enabled`; row disabled bị mờ nhưng vẫn lưu.
- Tự thêm row trống khi gõ ở row cuối; xóa row bằng nút hoặc Backspace khi rỗng.
- Key/Value có autocomplete biến `{{` (dropdown scopes, secret masked).
- Header key có autocomplete danh sách phổ biến (Accept, Content-Type, Authorization…).
- Paste nhiều dòng dạng `Key: Value` → tách thành nhiều row.
- Kéo row để đổi thứ tự (v1: nút move lên/xuống trong context menu là đủ; drag là Should).
- Không cho header `Content-Length`/`Host` gây conflict: hiện warning inline nhưng vẫn lưu.
- Mọi thay đổi đánh dấu draft dirty và autosave draft (500ms).

## 6. Tabs & drafts

- Tab có dirty dot khi spec khác bản đã lưu; tooltip "Unsaved changes — Ctrl+S to save".
- `Ctrl+S`: lưu vào collection; request chưa có collection → mở Save dialog (chọn collection +
  folder + tên).
- Đóng tab không mất draft (lưu trong ui-state); tab đóng được mở lại qua History section
  hoặc command palette (Should).
- Kéo tab để đổi thứ tự; overflow scroll ngang; chuột phải lên tab mở menu: Close,
  Close other tabs, Close all tabs, Force close. Close/Close others/Close all hỏi xác nhận
  khi có tab chưa lưu hoặc request đang chạy (thông báo gộp đúng trạng thái); Force close
  đóng ngay và huỷ request đang chạy.
- Tab "draft" mới mở từ `Ctrl+N`.

## 7. Request builder

### URL bar

- Method select (màu theo method, uppercase). Click mở menu; gõ chữ để chọn nhanh.
- URL input monospace; URL dài tự wrap tối đa 3 dòng (không tạo horizontal scrollbar).
  Enter (không modifier) không gửi (tránh gửi nhầm khi nhập), chỉ `Ctrl+Enter` gửi.
  `Ctrl+L` focus URL. Paste một lệnh `curl ...` vào field sẽ parse method, URL, headers,
  body và auth thành request hiện tại.
- Variable autocomplete khi gõ `{{`; token tô nền theo scope ngay trong field (CodeMirror
  decoration nên khớp chính xác vị trí ký tự); token unresolved màu đỏ, hover hiện trạng thái.
- Nút Send là split button:
  - Send (Ctrl+Enter).
  - Send and Download… (gửi và save body ngay).
  - Send without Scripts (chạy khi cần debug; vẫn dùng settings network).
- Khi đang chạy: Send → Cancel; hiện timer `0.8s`; nếu queued hiện "Queued".

### Variables UX (M2+)

- **Biến trong mọi field:** URL, Params, Headers và Body đều dùng CodeMirror template field:
  autocomplete `{{`, token decoration màu theo scope, hover/click trực tiếp trên token.
- **Token interaction:** hover token hiện scope + giá trị (secret bị mask) + gợi ý
  "Click to edit/create"; click trong token mở dialog sửa nhanh hoặc tạo biến với scope
  chọn được. Click ở cuối dòng/ngoài token không mở dialog để vẫn đặt được caret.
  Dynamic variable (`$uuid`, …) hiện thông tin là sinh lúc gửi. Không còn hàng chips tổng
  dưới URL bar để tránh lặp lại danh sách biến.
- **Quick edit/create:** dialog cho phép đổi scope, key/value, secret; lưu thẳng vào
  globals/collection/folder/environment.
- **Collection/folder variables:** menu `…` của collection/folder có "Edit variables…".
- **Environment color:** environment editor có palette + custom color + Clear; dot màu hiện
  ở switcher, danh sách environment và dùng làm màu token của environment đó. Duplicate
  environment copy cả values lẫn color.
- **Undo/redo:** `Ctrl+Z`, `Ctrl+Shift+Z`/`Ctrl+Y` hoặc nút Undo/Redo cạnh Save, áp dụng cho
  URL/params/headers/body của tab hiện tại (history 100 bước, không persist).
- **Tab trong Body:** chèn tab character thay vì chuyển focus; thao tác này undo được.
- Scope ưu tiên: globals < collection < folder (outer → inner) < environment < runtime.

**Đồng bộ URL ↔ Params:**

- Sửa bảng Params (thêm/sửa/xóa/toggle) → rebuild query trong `raw` từ các entry enabled.
- Sửa `raw` → parse query, thay các entry enabled theo đúng thứ tự; entry disabled được giữ
  nguyên (không xuất hiện trong raw).
- Path variables (`:id`) hiển thị bảng riêng dưới Params khi phát hiện token; sửa bảng chỉ
  thay giá trị (không đổi raw).
- Hiển thị giá trị đã decode trong bảng; raw giữ encoding.

### Params / Headers / Body / Auth / Scripts / Settings

- Các tab dùng chung KeyValueTable (trừ Scripts/Settings).
- **Body:** mode None / Raw / URL encoded / Form data / Binary / GraphQL. Raw có language
  selector + Format JSON; editor có line numbers, find panel, JSON fold gutter và
  nút Fold/Unfold all; header mode cố định, vùng editor phía dưới tự cuộn. Form-data có text/file row, chọn
  file hoặc paste path; binary chọn hoặc paste path; GraphQL có operationName, query
  và variables JSON kèm cảnh báo JSON lỗi.
- **Auth:** dropdown Inherit / No auth / Basic / Bearer / API key; khi `inherit` hiện
  "Inherited from Folder X / Collection", nút "Edit source", và cảnh báo khi header
  `Authorization`/API key thủ công đè auth.
- **Scripts:** hai sub-tab Pre-request / Tests (badge nếu có nội dung); snippet
  (pm.test, env.set, JSON, console); banner nếu phát hiện API không hỗ trợ; header
  sub-tab và snippet cố định, vùng editor phía dưới tự cuộn. Editor JS có line numbers, syntax highlight,
  find panel và autocomplete cho `pm.*`, `pm.response.*`, `console.*`,
  `pm.sendRequest`. Menu **Snippets…** chèn nhanh các mẫu status/JSON/token/timestamp/
  request-id/health-check. Bật/tắt toàn bộ scripts và `pm.sendRequest` trong Settings →
  Scripts (không có toggle riêng theo request).
- **Settings:** timeout, follow redirects/max, verify TLS (warning đỏ khi tắt), HTTP/2,
  "Use app defaults"; lưu cùng request.
- **Downloads (Settings):** default save folder + "Save responses without asking";
  tên file tự thêm timestamp để tránh ghi đè.
- Mọi tab giữ trạng thái scroll/selection khi chuyển qua lại trong cùng tab request.

## 8. Response pane

Status row: status pill (màu theo class), status text, thời gian tổng, kích thước, final URL
(copy), nút Save. Header request có split Send / Send and Download… (chọn file trước khi gửi,
body lưu exact bytes kể cả binary).

| Tab | Nội dung |
|---|---|
| Body | Pretty/Tree/Raw; line numbers; search; JSON fold/collapse + Fold all/Unfold all; JSON filter path (`data.items[0].name`, wildcard `[*]`); copy/save; truncated banner; ảnh/HTML preview có kiểm soát. Tree: mỗi key một dòng, màu theo type, container đóng hiện `N items`/`N keys`, action "Set as variable" |
| Headers | Bảng key/value read-only + copy all; header nhạy cảm hiển thị mask? (response header không phải secret của user — hiển thị bình thường, trừ Set-Cookie mask value) |
| Cookies | Danh sách cookie response này set (name/value/domain/path/flags); hover mỗi row có "Set as variable"; quản lý toàn bộ jar ở Settings → Data → Manage cookies |
| Tests | Summary `2 passed / 1 failed`; nhóm theo source; lỗi mở rộng được |
| Console | Log levels + source; copy all |
| Timeline | TTFB, download, total + bar; phases DNS/TCP/TLS hiển thị "—" + tooltip "coming later" |

Trạng thái:

- Chưa gửi: empty state "Send a request to see the response" + hint `Ctrl+Enter`.
- Đang gửi: header row shimmer + timer + Cancel; body skeleton.
- Lỗi: card với code (NETWORK/TIMEOUT/TLS…), message, hint (kiểm tra DNS/proxy/TLS),
  "Copy details", "Retry".
- Body truncated: banner cam "Response exceeded 50MB and was truncated" + link Settings/Save.
- Script lỗi: badge đỏ trên tab Tests/Console; request vẫn hiển thị response bình thường.

## 9. Environments

- `EnvironmentSwitcher` ở TopBar: dropdown liệt kê environments, radio active, "No environment",
  "Manage environments…", "Edit current".
- `EnvironmentModal`: danh sách trái (dot màu theo environment), bảng values phải
  (key/value/secret toggle/delete), palette + custom token color, Save/Cancel có dirty guard;
  Duplicate (copy values + color); Delete confirm.
- Biến `secret` hiển thị `••••••` với nút reveal tạm thời (giữ chuột/click con mắt).
- Khi script set biến → badge "unsaved changes" trên switcher; user mở modal để Save.
- Không có environment active → banner nhỏ trong request builder nếu phát hiện token chưa resolve.

## 10. Collection/folder scripts

- Context menu → "Edit scripts…" mở modal với 2 editor (Pre-request, Tests) + mô tả thứ tự
  chạy và cảnh báo script áp dụng cho mọi request con.
- Context menu request/folder có "Duplicate" (nhân bản sâu, ID mới, tên `<name> copy`).
- Badge `{}` nhỏ cạnh collection/folder có script.

## 10.1 Right inspector

- Rail thu gọn bên phải với 2 icon **Variables** và **cURL**; click để mở panel
  240–520px, kéo cạnh trái để resize, nút collapse để thu gọn. Trạng thái và width lưu lại.
- **Variables:** chỉ liệt kê biến request hiện tại thực sự dùng (token trong URL/params/
  headers/body/auth/scripts, kể cả script kế thừa), dot màu theo scope, input sửa value
  trực tiếp (Enter/blur lưu, Esc hủy), secret có nút reveal, icon bút mở dialog đầy đủ.
  Panel mở/đóng bằng animation width; collapse button luôn ở đầu header để không bị khuất
  khi sidebar trái mở trên màn hình nhỏ.
- **cURL:** sinh lệnh từ request hiện tại (variables đã resolve, auth hiệu lực, body mode,
  redirect/TLS/timeout); chỉ hiện icon copy ở header. Không persist lệnh.

## 11. Import / Export

**Import:**

- Entry: nút Upload trên TopBar, nút "Import from Postman" ở empty workspace, hoặc kéo file
  JSON vào window (drop overlay toàn cửa sổ).
- Dialog: chọn file hoặc paste path → Import. Hỗ trợ Postman collection v2.1/v2.0,
  environment, OpenAPI 3.x và Swagger 2.0 (JSON/YAML).
- Sau import: report modal hiển thị counts, thời gian, danh sách warning (code + path + message),
  cảnh báo secret, nút Copy JSON; collection mới xuất hiện và được expand trong tree. Collection
  có script sinh warning `SCRIPTS_PRESENT`: script chỉ chạy khi user bấm Send.
- File sai/v1/globals/quá 50MB: lỗi rõ ràng trong dialog, không tạo dữ liệu dở dang.

**Export:**

- Context menu collection → "Export to Postman…"; Environment modal → nút Download.
- File save dialog (mặc định `{name}.postman_collection.json` / `.postman_environment.json`).
- Nếu collection/environment có secret hoặc auth credential → confirm plaintext trước khi lưu.
- Thành công → toast kèm số byte đã ghi. Settings → Export all là Should, chưa có ở M4.

## 12. Settings modal

| Section | Nội dung |
|---|---|
| General | Theme (System/Dark/Light), startup (restore tabs — luôn bật v1), max response size |
| Network | Proxy mode + URL + noProxy, default timeout, follow redirects, verify TLS (warning), HTTP/2 |
| History | Record request history, max entries; redaction notice |
| Scripts | Timeout ms, allow `pm.sendRequest`, scripts enabled toàn cục |
| Data | Library path + Change… (copy/switch), Open library folder, Open data folder, Manage cookies, Clear history, Export diagnostics |
| About | Version, build, license, link repo, "No telemetry" statement |

Thay đổi áp dụng ngay (debounce) trừ các thao tác có confirm (đổi library, clear history).

## 13. Design tokens

```css
:root[data-theme="dark"] {
  --bg: #0f1115;         --surface: #161a20;     --surface-2: #1d232b;
  --border: #2a3038;     --border-strong: #3a424d;
  --text: #e6e9ee;       --text-muted: #8b93a1;  --text-faint: #5f6773;
  --accent: #4f8cff;     --accent-hover: #6ba0ff;
  --success: #22c55e;    --warning: #f59e0b;     --danger: #ef4444;
  --method-get: #22c55e; --method-post: #eab308; --method-put: #3b82f6;
  --method-patch: #a855f7; --method-delete: #ef4444;
  --method-head: #06b6d4; --method-options: #f97316;
  --var-global: #0891b2; --var-collection: #2563eb; --var-folder: #d97706;
  --var-environment: #16a34a; --var-dynamic: #7c3aed; --var-missing: #dc2626;
  --radius: 6px;         --radius-lg: 10px;
  --font-ui: "Inter", system-ui, sans-serif;
  --font-code: "JetBrains Mono", "Cascadia Code", monospace;
}
```

- Theme sáng định nghĩa song song với cùng tên biến; method colors giữ nguyên hue.
- Typography: UI 13px/1.45; heading nhỏ 12px uppercase tracking; code 12.5px.
- Spacing scale 4px; row height 28px; input 30px; top bar 44px; tab 34px.
- Focus ring 2px `--accent` offset 1px; không bỏ outline.
- Motion 120–160ms ease-out; tắt khi `prefers-reduced-motion`.

## 14. Keyboard shortcuts

`Ctrl` = `Cmd` trên macOS.

| Shortcut | Hành động |
|---|---|
| `Ctrl+Enter` | Send request hiện tại |
| `Ctrl+S` | Save request (hoặc Save As nếu chưa thuộc collection) |
| `Ctrl+N` | Tab request mới |
| `Ctrl+W` | Đóng tab hiện tại |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Tab kế/trước |
| `Ctrl+1…8` | Nhảy tới tab N; `Ctrl+9` tab cuối |
| `Ctrl+L` | Focus URL |
| `Ctrl+K` | Search / command palette (v1: global search; palette là Should) |
| `Ctrl+E` | Mở environment switcher |
| `Ctrl+B` | Ẩn/hiện sidebar |
| `Ctrl+Z` / `Ctrl+Shift+Z` / `Ctrl+Y` | Undo / redo chỉnh sửa draft |
| `Ctrl+F` | Tìm trong editor/response đang focus |
| `F2` | Rename item đang chọn trong tree |
| `Delete` | Xóa item đang chọn (confirm) |
| `Esc` | Đóng popup/modal; hủy inline edit |
| `Ctrl+,` | Mở Settings |

Phím tắt hiển thị trong tooltip/menu; không override shortcut hệ thống nguy hiểm.
`Ctrl+F` mở find panel trong body, response body và script editor đang focus.
JSON filter/fold không áp dụng cho response binary.

## 15. Feedback & trạng thái

- **Toast:** góc dưới phải, 4s, có action khi phù hợp (Undo cho reorder? v1: không undo,
  có "Retry" cho save lỗi).
- **Autosave indicator:** icon nhỏ trên tab bar: chấm vàng (dirty) → spinner (saving) →
  biến mất; tooltip "All changes saved".
- **Confirm:** xóa collection/folder/request, clear history, đổi library, export secret.
- **Empty states:** chưa có collection ("Create collection / Import from Postman"), không có
  tab mở, history rỗng, response chưa có.
- **Lỗi lưu file:** banner đỏ đầu cửa sổ + nút Retry; không tự ẩn.
- **Offline:** app không phụ thuộc mạng; request lỗi DNS hiển thị như lỗi mạng bình thường.

## 16. Accessibility

- Tất cả control có accessible name; modal focus trap + trả focus về trigger.
- Tree hỗ trợ Arrow keys (Up/Down/Left/Right/Enter), type-ahead tìm theo tên.
- Màu method/status kèm text/icon, không chỉ dựa vào màu.
- Contrast AA cho text thường; response HTML preview bị sandbox nên không ảnh hưởng app.
- Font size UI có thể tăng qua OS scaling; tránh layout vỡ ở 125–150%.

## 17. i18n

- v1: UI tiếng Anh (chuẩn dev tools), docs tiếng Việt. Toàn bộ string UI tập trung trong
  `src/i18n/en.ts` để thêm `vi.ts` ở v1.x mà không refactor.
- Format thời gian/số theo locale OS; URL/JSON không localize.

## 18. Những thứ **không** xuất hiện trong UI

Không prompt bar, không chat panel, không "generate test/request", không badge AI, không
tài khoản/avatar, không banner mời nâng cấp, không telemetry consent (vì không thu thập gì).

## 19. Protocol mở rộng (planned)

GraphQL body mode (M3), WebSocket (M5b), gRPC (M7) bổ sung menu "New request" theo protocol,
chip protocol trong collection tree và các pane riêng (frames cho WS, service/method +
message cho gRPC). Chi tiết model/UI/test ở [08-protocols.md](08-protocols.md). Collapse
sidebar đã có; split/collapse request–response có từ M1.
