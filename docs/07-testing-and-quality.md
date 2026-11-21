# 07 — Testing & Quality

## 1. Mục tiêu

- Bảo vệ các đường dễ vỡ nhất: build HTTP, resolve biến, storage atomic, Postman mapping,
  script sandbox.
- Không có telemetry → chất lượng phải đến từ test + QA tay có kỷ luật.
- Test phải **nhanh** (PR feedback < 5 phút cho unit/UI, integration < 10 phút).

## 2. Test pyramid & công cụ

| Lớp | Công cụ | Phạm vi |
|---|---|---|
| Unit Rust | `cargo test`, `insta` (snapshot), `tempfile` | model, vars, build request, storage, postman mapping, pm API |
| Integration Rust | `httpmock` + mock server localhost; `tokio-rustls` + `rcgen` cho TLS | HTTP behavior end-to-end trong core |
| Benchmark | `criterion` | resolver, build request, import, spill |
| Unit/UI frontend | Vitest + Testing Library + user-event | stores, pure functions, components chính |
| E2E | `tauri-driver` + WebdriverIO (Windows/Linux) | Smoke flow trên app thật |
| Manual QA | Checklist | macOS, visual, platform quirks, cài đặt |

Nguyên tắc: test hành vi qua public API của crate/module; không mock internals của reqwest;
script engine test bằng fixture JS + output có cấu trúc.

## 3. Unit tests — Rust core

| Module | Case bắt buộc |
|---|---|
| `model` | Serde round-trip native JSON; unknown field → `extras`; discriminator body/auth; validation limits (tên, header count, script size, depth folder ≤ 50) |
| `vars` | Thứ tự globals < collection < env < runtime; disabled bị bỏ; missing giữ token; dynamic vars; nested tối đa 3 vòng; path variables `:id`; secret không bị log |
| `http/build` | Header merge + case-insensitive; auto Content-Type theo body; user Content-Type thắng; header CRLF bị từ chối; URL scheme lạ bị từ chối; query encode; auth basic/bearer/apiKey encode đúng |
| `http/body` | Raw UTF-8; urlencoded space → `+`; form-data text/file; binary stream; file thiếu → `fileMissing` |
| `http/response` | Charset BOM/header/fallback windows-1252; binary sniff; truncated flag; spill file tồn tại + kích thước; save-as byte-exact |
| `http/errors` | Mapping DNS/connect/timeout/TLS/cancel → code + kind |
| `storage` | Atomic write (tmp → rename), `.bak` được tạo, save đồng thời không đè, JSON hỏng trả lỗi không panic, scan library bỏ qua file lạ |
| `storage/history` | Append; dòng cuối hỏng bị bỏ; redaction Authorization/Cookie/secret values; compaction theo count + size |
| `storage/migration` | Version thấp hơn chạy migration + backup; version cao hơn bị từ chối |
| `postman` | Toàn bộ mapping table 04 §2; warning codes; limits; extras merge |
| `openapi` | OpenAPI 3 / Swagger 2 JSON+YAML; refs, parameters, body examples, auth; warnings; limits |
| `script` | Scopes get/set/unset/clear; mutate `pm.request`; test/expect matchers; console capture; timeout interrupt; lỗi không làm fail request; `pm.sendRequest` limit; body 10MB guard |

Tổ chức fixture: mỗi module có `tests/fixtures/<module>/`. Snapshot dùng `insta`, review diff
trong PR.

## 4. Integration tests — HTTP

Dùng `httpmock` server (random port) trong test process:

| Nhóm | Case |
|---|---|
| Cơ bản | GET/POST/PUT/PATCH/DELETE; status 2xx/3xx/4xx/5xx; header echo; query echo |
| Body | JSON echo; urlencoded echo; multipart text + file (verify filename/content); binary byte-exact |
| Nén & charset | gzip, brotli, deflate; UTF-8, ISO-8859-1, BOM |
| Redirect | 301/302/307; max redirects; follow off; final URL đúng |
| Timeout & cancel | Server delay > timeout → `TIMEOUT`; cancel giữa download → `CANCELLED`, temp file dọn |
| TLS | Self-signed bị từ chối mặc định; `verifyTls=false` thành công; cert hostname mismatch |
| Cookies | Set-Cookie → request sau gửi lại; path/domain/secure; jar persistence serialize |
| Auth | Server assert header/query đúng với từng loại auth + inheritance |
| Truncation | Response > `maxResponseBytes` → truncated, đúng số byte giữ lại |
| Concurrency | 10 request cùng lúc → tối đa 6 chạy song song (semaphore test) |

## 5. Script engine tests

- Fixture script + expected JSON output:
  - Pre-request set env → URL/header được resolve lại.
  - Collection/folder/request script chạy đúng thứ tự (dùng mảng assert trong test host).
  - `pm.test` pass/fail/exception; async callback → fail với message rõ.
  - `pm.response.json()`/`.text()` với body lớn hơn giới hạn → lỗi mô tả.
  - `pm.sendRequest` string URL + object form; callback error khi mạng lỗi; limit 10.
  - Console levels + truncation.
  - Runaway `while(true)` → dừng ≤ timeout + 500ms.
- Security suite (mục 10) chạy như integration có chủ đích tấn công sandbox.

## 6. Postman compatibility tests

- Unit mapping cho từng bảng ở [04-postman-compat.md](04-postman-compat.md).
- Round-trip canonical: import → native → export → import lại → native ổn định trên supported subset.
- Corpus fixtures chạy trong CI; snapshot warning list.
- Import 500 request ≤ 2s (bench, không phải test pass/fail cứng trên CI yếu).
- Malformed: truncate JSON, sai type field, nesting sâu > 50 → lỗi/warning không panic.

## 7. Frontend tests

| Vùng | Case |
|---|---|
| URL ↔ query sync (pure function) | Sửa raw → entries; sửa entries → raw; giữ entry disabled; encode/decode; query trùng key; fragment |
| Tabs/drafts store | Mở/đóng/khôi phục; dirty theo `baseHash`; save-as; tab từ history |
| Request state machine | Idle → sending → completed/failed; cancel; queued |
| Variable autocomplete | Scope order, mask secret, insert token |
| KeyValueTable | Add/remove/toggle/paste multiline; không mất row disabled |
| Response formatting | Pretty JSON ≤ limit; warning > limit; binary/empty state |
| Import dialog | Render report/warnings; lỗi file |
| Components smoke | AppShell, Sidebar, ResponsePane render với store giả lập |

IPC được mock qua adapter `lib/ipc` (không mock Tauri internals); types lấy từ bindings sinh
ra để test lệch schema sớm.

## 8. E2E (smoke)

Chạy `tauri-driver` trên Windows (CI) + Linux (nếu ổn định); macOS chạy tay.

Kịch bản smoke:

1. First run: empty state → tạo collection → tạo request → gửi tới mock server → thấy 200.
2. Lưu request → restart app → tab + draft khôi phục.
3. Tạo environment + biến → đổi env → URL hiển thị resolved đúng.
4. Import fixture Postman → mở collection → gửi request.
5. Thêm test script → thấy pass/fail + console.
6. Kéo-thả request vào folder → restart → vị trí giữ nguyên.

Ghi chú: `tauri-driver` không hỗ trợ macOS (WKWebView) — dùng checklist tay.

## 9. CI pipeline (GitHub Actions)

| Job | Chạy khi | Nội dung |
|---|---|---|
| `lint-rust` | PR/push | `cargo fmt --check`, `clippy --all-targets -D warnings`, `cargo deny check` |
| `test-rust` | PR/push | Matrix `ubuntu-latest`, `windows-latest`: unit + integration; upload coverage |
| `lint-web` | PR/push | `tsc --noEmit`, ESLint, check bindings không lệch (`git diff --exit-code`) |
| `test-web` | PR/push | Vitest (jsdom), upload coverage |
| `build-app` | PR (debug), tag (bundle) | Tauri build Windows; bundle macOS/Linux trên tag |
| `e2e` | PR nightly / tag | Windows `tauri-driver` smoke |
| `release` | Tag `v*` | Build 3 OS, checksums, release notes, artifacts |

Cache: Cargo registry/target (key theo OS + Cargo.lock), npm cache. Timeout job 30 phút.

## 10. Quality gates

| Gate | Ngưỡng |
|---|---|
| `cargo fmt` / `clippy -D warnings` | 0 warning |
| Rust tests | 100% pass; không test bị ignore vô cứu |
| TypeScript strict | 0 error; không `any` mới tùy tiện |
| ESLint | 0 error |
| Bundle ban đầu | ≤ 700KB gzip (script check ở CI) |
| Bindings | Sinh lại không tạo diff |
| License/security deps | `cargo deny` pass (allow MIT/Apache-2.0/BSD/ISC; deny GPL/AGPL) |
| Coverage | Core ≥ 70% line; module critical (vars/http build/script/postman) ≥ 85% — report, enforce từ v1.0 |
| Fixture secret scan | Không có token thật (regex + review) |
| Docs links | Check link nội bộ docs khi sửa docs |

## 11. Performance benchmarks

Criterion benches:

| Bench | Baseline cần theo dõi |
|---|---|
| Resolve 100 biến trên request | < 1ms |
| Build request (headers/body nhỏ) | < 1ms |
| Parse + import 500 request | mục tiêu ≤ 2s (bench tách parse/write) |
| Spill 10MB body | không spike RAM > 2× chunk |
| Script overhead (5 assertion) | ≤ 20ms |

App-level manual (ghi kết quả vào release notes hoặc issue perf riêng):

- Cold start 10 lần (median) trên máy dev.
- RAM khi mở response 10MB.
- Gõ URL với collection 1.000 request (không giật).
- Restart với 10.000 history (load time).

Regression > 20% so baseline → review trước release.

## 12. Security testing

| Kịch bản | Kỳ vọng |
|---|---|
| Header value chứa `\r\n` | Bị chặn (`HTTP_BUILD`), không gửi |
| Save response ra `..\..\Windows\...` | Bị chặn (path scope); chỉ cho picker/lib path |
| Response HTML có `<script>` | Không chạy trong app; iframe sandbox; không chạm DOM chính |
| Response JSON chứa `__proto__`/`constructor` | Render text/CodeMirror an toàn; không merge vào object prototype |
| Script cố `require('fs')`, `fetch`, `process`, `setTimeout` | ReferenceError; `scriptErrors` ghi nhận; app không crash |
| Script cố thoát sandbox qua `constructor.constructor` | Không truy cập được host; test escape |
| Script gửi secret qua `pm.sendRequest` | **Được phép theo thiết kế** (script là code tin cậy); warning `SCRIPTS_PRESENT` khi import + setting tắt scripts/`pm.sendRequest` |
| Log/history chứa token | Redaction test với giá trị mẫu; grep file history trong test |
| TLS self-signed | Từ chối mặc định; chỉ thành công khi tắt verify |
| Import JSON nesting sâu | Giới hạn depth 50, trả lỗi không stack overflow |
| Temp files | Dọn khi exit; permission user-only |

Ngoài ra: rà `dangerouslySetInnerHTML` (phải bằng 0), CSP không nới cho response HTML,
không load font/script remote.

## 13. Manual QA checklist (mỗi release)

**Cài đặt & khởi động**

- [ ] Cài trên VM Windows sạch (WebView2 có sẵn), mở lần đầu không lỗi.
- [ ] Chạy 2 lần liên tiếp → instance thứ 2 focus cửa sổ cũ.
- [ ] Uninstall → dữ liệu người dùng còn nguyên (theo quyết định sản phẩm).

**Luồng chính**

- [ ] Tạo collection/folder/request, kéo-thả, rename, delete confirm.
- [ ] Gửi request tới mock server; cancel; timeout; lỗi DNS; response lớn.
- [ ] Đổi environment, biến unresolved warning, secret mask.
- [ ] Auth 4 loại + inherit; body 4 mode; cookie flow login → call API.
- [ ] History record/redaction/search/reopen/clear.
- [ ] Import fixture Postman (kèm warning), export, import lại.
- [ ] Script pre-request + tests; timeout; console; script lỗi.
- [ ] Restart khôi phục tab/draft/env/history/cookie.
- [ ] Đổi library path (copy) → dữ liệu đầy đủ; app trỏ path mới.

**Giao diện**

- [ ] Dark/light/system đúng; 125% và 150% scaling không vỡ layout.
- [ ] Keyboard shortcuts hoạt động; focus ring rõ; tree điều hướng bằng phím.
- [ ] Empty/loading/error states; toast không che action.
- [ ] Response 10MB cuộn mượt; tab Tests/Console badge đúng.

**Nền tảng khác**

- [ ] macOS: mở app, gửi request, theme, import (smoke tay).
- [ ] Linux (nếu có môi trường): smoke tương tự.

## 14. Bug severity & release gate

| Mức | Định nghĩa | Gate |
|---|---|---|
| P0 | Mất dữ liệu, crash toàn app, lỗ hổng bảo mật khai thác được | Không release |
| P1 | Hỏng luồng chính (gửi request, save, import, script) không workaround | Không release |
| P2 | Workaround được, ảnh hưởng một phần | Release kèm known issues |
| P3 | Cosmetic/UX nhỏ | Backlog |

Bug P0/P1 phải có test tái hiện trước khi fix (regression test).

## 15. Privacy verification

- Chạy app với firewall/proxy giám sát: chỉ thấy request do người dùng chủ động gửi.
- Không fetch font/CDN/telemetry; toàn bộ asset bundle local (CSP `connect-src 'none'`).
- `export_diagnostics` là hành động chủ động của user và đã redact.
- Không có auto-update ở v1 (khi thêm, phải là kênh riêng, có ký, nêu rõ trong settings).

## 16. Fixtures & dữ liệu test

- `tests/fixtures/postman/` — collection mẫu (mục 04 §6), không chứa token thật.
- `tests/fixtures/openapi/` — OpenAPI 3, Swagger 2 YAML và OAuth warning fixtures.
- `tests/fixtures/http/` — file binary nhỏ, ảnh 1px, JSON lớn sinh bằng script.
- `tests/fixtures/scripts/` — JS + expected JSON.
- Quy ước: mọi secret trong fixture dùng chuỗi giả `test-token-*`; CI quét regex
  `eyJ[A-Za-z0-9_-]{20,}` / `ghp_` / `sk-` để đảm bảo không commit secret thật.
