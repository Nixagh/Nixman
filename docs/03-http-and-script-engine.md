# 03 — HTTP Engine & Script Engine

Tài liệu này mô tả chi tiết cách một request được biến thành HTTP call, cách response được
xử lý, và cách script JS chạy trong sandbox Boa.

## 1. Pipeline tổng quát

| Bước | Stage | Input | Output / lỗi có thể xảy ra |
|---|---|---|---|
| 1 | Validate | `RequestSpec` | `VALIDATION` nếu vượt giới hạn/URL rỗng |
| 2 | Resolve biến (lần 1) | spec + scopes | spec đã thay `{{var}}` + danh sách biến unresolved |
| 3 | Pre-request scripts | spec resolved, `pm.request` | spec bị mutate, env dirty, console, script errors |
| 4 | Re-resolve | spec sau script + scopes mới | token còn lại được thay (1 lần) |
| 5 | Build request | spec | `HTTP_BUILD` nếu URL/header/body không hợp lệ |
| 6 | Acquire client + send | request | `NETWORK` / `TIMEOUT` / `TLS` / `CANCELLED` |
| 7 | Stream response | headers + body chunks | spill temp file, truncated flag |
| 8 | Persist cookies | Set-Cookie | jar cập nhật |
| 9 | Tests scripts | response handle | `TestResult[]`, console, `scriptErrors[]` |
| 10 | History + envelope | mọi thứ trên | `ResponseEnvelope` + history entry (redacted) |

Lỗi ở bước 1–5 → request không được gửi. Lỗi script (3, 9) **không** chặn request: request
vẫn gửi/nhận bình thường, lỗi được báo riêng.

## 2. Build request

### 2.1 Headers

- Chỉ gửi header `enabled: true`, giữ thứ tự khai báo, cho phép trùng tên.
- Auto headers (chỉ thêm khi user **không** có header cùng tên, so sánh case-insensitive):
  - `User-Agent: Nixman/{version}`
  - `Content-Type` suy ra từ body mode/language (mục 2.3)
  - `Accept-Encoding: gzip, br, deflate` do reqwest tự thêm (bật feature compression)
  - `Content-Length`, `Host` do reqwest/hyper tự tính — nếu user tự đặt, bỏ qua kèm warning.
- Nếu user đặt `Cookie` header thủ công → **không** gắn cookie từ jar cho request đó
  (tránh trùng lặp); UI hiện ghi chú.
- Header key rỗng → bỏ qua + warning; value được resolve biến như mục 4 (02).

### 2.2 URL

- Parse bằng `url::Url` sau resolve; scheme chỉ chấp nhận `http`, `https` (khác → `VALIDATION`).
- Path variables thay trước khi parse: segment khớp `^:([A-Za-z0-9_]+)$` và có entry enabled.
- Query gửi theo `query[]` enabled; nếu `raw` chứa query không có trong bảng (do user sửa tay),
  core parse `raw` và merge (raw thắng khi trùng key? **không** — bảng là nguồn sự thật khi
  tab Params đang sync; xem quy tắc đồng bộ ở [05-ui-spec.md](05-ui-spec.md)).
- Percent-encoding do `url` crate chuẩn hóa; không double-encode `%xx` hợp lệ.

### 2.3 Body encoding

| Mode | Cách encode | Content-Type mặc định |
|---|---|---|
| none | không gửi | – |
| raw | UTF-8 bytes, giữ nguyên nội dung | json → `application/json`; xml → `application/xml`; html → `text/html`; text → `text/plain` (đều `; charset=utf-8`) |
| urlencoded | `form_urlencoded` (space → `+`) | `application/x-www-form-urlencoded` |
| formData | `reqwest::multipart`, file stream từ đĩa | file part `application/octet-stream`; boundary do reqwest đặt |
| binary | stream file (`tokio::fs`) | `application/octet-stream` |
| graphql | JSON `{query, variables, operationName}` | `application/json` |

- User header `Content-Type` luôn thắng auto cho raw/urlencoded/binary/graphql.
- Với multipart, engine để reqwest tự đặt `Content-Type` kèm boundary; đặt tay dễ làm sai boundary.
- File không tồn tại/không đọc được → `VALIDATION` trước khi gửi.
- Form-data file part: gửi kèm `filename` gốc; text part không kèm filename.
- GraphQL variables phải là JSON object; lỗi cú pháp/không phải object → `VALIDATION`.
- Body > 200MB (file/binary) hiện warning trong UI nhưng vẫn cho gửi.

### 2.4 Auth

Áp dụng sau khi resolve biến, theo thứ tự kế thừa ở [02-data-model.md](02-data-model.md) §2.6:

| Type | Hành vi |
|---|---|
| none / inherit (không có nguồn) | không thêm gì |
| basic | `Authorization: Basic base64(utf8(username:password))` |
| bearer | `Authorization: Bearer <token>` |
| apiKey header | thêm header `key: value`; nếu user đã có header cùng tên → header user thắng |
| apiKey query | thêm query param `key=value` (URL-encoded); nếu user đã có query cùng tên → query user thắng |

Auth header do engine tạo bị đánh dấu nội bộ để: (a) không ghi giá trị vào history,
(b) hiển thị mask trong UI. Nếu user tự đặt `Authorization` header → header user thắng,
auth tab hiện cảnh báo "bị ghi đè bởi header".

### 2.5 Network settings

| Thiết lập | Cách áp dụng |
|---|---|
| Timeout | `RequestBuilder::timeout` (tổng, gồm connect + đọc body) |
| Redirect | policy `limited(maxRedirects)` hoặc `none`; lưu `finalUrl`; header nhạy cảm bị reqwest strip khi cross-host (giữ nguyên hành vi chuẩn) |
| TLS | rustls; `verifyTls=false` → `danger_accept_invalid_certs(true)` + cảnh báo UI |
| HTTP/2 | ALPN http2 khi bật; tắt → HTTP/1.1 only |
| Proxy | app-level `none/system/manual` + `noProxy`; client cache key gồm proxy/TLS/redirect/HTTP2; manual chỉ http/https |
| Cookies | cookie jar persist dùng chung; request có header `Cookie` thủ công sẽ bỏ qua cookie jar cho request đó |
| Compression | gzip/br/deflate tự giải nén (trừ khi user tự set `Accept-Encoding`) |

## 3. Response processing

### 3.1 Spill-to-disk

- Mọi body được stream và ghi vào `{appData}/temp/responses/{requestId}.bin` ngay từ chunk
  đầu tiên — memory không phình theo kích thước body.
- Đếm byte; vượt `maxResponseBytes` (50MB) → dừng đọc, đánh dấu `truncated: true`, đóng
  connection. File giữ phần đã nhận.
- Giới hạn cứng của app là 500MB (đổi settings tối đa tới đây).

### 3.2 Phân loại nội dung

Thứ tự quyết định `kind`:

1. `Content-Type` bắt đầu bằng `text/`, hoặc chứa `json`, `xml`, `javascript`,
   `x-www-form-urlencoded` → **text**.
2. `Content-Type` bắt đầu bằng `image/` → **binary + image preview** (data URL nếu ≤ 5MB).
3. `application/octet-stream` hoặc không có Content-Type → sniff 8KB đầu:
   có NUL byte hoặc chuỗi UTF-8 không hợp lệ → **binary**; ngược lại → **text**.
4. Body rỗng → **empty**.

### 3.3 Decode text

- Thứ tự charset: BOM → `charset` trong Content-Type → thử UTF-8 → fallback `windows-1252`
  (kèm warning "decoded as windows-1252").
- Decode bằng `encoding_rs`; ký tự không decode được thay bằng `�`.

### 3.4 Đưa lên UI

- `previewText`: 256KB đầu (đủ cho hầu hết JSON nhỏ, render tức thì).
- UI gọi `response_body_text` để load đầy đủ khi ≤ `uiAutoLoadLimitBytes` (8MB);
  lớn hơn → chỉ hiện preview + nút "Load anyway" (confirm) hoặc "Save as".
- Pretty JSON thực hiện ở UI cho body ≤ 5MB; lớn hơn hiển thị raw/pretty-off + cảnh báo.
- HTML preview: iframe `sandbox` (không script) dùng text đã decode; không render HTML
  trong DOM app.
- Image preview: data URL ≤ 5MB; lớn hơn → save/open file.
- Save-as: copy temp file → path user chọn; nếu `truncated`, dialog ghi rõ file không đầy đủ.
  Gợi ý tên từ `Content-Disposition` filename nếu có.

### 3.5 Metrics

| Metric | v1 | Ghi chú |
|---|---|---|
| `ttfbMs` | ✓ | Từ lúc bắt đầu gửi đến khi nhận header đầu tiên |
| `downloadMs` | ✓ | Từ header đến hết body |
| `totalMs` | ✓ | Toàn bộ |
| `sizeBytes` | ✓ | Số byte body nhận được (kể cả truncated) |
| DNS / TCP / TLS breakdown | v1.x | Cần custom connector/hyper layer; không hứa ở v1 |
| Redirect chain | v1.x | Reqwest không expose sẵn; làm sau |

## 4. Cookies

- Một jar dùng chung (`cookie_store` + `reqwest_cookie_store`), tự attach cookie theo
  domain/path/secure/expiry; response `Set-Cookie` (kể cả trong redirect chain) vào jar.
- Persist debounce 1s; load lúc khởi động; file hỏng → bỏ qua + log, không crash.
- UI cookie manager: list theo domain, xóa từng cookie / xóa hết; thay đổi áp dụng ngay.
- Script: `pm.response.cookies` là list read-only từ `Set-Cookie` của response hiện tại.
  `pm.cookies` (cookie jar) chưa expose ở v1.

## 5. Cancellation, concurrency, error taxonomy

- Mỗi request có `CancellationToken`; cancel → abort đọc/ghi, xóa temp file dở, event
  `failed{code:"CANCELLED"}`.
- Tối đa **6 request** đồng thời (semaphore); vượt → queue FIFO, UI hiện "queued".
- Đóng tab đang chạy → hỏi "Cancel request?" (hoặc cancel luôn nếu setting "auto-cancel").
- Mapping lỗi:

| Tình huống | Code | `details.kind` |
|---|---|---|
| URL sai/thiếu scheme | `VALIDATION` / `HTTP_BUILD` | `invalidUrl` |
| DNS fail | `NETWORK` | `dns` |
| Connection refused/reset | `NETWORK` | `connect` |
| Timeout | `TIMEOUT` | `total` |
| TLS handshake/cert | `TLS` | `handshake` / `certificate` |
| File body thiếu | `VALIDATION` | `fileMissing` |
| User cancel | `CANCELLED` | – |
| Script lỗi | (không đổi code request) | `scriptErrors[]` trong envelope |

## 6. Script engine — tổng quan

- Engine: Boa (ES2020-ish, thuần Rust). Mỗi script tạo `Context` mới trong blocking worker
  (`tokio::task::spawn_blocking`; Boa `Context` không `Send`), chạy xong hủy — không tái sử
  dụng để tránh rò rỉ state giữa các request.
- Script có thể khai báo ở **3 cấp**: collection, folder, request. Mỗi lần gửi chạy:

| Phase | Thứ tự chạy | Có `pm.response`? | Được sửa request? |
|---|---|---|---|
| Pre-request | `collection → folder ngoài → folder trong → request` | Không | Có (method/url/headers) |
| Tests | `request → folder trong → folder ngoài → collection` | Có | Không (mutate bị bỏ qua) |

- Mỗi script là một lần chạy Boa riêng (context mới, deadline riêng), nhưng dùng chung
  scope biến runtime của lần gửi đó. Lỗi ở một script dừng script đó, các script còn lại
  vẫn chạy; mọi lỗi được gom vào `scriptErrors[]` kèm `source` (`collection`,
  `folder:<name>`, `request`).
- Test results gắn `source` tương ứng; UI nhóm theo nguồn. Tests chỉ chạy khi HTTP response
  thành công; lỗi mạng/timeout bỏ qua phase tests và giữ response/error của request.
- Biến do pre script set được re-resolve trước khi gửi: environment/collection/globals được
  áp dụng vào scope hiện tại, runtime local (`pm.variables`) override scope đã refresh.

- Sandbox:
  - Không expose `require`, `fetch`, `XMLHttpRequest`, `process`, filesystem, `setTimeout`,
    `setInterval`. Gọi → ReferenceError (được bắt và báo trong console/`scriptErrors[]`).
  - Globals: JS builtins (Object, Array, JSON, Math, Date, Promise, RegExp…), `console`,
    `pm`. Không có biến global tự do nào khác của host.
  - `console.log/info/warn/error` → mảng capture (tối đa 500 entry, mỗi entry 10KB).
  - Timeout mặc định **5s** (cấu hình 0.5–30s). Boa không có wall-clock interrupt ổn định
    trên mọi target, nên runner dùng **loop iteration budget** (`timeout_ms × 400`, tối thiểu
    100k) cộng kiểm tra thời gian còn lại trước mỗi `pm.sendRequest`. Hết budget → dừng JS,
    ghi `scriptErrors[]` với `"Script timed out"`, request vẫn hoàn tất. Đây là xấp xỉ: script
    chặn thuần CPU dừng sớm hơn budget; E2E `while (true) {}` dừng ~1.1s với budget 5s.
  - Promise/job queue được drain sau khi script chạy xong, trong cùng deadline.
    **`pm.test` callback phải đồng bộ** ở v1; async callback bị đánh fail với thông báo rõ.
- Kích thước script tối đa 1MB; đọc response body trong script tối đa 10MB (lớn hơn →
  `.text()`/`.json()` throw lỗi có hướng dẫn).

## 7. API `pm.*` (subset v1)

### 7.1 Variable scopes

`pm.environment`, `pm.collectionVariables`, `pm.globals`, `pm.variables` (runtime):

| Method | Hành vi |
|---|---|
| `get(key)` | trả string hoặc `undefined` |
| `set(key, value)` | ghi vào scope; value được stringify |
| `unset(key)` / `has(key)` | |
| `clear()` | xóa toàn bộ scope (cẩn thận với environment) |
| `toObject()` | object key→value |
| `replaceIn(template)` | thay `{{var}}` từ scope này |

Semantics ghi:

- `pm.variables.set`: chỉ tồn tại trong lần thực thi hiện tại; dùng cho re-resolve sau
  pre-request và cho tests script.
- `pm.environment.set` / `pm.collectionVariables.set`: cập nhật giá trị **in-memory**,
  đánh dấu dirty trên UI (badge ở environment switcher / collection); **không** tự ghi
  file. User bấm Save trong editor tương ứng để persist (tránh script âm thầm ghi secret).
  Nếu người dùng muốn tự động persist, đó là setting v1.x.

### 7.2 `pm.request` (chỉ mutable ở pre-request)

| Field/Method | Ghi chú |
|---|---|
| `.method` | get/set string |
| `.url` | get/set string (raw URL, có thể chứa `{{var}}`) |
| `.headers.get(name)` / `.has` / `.toObject()` | đọc |
| `.headers.add({key, value})` | thêm |
| `.headers.upsert({key, value})` | thêm/cập nhật |
| `.headers.remove(name)` | xóa |
| `.body` | v1 read-only (raw text nếu mode raw; `undefined` với mode khác) |
| `.auth` | v1 read-only metadata (type) |

Sau pre-request, core áp dụng mutation trực tiếp rồi **re-resolve biến một lần** trên
URL/headers/body để biến vừa set có hiệu lực.

### 7.3 `pm.response`

| Field/Method | Ghi chú |
|---|---|
| `.code`, `.status` | number / string |
| `.responseTime`, `.responseSize` | ms / bytes (theo envelope) |
| `.headers.get(name)` / `.has` / `.toObject()` | header của response |
| `.text()` | body string (giới hạn 10MB, lỗi nếu lớn hơn) |
| `.json()` | parse JSON, throw nếu không phải JSON |
| `.cookies` | mảng cookie từ `Set-Cookie` của response này |

### 7.4 Tests & assertions

```js
pm.test("status is 200", () => pm.expect(pm.response.code).to.equal(200));

pm.test("has user id", () => {
  const data = pm.response.json();
  pm.expect(data).to.have.property("id");
  pm.expect(data.id).to.be.a("number");
});
```

Matcher subset (đủ cho phần lớn test thực dụng):

| Nhóm | Matcher |
|---|---|
| Equality | `.equal(x)`, `.eql(x)` (deep), `.deep.equal(x)` |
| Type/value | `.be.a("string")`, `.be.true/false/null/undefined/ok` |
| Number | `.above`, `.below`, `.least`, `.most`, `.within([min,max])` |
| Array/string | `.include(x)`, `.have.length(n)`, `.match(regex)`, `.oneOf([...])` |
| Object | `.have.property(name)`, `.have.property(name, value)`, `.have.keys([...])` |
| HTTP | `.have.status(200)` (khi target là response object) |
| Phủ định | `.not.*` cho toàn bộ trên |

Mỗi `pm.test` trả `{name, source, passed, durationMs, errorMessage?}`. Assertion sai → test
fail, script tiếp tục; exception ngoài `pm.test` → dừng script đó, ghi `scriptErrors[]`, các
test đã chạy giữ kết quả.

### 7.5 `console` & `pm.sendRequest`

- `console.*`: capture, hiển thị tab Console; serialize giá trị bằng `JSON.stringify` nếu là
  object (truncate 10KB).
- `pm.sendRequest(urlOrRequest, callback)`:
  - Chạy request phụ qua chính HTTP engine (dùng app network settings, không chạy script của
    request phụ, có gắn cookie jar). Hỗ trợ string URL hoặc object
    `{url, method, header, body}`.
  - Tối đa **10 lần**/script; kết quả trả qua callback `(err, response)` với
    `response.json()`/`.text()`/`.code`.
  - Block script thread trong khi chờ tokio thực hiện; dùng chung timeout còn lại của script.
  - Tắt được bằng setting `allowSendRequestInScripts`; khi tắt → throw lỗi có hướng dẫn.

### 7.6 Không hỗ trợ (cảnh báo rõ, không im lặng)

| API | Hành vi v1 |
|---|---|
| `require(...)` (lodash, cheerio…) | Không tồn tại; import hiện warning nếu phát hiện |
| `pm.visualizer` | Không hỗ trợ; import warning |
| `pm.execution.setNextRequest / skipRequest` | Runner chưa jump giữa các step; gọi → lỗi mô tả |
| `setTimeout` / async `pm.test` | Không hỗ trợ; lỗi mô tả |
| `pm.cookies` (jar) | Chưa expose; dùng `pm.response.cookies` read-only |

## 8. Bảo mật script

- Script là **code tin cậy do người dùng/collection cung cấp**. Sandbox bảo vệ máy (không
  fs/process/network trực tiếp) nhưng **không** ngăn script gửi dữ liệu qua `pm.sendRequest`.
- Import collection lạ: report hiện warning `SCRIPTS_PRESENT` — "Collection contains
  scripts. Scripts only run when you press Send." Không có script nào tự chạy khi import.
- Setting `scriptsEnabled` (mặc định bật) để tắt hoàn toàn scripts khi cần.
- Không log nội dung script ra file log; chỉ log hash/độ dài khi debug.

## 9. Giới hạn & hiệu năng

| Hạng mục | Giá trị |
|---|---|
| Script timeout | 5s (0.5–30s) |
| Console entries | 500; 10KB/entry |
| `pm.sendRequest` | 10/script |
| Response body trong script | 10MB |
| Script size | 1MB |
| Response body tối đa | 50MB mặc định (tối đa cấu hình 500MB) |
| Request đồng thời | 6 |
| Overhead script | Dev-build ~49ms/script tối giản (context + prelude); bench release ≤20ms ở M6 |

## 10. Test & benchmark cho engine

Chi tiết ở [07-testing-and-quality.md](07-testing-and-quality.md). Điểm chính:

- `httpmock` localhost cho toàn bộ hành vi mạng (status, redirect, gzip, charset, timeout,
  cancel, multipart, cookie).
- Fixture script + golden output cho `pm.*`.
- Criterion bench cho resolve biến, build request, spill body.
