# 02 — Data Model & Storage

## 1. Nguyên tắc

1. **File là nguồn sự thật.** Collection/environment là JSON pretty-print (2 spaces,
   trailing newline), tên file theo `id` (đổi tên không đổi file → diff sạch).
2. **ID ổn định:** UUID v7 (sortable) dạng string. Không dùng tên làm khóa.
3. **Không timestamp trong file collection** (tránh diff nhiễu khi git). Thời gian chỉ
   nằm ở history/logs trong app data.
4. **Thứ tự là ngữ nghĩa:** mảng `items`/`values` giữ đúng thứ tự user sắp xếp; không có
   trường `order` riêng.
5. **Không mất dữ liệu lạ:** field không nhận diện được giữ trong `extras` để export lại
   (phục vụ round-trip Postman — xem [04-postman-compat.md](04-postman-compat.md)).
6. **Schema có version:** `schemaVersion` tăng dần + migration có backup.

## 2. Collection

Ví dụ đầy đủ:

```json
{
  "schemaVersion": 2,
  "kind": "collection",
  "id": "019abc12-7f3a-7c4e-9b1a-2d6f0e8a4b11",
  "name": "Payments API",
  "description": "API thanh toán nội bộ",
  "variables": [
    { "key": "baseUrl", "value": "https://api.example.com", "enabled": true, "secret": false }
  ],
  "auth": { "type": "none" },
  "scripts": { "preRequest": "", "tests": "" },
  "items": [
    {
      "type": "folder",
      "id": "019abc13-1111-7c4e-9b1a-2d6f0e8a4b12",
      "name": "Users",
      "description": "",
      "variables": [],
      "auth": { "type": "bearer", "token": "{{token}}" },
      "scripts": { "preRequest": "", "tests": "" },
      "items": [
        {
          "type": "request",
          "id": "019abc14-2222-7c4e-9b1a-2d6f0e8a4b13",
          "name": "Get user",
          "description": "",
          "protocol": "http",
          "method": "GET",
          "url": {
            "raw": "{{baseUrl}}/users/:userId",
            "query": [
              { "key": "expand", "value": "profile", "enabled": true }
            ],
            "pathVariables": [
              { "key": "userId", "value": "42", "enabled": true }
            ]
          },
          "headers": [
            { "key": "Accept", "value": "application/json", "enabled": true }
          ],
          "body": { "mode": "none" },
          "auth": { "type": "inherit" },
          "scripts": { "preRequest": "", "tests": "" },
          "settings": {
            "followRedirects": true,
            "maxRedirects": 10,
            "timeoutMs": 30000,
            "connectTimeoutMs": 10000,
            "subprotocols": [],
            "verifyTls": true,
            "http2": true
          }
        }
      ]
    }
  ]
}
```

### 2.1 Field — Collection

| Field | Kiểu | Bắt buộc | Ghi chú |
|---|---|---|---|
| `schemaVersion` | int | ✓ | Hiện tại `2`; collection v1 được migrate sang v2 |
| `kind` | `"collection"` | ✓ | Phân biệt với environment/globals |
| `id` | uuid v7 string | ✓ | Tên file: `collections/{id}.json` |
| `name` | string | ✓ | 1–200 ký tự |
| `description` | string | – | ≤ 20.000 ký tự |
| `variables` | `Variable[]` | – | Collection variables |
| `auth` | `Auth` | – | Mặc định collection; thiếu = `{"type":"none"}` |
| `scripts` | `Scripts` | – | Chạy cho mọi request trong collection (thứ tự ở [03](03-http-and-script-engine.md) §6) |
| `items` | `(Folder \| Request)[]` | ✓ | Cây; tối đa 5.000 item |
| `extras` | object | – | Field lạ giữ khi import Postman |

### 2.2 Field — Folder

| Field | Kiểu | Ghi chú |
|---|---|---|
| `type` | `"folder"` | Discriminator |
| `id`, `name`, `description` | như trên | |
| `auth` | `Auth` | Auth kế thừa cho folder con/request con |
| `variables` | `Variable[]` | Biến riêng của folder; folder con ghi đè folder cha (outer → inner) |
| `scripts` | `Scripts` | Chạy cho request bên trong folder (thứ tự ở [03](03-http-and-script-engine.md) §6) |
| `items` | `(Folder \| Request)[]` | Đệ quy không giới hạn độ sâu thực tế (UI khuyến nghị ≤ 10) |
| `extras` | object | |

### 2.3 Field — Request

| Field | Kiểu | Ghi chú |
|---|---|---|
| `type` | `"request"` | |
| `id`, `name`, `description` | | |
| `protocol` | `"http" \| "websocket" \| "grpc"` | – | Mặc định HTTP khi thiếu/null; WebSocket đã dùng được ở v1.1, gRPC dự trữ v2 |
| `method` | string | Chuẩn hóa uppercase; GET/POST/PUT/PATCH/DELETE/HEAD/OPTIONS (custom method: later) |
| `url` | `UrlSpec` | Xem 2.4 |
| `headers` | `Entry[]` | Cho phép trùng key; thứ tự gửi giữ nguyên |
| `body` | `Body` | Xem 2.5 |
| `auth` | `Auth` | `inherit` mặc định |
| `scripts` | `Scripts` | `{preRequest, tests}` — chuỗi JS, mỗi script ≤ 1MB; chạy sau script của collection/folder |
| `settings` | `RequestSettings` | Xem 2.7 |
| `extras` | object | |

`Scripts = { preRequest?: string, tests?: string }` — có mặt ở collection, folder và request.
Thứ tự chạy pre-request: collection → folder ngoài → folder trong → request; tests chạy ngược
lại (request → collection). Chi tiết semantics ở [03-http-and-script-engine.md](03-http-and-script-engine.md) §6.

### 2.4 UrlSpec

```json
{
  "raw": "{{baseUrl}}/users/:userId?expand=profile",
  "query": [{ "key": "expand", "value": "profile", "enabled": true }],
  "pathVariables": [{ "key": "userId", "value": "42", "enabled": true }]
}
```

- `raw` là nguồn hiển thị; phần query trong `raw` được parse đồng bộ với `query[]` khi
  user sửa URL (xem [05-ui-spec.md](05-ui-spec.md)).
- `query[]` chứa cả entry `enabled: false` (không gửi nhưng giữ trong file).
- `pathVariables` thay token `:key` trong **path segment**; segment phải khớp
  `^:([A-Za-z0-9_]+)$`. Biến path disabled → giữ nguyên `:key` gửi đi.
- URL có thể chứa `{{var}}`; thứ tự resolve: `{{var}}` trước, rồi path variables.
- `Entry` áp dụng chung: `{ "key": string, "value": string, "enabled": boolean }`.

### 2.5 Body (discriminated union theo `mode`)

| Mode | JSON | Ghi chú |
|---|---|---|
| none | `{ "mode": "none" }` | Không gửi body |
| raw | `{ "mode": "raw", "content": "...", "language": "json" }` | language: `json\|xml\|html\|text`; Content-Type mặc định theo language, user override được bằng header |
| urlencoded | `{ "mode": "urlencoded", "entries": Entry[] }` | Encode bằng `form_urlencoded` |
| formData | `{ "mode": "formData", "entries": FormEntry[] }` | `FormEntry = Entry + { type: "text" \| "file" }`; với `file`, `value` là absolute path |
| binary | `{ "mode": "binary", "filePath": "C:\\\\data\\\\payload.bin" }` | Stream file, không nạp vào RAM |
| graphql | `{ "mode": "graphql", "query": "...", "variables": "{\"id\":42}", "operationName": "" }` | Encode JSON `{query, variables, operationName}`; `variables` là JSON object string |

Lưu ý portability: đường dẫn file tuyệt đối không mang sang máy khác — UI cảnh báo khi
request chứa file mode mà path không tồn tại.

`protocol` (`http|websocket|grpc`) thuộc schemaVersion 2. Request cũ thiếu field hoặc
`null` được đọc là HTTP; migration ghi schema 2 và backup `<id>.json.v1.bak`. GraphQL
vẫn là body mode của HTTP.

### 2.6 Auth (discriminated union theo `type`)

| Type | JSON fields | Áp dụng |
|---|---|---|
| inherit | `{ "type": "inherit" }` | Request/folder; collection coi như `none` |
| none | `{ "type": "none" }` | Chặn kế thừa |
| basic | `{ "type": "basic", "username": "", "password": "" }` | `Authorization: Basic base64(utf8(user:pass))` |
| bearer | `{ "type": "bearer", "token": "{{token}}" }` | `Authorization: Bearer <token>` |
| apiKey | `{ "type": "apiKey", "key": "X-API-Key", "value": "", "in": "header" }` | `in: header \| query` |
| oauth2 | `{ "type": "oauth2", "oauth2": { "profileId", "authorizationUrl", "tokenUrl", "clientId", "scopes", "audience?", "callbackPort?", "tokenRef?" } }` | Authorization Code + PKCE; token chỉ nằm trong OS keychain |

Thứ tự kế thừa: request → folder gần nhất có auth khác `inherit` → collection.
OAuth2 native hỗ trợ authorization-code + PKCE; import Postman OAuth2 vẫn cảnh báo
`UNSUPPORTED_AUTH` thay vì tự động mang token sang keychain.

### 2.7 RequestSettings

| Field | Default | Ghi chú |
|---|---|---|
| `followRedirects` | true | |
| `maxRedirects` | 10 | 0–50 |
| `timeoutMs` | 30000 | 0 (không timeout, không khuyến khích) hoặc 1.000–600.000 |
| `connectTimeoutMs` | 10000 | WebSocket opening handshake, 100–60.000 ms |
| `subprotocols` | [] | WebSocket `Sec-WebSocket-Protocol`, tối đa 20 token |
| `verifyTls` | true | false → cảnh báo UI |
| `http2` | true | Fallback HTTP/1.1 tự động |

Settings của request độc lập với app settings tại thời điểm tạo (giống Postman); đổi
default app không làm thay đổi request đã có.

Proxy là app-level (`none/system/manual`, `proxyUrl`, `noProxy`), truyền vào `NetworkOptions`
mỗi lần gửi; đổi proxy áp dụng ngay cho request kế tiếp, không ghi vào collection.

## 3. Environment & Globals

Environment file:

```json
{
  "schemaVersion": 1,
  "kind": "environment",
  "id": "019abd00-3333-7c4e-9b1a-2d6f0e8a4b14",
  "name": "Staging",
  "color": "#7c3aed",
  "values": [
    { "key": "baseUrl", "value": "https://staging.example.com", "enabled": true, "secret": false },
    { "key": "token", "value": "eyJ...", "enabled": true, "secret": true }
  ]
}
```

Globals: `globals.json` cùng cấu trúc nhưng `"kind": "globals"`, không cần `name/id` (dùng
một file duy nhất `{library}/globals.json`).

`Variable = { key, value, enabled, secret?, secretRef? }`. Khi bật **Settings → OS
keychain**, secret variable được lưu dưới `secretRef` và `value` rỗng; reveal là thao tác
riêng. Reference chỉ có giá trị trên máy đang lưu secret.

`Environment.color` là tuỳ chọn, dạng `#RRGGBB`; chỉ dùng để tô token trong UI, không tham
gia resolution. Storage từ chối màu sai định dạng; file cũ/thiếu field mặc định `null`.
Duplicate environment copy cả `values` lẫn `color`.

Active environment là **một** tại một thời điểm, lưu trong `settings.json`
(`activeEnvironmentId`), không nằm trong collection.

## 4. Variable resolution

Thứ tự ưu tiên (sau thắng trước):

```
globals  <  collection.variables  <  folder chain (outer → inner)  <  active environment.values  <  runtime
```

Folder variables được thêm sau M2: request nằm trong folder nào thì kế thừa chuỗi folder từ ngoài
vào trong; environment vẫn là scope persistent cao nhất, runtime (script) cao nhất.

Quy tắc:

1. Chỉ dùng biến `enabled: true`.
2. Pattern `\{\{\s*([A-Za-z0-9_.$-]+)\s*\}\}`; thay trong: URL raw, headers (key & value),
   body raw, urlencoded values, form-data text values, auth fields (username/password/token/
   apiKey value), timeout? (không).
3. Biến không tìm thấy → **giữ nguyên token** và hiện warning trong request builder
   (không tự thay bằng chuỗi rỗng).
4. Dynamic variables (không cần khai báo):

| Token | Giá trị |
|---|---|
| `{{$uuid}}` / `{{$guid}}` | UUID v4 mới |
| `{{$timestamp}}` | Unix seconds hiện tại |
| `{{$isoTimestamp}}` | ISO-8601 UTC hiện tại |
| `{{$randomInt}}` | Số nguyên 0–1000 |

5. Runtime scope: `pm.variables.set` sống trong một lần thực thi request; `pm.environment.set`
   / `pm.collectionVariables.set` cập nhật giá trị **in-memory** của scope tương ứng và đánh
   dấu dirty — chỉ ghi xuống file khi user bấm Save trong environment editor (mặc định an
   toàn, tránh script âm thầm ghi secret ra đĩa). Hành vi chi tiết ở
   [03-http-and-script-engine.md](03-http-and-script-engine.md).
6. Substitution lặp tối đa 3 vòng (biến trỏ biến), sau đó dừng để tránh vòng lặp.

## 5. Storage layout

```
{appDataDir}/                      # OS-specific, KHÔNG commit
├─ settings.json
├─ ui-state.json
├─ history.jsonl
├─ runs.jsonl                      # metadata kết quả chạy collection (append-only)
├─ cookies/default.json
├─ logs/nixman.log
└─ temp/responses/                 # body spill, dọn khi exit

{libraryPath}/                     # mặc định {appDataDir}/library, user chọn được
├─ collections/{uuid}.json
├─ environments/{uuid}.json
└─ globals.json
```

| OS | `appDataDir` |
|---|---|
| Windows | `%APPDATA%\dev.nixman.app\` |
| macOS | `~/Library/Application Support/dev.nixman.app/` |
| Linux | `~/.local/share/dev.nixman.app/` |

- Library **có thể** nằm trong git repo (`~/work/team-api-collections/`) → commit
  trực tiếp; history/ui-state/settings không bị commit theo.
- Startup: scan `collections/*.json` + `environments/*.json`; file hỏng → báo lỗi rõ ràng,
  không làm sập app; cho phép "open folder" để user sửa tay.

## 6. Atomic write & autosave

Quy trình ghi một file:

1. Serialize pretty JSON (2 spaces) + `\n`.
2. Ghi `{target}.tmp` cùng thư mục.
3. `fsync` file.
4. Copy file hiện tại → `{target}.bak` (nếu có).
5. `rename(tmp → target)` (atomic trên cùng filesystem).
6. Xóa `.tmp` nếu lỗi; lỗi trả `IO` kèm path.

- Mỗi file có `tokio::sync::Mutex` theo id để tránh 2 lệnh save chồng nhau.
- Autosave collection: debounce 500ms sau thay đổi; flush khi: đóng tab, chuyển item,
  window blur, app exit.
- Nếu ghi thất bại: UI toast lỗi + giữ dirty state, không nuốt lỗi.

## 7. UI state & drafts

`ui-state.json` (app data):

```json
{
  "schemaVersion": 1,
  "activeTabId": "019abe00-...",
  "tabs": [
    {
      "id": "019abe00-...",
      "collectionId": "019abc12-...",
      "requestId": "019abc14-...",
      "activeEditorTab": "params",
      "draft": {
        "dirty": true,
        "baseHash": "sha256:...",
        "spec": { "type": "request", "id": "019abc14-...", "...": "..." }
      }
    }
  ],
  "sidebar": { "width": 280, "section": "collections", "expandedIds": ["019abc13-..."] },
  "window": { "x": 80, "y": 60, "width": 1280, "height": 800, "maximized": false },
  "responsePaneHeight": 420
}
```

- `draft.spec` là RequestSpec đầy đủ → khôi phục sau restart kể cả request chưa lưu.
- `baseHash` = hash của item đã lưu lúc mở tab; dùng để phát hiện file bị sửa ngoài app
  (v1.x) và hiển thị dirty chính xác.
- Tab chưa thuộc collection: `collectionId = null`, `requestId = null`; "Save" mở dialog
  chọn đích.
- Đóng tab **không** xóa draft ngay; draft mồ côi được dọn sau 7 ngày hoặc khi user chọn
  "Discard".

## 8. History

File `history.jsonl`, mỗi dòng một entry (append-only):

```json
{
  "id": "019abf00-...",
  "ts": "2026-11-21T03:12:00.123Z",
  "name": "Get user",
  "collectionId": "019abc12-...",
  "requestId": "019abc14-...",
  "environmentId": "019abd00-...",
  "method": "GET",
  "url": "https://staging.example.com/users/42?expand=profile",
  "status": 200,
  "statusText": "OK",
  "timeMs": 124,
  "sizeBytes": 2321,
  "error": null,
  "request": {
    "headers": [{ "key": "Accept", "value": "application/json" }],
    "authType": "bearer",
    "bodyPreview": "",
    "bodySize": 0
  },
  "response": { "contentType": "application/json", "preview": "{\"id\":42,..." }
}
```

- **Redaction trước khi ghi:** thay giá trị của `Authorization`, `Cookie`, `Set-Cookie`,
  header API key bằng `"[redacted]"`; thay giá trị các biến `secret` đang active (và token
  auth) trong URL/body preview/response preview bằng `***`; preview body cắt 2KB.
- Không lưu body đầy đủ của response; không lưu response headers đầy đủ.
- Retention: cấu hình 10.000 entry / 20MB. Khi khởi động → compact: giữ newest N, rewrite file atomic;
  dòng JSON hỏng ở cuối (crash) bị bỏ qua + log warning.
- Tìm kiếm v1: in-memory scan với filter method/status/text; cursor phân trang theo `ts`.
- Nút "Clear history" xóa file atomic (ghi rỗng), có confirm.
- Entry lỗi mạng/cancel cũng được ghi (`status: 0`, `error` đã redact). Reopen tạo draft mới
  với URL/header/body đã redact; secret phải nhập lại.

## 9. Saved runs

`runs.jsonl`, mỗi dòng một `RunRecord` — tổng kết một lần chạy collection/folder. Khác History,
file này **không** chứa bất kỳ dữ liệu payload nào, nên không cần redaction:

```json
{
  "id": "019abf00-...",
  "startedAt": "2026-12-13T09:00:00.000Z",
  "endedAt": "2026-12-13T09:00:04.250Z",
  "collectionId": "019abc12-...",
  "folderId": null,
  "label": "Runner QA",
  "environmentId": "019abd00-...",
  "outcome": "done",
  "options": { "iterations": 2, "delayMs": 50, "retries": 1, "stopOnFailure": false, "concurrency": 2 },
  "plan": { "planned": 4, "skipped": 1, "deselected": 0 },
  "stats": {
    "total": 4, "passed": 3, "failed": 1,
    "testsPassed": 3, "testsFailed": 1,
    "avgMs": 25, "medianMs": 20, "p95Ms": 40, "slowestMs": 40, "timedSteps": 3,
    "totalBytes": 400, "durationMs": 4250
  },
  "steps": [
    {
      "requestId": "019abc14-...", "name": "Get users", "method": "GET",
      "url": "https://staging.example.com/{{baseUrl}}/users",
      "iteration": 1, "status": 200, "timeMs": 20, "sizeBytes": 100,
      "passed": 1, "failed": 0, "attempts": 1, "error": null
    }
  ]
}
```

- `url` là URL **nguyên văn trong collection** (`{{token}}` chưa resolve), không phải
  `finalUrl`, nên giá trị secret đã resolve từ keychain/OAuth không bao giờ xuống đĩa.
- `avgMs/medianMs/p95Ms/slowestMs/timedSteps` chỉ tính trên step pass; `totalBytes` và
  `durationMs` tính trên toàn bộ run (traffic fail vẫn thật sự đã đi qua wire).
- Số học stats nằm ở UI (`src/lib/runStats.ts`, có unit test); Rust chỉ lưu và áp giới hạn:
  `label/name ≤120`, `url ≤500`, `error ≤300` ký tự, ≤5.000 step/record, ≤500 record/lần đọc.
- Retention: giữ newest `runsMaxPerTarget` (mặc định 30) theo từng `collectionId:folderId`,
  rewrite atomic khi vượt; trần cứng toàn file 5MB, vượt thì bỏ record cũ nhất. Dòng hỏng do
  crash giữa đường bị bỏ qua + log warning.
- `runs_delete` xoá theo id, `runs_clear` xoá theo collection; UI confirm cho clear.

## 10. Cookies & response cache

- Cookie jar: serialize bằng `cookie_store` JSON, bọc envelope:

```json
{ "schemaVersion": 1, "cookies": [ ... ] }
```

- Một jar `default` dùng chung (v1); file `{appData}/cookies/default.json`, envelope
  `{ schemaVersion: 1, cookies: [...] }`; session cookie cũng được persist. Ghi sau mỗi
  response thành công (atomic replace); file hỏng → bỏ qua + warning.
- Response cache (RAM): key `requestId`, value gồm meta + temp file path; LRU 20; temp files
  trong `{appData}/temp/responses/`; dọn khi evict, khi app exit, và khi start (dọn rác cũ).

## 11. Secrets

- Mặc định secret vẫn plaintext như Postman để giữ tính portable. Khi bật OS keychain,
  `value` được thay bằng `secretRef`; auth Basic/Bearer/API-key dùng `passwordRef`,
  `tokenRef`, `valueRef`; OAuth2 bundle token dùng `oauth2.tokenRef`.
- File permission 0600 (Unix) khi tạo; Windows dựa vào ACL user profile.
- Không ghi secret vào logs/history; resolve chỉ diễn ra ở native execution boundary.
- Keychain references là device-local: export giữ reference nhưng không hydrate value.

## 12. Migration & tính bền vững

- Loader đọc `schemaVersion`; collection v1/thiếu version được migrate sang v2 và
  backup byte gốc tại `{id}.json.v1.bak` trước khi ghi atomic.
- Nếu **cao hơn** app hiện tại → từ chối load item đó với warning rõ ràng (không downgrade âm thầm).
- Unknown fields trong native file → giữ ở `extras` (flatten map) để không mất khi save.
- Đổi `libraryPath`: validate đích (rỗng hoặc library hợp lệ), copy toàn bộ (nếu mode copy),
  cập nhật settings, reload; **không xóa** thư mục cũ (user tự dọn).
- External edit conflict: v1 last-write-wins + backup `.bak`; v1.x thêm so sánh hash và
  prompt Reload/Overwrite khi phát hiện file đổi ngoài app.

## 13. Giới hạn validation (áp ở IPC/import, không chỉ UI)

| Trường | Giới hạn |
|---|---|
| Tên collection/folder/request | 200 ký tự |
| Description | 20.000 ký tự |
| Items/collection | 5.000 |
| Độ sâu folder lồng nhau | 50 (chống import/JSON độc hại) |
| Headers/request | 200 |
| Query params/request | 200 |
| Script | 1MB/script |
| Body raw (nhập tay) | 20MB (file body stream riêng) |
| URL raw | 32KB |
| Environment values | 500 |
| Số environment | 200 |
| Response body | `maxResponseBytes` (mặc định 50MB) |

Vi phạm → `VALIDATION` error với field cụ thể; import vượt giới hạn bị từ chối kèm báo cáo,
không cắt âm thầm.
