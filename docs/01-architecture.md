# 01 — Architecture

## 1. Tổng quan

```
┌──────────────────────────── WebView — React 19 + TypeScript ────────────────────────────┐
│  Feature components · Zustand stores · CodeMirror 6 · Tailwind + Radix                  │
│         │ typed IPC (tauri-specta)                    ▲ Channel<RequestEvent>           │
└─────────┼─────────────────────────────────────────────┼─────────────────────────────────┘
          ▼                                             │
┌────────────────────────── src-tauri — Rust shell ───────────────────────────────────────┐
│  commands mỏng · capabilities · single-instance · window state · event bridge           │
│         │                                                                               │
│         ▼                                                                               │
│  ┌───────────────────── nixman-core — Rust, không phụ thuộc Tauri ───────────────────┐ │
│  │  model · storage · vars · http · script (Boa) · postman · history · cookies        │ │
│  └────────────────────────────────────────────────────────────────────────────────────┘ │
│         │                                        │                                      │
│         ▼                                        ▼                                      │
│  Library folder (JSON, git-friendly)      App data (settings, ui-state, history, jar)   │
└─────────────────────────────────────────────────────────────────────────────────────────┘
```

Nguyên tắc: **webview không bao giờ tự đọc/ghi file hay gọi mạng**. Mọi việc nhạy cảm đi qua
core Rust; UI chỉ gửi "ý định" (intent) và render kết quả.

## 2. Tech stack & lý do

| Lớp | Công nghệ | Lý do | Phương án bị loại |
|---|---|---|---|
| Shell | Tauri 2.x | Binary nhỏ, webview hệ thống, Rust backend tự nhiên | Electron (nặng), Wails (Go) |
| UI | React 19 + TypeScript strict + Vite | Hệ sinh thái component/editor tốt nhất cho UI kiểu Postman | Svelte, Solid (ít lib hơn), Dioxus (UI phức tạp vất vả) |
| Styling | Tailwind CSS 4 + Radix primitives | Token-based, accessible, không kéo theo design system nặng | MUI, AntD (nặng, khó "calm") |
| State | Zustand | Nhẹ, không boilerplate; đủ cho desktop app single-window | Redux, TanStack Query (không cần cache server) |
| Editor | CodeMirror 6 | Nhẹ, JSON/JS lint, chạy tốt trong webview | Monaco (nặng, worker phức tạp) |
| HTTP | `reqwest` + `rustls` + `tokio` | Trưởng thành, HTTP/2, gzip/br, multipart, cancel | `hyper` thuần (nhiều việc), `ureq` (blocking) |
| JS engine | `boa_engine` | Thuần Rust, sandbox tự kiểm soát; đúng tinh thần Rust-first | `rquickjs` (C, nhanh hơn nhưng FFI), V8 (quá nặng) |
| IPC types | `tauri-specta` + serde | Sinh TS types từ Rust, tránh lệch schema | Viết tay types |
| Validation | serde + newtype | Validate ở boundary IPC/import | JSON schema runtime (thừa) |
| Storage | JSON file + atomic write | Minh bạch, git-friendly, không cần DB | SQLite cho mọi thứ (khó diff, khó share) |
| Cookies | `cookie_store` + `reqwest_cookie_store` | Chuẩn, serialize được | Tự viết jar |
| Encoding | `encoding_rs` | Giải mã charset theo Content-Type/BOM | Chỉ UTF-8 |
| Logging | `tracing` + rolling file | Debug không cần telemetry | `log` + env filter đơn giản |
| Errors (Rust) | `thiserror` | Error taxonomy rõ ràng, map sang IPC code | `anyhow` xuyên suốt (mất phân loại) |

Version cụ thể sẽ pin tại thời điểm scaffold M0 (rust-toolchain.toml + package.json + Cargo.lock).

## 3. Workspace layout

```
nixman/
├─ Cargo.toml                  # [workspace] members = ["crates/nixman-core", "src-tauri"]
├─ rust-toolchain.toml         # pin stable channel
├─ crates/
│  └─ nixman-core/
│     ├─ src/
│     │  ├─ model/             # Collection, Folder, RequestSpec, Environment, Variable…
│     │  ├─ vars/              # substitution, dynamic variables, scopes
│     │  ├─ http/              # client pool, build request, send, response, auth
│     │  ├─ ws/                # WebSocket client (M5b — xem 08-protocols.md)
│     │  ├─ grpc/              # .proto compile + dynamic gRPC client (M7 — xem 08-protocols.md)
│     │  ├─ script/            # Boa sandbox, pm.* host bindings, test recorder
│     │  ├─ storage/           # repository, atomic JSON IO, migrations, history, runs, cookies
│     │  ├─ postman/           # import/export v2.1 + compat warnings
│     │  ├─ error.rs           # CoreError + codes
│     │  └─ lib.rs
│     └─ tests/                # integration tests + fixtures
├─ src-tauri/
│  ├─ src/
│  │  ├─ commands/             # collections, environments, requests, history, runs, settings…
│  │  ├─ ipc.rs                # error envelope, channel event mapping
│  │  ├─ state.rs              # AppState: repos, client pool, response cache
│  │  ├─ lib.rs / main.rs
│  │  └─ capabilities/default.json
│  ├─ tauri.conf.json
│  └─ build.rs
├─ src/                        # React app
│  ├─ app/                     # AppShell, providers, layout, theme
│  ├─ features/
│  │  ├─ collections/          # sidebar tree, CRUD, drag-drop
│  │  ├─ request/              # tabs, URL bar, params/headers/body/auth/scripts tabs
│  │  ├─ response/             # body viewer, headers, cookies, tests, console, timing
│  │  ├─ environments/         # editor modal + quick switcher
│  │  ├─ history/
│  │  ├─ import-export/
│  │  └─ settings/
│  ├─ components/ui/           # Button, Dialog, Table, Toast… (Radix wrappers)
│  ├─ stores/                  # zustand slices
│  ├─ lib/ipc/                 # bindings sinh tự động + wrapper
│  └─ styles/
├─ docs/
└─ tests/fixtures/postman/     # corpus import/export
```

**Quy tắc phụ thuộc:** `src-tauri → nixman-core` một chiều. `nixman-core` không import
`tauri`, không đọc biến môi trường UI, không biết gì về React. Mọi IO nhận path/root qua
constructor để test được với temp dirs.

## 4. Runtime & threading

| Việc | Chạy ở đâu | Ghi chú |
|---|---|---|
| Tauri commands | Tokio async runtime | Command mỏng: validate → gọi core → map error |
| HTTP send | Tokio task + `reqwest` | 1 task/request; cancel qua `CancellationToken` |
| Ghi file | `tokio::fs` + `spawn_blocking` cho fsync/rename | Atomic write (xem 02) |
| Script JS | `std::thread` riêng cho mỗi lần chạy | Boa `Context` không `Send`; tạo–dùng–hủy trong thread đó |
| History search | In-memory index (10k entry) | Linear scan đủ nhanh; SQLite là đường lui nếu vượt ngưỡng |
| Response body | Spill ra temp file | Tránh IPC/memory lớn; xem mục 8 |

**Script timeout:** đặt deadline (mặc định 5s) + Boa interrupt handler (kiểm tra theo
instruction budget — API cụ thể chốt theo version Boa lúc scaffold). Host functions
(`pm.sendRequest`, console) đều có giới hạn để không treo thread. Không có cách kill thread
an toàn trong Rust, nên interrupt phải phủ mọi vòng lặp JS; host function không được block
vô hạn.

## 5. Request lifecycle

```
UI                     src-tauri                    nixman-core                     Network
│ send_request(spec)      │                              │                              │
├────────────────────────►│  validate + tạo requestId    │                              │
│                         ├─────────────────────────────►│ resolve variables            │
│                         │                              │ run pre-request script       │
│                         │                              │ build reqwest request        │
│                         │                              ├── send ─────────────────────►│
│ ◄── Event: started ─────┤                              │◄── headers ──────────────────┤
│ ◄── Event: progress ────┤◄── progress (bytes) ─────────┤◄── body chunks ──────────────┤
│                         │                              │ spill body → temp file       │
│                         │                              │ persist cookies              │
│                         │                              │ run tests script             │
│                         │                              │ append history               │
│ ◄── Event: completed ───┤◄── ResponseEnvelope ─────────┤                              │
```

1. UI build `RequestSpec` từ tab hiện tại (draft) + id collection/request (nếu có).
2. Tauri command validate kích thước/format input; tạo `requestId` (UUID v7).
3. Core resolve biến trên URL/headers/body/auth (thứ tự ở [02-data-model.md](02-data-model.md)).
4. Pre-request scripts chạy theo thứ tự collection → folder ngoài → folder trong → request
   trên snapshot đã resolve; script có thể sửa request/biến. Sau đó core resolve lại một
   lần các token còn lại (semantics ở [03-http-and-script-engine.md](03-http-and-script-engine.md)).
5. Build request: method, URL parse, headers merge (auto headers không ghi đè header user),
   body encode, auth áp dụng (request → folder → collection).
6. Lấy client từ pool theo fingerprint cấu hình; gắn cancel token; gửi.
7. Đo TTFB, stream body vào temp file, đếm byte, cắt khi vượt `maxResponseBytes`.
8. Cập nhật cookie jar; chạy tests script với `pm.response` (body đọc theo giới hạn).
9. Append history (redacted); trả `ResponseEnvelope` (meta + preview + test/console results).
10. UI render; response handle nằm trong cache Rust để `response_body_*` đọc tiếp nếu cần.

WebSocket và gRPC **không** dùng pipeline này; mỗi protocol có command/event riêng
(state machine cho WS, descriptor + streaming cho gRPC) — xem
[08-protocols.md](08-protocols.md) §4.

**Cancel:** token abort task; trạng thái kết thúc là `failed{code: "CANCELLED"}`; temp file bị xóa.
**Concurrency:** tối đa 6 request đồng thời (queue phần còn lại); script chạy tuần tự trong
từng request, nhưng nhiều request có thể chạy song song.

## 6. Client pool

`reqwest::Client` được cache theo fingerprint:

```
{ verify_tls, proxy_url, follow_redirects, max_redirects,
  default_timeout_ms, http2, user_agent }
```

- LRU tối đa 8 client; đổi settings/request làm fingerprint đổi → client mới, client cũ
  đóng khi hết hạn (giữ connection reuse cho trường hợp phổ biến).
- Cookie jar **không** nằm trong fingerprint: một `Arc<CookieStoreMutex>` dùng chung,
  persist xuống `cookies/default.json` (debounce).
- TLS: rustls mặc định; `verify_tls=false` tạo client riêng, UI hiện cảnh báo thường trực.
- Proxy: mode `none | system | manual`; `system` đọc biến môi trường chuẩn (`HTTP_PROXY`…).

## 7. IPC contract

- Types sinh bằng `tauri-specta`; JSON field `camelCase`, command name `snake_case`.
- Mọi command trả `Result<T, IpcError>`; `IpcError` serialize thành:

```json
{ "code": "NETWORK", "message": "Connection refused", "details": {"url": "..."}, "retryable": true }
```

Mã lỗi: `VALIDATION`, `NOT_FOUND`, `IO`, `PARSE`, `HTTP_BUILD`, `NETWORK`, `TIMEOUT`,
`TLS`, `CANCELLED`, `SCRIPT`, `IMPORT`, `EXPORT`, `INTERNAL`.

### 7.1 Commands

| Nhóm | Command | Input → Output |
|---|---|---|
| Library | `library_get_info` | – → `{root, collections[], environments[], activeEnvironmentId}` |
| | `library_change_location` | `{newPath, mode: "copy"\|"switch"}` → info mới |
| Collection | `collection_create` | `{name}` → `CollectionSummary` |
| | `collection_get` | `{id}` → `Collection` (full) |
| | `collection_rename` / `collection_delete` | `{id, name?}` → `()` |
| | `item_upsert` | `{collectionId, parentPath, item}` → `Item` (có id) |
| | `item_delete` / `item_move` | `{collectionId, itemId, targetPath?, index?}` → `Collection` |
| | `collection_set_variables` / `collection_set_auth` | `{collectionId, ...}` → `Collection` |
| Environment | `environment_list` / `environment_get` | – / `{id}` |
| | `environment_create` / `environment_update` / `environment_delete` | – |
| | `environment_activate` | `{id \| null}` → `()` |
| | `globals_get` / `globals_set` | – |
| Request | `send_request` | `{spec: RequestSpec}` + `Channel<RequestEvent>` → `ResponseEnvelope` |
| | `cancel_request` | `{requestId}` → `()` |
| | `response_body_text` | `{requestId, maxBytes?}` → `{text, truncated}` |
| | `response_body_save` | `{requestId, path}` → `{bytesWritten}` |
| History | `history_list` | `{query?, method?, statusRange?, cursor?, limit}` → `{items[], nextCursor?}` |
| | `history_get` / `history_clear` | `{id}` / `{before?}` → `()` |
| Runs | `runs_list` | `{collectionId?, limit?}` → `RunRecord[]` (mới nhất trước) |
| | `runs_append` / `runs_delete` / `runs_clear` | `RunRecord` → `()` / `{ids}` → `u32` / `{collectionId?}` → `u32` |
| | `runs_export` | `{path, contents}` → `u32` (chỉ nhận `.csv`/`.json`, có trần dung lượng, tự tạo thư mục cha) |
| Cookies | `cookies_list` / `cookies_delete` / `cookies_clear` | – |
| Postman | `postman_import` | `{path, targetCollectionName?}` → `ImportReport` |
| | `postman_export_collection` | `{collectionId, path}` → `{path}` |
| | `postman_export_environment` | `{environmentId, path}` → `{path}` |
| Settings | `settings_get` / `settings_update` | – / `{patch}` → `Settings` |
| UI state | `ui_state_load` / `ui_state_save` | – / `{state}` → `()` |
| App | `app_open_library_folder` / `app_open_data_folder` / `export_diagnostics` | – → `{path}` |

Không expose command đọc/ghi file tùy ý. `path` cho save/export do file picker trả về
(dialog plugin) hoặc nằm dưới library root.

### 7.2 Events (streaming qua Channel)

```ts
type RequestEvent =
  | { type: "started"; requestId: string; at: number }
  | { type: "progress"; requestId: string; downloadedBytes: number; elapsedMs: number }
  | { type: "responseHeaders"; status: number; statusText: string; headers: Header[]; ttfbMs: number }
  | { type: "completed"; response: ResponseEnvelope }
  | { type: "failed"; error: IpcError; elapsedMs: number }
```

`ResponseEnvelope`:

```ts
{
  requestId: string;
  status: number; statusText: string; httpVersion: string;
  headers: Header[];            // giữ thứ tự + trùng tên
  finalUrl: string;             // sau redirect
  timings: { ttfbMs: number; downloadMs: number; totalMs: number };
  body: {
    sizeBytes: number;
    truncated: boolean;
    kind: "text" | "binary" | "empty";
    mime: string | null;
    charset: string | null;
    previewText: string | null;  // tối đa ~256KB để render nhanh
    imageDataUrl: string | null; // ảnh nhỏ ≤ 5MB
    tempPath: string | null;     // body đầy đủ (spill)
  };
  tests: TestResult[];           // rỗng nếu không có script
  console: ConsoleEntry[];       // log từ script
  scriptErrors: ScriptError[];   // [{ source: "collection" | "folder:<name>" | "request", message }]
  historyId: string | null;
}
```

Body đầy đủ **không** đi qua IPC theo mặc định. UI đọc thêm bằng `response_body_text`
(giới hạn `uiAutoLoadLimitBytes`, mặc định 8MB) hoặc save-as. Response handle nằm trong
cache LRU 20 entry; temp file dọn khi bị evict hoặc khi app thoát.

## 8. Settings schema

`settings.json` (app data dir, không nằm trong library để không làm bẩn git):

```json
{
  "theme": "system",
  "recordHistory": true,
  "historyMaxEntries": 10000,
  "recordRuns": true,
  "runsMaxPerTarget": 30,
  "maxResponseBytes": 52428800,
  "uiAutoLoadLimitBytes": 8388608,
  "defaultTimeoutMs": 30000,
  "followRedirects": true,
  "maxRedirects": 10,
  "verifyTls": true,
  "http2": true,
  "proxy": { "mode": "system", "url": "", "noProxy": "" },
  "scriptTimeoutMs": 5000,
  "allowSendRequestInScripts": true,
  "libraryPath": "/path/to/library",
  "activeEnvironmentId": null
}
```

- `libraryPath`: mặc định `{appDataDir}/library`; đổi được (copy hoặc switch) — xem 02.
- Mọi giá trị có validation range trong core; settings hỏng → fallback default + cảnh báo
  trong log, không crash app.

## 9. Security model

| Bề mặt | Biện pháp |
|---|---|
| Webview | CSP production chặt: `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' ipc: http://ipc.localhost` — HTTP của người dùng đi qua Rust, UI chỉ nói chuyện với IPC. Dev dùng `devCsp: null` để Vite HMR hoạt động; production giữ chặt |
| Tauri | Capabilities tối thiểu: core + dialog + single-instance + window-state + opener; **không** mở fs plugin cho webview |
| Response HTML | Preview trong `<iframe sandbox>` (không `allow-scripts`, không `allow-same-origin`), dùng `srcdoc`; không bao giờ `dangerouslySetInnerHTML` response |
| Response image | Data URL/blob URL; giới hạn kích thước |
| Script JS | Boa sandbox; không fs/network/timer host; chỉ bridge có kiểm soát; wall-clock 5s; giới hạn `pm.sendRequest` = 10/lần chạy; giới hạn đọc body = 10MB |
| Import collection | Coi là **untrusted code** (có script): hiện banner cảnh báo; script chỉ chạy khi user bấm Send |
| Secrets | Mask `Authorization`, `Cookie`, `Set-Cookie`, header API key trong UI/history/logs; env var `secret` bị mask; file 0600 trên Unix |
| TLS | Verify bật mặc định; tắt phải có cảnh báo thường trực; hỗ trợ TLS 1.2+ |
| File IO | Chỉ path do picker trả về hoặc trong library root; canonicalize trước khi ghi; chống path traversal |
| Dist | Không telemetry; auto-update (sau) phải ký; log export do user chủ động |

## 10. Performance budget

| Hạng mục | Ngân sách |
|---|---|
| Cold start → UI tương tác | ≤ 1.5s (Windows, SSD) |
| JS bundle ban đầu | ≤ 700KB gzip; CodeMirror core trong bundle, editor lớn/màn hình phụ lazy-load |
| Typing trong URL/headers | Không block main thread > 16ms |
| Response list > 1.000 dòng | Virtualized (`@tanstack/react-virtual`) |
| Import 500 request | ≤ 2s (parse + write) |
| History 10k | Load index ≤ 300ms; search ≤ 100ms |
| Memory | ≤ 250MB với response 10MB đang mở; body lớn spill disk |
| IPC payload | Không gửi body lớn qua IPC; text ≤ 8MB khi user chủ động load |

## 11. Persistence & crash safety

- Ghi file atomic: `*.tmp` → fsync → rename; giữ 1 bản `.bak` trước khi replace (chi tiết 02).
- Autosave debounce 500ms; đóng app/flush khi window blur và app exit.
- History append-only JSONL + compaction định kỳ (không mất entry khi crash giữa chừng).
- Single instance: mở lần 2 sẽ focus cửa sổ hiện có (tránh 2 tiến trình ghi đè nhau).
- Không có file lock đa tiến trình ở v1 (đã chặn bằng single-instance); nếu library nằm
  trong git repo dùng chung, tránh mở đồng thời trên 2 máy.

## 12. Logging & diagnostics

- `tracing` → `{appData}/logs/nixman.log`, rotate 10MB × 3.
- Log mức INFO cho lifecycle; DEBUG cho request meta (đã redact); không log body/token.
- `export_diagnostics` tạo zip: logs gần nhất + settings (đã redact) + version/OS + danh sách
  collection (chỉ tên). User tự gửi kèm bug report.

## 13. Build & phân phối (tóm tắt)

- CI matrix: Windows (chính), macOS, Linux; build bundle bằng Tauri bundler.
- Windows: NSIS (+ MSI nếu rảnh); macOS: `.dmg` (unsigned/notarize sau); Linux: AppImage + deb.
- Icon + metadata + version đồng bộ giữa `package.json`, `tauri.conf.json`, `Cargo.toml`
  bằng script kiểm tra trong CI.
- Auto-update: ngoài scope v1.0 (Should cho v1.x).

## 14. Extensibility có chủ đích

- `nixman-core` là crate độc lập → CLI runner (tương lai) dùng lại nguyên vẹn pipeline.
- Script engine đặt sau interface mỏng để có thể thêm backend `rquickjs` nếu Boa vấp
  giới hạn hiệu năng/tương thích — nhưng **không** trừu tượng hóa sớm các phần khác.
- Postman module tách riêng để sau này thêm import Bruno/OpenAPI mà không đụng core model.
- Protocol mở rộng (GraphQL/WS/gRPC) có module và IPC riêng, không nhồi vào HTTP engine —
  thiết kế và phasing ở [08-protocols.md](08-protocols.md).
