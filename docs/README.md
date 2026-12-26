# Nixman — Kế hoạch xây dựng API Client (Postman-like, Rust-first)

> Ứng dụng desktop gửi/nhận HTTP request, lấy cảm hứng từ Postman nhưng loại bỏ
> toàn bộ tính năng AI, tài khoản, cloud sync và telemetry. Rust làm toàn bộ phần
> lõi; UI web chạy trong Tauri webview.

- **Trạng thái:** M0–M6c, WebSocket và keychain/OAuth2 (v1.1) đã triển khai (2026-11-29);
  v1.0.1 đã phát hành, v1.1.0 chờ QA/dogfood trước khi tag
- **Tên tạm:** Nixman (đổi được trước khi phát hành; mọi chỗ trong docs dùng tên này)
- **Nền tảng:** Windows (ưu tiên phát triển), macOS, Linux
- **Ngôn ngữ docs:** tiếng Việt; identifier/code/commit message dùng tiếng Anh

---

## TL;DR

| Hạng mục | Quyết định |
|---|---|
| GUI | Tauri 2 + React 19 + TypeScript + Vite |
| Styling | Tailwind CSS 4 + Radix UI primitives |
| State | Zustand (UI state) + typed IPC bindings sinh tự động |
| Editor | CodeMirror 6 (JSON/JS, nhẹ hơn Monaco) |
| Rust core | Crate `nixman-core` độc lập, không phụ thuộc Tauri |
| HTTP | `reqwest` + `rustls` + `tokio` |
| Scripting | `boa_engine` (JS engine thuần Rust) + API `pm.*` tương thích Postman |
| Lưu trữ | Local-only, file JSON trong library folder (git-friendly) |
| Sync / account | Không có |
| Định dạng | Native JSON + import/export Postman Collection v2.1 |
| AI | Không có — non-goal vĩnh viễn |
| Ước lượng | ~9–10 tuần cho 1 dev full-time tới v1.0 |

## Bộ tài liệu

| # | File | Nội dung |
|---|---|---|
| 00 | [00-product-scope.md](00-product-scope.md) | Tầm nhìn, persona, user stories, scope matrix, non-goals, success metrics |
| 01 | [01-architecture.md](01-architecture.md) | Tech stack, workspace layout, IPC, request lifecycle, bảo mật, performance budget |
| 02 | [02-data-model.md](02-data-model.md) | Schema collection/environment, storage layout, variable resolution, history, migration |
| 03 | [03-http-and-script-engine.md](03-http-and-script-engine.md) | Pipeline gửi request, auth/body/cookies, timing, Boa sandbox, `pm.*` API |
| 04 | [04-postman-compat.md](04-postman-compat.md) | Mapping import/export Postman v2.1, round-trip, fixtures |
| 05 | [05-ui-spec.md](05-ui-spec.md) | Layout, component inventory, interaction, shortcuts, design tokens |
| 06 | [06-roadmap.md](06-roadmap.md) | Milestones M0–M6, task checklist, timeline, risk register |
| 07 | [07-testing-and-quality.md](07-testing-and-quality.md) | Test strategy, CI gates, fixtures, QA checklist |
| 08 | [08-protocols.md](08-protocols.md) | Đề xuất GraphQL, WebSocket, gRPC/proto: phân pha, model v2, IPC, UI, test |
| 09 | [09-user-guide.md](09-user-guide.md) | Hướng dẫn cài đặt, sử dụng, shortcut, backup và troubleshooting |
| 10 | [10-qa-checklist.md](10-qa-checklist.md) | QA checklist, performance measurements và release checklist v1.0.0 |
| 11 | [11-openapi-import.md](11-openapi-import.md) | Mapping và giới hạn import OpenAPI 3 / Swagger 2 (JSON/YAML) |
| 12 | [12-script-snippets.md](12-script-snippets.md) | Script mẫu trong editor và project scripts verify/release/version |

**Thứ tự đọc đề xuất:** 00 → 01 → 02 → 03 → 04 → 05 → 06 → 07. Nếu chỉ đọc một file,
đọc [06-roadmap.md](06-roadmap.md) để nắm thứ tự làm việc.

## Quyết định đã chốt

| Ngày | Quyết định | Lý do | Phương án bị loại |
|---|---|---|---|
| 2026-11-21 | Tauri 2 + React/TS | UI kiểu Postman cần component phức tạp (tabs, bảng key-value, code editor); Rust vẫn giữ toàn bộ lõi | Pure Rust (Dioxus/Iced/egui), TUI |
| 2026-11-21 | Local-only, file-based | Không auth, không server, không conflict resolution; file JSON git-friendly | Cloud sync, self-host sync |
| 2026-11-21 | Scripting bằng Boa + `pm.*` | Toàn bộ runtime Rust; đủ cho pre-request/test script thông dụng | QuickJS bindings (C), V8 (nặng) |
| 2026-11-21 | Import/export Postman v2.1 | Đường di chuyển từ Postman; chuẩn de-facto để chia sẻ collection | Chỉ định dạng native |
| 2026-11-21 | CLI runner ngoài scope v1 | Chưa cần CI/CD ở bản đầu; core vẫn tách crate để tái sử dụng | CLI ngay từ đầu |
| 2026-11-21 | Giữ native titlebar, không lặp branding trong webview | Tránh trùng icon/tên, giữ Snap Layouts và system menu của Windows | Custom titlebar (để M6) |
| 2026-11-21 | GraphQL v1.0 (M3), WebSocket v1.1 (M5b), gRPC v2.0 (M7); gRPC dùng local `.proto` trước | Giữ HTTP cốt lõi ổn định, tránh rủi ro transport mới trong v1; xem 08-protocols.md | Dồn cả 3 vào v1.0 (+4–6 tuần) |
| 2026-12-13 | Batch 3 chỉ làm SSE/NDJSON streaming + collection runner trong app; gRPC tách sang nhánh `feature/m7-grpc` cho v2.0 | 08-protocols.md ước tính gRPC 10–15 ngày và cần crate transport mới; streaming và runner dùng hằng ngày nên tới trước | Gộp gRPC vào batch 3 (delay streaming/runner) |
| 2026-12-13 | Runner vòng lặp đặt ở TS store, Rust vẫn gửi từng request; không xuất JUnit/JSON, không CLI runner ở batch này | Tái dùng đúng đường `send()` (auth kế thừa, biến theo scope, pre-request/tests) thay vì nhân bản trong Rust; CI runner tách backlog riêng | Nhân bản engine runner trong Rust (logic phân kỳ) hoặc runner CLI ngay |
| 2026-12-26 | Status gRPC non-OK là **kết quả**, không phải lỗi transport: `invoke` trả `Ok(GrpcCallResult)` cho mọi status server gửi về | NOT_FOUND là câu trả lời hợp lệ — message đã nhận, `grpc-message` và trailers phải còn hiển thị; chỉ connect/deadline/cancel mới là `CoreError` | Map status sang IPC error (pane mất message, người dùng không phân biệt được "server bảo không tìm thấy" với "không nối được") |
| 2026-12-26 | `.proto` thuộc về **collection**; request chỉ lưu `service`, `method`, `message`, `metadata`, `deadlineMs` | Kind của method suy ra từ descriptor đã compile nên không thể mâu thuẫn với server; đổi `.proto` không làm request cũ hỏng; collection vẫn portable khi thiếu nguồn ngoài đĩa | Request lưu `protoFileIds` + `streaming` (một file dùng chung cho nhiều method thành mâu thuẫn, schema đổi là request chết) |
| 2026-12-26 | huỷ gRPC đi qua `cancel_request` dùng chung với HTTP/WS, không có `grpc_cancel`; descriptor cache theo scope trong RAM tối đa 16 và trần message 1000/32 MB | Một registry duy nhất cho mọi transport, và cache có trần để bộ nhớ không phình theo số collection đã mở | Lệnh huỷ riêng cho từng protocol, hoặc cache không có trần (UI nhớ lượt compile mà shell đã bỏ) |

## Nguyên tắc thiết kế

1. **Local-first, offline-first.** Mở app là dùng được; không mạng vẫn soạn request được.
2. **Rust sở hữu mọi thứ nhạy cảm.** HTTP, file, script sandbox, cookie đều ở core Rust;
   webview chỉ render và gửi ý định.
3. **File là nguồn sự thật.** Collection/environment là JSON thuần, đọc được bằng mắt,
   diff được bằng git, sửa tay được.
4. **Không AI, không telemetry, không account.** Không có prompt bar, không gợi ý,
   không gọi mạng ngoài request của người dùng.
5. **Tương thích Postman ở mức thực dụng.** Import được corpus thật; script thông dụng
   chạy được; phần không hỗ trợ phải báo rõ, không im lặng mất dữ liệu.

## Cấu trúc repo mục tiêu (tóm tắt)

```
nixman/
├─ Cargo.toml            # workspace
├─ crates/nixman-core/   # domain, HTTP engine, vars, scripts, storage, postman
├─ src-tauri/            # Tauri shell + IPC commands
├─ src/                  # React + TypeScript
├─ docs/                 # bộ tài liệu này
└─ tests/fixtures/       # Postman collections mẫu, fixture HTTP
```

Chi tiết đầy đủ ở [01-architecture.md](01-architecture.md).
