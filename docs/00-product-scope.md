# 00 — Product Scope

## 1. Vấn đề & tầm nhìn

Postman hiện là chuẩn de-facto để thử API, nhưng với nhiều developer nó đã trở nên
quá nặng: bắt đăng nhập, đồng bộ cloud, UI chứa đầy tính năng AI/monitoring/mock
không dùng tới, file collection khó đưa vào git và app ngốn RAM.

**Tầm nhìn Nixman:** một API client desktop gọn, nhanh, offline-first, nơi dữ liệu là
file JSON minh bạch trong repo của bạn. Rust đảm nhận HTTP engine, storage và JS
sandbox; UI chỉ là lớp trình bày. Không AI, không tài khoản, không telemetry.

**Định vị một câu:** "Postman đủ dùng cho công việc hằng ngày, nhẹ như một editor,
dữ liệu của bạn nằm trong git."

## 2. Đối tượng người dùng

| Persona | Nhu cầu chính | Điểm đau với Postman |
|---|---|---|
| Backend dev | Gửi request nhanh, lưu & tái sử dụng, test response | App chậm, phải login, sync ghi đè |
| QA / tester | Chạy lại request, assertion đơn giản, chia sẻ collection qua git | Phụ thuộc workspace cloud, khó review diff |
| Solo dev / indie | Một công cụ nhẹ, không phí subscription | Quá nhiều tính năng không dùng |

Không nhắm tới: team platform cần governance/quota, doanh nghiệp cần SSO, người
dùng cần mock server/monitoring (xem non-goals).

## 3. User stories & acceptance criteria

Mỗi story có mã `US-xx` được tham chiếu trong roadmap và test plan.

### US-01 — Gửi HTTP request
Là dev, tôi muốn soạn method + URL + headers + body và gửi request để xem kết quả.

- Hỗ trợ GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS (method tùy biến: later).
- Hiển thị trạng thái in-flight, thời gian đang chạy, nút Cancel.
- Lỗi mạng/timeout/TLS hiển thị thông báo phân loại được, kèm gợi ý.
- Phím tắt `Ctrl/Cmd + Enter` gửi request từ bất kỳ đâu trong editor.
- **Milestone:** M1.

### US-02 — Xem response
Là dev, tôi muốn xem body/headers/cookies/timing của response.

- Status code + reason, thời gian, kích thước; body pretty JSON mặc định nếu là JSON.
- Toggle Pretty / Raw / Preview; copy body; save body ra file.
- Response > ngưỡng cấu hình bị cắt và hiển thị cảnh báo rõ ràng.
- HTML preview chạy trong iframe `sandbox` (không script), không bao giờ inject vào DOM app.
- **Milestone:** M1 (body cơ bản) → M3 (headers/cookies/save file).

### US-03 — Collections & folders
Là dev, tôi muốn tổ chức request thành collection/folder, sửa và sắp xếp lại.

- Tạo/đổi tên/xóa collection, folder, request; kéo-thả sắp xếp và di chuyển vào folder.
- Mọi thay đổi lưu xuống file JSON ngay (debounce), không cần nút Save toàn cục.
- Xóa collection/folder có xác nhận; không xóa "mềm" (v1 không có trash).
- **Milestone:** M2.

### US-04 — Tabs & drafts
Là dev, tôi muốn mở nhiều request song song và không mất bản nháp khi đóng app.

- Mở nhiều tab, đóng/mở lại; indicator "dirty" khi có thay đổi chưa lưu vào collection.
- Bản nháp (draft) được autosave và khôi phục sau khi restart.
- Request mới chưa thuộc collection có thể lưu vào collection bất kỳ.
- **Milestone:** M2.

### US-05 — Environments & variables
Là dev, tôi muốn dùng biến `{{baseUrl}}`, `{{token}}` theo từng môi trường.

- CRUD environment; chọn nhanh environment đang active từ top bar.
- Thứ tự phân giải: globals < collection variables < environment < runtime.
- Autocomplete biến khi gõ `{{`; biến `secret` bị mask trong UI.
- Biến không phân giải được: giữ nguyên token và cảnh báo, không tự gửi rỗng.
- Một số dynamic variables: `{{$uuid}}`, `{{$timestamp}}`, `{{$isoTimestamp}}`, `{{$randomInt}}`.
- **Milestone:** M2.

### US-06 — Auth
Là dev, tôi muốn cấu hình auth và kế thừa từ folder/collection.

- Hỗ trợ None, Basic, Bearer, API Key (header hoặc query).
- Kế thừa: request → folder gần nhất → collection; chọn `none` để chặn kế thừa.
- Auth header hiển thị dạng mask trong UI/logs/history (không lưu plaintext vào history).
- OAuth2/aws4/digest: chưa hỗ trợ v1 (import sẽ cảnh báo).
- **Milestone:** M3.

### US-07 — Body modes
Là dev, tôi muốn gửi body JSON, form, file.

- `raw` (JSON/XML/HTML/Text) với syntax highlighting + format JSON.
- `x-www-form-urlencoded`, `form-data` (text + file), `binary` (file).
- Nếu user đặt `Content-Type` thủ công, tôn trọng header đó.
- **Milestone:** M3.

### US-08 — Cookies
Là dev, tôi muốn cookie được giữ giữa các request và xem/quản lý được.

- Cookie jar tự động lưu cookie từ response, gửi lại đúng domain/path.
- Tab Cookies ở response; màn hình quản lý jar: xem, xóa từng cookie/xóa hết.
- Jar được persist qua restart.
- **Milestone:** M3.

### US-09 — Scripts & tests
Là dev, tôi muốn viết pre-request script và test assertions kiểu Postman.

- Editor JS cho `preRequest` và `tests`; chạy trong sandbox Boa (không fs/network trực tiếp).
- Hỗ trợ subset `pm.*`: biến, `pm.request`, `pm.response`, `pm.test`, `pm.expect`, `console`, `pm.sendRequest`.
- Kết quả test hiển thị pass/fail/summary; console log hiển thị theo từng lần chạy.
- Script lỗi/timeout không làm crash app; request vẫn hoàn tất và lỗi được hiển thị.
- Script dùng API không hỗ trợ (`require`, `pm.visualizer`…) bị cảnh báo rõ.
- **Milestone:** M5.

### US-10 — Import/Export Postman v2.1
Là dev, tôi muốn mang collection từ Postman sang và chia sẻ ngược lại.

- Import collection v2.1 (và v2.0 ở mức tương thích) từ file; import environment file.
- Báo cáo sau import: số item, cảnh báo các phần không hỗ trợ; không mất dữ liệu âm thầm.
- Export collection/environment ra Postman v2.1 hợp lệ; round-trip giữ nguyên subset hỗ trợ.
- Import luôn tạo collection mới (không merge) ở v1.
- **Milestone:** M4.

### US-11 — History
Là dev, tôi muốn xem lại request đã gửi và gửi lại.

- Tự động ghi lịch sử (method, URL, status, thời gian, snapshot request); không lưu auth secret.
- Tìm kiếm/lọc theo method/status/thời gian; click để mở lại snapshot.
- Giới hạn cấu hình (mặc định 10.000 entry / ~20MB), tự dọn entry cũ.
- **Milestone:** M3.

### US-12 — Settings & networking
Là dev, tôi muốn cấu hình hành vi mạng và dữ liệu.

- General: theme (dark/light/system), record history, giới hạn response size, ngôn ngữ (sau).
- Network: proxy HTTP(S), timeout mặc định, follow redirects, verify TLS (mặc định bật).
- Scripts: timeout (mặc định 5s), bật/tắt `pm.sendRequest`.
- Data: mở library folder, đổi library location, clear history, export toàn bộ.
- **Milestone:** M2 (khung) → M3/M6 (network nâng cao).

### US-13 — Keyboard-first
Là dev, tôi muốn thao tác nhanh không cần chuột.

- Shortcut: gửi, lưu, tab mới/đóng, chuyển tab, focus URL, search (xem bảng đầy đủ ở [05-ui-spec.md](05-ui-spec.md)).
- Tree và bảng key-value điều hướng được bằng bàn phím.
- **Milestone:** M6 (rải dần từ M1).

### US-14 — Save response
Là dev, tôi muốn lưu response (đặc biệt binary) ra file.

- Save body ra file với file picker; tên gợi ý theo request + timestamp.
- Với response bị cắt do vượt ngưỡng, không cho "save" như thể đầy đủ — phải cảnh báo.
- **Milestone:** M3.

## 4. Scope matrix

| Mức | Nội dung |
|---|---|
| **Must cho v1.0** | US-01 → US-14 (phần cốt lõi); dark/light theme; library folder chọn được (mặc định app data); import/export Postman v2.1; scripts + tests; history; cookies; auth cơ bản; **GraphQL body mode** (M3, +2 ngày) |
| **Should (v1.x)** | Sinh code snippet (curl), duplicate request, global search nâng cao (Ctrl+K), phát hiện file bị sửa ngoài app, hiển thị redirect chain, DNS/TCP/TLS timing, OS keychain cho secret, i18n tiếng Việt, auto-update, **WebSocket client** (M5b, 7–10 ngày) |
| **Later** | Collection runner UI, CLI runner (dùng lại `nixman-core`), OAuth2 (authorization code + PKCE), gRPC/proto (M7), SSE, MQTT, raw protobuf body, mTLS/client cert, custom CA, import Bruno/OpenAPI, merge import, cookie jar theo workspace, theme tùy biến — cập nhật 2026-12-26: OAuth2 PKCE đã phát hành ở v1.1.0; collection runner UI + SSE ở batch 3; gRPC unary + server streaming ở M7 (`feature/m7-grpc`, chưa release); CLI runner bị loại hẳn (xem 06-roadmap.md); phần còn lại vẫn là Later |
| **Never** | AI/LLM features, tài khoản, cloud sync, team collaboration, mock server, monitors, API documentation publishing, telemetry/analytics |

Phân pha chi tiết cho GraphQL/WebSocket/gRPC và các câu hỏi cần chốt: [08-protocols.md](08-protocols.md).

## 5. Non-goals (giải thích)

- **Không AI:** không prompt bar, không sinh request/script tự động, không chat. Kể cả
  khi model local phổ biến, đây vẫn là non-goal để giữ app nhẹ và riêng tư.
- **Không account/cloud:** dữ liệu chỉ nằm trên máy; chia sẻ qua file/git là con đường chính.
- **Không mock/monitor:** không phải API platform; nếu cần, dùng công cụ chuyên dụng.
- **Không CLI trong v1:** nhưng `nixman-core` phải sạch để crate CLI thêm sau mà không refactor.

## 6. Success metrics (đo được)

| Chỉ số | Mục tiêu v1.0 | Cách đo |
|---|---|---|
| Cold start tới UI tương tác | ≤ 1.5s (Windows, SSD, máy tầm trung) | Đo thủ công 10 lần, lấy trung vị |
| Overhead core mỗi request (không script, không tính network) | ≤ 10ms p95 | Criterion bench với `httpmock` localhost |
| Script đơn giản (5 assertion) | ≤ 50ms | Bench harness M5 |
| Import collection 500 request | ≤ 2s | Fixture lớn |
| Tìm kiếm trong 10.000 history entry | ≤ 100ms | Bench + đo UI |
| Kích thước installer Windows | ≤ 15MB | Artifact CI |
| RAM khi mở response 10MB | ≤ 250MB | Task Manager, kịch bản QA |
| Lỗi P0/P1 | 0 tại thời điểm release | QA checklist + dogfood 1 tuần |

Không có telemetry: các chỉ số trên đo bằng benchmark/QA nội bộ, không thu thập từ người dùng.

## 7. Giả định & ràng buộc

- 1 dev full-time, quen Rust + TypeScript; design part-time (dùng design tokens, không cần Figma phức tạp).
- Phát triển và QA chính trên Windows 10/11; macOS/Linux build được nhưng QA nhẹ hơn.
- Tauri dùng webview hệ thống: WebView2 (Windows), WKWebView (macOS), WebKitGTK (Linux) —
  cần test khác biệt rendering.
- Boa không đầy đủ như V8/Node: script phụ thuộc Node APIs hoặc thư viện ngoài sẽ không chạy;
  đây là giới hạn được tuyên bố trước, không phải bug.
- Code signing/notarization: hoãn (tốn phí/thời gian); v1.0 phát hành unsigned kèm hướng dẫn.

## 8. Thuật ngữ

| Thuật ngữ | Nghĩa trong dự án |
|---|---|
| Collection | Một file JSON chứa cây folder/request + variables + auth mặc định |
| Folder | Nút trong cây, có thể chứa folder/request và auth kế thừa |
| Request | Một HTTP request đã lưu (method, URL, headers, body, auth, scripts, settings) |
| Environment | Bộ biến theo môi trường (dev/staging/prod), chọn được 1 active tại một thời điểm |
| Globals | Bộ biến toàn cục, ưu tiên thấp nhất |
| Collection variables | Biến khai báo trong collection, ưu tiên trên globals |
| Runtime variables | Biến sinh ra trong lúc chạy (script set), ưu tiên cao nhất, không persist mặc định |
| Draft | Bản nháp của request trong tab, chưa ghi vào collection |
| Library | Thư mục chứa collections/environments dạng file |
| Jar | Cookie jar dùng chung, persist qua restart |
