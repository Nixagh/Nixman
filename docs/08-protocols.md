# 08 — Protocol Expansion: GraphQL, WebSocket, gRPC/proto

> Quyết định đã chốt (2026-11-21): **GraphQL trong v1.0 (M3)**, **WebSocket ở v1.1 (M5b)**,
> **gRPC/proto ở v2.0 (M7)**, dùng **local `.proto`** trước (reflection để v2.x).
> Phần shell (collapse/expand, responsive) đã được triển khai; các mục dưới đây
> phụ thuộc HTTP engine M1 nên chưa thể làm trước.

## 1. Phân loại cho đúng

Ba yêu cầu không cùng bản chất, nếu gộp sẽ dẫn đến thiết kế sai:

| Yêu cầu | Bản chất | Hệ quả kiến trúc |
|---|---|---|
| GraphQL | **Body mode của HTTP** | Không phải protocol mới; thêm mode `graphql` cạnh raw/urlencoded/formData |
| WebSocket | **Giao thức 2 chiều, kết nối dài** | Tab riêng, state machine connect/open/closing/closed, log frames |
| gRPC/proto | **RPC trên HTTP/2 + message schema** | Tab riêng, cần biên dịch `.proto`, dynamic message, unary/streaming |
| "..." (SSE, MQTT, raw protobuf) | Khác nhau | Để v1.x/v2.x, không gộp vào scope này |

## 2. Đề xuất pha

| Feature | Pha | Ước lượng | Giá trị |
|---|---|---|---|
| GraphQL body mode | M3 (v1.0) | +2 ngày | Query + variables editor; gửi JSON chuẩn; import Postman native |
| WebSocket client | M5b (v1.1) | 7–10 ngày | Connect, frames, composer, wss, headers/auth, close code |
| gRPC unary + server streaming | M7 (v2.0) | 10–15 ngày | `.proto` import, dynamic message, metadata, deadline, TLS |
| SSE / NDJSON viewer | v1.x (đã làm, batch 3) | 2–3 ngày | Stream `text/event-stream`, `application/x-ndjson`, `application/stream+json`, `application/jsonl` vào tab **Events** của response pane |
| gRPC client/bidi streaming | v2.x | +5–7 ngày | Sau khi descriptor + transport ổn định |

- Nếu dồn **WebSocket + gRPC** vào v1.0: cộng thêm ~4–6 tuần (tổng ~15–16 tuần).
- Đã chốt: **GraphQL trong v1.0**, WebSocket ở v1.1, gRPC ở v2.0 để không làm
  loãng chất lượng HTTP cốt lõi và tránh rủi ro transport mới trong bản đầu.

## 3. Data model (schemaVersion 2)

Thêm `protocol` cho request; file v1 đọc lên mặc định `"http"` (migration v1 → v2).
Field thiếu hoặc `null` cũng là HTTP. Collection đã migrate lưu schema 2 và backup
`<id>.json.v1.bak`; schema mới hơn bị từ chối, không ghi đè.

```json
{ "protocol": "http" | "websocket" | "grpc" }
```

### 3.1 GraphQL (vẫn là HTTP request)

```json
{
  "body": {
    "mode": "graphql",
    "query": "query User($id: ID!) { user(id: $id) { id name } }",
    "variables": "{ \"id\": \"42\" }",
    "operationName": null
  }
}
```

- Khi gửi: `Content-Type: application/json`, body là
  `{"query": "...", "variables": <object parsed>, "operationName": <optional>}`.
- `variables` sai JSON → `VALIDATION` với vị trí lỗi; không tự sửa.
- Introspection/schema explorer: **không** trong v1 (thêm ở v1.x nếu cần).
- Import Postman body mode `graphql` → native mode này (M4 chạy sau M3 nên map trực tiếp).

### 3.2 WebSocket

```json
{
  "protocol": "websocket",
  "url": "wss://api.example.com/ws",
  "headers": [{ "key": "Origin", "value": "https://example.com", "enabled": true }],
  "auth": { "type": "inherit" },
  "settings": {
    "connectTimeoutMs": 10000,
    "verifyTls": true,
    "subprotocols": []
  }
}
```

- Frame log (text/binary, direction, timestamp, size, close code) là **session-only**,
  không lưu vào collection; chỉ lưu cấu hình kết nối.
- Scripts (`pm.*`) cho WebSocket: không có ở v1.1; có thể thêm `onOpen/onMessage` sau.
- Giới hạn: message tối đa 10MB, log tối đa 5.000 frame/lần chạy.

### 3.3 gRPC

Phần request thêm khối `grpc`; origin nằm ở `url.raw` (GraphQL/WebSocket dùng cùng field này).

```json
{
  "protocol": "grpc",
  "url": "https://grpc.example.com:443",
  "grpc": {
    "service": "payments.v1.PaymentService",
    "method": "GetPayment",
    "message": "{ \"paymentId\": \"pi_123\" }",
    "metadata": [{ "key": "x-tenant", "value": "acme", "enabled": true }],
    "deadlineMs": 30000
  }
}
```

- Request **không** lưu kind của method và cũng không lưu danh sách file proto: unary hay
  server streaming suy ra từ descriptor đã compile, còn proto là tài sản của collection.
  Vì vậy đổi `.proto` không làm request cũ hỏng và một request không tự trỏ vào file nào.
- `verifyTls` lấy từ tab Settings chung của request; `deadlineMs` được clamp vào
  100–600.000 ms ngay trước khi gửi (`normalizeDeadlineMs`).
- Proto lưu trong collection (`collection.protoFiles[]`), compile thành một khối cho cả
  collection nên `import` giữa các file hoạt động:

```json
{
  "protoFiles": [
    { "id": "proto-uuid", "name": "payment.proto", "content": "...", "sizeBytes": 1234 }
  ]
}
```

- **Embed nội dung proto vào collection** để collection portable/git-friendly; giới hạn
  1MB/file, 50 file/collection, 16MB tổng, import depth 20. File gốc trên đĩa chỉ là nguồn import.
- v2.0 (M7) hỗ trợ `unary` + `server streaming`; method `client streaming`/`bidi` vẫn hiện
  trong picker nhưng bị disable, Invoke từ chối kèm lý do. Hai kind này để v2.x.
- **Cancel** dùng `cancel_request` chung với HTTP/WS (không có lệnh riêng), nên stream đang
  chạy cũng dừng bằng cùng một đường.
- gRPC reflection: v2.x (v2.0 dùng local `.proto`).

## 4. Core & IPC

### 4.1 Module

```
crates/nixman-core/src/
├─ http/    # HTTP + GraphQL body encoder
├─ ws/      # WebSocket client (M5b)
└─ grpc/    # descriptor compiler + dynamic gRPC client (M7)
```

- **Không** nhồi WebSocket/gRPC vào `send_request` HTTP. Mỗi protocol có command/event riêng
  để state machine và lỗi rõ ràng.
- WebSocket: `tokio-tungstenite` + rustls.
  - Commands: `ws_connect`, `ws_send`, `ws_close`.
  - Events (Channel): `stateChanged`, `frame`, `error`, `closed{code, reason}`.
  - 1 connection/tab; đóng tab → close; reconnect thủ công ở v1.1.
- gRPC: `tonic` + `prost` + `prost-reflect` + `protox` (compile `.proto` thuần Rust,
  không cần `protoc`).
  - Commands: `grpc_load_protos` (compile + trả `ProtoCatalog`, cache descriptor theo scope
    trong RAM, tối đa 16 scope), `grpc_read_proto` (đọc đúng file `.proto` mà native open dialog
    trả về, chặn theo đuôi file và trần kích thước trước khi đọc), `grpc_invoke`. Không có
    `grpc_cancel` — request id đi qua
    registry cancellations dùng chung nên **Cancel** gọi `cancel_request` như HTTP/WS.
  - Events: `responseHeaders`, `message`, `trailers`, `error`.
  - Dynamic message từ descriptor; validate JSON theo schema trước khi gửi.
  - Chỉ unary + server streaming; client/bidi streaming trả `VALIDATION` ngay (v2.x).
  - Status gRPC là dữ liệu: `PERMISSION_DENIED`, `UNIMPLEMENTED`, `INTERNAL`… vẫn là
    `grpc_invoke` thành công để UI hiển thị status + trailers; chỉ connect/deadline/cancel
    (và `UNAVAILABLE` trước khi có header) mới thành lỗi IPC.
- Giới hạn: 6 call đồng thời toàn app (dùng `Semaphore` chung với HTTP); 10 MB/message,
  1000 message và 32 MB cho một stream, message quá 1 MB chỉ đưa preview trong event.

### 4.2 Bảo mật

- WebSocket: mặc định khuyến nghị `wss://`; `ws://` hiện cảnh báo; verify TLS mặc định bật.
- gRPC: TLS mặc định, tắt verify là chọn riêng cho từng request; deadline bắt buộc
  100 ms–10 phút; metadata chỉ nhận ASCII in được (`-bin` chưa hỗ trợ) và key chồng với
  header do transport đặt (`te`, `content-type`, `grpc-timeout`, `grpc-status`,
  `grpc-message`, `host`) bị từ chối; value nhạy cảm đi qua biến keychain nên không bao giờ
  nằm trong log hay event.
- Proto compiler: giới hạn kích thước/số file/import depth; không đọc include ngoài bộ file
  user cung cấp (chống đọc filesystem tùy ý).
- Frame/message lớn bị cắt kèm cảnh báo, không treo UI.

## 5. UI

| Bề mặt | Thay đổi |
|---|---|
| New request menu | HTTP, GraphQL (HTTP tab), WebSocket, gRPC |
| Collection tree | Chip protocol cạnh method/tên |
| GraphQL | Query editor (CodeMirror) + Variables JSON + Format; không có schema explorer v1 |
| WebSocket | Status pill, Connect/Disconnect, Frames table (direction/type/size/time), composer text/binary, Clear, close code/reason |
| gRPC | Proto manager (add/remove/compile status), service & method picker, message editor + validate, metadata, deadline, Invoke/Cancel, response/stream list, status + trailers |
| Collapse/expand | Sidebar (đã có), Request/Response split, Frames/Composer, sections Params/Headers/Body/Auth/Scripts |

- Tab request có `protocol` riêng; draft persistence dùng chung cơ chế M2.
- Response pane cho WS/gRPC tái sử dụng layout response của HTTP nhưng tab nội dung khác.
- Split/collapse tổng quát: component `ResizableSplit` + `CollapsibleSection` (M1 cho
  request/response; M5b/M7 cho frame/composer).

## 6. Postman compatibility

- Postman v2.1 **có** body mode `graphql` → map native ở M4.
- Postman collection v2.1 **không có** item WebSocket/gRPC chuẩn → là native-only;
  import file Postman chỉ tạo HTTP request như hiện tại.
- Export collection chứa request WS/gRPC sang Postman: bỏ qua kèm cảnh báo
  `UNSUPPORTED_PROTOCOL` (không giả vờ tương thích). Dùng **Export collection →
  Nixman JSON** để giữ đầy đủ protocol, settings và collection extras.

## 7. Test

| Phần | Test chính |
|---|---|
| GraphQL | Encode body đúng; variables sai JSON; Postman import/export roundtrip |
| WebSocket | Echo server local; text/binary; ping/pong; close code; TLS self-signed; reconnect; frame cap; migration/native roundtrip; Postman skip warning |
| gRPC | Test server tonic; unary/server-stream; deadline/cancel; descriptor compile từ fixture; metadata; TLS; lỗi status code |
| UI | State machine connect; frame list virtualization; collapse/responsive |

## 8. Quyết định đã chốt (2026-11-21)

| Câu hỏi | Quyết định |
|---|---|
| GraphQL | v1.0, M3, +2 ngày (body mode HTTP) |
| WebSocket | v1.1, M5b, 7–10 ngày |
| gRPC | v2.0, M7, 10–15 ngày; unary + server streaming trước |
| Service definition | Local `.proto` embed trong collection; reflection để v2.x |
| SSE / NDJSON | v1.x, batch 3 (nhánh `feature/batch3-streaming-runner`); tab **Events**, không cần protocol riêng |
| MQTT/raw protobuf | Backlog, chưa chốt mốc |

Các câu hỏi còn mở (giải quyết khi tới milestone tương ứng):

1. WebSocket có cần `pm.*` scripts (`onOpen/onMessage`) không? (đề xuất: thêm ở v1.x sau M5b)
2. gRPC client/bidi streaming có nằm trong v2.0 hay v2.x? (đề xuất: v2.x)
3. ~~SSE/MQTT có cần trước gRPC không?~~ Đã chốt 2026-12-13: SSE/NDJSON làm trước
   (batch 3, chỉ là viewer trên HTTP sẵn có, không thêm transport); gRPC tách sang
   nhánh `feature/m7-grpc`. MQTT/raw protobuf vẫn để sau.
