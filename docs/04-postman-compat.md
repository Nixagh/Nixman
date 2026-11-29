# 04 — Postman Compatibility (Collection v2.1)

Mục tiêu: mang collection thật từ Postman sang chạy được, và export ngược lại thành file
v2.1 hợp lệ. Với phần không hỗ trợ, nguyên tắc là **báo rõ, không im lặng**.

## 1. Phạm vi

| Định dạng | Import | Export | Ghi chú |
|---|---|---|---|
| Collection v2.1 | ✓ | ✓ | Trọng tâm |
| Collection v2.0 | ✓ (tương thích) | – | Cấu trúc gần như v2.1; cảnh báo nếu gặp khác biệt |
| Collection v1 | ✗ | – | Báo lỗi kèm hướng dẫn export lại từ Postman |
| Environment file | ✓ | ✓ | `_postman_variable_scope: "environment"` |
| Globals file | ✗ (v1) | – | Cảnh báo; user có thể import như environment (sau) |
| OpenAPI/Bruno | ✗ | – | Later |

File import tối đa 50MB; JSON lỗi → `IMPORT` error, không tạo collection dở dang.

## 2. Mapping khi import

### 2.1 Collection

| Postman | Native | Ghi chú |
|---|---|---|
| `info._postman_id` | `id` | Nếu không phải UUID hợp lệ → UUIDv7 mới + warning `INVALID_UUID` |
| `info.name` | `name` | |
| `info.description` (string hoặc `{content, type}`) | `description` | Object → lấy `.content` + warning `DESCRIPTION_OBJECT` |
| `info.schema` | – | Chỉ dùng để detect version |
| `variable[]` | `variables[]` | `disabled: true` → `enabled: false`; `type: "secret"` → `secret: true` |
| `auth` | `auth` | Xem 2.5 |
| `item[]` | `items[]` | Đệ quy theo 2.2 |
| `event[]` | `scripts` | `prerequest` → `preRequest`, `test` → `tests` |
| field lạ khác (cấp collection) | `extras` | Merge lại khi export; không ghi đè field đã map |

`event.script.exec` là mảng dòng → join bằng `\n`. `event.script.src` (script ngoài) →
warning `EXTERNAL_SCRIPT_SRC`, bỏ qua.

### 2.2 Item

Object có `request` → **request**; không có `request` và có `item` → **folder**.

| Postman | Native |
|---|---|
| `name`, `description` | như cấu trúc đích |
| `item[]` (folder) | `items[]` (đệ quy) |
| `auth` (folder) | `auth` |
| `event[]` (folder) | `scripts` |
| `request.method` | `method` (uppercase; thiếu → `GET` + warning) |
| `request.url` | `url` (2.3) |
| `request.header` | `headers` (2.4) |
| `request.body` | `body` (2.5) |
| `request.auth` | `auth`; thiếu → `inherit` (mặc định Postman cũng kế thừa) |
| `request.description` | `description` |
| `event[]` (item) | `scripts` |
| `response[]` (examples) | **Bỏ** + warning `EXAMPLES_DROPPED` |
| `protocolProfileBehavior` | Bỏ (chỉ áp dụng engine Postman); không round-trip v1 |

Folder/collection scripts được hỗ trợ chạy (thứ tự ở [03-http-and-script-engine.md](03-http-and-script-engine.md) §6).

### 2.3 URL

- URL dạng **string** → `url.raw`, `query[]` parse từ chuỗi, `pathVariables` rỗng.
- URL dạng **object**:
  - `raw` → `url.raw` (nếu thiếu, build lại từ protocol/host/port/path/query).
  - `query[]` → `url.query[]`; `disabled: true` → `enabled: false`.
  - `variable[]` → `url.pathVariables[]` (`key`, `value`, enabled mặc định).
  - `host`/`path`: nếu `raw` thiếu, dựng raw; path segment `:id` giữ nguyên để khớp
    `pathVariables`.
  - `hash` → nối vào raw (fragment không gửi qua HTTP nhưng giữ hiển thị).
  - Query key không có `=` trong raw → `value: ""`, giữ `enabled: true`.
- Query trùng key giữ nguyên thứ tự và số lượng.

### 2.4 Headers

- Dạng string `"A: b\nC: d"` → split theo dòng đầu tiên `:`.
- Dạng array: `key`, `value`, `disabled` → `enabled = !disabled`; `description` bỏ (không
  cần cho round-trip v1, hoặc đưa vào extras nếu muốn — v1 bỏ).
- Entry không có key → bỏ + warning.

### 2.5 Auth

Postman auth là object `{type, <type>: [{key, value}]}`. Mapping:

| Postman `type` | Native | Ghi chú |
|---|---|---|
| `noauth` | `none` | |
| – (không có field auth) | `inherit` | Đúng semantics kế thừa |
| `basic` | `basic` | Lấy `username`, `password` |
| `bearer` | `bearer` | Lấy `token` |
| `apikey` | `apiKey` | Lấy `key`, `value`, `in` (`header` mặc định nếu thiếu) |
| `oauth1`, `oauth2`, `awsv4`, `ntlm`, `digest`, `hawk`, `edgegrid` | `none` | Warning `UNSUPPORTED_AUTH`; **không** map sang `inherit` để tránh vô tình gắn credential khác |

Giá trị auth có thể chứa `{{var}}` — giữ nguyên, resolve lúc gửi.

### 2.6 Body

| Postman `mode` | Native | Ghi chú |
|---|---|---|
| `raw` | `raw` | `options.raw.language` → `language` (json/xml/html/text; giá trị khác như `javascript` → `text` + warning); thiếu → sniff: JSON parse được → json, chứa `<` → xml, còn lại text |
| `urlencoded` | `urlencoded` | `disabled` → `enabled: false` |
| `formdata` | `formData` | `type: "text"` → value; `type: "file"` → `value = src` (string đầu tiên); `src` là mảng nhiều file → warning `MULTIFILE_FORMDATA`, lấy file đầu |
| `file` | `binary` | `file.src` → `filePath`; thiếu `src` → warning `FILE_PATH_MISSING`, `filePath = ""` |
| `graphql` | `graphql` | `query` + `variables` giữ nguyên; gửi JSON chuẩn (M3 trước M4). Native mode định nghĩa ở [08-protocols.md](08-protocols.md) §3.1 |
| `disabled: true` | `none` | + warning `BODY_DISABLED` |
| mode lạ / thiếu | `none` | Warning `UNSUPPORTED_BODY_MODE` |

Content-Type header của Postman được giữ nguyên; nếu không có, native tự suy ra như
[03](03-http-and-script-engine.md) §2.3.

### 2.7 Variables & secrets

- Collection variables: `disabled: true` → `enabled: false`; `type: "secret"` → `secret: true`.
- Environment file (`values[]`): dùng `enabled` (boolean, thiếu = true); `type: "secret"` →
  `secret: true`.
- ID environment: `id` hoặc `_postman_id` nếu là UUID; ngược lại tạo mới.
- Trùng tên environment/collection → thêm hậu tố ` (imported)`, ` (imported 2)`… Không ghi đè.

## 3. Báo cáo import

Sau import, dialog hiển thị report và cho copy:

```json
{
  "collectionId": "019ac...",
  "collectionName": "Payments API",
  "counts": { "folders": 3, "requests": 12, "scripts": 5, "variables": 4 },
  "warnings": [
    {
      "path": "Auth / OAuth login",
      "code": "UNSUPPORTED_AUTH",
      "message": "oauth2 được map thành none. Cấu hình lại auth thủ công."
    }
  ],
  "durationMs": 118
}
```

Mã warning:

| Code | Ý nghĩa |
|---|---|
| `UNSUPPORTED_AUTH` | Auth type ngoài basic/bearer/apikey/noauth |
| `UNSUPPORTED_BODY_MODE` | Body mode lạ |
| `BODY_DISABLED` | Body bị disable |
| `EXAMPLES_DROPPED` | Response examples bị bỏ |
| `EXTERNAL_SCRIPT_SRC` | Script tham chiếu file ngoài |
| `SCRIPT_API_UNSUPPORTED` | Static scan thấy `require`, `pm.visualizer`, `setTimeout`… |
| `FILE_PATH_MISSING` | Form-data/binary thiếu đường dẫn |
| `MULTIFILE_FORMDATA` | Một field có nhiều file |
| `DESCRIPTION_OBJECT` | Description dạng object |
| `INVALID_UUID` | ID không phải UUID |
| `LIMIT_EXCEEDED` | Vượt giới hạn validation (import fail) |
| `V2_WARNING` | File v2.0 có khác biệt cấu trúc |
| `METHOD_DEFAULTED` | Request thiếu method → GET |
| `INVALID_ITEM`, `INVALID_HEADER`, `INVALID_QUERY_ENTRY`, `INVALID_VARIABLE` | Entry không hợp lệ bị bỏ |
| `ITEM_AMBIGUOUS` | Item vừa có request vừa có item |
| `UNSUPPORTED_RAW_LANGUAGE` | Raw language lạ → text |
| `DUPLICATE_ID` | ID đã tồn tại; sinh ID mới |
| `ENCODING_FALLBACK` | File không phải UTF-8; decode windows-1252 |
| `UNSUPPORTED_PROTOCOL` | Export bỏ request WebSocket/gRPC vì Postman v2.1 không có chuẩn tương ứng |
| `KEYCHAIN_SECRET_OMITTED` | Export bỏ value protected by OS keychain; chỉ giữ device-local reference |

**Static scan script** (regex, chỉ cảnh báo): `require(`, `pm.visualizer`, `pm.execution`,
`setTimeout(`, `setInterval(`, `pm.cookies.set`, `cheerio`, `lodash`, `xml2js`.

## 4. Mapping khi export

### 4.1 Collection → v2.1

```json
{
  "info": {
    "_postman_id": "<native id>",
    "name": "...",
    "description": "...",
    "schema": "https://schema.getpostman.com/json/collection/v2.1.0/collection.json"
  },
  "item": [ ... ],
  "event": [ ... ],
  "variable": [ ... ],
  "auth": { ... }
}
```

Quy tắc:

- Export **Nixman JSON** serialize trực tiếp collection native, giữ đầy đủ HTTP,
  WebSocket/gRPC, nested items và collection extras.
- Export **Postman v2.1** chỉ gồm request `protocol: "http"`; WebSocket/gRPC bị bỏ
  và báo `UNSUPPORTED_PROTOCOL`. Không giả vờ Postman v2.1 hiểu WebSocket.
- Thứ tự item/variable giữ nguyên.
- Scripts native → `event[]` với `listen` tương ứng, `script.type = "text/javascript"`,
  `script.exec = source.split("\n")`.
- `auth`:
  - `none` → `{"type": "noauth"}`.
  - `inherit` → **bỏ field** (Postman hiểu là kế thừa).
  - basic/bearer/apiKey → object chuẩn với mảng key/value.
- URL: export dạng object nếu có query/pathVariables; ngược lại dạng string `raw`.
  Object gồm `raw`, `protocol`, `host[]`, `port?`, `path[]`, `query[]`, `variable[]`.
  Nếu raw không parse được thành URL (do biến chưa resolve) → vẫn export string raw +
  warning nội bộ (không chặn export).
- Headers: array `{key, value, disabled}`.
- Body:
  - raw → `{mode:"raw", raw, options:{raw:{language}}}`.
  - urlencoded/formdata → entries với `disabled` đảo từ `enabled`.
  - formData file → `{key, type:"file", src:"<path>"}`.
  - binary → `{mode:"file", file:{src}}`.
- Extras: merge field lạ trở lại object cha (không ghi đè field đã map).
- Không ghi timestamp/exportedAt → output deterministic (thuận lợi cho test diff).

### 4.2 Environment → Postman env file

```json
{
  "id": "<native id>",
  "name": "Staging",
  "values": [
    { "key": "baseUrl", "value": "...", "type": "default", "enabled": true },
    { "key": "token", "value": "...", "type": "secret", "enabled": true }
  ],
  "_postman_variable_scope": "environment"
}
```

- Trước khi export environment có giá trị `secret` → confirm dialog cảnh báo "file sẽ chứa
  secret ở dạng plaintext".

## 5. Round-trip guarantee

Được đảm bảo (test tự động import → export → import, so sánh canonical JSON):

- Cây folder/request + thứ tự + tên + description.
- Method, URL (raw/query/path variables + disabled), headers (kể cả disabled).
- Body raw/urlencoded/formData/binary (trừ multi-file và path không tồn tại).
- Auth none/basic/bearer/apiKey/inherit; scripts ở cả 3 cấp; variables (enabled/secret).
- Field lạ của **collection** được giữ qua `extras`; field lạ cấp folder/request không
  round-trip v1 (ví dụ `protocolProfileBehavior`) và bị bỏ im lặng.

**Không** đảm bảo (đã cảnh báo ở import):

- OAuth1/OAuth2/AWS/NTLM/Digest/Hawk/EdgeGrid auth, response examples,
  protocolProfileBehavior, multi-file form-data, external script `src`, Postman-specific
  fields cấp folder/request, globals import (v1 từ chối rõ ràng).

GraphQL mode **được** round-trip (native `graphql`, không còn downgrade).

## 6. Fixtures corpus

Đặt tại `tests/fixtures/postman/` (dùng cho unit + integration + UI dev):

| File | Nội dung |
|---|---|
| `echo-full.json` | Collection nhiều method, query disabled, headers disabled, nested 3 cấp |
| `auth-kinds.json` | basic/bearer/apikey + oauth2 (warning) + noauth + inherit |
| `bodies.json` | raw json/xml, urlencoded, formdata text+file, binary, graphql, disabled body |
| `scripts.json` | Collection/folder/request scripts; pm.test, env.set, console, require (warning) |
| `variables.json` | Collection + environment với secret/disabled |
| `env-staging.json` / `env-prod.json` | Environment export mẫu |
| `unicode.json` | Tên tiếng Việt, emoji, URL encode |
| `large-500.json` | Sinh tự động 500 request (perf test) |
| `invalid-schema.json` / `v1-legacy.json` | File lỗi/không hỗ trợ để test error path |
| `empty.json` | Collection rỗng |

Corpus lấy từ: file export thật (đã khử secret) + file tự tạo bao phủ edge case.

## 7. Edge cases & quyết định

| Case | Hành vi |
|---|---|
| Item vừa có `request` vừa có `item` | Ưu tiên `request`, bỏ `item` + warning |
| Request thiếu phương thức | `GET` + warning |
| URL rỗng | Import được, gửi sẽ `VALIDATION` |
| Trùng tên folder/request trong cùng cấp | Cho phép (Postman cũng cho phép); UI phân biệt bằng vị trí |
| ID trùng giữa 2 collection | Không ảnh hưởng: mỗi collection file riêng; item id sinh mới nếu trùng trong file |
| Ký tự điều khiển trong tên | Sanitize khi hiển thị, giữ nguyên khi lưu |
| Query `?a` (không value) | `value: ""`; native gửi `a=` (khác biệt nhỏ với một số client) — ghi chú trong test |
| Form-data file path Windows (`C:\\...`) | Giữ nguyên; JSON escape đúng |
| Body file mode không có `src` | Import với `filePath=""` + warning; UI hiện lỗi khi gửi nếu chưa chọn file |
| Script có CRLF | Chuẩn hóa `\n` khi lưu, export lại `\n` (diff ổn định) |
| Collection > 5.000 item | Từ chối import (`LIMIT_EXCEEDED`) |
| JSON có BOM | Chấp nhận, strip trước parse |
| Encoding file không phải UTF-8 | Thử UTF-8, fallback `windows-1252` + warning |

## 8. Test cho module Postman

- Unit: từng mapping table ở trên (snapshot JSON native).
- Golden round-trip: `import(export(import(file)))` ổn định trên corpus supported.
- Integration: import file thật → mở app → gửi request tới mock server tương ứng.
- Perf: `large-500.json` import ≤ 2s.
- Fuzz nhẹ: truncate JSON, field type sai → không panic, trả lỗi/warning có kiểm soát.
