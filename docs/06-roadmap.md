# 06 — Roadmap & Milestones

## 1. Giả định lập kế hoạch

- **1 dev full-time**, đã quen Rust và TypeScript; design part-time.
- Ước lượng theo **person-day** cho dev đó; tuần làm việc 5 ngày.
- Windows là môi trường phát triển/QA chính; macOS/Linux build từ CI.
- Không tính thời gian code signing/notarization (làm sau v1.0).
- Boa là rủi ro kỹ thuật lớn nhất → làm **spike sớm** (xem M2) thay vì đợi đến M5.

## 2. Tổng quan milestone

| M | Tên | Ước lượng | Kết quả demo được |
|---|---|---|---|
| M0 | Nền móng | 3 ngày | App shell chạy, CI xanh, typed IPC |
| M1 | Vertical slice | 5 ngày | Gửi request thật, xem response, cancel, lỗi mạng |
| M2 | Collections, env, storage | 7 ngày | Lưu/tổ chức request, vars, tabs khôi phục sau restart |
| M3 | Request features, history + GraphQL | 9 ngày (7 + 2) | Auth, body modes, cookies, history, GraphQL, save response |
| M4 | Postman compat | 5 ngày | Import/export v2.1 + report |
| M5 | Scripting & tests | 10 ngày | Boa sandbox + `pm.*` + test results UI |
| M6 | Polish & release | 7–8 ngày | Installer, QA, v1.0 |
| – | Buffer | 3–5 ngày | Bug phát sinh, platform quirks |
| **Tổng** | | **~10 tuần (gồm GraphQL)** | |

## 3. Timeline theo tuần

| Tuần | Nội dung | Ghi chú |
|---|---|---|
| W1 | M0 + bắt đầu M1 | CI + IPC + send cơ bản |
| W2 | M1 hoàn tất + đầu M2 | Vertical slice chạy được |
| W3 | M2 | Storage + tree + env vars + spike Boa |
| W4 | M2 hoàn tất / M3 bắt đầu | Restore draft, library path |
| W5 | M3 | Auth/body/cookies/history + GraphQL |
| W6 | M4 | Import/export + fixtures |
| W7 | M5 (nửa đầu) | Boa sandbox + scopes + response API |
| W8 | M5 (nửa sau) | pm.test/expect, sendRequest, UI kết quả |
| W9 | M6 | Polish + packaging + bắt đầu QA |
| W10 | QA + dogfood + release | Buffer + v1.0 |

## 4. Chi tiết từng milestone

### M0 — Nền móng (3 ngày)

**Mục tiêu:** mọi thứ "đúng khung" trước khi viết feature; tránh refactor đau về sau.

- [ ] Khởi tạo git repo, `.gitignore` (target, node_modules, dist, fixtures secret), README dev.
- [ ] `rust-toolchain.toml`, workspace `Cargo.toml` với `crates/nixman-core` + `src-tauri`.
- [ ] Scaffold Tauri 2 + Vite + React + TS strict; alias `@/`; Tailwind 4; Radix primitives cơ bản.
- [ ] `nixman-core` skeleton: `model/`, `vars/`, `http/`, `script/`, `storage/`, `postman/`,
      `error.rs` (CoreError + codes).
- [ ] `tauri-specta` + script sinh TS bindings; echo command chạy end-to-end.
- [ ] AppShell layout + design tokens + theme switch (dark/light/system).
- [ ] Logging `tracing` rolling file; panic hook; single-instance; window-state.
- [ ] CI: `cargo fmt --check`, `clippy -D warnings`, `cargo test`; `tsc --noEmit`,
      ESLint, Vitest; build check (debug).
- [ ] `deny.toml` + `cargo deny check` (license/security) trong CI; script check bundle size.
- [ ] Scripts npm: `dev`, `build`, `test`, `check`, `gen:bindings`.

**Acceptance:** `npm run tauri dev` mở window có layout shell; theme đổi được; gọi echo command
từ UI nhận kết quả typed; CI xanh; log file sinh ra đúng chỗ.

### M1 — Vertical slice (5 ngày)

**Mục tiêu:** chứng minh pipeline UI → IPC → reqwest → UI hoạt động, có cancel và lỗi.

- [ ] `RequestSpec`/`ResponseEnvelope` tối thiểu + serde camelCase.
- [ ] HTTP module: client pool, build request (URL/headers/body raw), send, spill body,
      cancel token, error mapping.
- [ ] Command `send_request` + `Channel<RequestEvent>` + `cancel_request`.
- [ ] UI: tab đơn, URL bar (method + URL), Send/Cancel, bảng Params/Headers cơ bản,
      response status/time/size + body pretty JSON/raw + error card.
- [ ] Loading/in-flight timer; toast lỗi; empty state.
- [ ] HTTP integration tests với `httpmock`: 200, 404, redirect, timeout, cancel, DNS fail.
- [ ] Criterion bench khung cho build request.

**Acceptance:** gửi được GET/POST (raw JSON) tới mock server; cancel dừng trong < 300ms;
lỗi timeout/DNS hiển thị đúng code; gõ URL không giật; CI chạy integration tests.

**Trạng thái (2026-11-21):** Hoàn tất. Ghi chú triển khai:

- Response body luôn spill ra file, preview 256KB; load full body qua command riêng.
- Cancel dừng tức thì; lỗi network/timeout/TLS map về code tương ứng.
- Criterion bench dời sang M3 (cùng body modes); test network dùng connection-refused
  thay DNS để CI ổn định.
- Client pool theo fingerprint (TLS/proxy/redirect) sẽ làm ở M3 khi per-request settings
  xuất hiện; M1 dùng một `reqwest::Client` có connection pool nội bộ.
- M2 tạm tắt proxy môi trường (`no_proxy`) vì chưa có UI proxy; M3 sẽ bật proxy theo settings
  (system/manual/no_proxy).

### M2 — Collections, environments, storage (7 ngày)

**Mục tiêu:** dữ liệu thực sự được lưu bền, tổ chức được, biến hoạt động.

- [ ] Model đầy đủ (collection/folder/request/scripts/settings) + validation limits.
- [ ] Storage: atomic write + `.bak`, scan library, migration scaffold, settings, ui-state.
- [ ] Commands: collection/item CRUD, move/reorder, environment CRUD + activate, settings,
      library info/change.
- [ ] UI: sidebar tree (expand, context menu, rename, delete confirm, drag-drop), filter.
- [ ] Tabs/drafts: dirty, autosave, khôi phục sau restart, Save As.
- [ ] Variable resolver + dynamic vars + autocomplete + unresolved warning.
- [ ] Environment switcher + modal; secret mask.
- [ ] Settings modal (General/Data trước); library path change.
- [ ] **Spike Boa (1 ngày):** context trong thread, interrupt/deadline, host function gọi Rust,
      đo overhead — quyết định go/no-go và chốt version.
- [ ] Unit tests storage (atomic/crash giả lập), resolver, migration.

**Acceptance:** tạo collection/folder/request, restart app khôi phục tab + draft; đổi env đổi
URL gửi đi; file JSON diff sạch, không timestamp; ghi file lỗi (read-only dir) hiện banner +
không mất draft; Boa spike kết luận rõ ràng.

**Trạng thái (2026-11-21):** Hoàn tất phần cốt lõi — model + storage atomic/backup, CRUD
collection/folder/request qua menu, multi-tab + draft restore, environment/globals + resolver
biến, autocomplete URL, Save/Save As, settings library path/change copy. Bổ sung sau M2 cùng
ngày: folder variables + editor variables cho collection/folder, CodeMirror template fields
ở URL/params/headers/body (màu token theo scope, hover xem giá trị, click sửa/tạo nhanh,
autocomplete), environment token color (palette/custom + dot switcher), duplicate environment,
undo/redo và Tab trong body. Deferred:

- Boa spike chuyển sang đầu M5 (cùng lúc bắt đầu script engine) để tránh block UI M2.
- Drag-drop reorder/move item dời sang M6; CRUD qua menu đã cover create/rename/delete.
- Proxy hệ thống tạm tắt (`no_proxy`) đến khi có UI proxy ở M3.

### M3 — Request features, history & GraphQL (9 ngày)

**Mục tiêu:** đủ tính năng của một client thực dụng hằng ngày; GraphQL là body mode đầu tiên
được nâng cấp sau raw/form.

- [x] Auth: none/basic/bearer/apiKey + kế thừa 3 cấp + UI + cảnh báo override.
- [x] Body: raw (JSON/XML/HTML/Text + format), urlencoded, formData (text/file), binary.
- [x] **GraphQL body mode**: query editor + variables JSON + operationName; encode JSON chuẩn;
      validation lỗi JSON. Import/round-trip Postman `graphql` native chuyển sang M4 cùng importer.
- [x] Cookie jar persist + UI quản lý; tab Cookies ở response.
- [x] History: record, redaction, list/filter/search/reopen, retention/compaction, clear.
- [x] Response: headers tab, save body (kể cả binary), Send and Download, truncated banner.
- [x] Per-request settings UI (timeout/redirects/TLS/HTTP2) + TLS warning.
- [x] Network settings: proxy (system/manual), default timeout; validation.
- [x] Tests: multipart file, binary round-trip byte-exact, cookie roundtrip/persistence, redaction,
      retention/compaction, GraphQL encode, proxy/redirect settings.

**Acceptance:** kịch bản login → dùng cookie gọi API tiếp theo hoạt động; save binary mở được
bằng app ngoài; history không chứa token (test grep); proxy manual hoạt động với mock proxy;
cảnh báo khi tắt TLS verify; GraphQL query + variables gửi đúng JSON. Postman round-trip cho
GraphQL sẽ được xác nhận ở M4 cùng importer/exporter.

**Trạng thái (2026-11-21):** Hoàn tất M3. Đã kiểm chứng trên Tauri thật với identifier E2E
riêng: auth 3 cấp (collection/folder/request) + manual header override; raw/urlencoded/
multipart/binary/GraphQL encode; cookie login → request kế tiếp, cookie manager, persist qua
restart; history JSONL redaction (0 lần xuất hiện secret), reopen/clear; proxy manual +
noProxy, follow redirects off, TLS warning; save response text/binary byte-exact và Send and
Download. Deferred duy nhất: Postman GraphQL import/round-trip → M4.

### M4 — Postman compatibility (5 ngày)

**Mục tiêu:** di chuyển thật từ Postman, không mất dữ liệu âm thầm.

- [x] Module `postman`: parser v2.1/v2.0, detect schema/environment/legacy.
- [x] Importer: tree, URL, headers, body modes (gồm GraphQL native), auth, variables, events, warnings.
- [x] Static scan script APIs không hỗ trợ; report counts/warnings.
- [x] Exporter collection + environment; deterministic output.
- [x] UI: Import dialog + drag-drop + report; Export menu + secret confirm.
- [x] Fixtures corpus (mục 04 §6) + round-trip tests + perf test 500 request.
- [x] Error paths: JSON hỏng, schema lạ, v1/globals, vượt limits.

**Acceptance:** import bộ fixture không crash; warning đúng cho oauth2/examples; round-trip
import→export→import ổn định trên supported subset (gồm GraphQL); import 500 request ≤ 2s;
collection import mở và gửi được request tới mock.

**Trạng thái (2026-11-21):** Hoàn tất M4. Corpus fixture + 10 integration tests pass; round-trip
canonical cho collection/auth/bodies/scripts/variables/unicode/empty; import 500 request chạy
trong ~0.1s; E2E Tauri import `echo-full.json`, mở request lồng nhau, gửi mock
`/users?limit=10` (query disabled đúng), export lại 1.954 bytes; import environment hiển thị
secret warning. Giới hạn v1: extras chỉ giữ ở cấp collection, field lạ cấp folder/request
(ví dụ `protocolProfileBehavior`) bị bỏ; globals/v1 bị từ chối rõ ràng.

### M5 — Scripting & tests (10 ngày)

**Mục tiêu:** pre-request/test script tương thích Postman ở mức thực dụng, an toàn.

- [x] Script runner: thread, deadline + interrupt, console capture, error collection.
- [x] Orchestration 3 cấp (collection/folder/request), pre + tests order, re-resolve biến.
- [x] `pm` scopes: get/set/unset/clear/has/toObject/replaceIn + dirty UI semantics.
- [x] `pm.request` mutable pre-request; `pm.response` read APIs + giới hạn body 10MB.
- [x] `pm.test` + `pm.expect` matcher subset; TestResult có `source`.
- [x] `pm.sendRequest` bridge (limit 10, timeout chung); setting tắt/bật.
- [x] UI: Scripts tab (request), modal script collection/folder, snippet, lint-lite cảnh báo.
- [x] UI: Tests tab (summary/group/error), Console tab, script error badges.
- [x] Security tests: escape attempts (fs/network/timers), runaway loop, header injection,
      script đọc secret qua response? (ghi nhận là by design qua sendRequest), confirm import banner.
- [ ] Perf: bench overhead release ≤20ms/script nhỏ (dev-build đo 49ms; chuyển M6 perf pass).
      Timeout đã kiểm chứng.

**Acceptance:** chạy được các script mẫu Postman thông dụng (set token, test status/JSON);
script treo bị dừng ≤ 5.5s; test results đúng pass/fail kèm source; console hiển thị; script
lỗi không làm mất response; `pm.sendRequest` hoạt động và bị chặn khi tắt setting; không có
đường nào chạm filesystem từ JS (kiểm chứng bằng test escape).

**Trạng thái (2026-11-21):** Hoàn tất. Boa 0.21 tạo `Context` mới cho từng script trong
blocking worker; prelude JS dựng `pm.*`, host bridge native cho console/test/flush/sendRequest.
Pre chạy collection → folder ngoài → folder trong → request; tests chạy ngược lại và chỉ chạy
sau HTTP response thành công. Biến môi trường/collection do script đổi được áp dụng ngay cho
request hiện tại (runtime local vẫn override), đồng thời đánh dấu dirty để user Save.

E2E trên Tauri thật (identifier cách ly) với collection + env import: 11/11 tests pass, source
đủ 3 cấp; URL/header nhận giá trị `pm.environment.set` ngay trong lần gửi đó; console giữ thứ
tự 3 cấp; `pm.sendRequest` pass; tắt setting `pm.sendRequest` làm 1 test fail nhưng response
vẫn hiển thị; pre script `while (true) {}` dừng sau **1.139s** (budget 5s), response 200 vẫn
giữ nguyên; sandbox test xác nhận `require`/`process`/`fetch`/timers đều undefined.
Import collection có script sinh warning `SCRIPTS_PRESENT` ("scripts only run when you press
Send") thay vì chạy tự động. Deferred: auto-persist biến do script set (hiện dirty + Save tay),
mutation `pm.request.body`, đọc/ghi `pm.cookies` (chỉ `pm.response.cookies`), async
`pm.sendRequest`; bench overhead riêng để M6 perf pass (dev-build một script tối giản ~49ms,
suite 11 tests + sendRequest ~290ms).

### M6 — Polish & release (7–8 ngày)

**Mục tiêu:** sản phẩm dùng được hằng ngày, cài trên máy sạch, không lỗi P0/P1.

- [x] Hoàn thiện Keyboard shortcuts + focus management + type-ahead tree.
- [x] Splitter/collapse cho request–response (sidebar collapse đã có từ M0), empty states,
      toasts, confirms, loading skeletons.
- [x] Global search (Ctrl+K) cơ bản trên tên/URL request + history (palette đầy đủ: Should).
- [ ] Performance pass: lazy-load editor lớn/màn hình phụ, virtualization, profile cold start;
      đạt budget. (Đã lazy-load workspace/search/settings/modal; tree virtualization và cold-start
      trên VM sạch chờ QA release.)
- [x] Packaging: icon, NSIS (+MSI nếu kịp), dmg, AppImage/deb, checksum, README cài đặt unsigned.
- [x] Docs: user guide ngắn, dev README (build/test), CHANGELOG, release notes.
- [ ] QA checklist đầy đủ trên Windows; smoke macOS/Linux; test trên VM sạch.
- [ ] Dogfood 1 tuần (dùng chính app cho công việc thật), sửa bug phát sinh.
- [ ] Tag `v1.0.0`, publish release artifacts.

**Acceptance:** cài trên VM sạch, mở app, import Postman, gửi request, viết test script, restart
không mất dữ liệu; các budget ở [00-product-scope.md](00-product-scope.md) §6 đạt; không còn
bug P0/P1; docs đủ để người khác build từ repo.

**Trạng thái (2026-11-21):** Phần triển khai M6 hoàn tất; release sign-off còn chờ QA VM sạch và
dogfood. Đã thêm shortcut toàn cục (Ctrl+N/W/Tab/1-9/L/K/E/,/B), modal focus trap + trả focus,
search palette lazy-load, tree keyboard/type-ahead/F2/Delete, splitter kéo/thả + phím + lưu layout,
và tách chunk RequestWorkspace/Search/Settings/modal khỏi bundle khởi động. Initial JS còn
**137.09KB gzip** (+7.52KB CSS); workspace/editor chunk 313KB chỉ tải khi mở request/script.

E2E isolated xác nhận search request + history, focus URL/tab switch, sidebar/env/settings shortcut,
focus trap, tree type-ahead/F2/Delete confirm, splitter đổi 253.8px → 366.6px và persist
`responseRatio: 0.65`, tabs/splitter khôi phục sau restart. Packaging đã cấu hình NSIS/MSI,
DMG/AppImage/DEB/RPM, checksum script và release workflow; installer v1.0.0 build local:
**NSIS 8.22 MiB, MSI 11.60 MiB**, checksum trong `target/release/bundle/SHA256SUMS.txt`.
Deferred: tree virtualization >500 node, response-body search highlight, cold-start trung vị
trên VM sạch, smoke macOS/Linux, dogfood và tag/publish.

### M6b — v1.0 UX/import bổ sung (2026-11-21)

- [x] Settings Downloads: default save folder + save without prompt (timestamped filenames).
- [x] URL auto-wrap không horizontal scrollbar; paste cURL tự parse request.
- [x] Body/response CodeMirror: line numbers, find, JSON fold/unfold, Format JSON,
      JSON filter path/wildcard.
- [x] Script editor autocomplete `pm.*`, `console.*`, `pm.response.*`.
- [x] Duplicate request/folder; sửa click token ở cuối dòng.
- [x] Sticky Body/Scripts option bars.
- [x] Right inspector Variables (inline edit/reveal) + generated cURL copy; resizable/collapsible.
- [x] OpenAPI 3.x / Swagger 2.0 import JSON/YAML với refs/body examples/auth warnings.
- [x] Tests: 56 frontend unit tests, 4 OpenAPI integration tests; E2E xác nhận import,
      inspector, JSON filter/fold/search, cURL paste, completions, duplicate, save path,
      URL wrap và token click fix.

**Deferred:** full JSONPath/JMESPath, external `$ref` resolution, OAuth2/OpenID auth mapping,
OpenAPI callbacks/webhooks/per-operation security, and virtualization >500 tree nodes.

### M6c — v1.0 UX fixes & automation (2026-11-21)

- [x] Inspector responsive: `min-w-0` cho cột request, collapse luôn hiển thị khi sidebar mở,
      animation width/opacity.
- [x] Body/Scripts header cố định + vùng nội dung scroll riêng (không hở dải); dark-mode gutters.
- [x] Search panel labels/checkboxes căn hàng; autocomplete/variable tooltip nền dark.
- [x] Inspector Variables chỉ hiện biến request thực sự dùng (gồm script kế thừa).
- [x] Thư viện 14 script mẫu trong menu Snippets + docs/12.
- [x] Project scripts: verify, check bindings, release build/collect, version bump.

**Deferred:** vẫn giữ các mục deferred của M6b; release tag/publish chờ QA + dogfood.

### M5b — WebSocket client (v1.1)

- [x] Schema v2 `protocol`, migration v1 → v2 với backup và từ chối schema tương lai.
- [x] `ws/wss`, text/binary, headers/auth, subprotocols, TLS verify, close code/reason.
- [x] Session-only frame transcript 5.000 entry, message 10MB, reconnect thủ công.
- [x] UI status/composer/frames, protocol badges và native/Postman compatibility.
- [x] Automated echo, ping/pong, close/reconnect, TLS self-signed và limit tests.
- [x] QA WebView2 thật trên Windows ở 1280×720 và 800×600.
- [ ] Dogfood và clean-VM install/uninstall trước khi tag.

### M5c — Keychain + OAuth2 PKCE (v1.1)

- [x] Opt-in OS keychain cho secret variable/auth với reference-only export.
- [x] OAuth2 authorization-code + PKCE, loopback callback, refresh rotation và keychain token.
- [x] Settings canary, reveal secret, UI-state scrub và native execution resolution.
- [ ] QA WebView2/clean-VM cho keychain và OAuth2 provider thật.

### M5d — Response tree & variable capture (2026-12-12)

- [x] `JsonTree` cho body JSON: một dòng mỗi key, màu theo kiểu dữ liệu, container hiển
      thị kích thước khi đóng (`3 items`), giới hạn 200 sibling mỗi cấp.
- [x] Nút **Set as variable** trên mỗi row và mỗi cookie, mở dialog với key gợi ý từ đường
      dẫn (`data.items[0].id` → `item_id`) và key vẫn sửa được vì là biến mới.
- [x] Tree dùng chung **JSON filter**: filter trỏ tới đâu thì cây root nằm tới đó.
- [x] Sửa bug sẵn có: tab **Raw** không bật được với body JSON (preview clamp quá rộng).
- [x] Spec UI QA `response-tree` chạy trên app build thật, request tới loopback server.

### M5e — Batch 3 streaming & collection runner (đã commit) + Batch 4 hoàn thiện runner (nhánh `feature/batch4-runner-complete`)

- [x] SSE / NDJSON streaming: frame render dần trong lúc response còn mở, tab **Events**
      trong response pane, `Cancel` giữ lại các frame đã nhận.
- [x] Spec UI QA `sse-stream`: loopback server SSE/NDJSON, kiểm tra frame lên trước khi
      response kết thúc, đủ số frame, raw body còn nguyên, NDJSON từng dòng.
- [x] Collection runner UI: chạy tuần tự collection/folder, kế thừa auth + biến theo
      scope, chạy pre-request/tests mỗi request, delay/retries/stop-on-failure,
      report ở app (bảng request × status/time/size/tests, filter fail, mở lại response).
- [x] Runner thành màn hình riêng (`RunnerScreen`): plan picker chiếm slot sidebar (collapse
      cùng Ctrl+B), tick từng request/folder và lưu selection theo target trong `ui-state`,
      rời màn hình thì run vẫn chạy và có pill ở status bar; toast nâng trên footer để không
      che nút Run/Stop. Spec UI QA `collection-runner` tăng lên 55 check (tổng 116/116).
- [x] Tách executor `src/lib/runRequest.ts` khỏi nút **Send** để runner dùng lại đúng
      đường đi đó (không nhân bản logic trong Rust), thêm spec UI QA `collection-runner`.
- [x] Không xuất JUnit/JSON và không CLI runner ở batch này (tách backlog riêng).
- [x] Lịch sử run metadata-only để so sánh: mỗi run kết thúc/stopped được lưu vào
      `runs.jsonl` (tên, method, URL nguyên văn `{{token}}`, status, timing, size, assertion —
      không body, không header, không secret đã resolve), tab **Runs** trong `RunnerScreen` có
      avg/p50/p95 chỉ tính trên step pass, diff 2 run theo request kèm note điều kiện khác nhau,
      xoá từng run và clear cả collection sau confirm; Settings → Runs tắt ghi hoặc đổi số run
      giữ lại mỗi target (mặc định 30). Spec UI QA `collection-runner` lên 76 check (tổng
      suite 137/137), `src/lib/runStats.ts` thêm 7 unit test, `statRows` thêm 1.
- [x] Chạy đồng thời (opt-in + cảnh báo) — batch 4, nhánh `feature/batch4-runner-complete`:
      một lane = một iteration, trong lane vẫn theo thứ tự plan; `activeSendIds` là map per-row
      nên Stop huỷ hết mọi lane đang gửi; `Parallel` chặn ở 6 vì `Semaphore::new(6)` ở
      `src-tauri/src/state.rs:83`; biến vẫn dùng chung nên có cảnh báo "Variables are shared"
      kèm nhắc số lane lớn hơn số iteration; footer hiện `N in flight`; record lưu
      `options.concurrency` thật mà run đã chạy.
- [x] Flag regression "baseline + chậm hơn X% thì đỏ": chọn baseline từ run đã lưu
      (`src/lib/regression.ts`), gate là **chậm hơn >20% VÀ >150 ms** (mỗi ngưỡng sửa được ở
      tab Runs, chỉ giữ trong store chứ không ghi xuống đĩa), step fail không bị xét,
      so theo ô `iteration:requestId`; chip tổng hợp `N slower · M faster of K vs baseline` ở
      report, đỏ từng row qua `data-runner-regression` và cả trong bảng diff.
- [x] Xuất CSV/JSON cho report và cho run đã lưu: `src/lib/runExport.ts` + lệnh
      `write_run_export` tạo thư mục cha; CSV một dòng mỗi step, BOM + quoting RFC 4180,
      URL ghi nguyên văn chưa resolve; JSON là `nixman-run-export` v1 metadata-only (không body,
      không header). Nút xuất nằm ở report (run trên màn hình) và tab Runs (run được tick,
      nếu không tick thì hết lịch sử của collection), đường lưu theo Settings →
      `defaultSavePath`/`saveWithoutPrompt`.
- [x] Sửa lost-update mà spec export phơi ra: mỗi section Settings dựng lại nguyên object
      settings từ render của nó, nên blur ô `defaultSavePath` rồi tick `saveWithoutPrompt` ở
      ngay dưới ghi folder trở lại giá trị rỗng cũ. `saveSettings` giờ nhận patch
      (`Partial<AppSettings_Serialize>`) và store ghép lên settings hiện hành, có test cho hai
      write trong cùng một interaction.
- [x] Bỏ CLI runner hẳn (quyết định 2026-12-13): runner chỉ trong app, export đã có đường
      ra file riêng nên không còn lý do giữ backlog CLI.
### M7 — gRPC (nhánh `feature/m7-grpc`, v2.0)

- [x] Đợt 1 — model + compiler: `protocol: "grpc"` vẫn ở schema v2 nên thư viện cũ mở lên
      không cần migration; `protoFiles[]` nhúng nội dung `.proto` vào collection;
      `nixman-core::grpc::compile_protos` compile từ chuỗi trong RAM bằng `protox` +
      `prost-reflect` (không cần `protoc`, không đọc file ngoài danh sách user đưa),
      kèm trần kích thước/số file/độ sâu import và `ProtoCatalog` cho service picker.
- [x] Đợt 2 — transport + IPC: `nixman-core::grpc::invoke` chạy unary + server streaming
      trên `tonic`, message động qua `BytesCodec` nên không sinh code; status gRPC là
      **kết quả** chứ không phải lỗi lệnh, chỉ connect/deadline/cancel mới thành
      `CoreError`; TLS mặc định bật, bỏ verify là lựa chọn từng request; deadline bắt buộc
      trong 100 ms–10 phút; metadata chỉ nhận ASCII in được, `-bin` chưa hỗ trợ; stream
      chặn ở 1000 message / 32 MB và phát event báo cắt. Lệnh mới `grpc_load_protos` +
      `grpc_invoke` (event qua `Channel<GrpcEvent>`), huỷ dùng lại `cancel_request` vì
      registry cancellations dùng chung; descriptor cache theo scope trong RAM (tối đa 16).
      17 test integration với peer HTTP/2 viết tay (`tests/grpc_transport.rs`) bắt được
      đúng đường dẫn gRPC và lỗi `poll_ready` mà test codec không thấy.
- [x] Đợt 3 — UI: `GrpcPane`, proto manager, service/method picker, message editor,
      metadata + deadline, Invoke/Cancel, danh sách stream + status/trailers, spec UI QA
      `grpc`. Proto manager nhúng `.proto` vào collection và compile ngay khi Save & compile;
      picker nhóm service theo package và disable method client/bidi streaming thay vì ẩn đi;
      ô deadline giữ nguyên chữ số đang gõ và chỉ clamp khi blur; pane hiển thị `grpc-message`
      của status non-OK vì đó là dòng chẩn đoán duy nhất server gửi về. Spec `grpc` (62 check)
      chạy với peer HTTP/2 viết tay ở `scripts/ui-qa/grpc-peer.mjs` nên framing, trailers và
      timing đều nằm trong tầm kiểm soát; bằng chứng ở `docs/10-qa-checklist.md`.

## 5. Critical path & song song hóa

```
M0 ─► M1 ─► M2 ─► M3 ─┐
             │        ├─► M5 ─► M6 ─► v1.0 ─► M5b (WS) ─► M7 (gRPC)
             └─► M4 ──┘
```

- M4 có thể làm song song cuối M3 (chỉ phụ thuộc model + storage).
- UI shell/components có thể làm song song core ở M1–M3 nếu có thêm người.
- M5 phụ thuộc M1 (engine) + M2 (vars/storage); không chờ M3/M4.

## 6. Risk register

| Rủi ro | Xác suất | Ảnh hưởng | Giảm thiểu |
|---|---|---|---|
| Boa thiếu API/perf kém | Trung bình | Cao | Spike ở M2; giới hạn ES2020-ish; interface mỏng để đổi sang rquickjs |
| `pm.*` phình scope | Cao | Trung bình | Danh sách matcher/API đóng băng ở v1; warning cho phần thiếu |
| Postman edge cases | Cao | Trung bình | Corpus fixtures + round-trip tests; warning thay vì đoán |
| Timing phases khó (DNS/TCP/TLS) | Cao | Thấp | Đưa v1.x; v1 chỉ TTFB/total |
| Body lớn gây treo UI/IPC | Trung bình | Cao | Spill-to-disk + preview + load có chủ động |
| WebView khác biệt cross-platform | Trung bình | Trung bình | CSS baseline, QA matrix, tránh API mới |
| Script exfiltration/secret leak | Trung bình | Cao | Banner import, confirm, tắt script, redaction history/log |
| Code signing/SmartScreen | Cao | Trung bình | Unsigned + hướng dẫn; ký sau v1.0 |
| Scope creep (AI/cloud/runner) | Trung bình | Cao | Non-goals ở 00; backlog rõ ràng |
| Mất dữ liệu do crash khi save | Thấp | Cao | Atomic write + `.bak` + test crash giả lập |
| Tauri/plugin API thay đổi | Thấp | Trung bình | Pin version; cập nhật có kế hoạch |
| Transport WS/gRPC phức tạp (streaming, TLS, cancel) | Trung bình | Cao | Milestone riêng sau v1.0; test server local; không làm chung pipeline HTTP |
| Biên dịch `.proto` động sai/lỗi | Trung bình | Trung bình | Dùng `protox` + `prost-reflect`; giới hạn size/import depth; fixture đa dạng |

## 7. Release plan

| Version | Mốc | Nội dung |
|---|---|---|
| `v0.1.0` | Sau M3 | Internal alpha: gửi request, collection, env, history, auth/body |
| `v0.2.0` | Sau M5 | Beta: Postman import/export + scripting/tests đầy đủ |
| `v1.0.0` | Sau M6 + dogfood | Public release, unsigned installers, docs, GraphQL body mode |
| `v1.x` | Sau đó | WebSocket client (M5b), keychain, curl snippet, auto-update, redirect chain, timings chi tiết, i18n VI, file watch, merge import, SSE streaming, collection runner UI |
| `v2.0` | Sau M7 | gRPC unary + server streaming (nhánh `feature/m7-grpc`, chưa release) |
| `v2.x` (dự kiến) | – | gRPC client/bidi streaming + reflection (M7 phần còn lại), mTLS |

Quy ước: semver; CHANGELOG theo Keep a Changelog; tag + release notes trên GitHub.

## 8. Backlog sau v1.0 (đã ưu tiên)

1. ~~CLI runner dùng `nixman-core` (CI/CD)~~ → bỏ hẳn (quyết định 2026-12-13, xem M5e ở trên).
2. ~~Collection runner UI~~ → làm ở batch 3 (M5e), chỉ trong app; export JUnit/JSON vẫn để sau.
3. OS keychain cho secret + auto-persist env từ script (opt-in).
4. OAuth2 authorization code + PKCE.
5. ~~SSE~~ → làm ở batch 3 (M5e); WebSocket (M5b) đã xong ở v1.1; gRPC/proto (M7) tách nhánh riêng cho v2.0 — xem [08-protocols.md](08-protocols.md).
6. DNS/TCP/TLS timing + redirect chain.
7. Auto-update có ký; code signing Windows/macOS.
8. Command palette đầy đủ, saved searches, duplicate request, curl snippet.
9. File watcher + conflict resolution khi sửa ngoài app.
10. Import Bruno/OpenAPI, merge import.

## 9. Definition of Done (mỗi task)

- Core: code + unit/integration tests; không `unwrap` ngoài test; error được map đúng code.
- UI: happy path + loading/empty/error; keyboard được; không regression layout.
- `cargo fmt`, `clippy -D warnings`, `tsc`, ESLint, tests đều xanh.
- Docs cập nhật nếu hành vi/schema đổi; CHANGELOG entry.
- QA tay trên Windows cho flow chính; screenshot/video ngắn cho feature UI mới.
- Không thêm dependency mới mà chưa ghi lý do vào PR description.

## 10. Protocol expansion (đã chốt 2026-11-21)

Chi tiết kỹ thuật ở [08-protocols.md](08-protocols.md). Tóm tắt:

| Hạng mục | Pha | Ước lượng | Acceptance chính |
|---|---|---|---|
| GraphQL body mode | M3 (đã đưa vào v1.0) | +2 ngày | Query + variables gửi đúng JSON; Postman roundtrip |
| WebSocket client (M5b) | v1.1 | 7–10 ngày | Connect/wss, frames text/binary, close code, reconnect, TLS |
| gRPC unary + server stream (M7) | v2.0 | 10–15 ngày | `.proto` import + descriptor, message JSON validate, metadata/deadline, TLS |
| SSE viewer | v1.x | 2–3 ngày | Stream event hiển thị tăng dần trong response pane |

Đã chốt: giữ GraphQL trong v1.0 và làm WebSocket/gRPC ở milestone riêng để không rủi ro
chất lượng HTTP cốt lõi. gRPC dùng local `.proto` trước; reflection ở v2.x.
