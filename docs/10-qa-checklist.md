# QA & Release Checklist — v1.0.0

## v1.1.0 WebSocket and security addendum

- [x] Rust echo text/binary, ping/pong, close/reconnect and terminal-state tests
- [x] TLS self-signed rejection/verification-disabled acceptance
- [x] 10MB message limit and 5,000-frame cap tests
- [x] Collection v1→v2 migration/backup, future-schema rejection and native WS roundtrip
- [x] Postman export skips WS/gRPC with `UNSUPPORTED_PROTOCOL`
- [x] Frontend typecheck, lint, Vitest and production build
- [x] Real WebView2 connect/send/receive/disconnect/reconnect at 1280×720 and 800×600
- [x] Confirm tab close cancels the connection and restored WS tabs start disconnected
- [x] Real pointer drag resizes the WebSocket response pane
- [x] Composer remains fixed at 800×600 while frame/status content scrolls
- [x] Collection/folder New request submenu creates HTTP and WebSocket items
- [x] Keychain canary, reveal, reference-only snapshots and clean native/Postman exports
- [x] OAuth2 PKCE/state/callback, refresh rotation, cancellation and namespace-isolation tests
- [x] Real WebView2 keychain settings and OAuth2 form at 1280×720 and 800×600
- [ ] End-to-end OAuth2 authorization/token exchange against a real HTTPS staging provider
- [ ] Clean-VM install/uninstall and dogfood before tagging

## Response tree addendum (2026-12-12)

Verified with `npm run verify:ui` on a release build driven over WebView2 CDP
(43/43 checks) plus `npm run check` (168 Vitest tests).

- [x] Tree view on a real loopback JSON response: nested expand, collapsed containers
      reduced to `1 keys`, type colours, no layout shift for the hover action
- [x] **Set as variable** from a tree row keeps the name editable, prefills the value and
      writes to `library/globals.json`
- [x] **Set as variable** from a response `Set-Cookie` row reaches the same file
- [x] **JSON filter** drives the tree root and clearing it restores the whole tree
- [x] **Raw** view selectable for a JSON body (previously forced back to Pretty)
- [x] Real `%APPDATA%\dev.nixman.app` unchanged (22 files, hash-equal before/after)
- [ ] Tree behaviour on a large real response (10k+ keys) and wildcard `[*]` filters

## Streaming responses addendum (2026-12-13)

Verified with `node scripts/ui-qa/run.mjs --spec=sse-stream` on a release build driven
over WebView2 CDP (15/15 checks) plus `npm run check` and `cargo test -p nixman-core`.

- [x] SSE frames render while the response is still open (2 rows seen before the body
      ended), and the live list stays shorter than the finished stream
- [x] Exactly one row per dispatched frame: keep-alive comments never appear, a
      multi-line `data:` stays one frame, `id`/`retry` show as metadata
- [x] JSON payload pretty-printed; nothing left marked *in flight* after completion
- [x] Header strip reports the kind and count (`Server-Sent Events 5 frames`,
      `NDJSON 3 lines`)
- [x] **Raw** still shows the untouched byte-exact stream; switching away and back to
      **Events** rebuilds the same list
- [x] NDJSON lists one row per line and keeps a non-JSON line verbatim
- [x] **Cancel** mid-stream keeps the frames already received under the `CANCELLED` card
- [x] Live forwarding capped at 256KB in the engine (`LiveStream`) and again in the store
- [x] Rust integration tests: SSE chunks forwarded, plain JSON never forwarded, spill
      file and preview still byte-exact
- [x] Real `%APPDATA%\dev.nixman.app` unchanged (22 files, hash-equal before/after)
- [ ] A real long-lived stream (>256KB) against a public SSE endpoint, plus macOS/Linux
      smoke on a clean VM

## Collection runner addendum (2026-12-13)

Verified with `node scripts/ui-qa/run.mjs` on a release build driven over WebView2 CDP
(96/96 checks: 35 `collection-runner`, 29 `composite-fields`, 18 `sse-stream`,
14 `response-tree`) plus `npm run check`.

- [x] The plan comes from the saved collection in tree order and counts its requests before
      the run starts (`2 requests · 1 iteration`)
- [x] A collection-level test script runs for every step, so the Tests column agrees with the
      responses (`1/1` for the 200, `0/1` for the 404) and only the failed row is tinted
- [x] The summary separates steps from assertions (`2 steps`, `1 passed`, `1 failed`,
      `1 assertions passed · 1 failed`) and progress reaches `2/2 steps`
- [x] Time and size are measured per step; **View** reopens that response in a
      `<name> · iteration 1` tab without re-sending, and the body is readable there
- [x] *Failures only* keeps exactly the 404 row and restores both when unchecked
- [x] With iterations + delay, **Pause** swaps to **Resume** and no new step starts (row count
      held for 2.5s); **Resume** continues the plan; **Stop** keeps finished steps and the
      dialog offers **Run again**
- [x] Retries badge (`×2`) appears on the retried step and *Stop on failure* halts the plan at
      the first failed step (2 of 6 planned rows)
- [x] The snippet inserted through the script editor reached the collection JSON on disk
- [x] Runner teardown (dialog, tabs, QA collection removed) so the specs sharing one app
      instance still see a clean workspace
- [x] Real `%APPDATA%\dev.nixman.app` unchanged (22 files, hash-equal before/after)
- [ ] A run where a pre-request `pm.environment.set` value is read by the following step —
      the loopback QA server has no such flow yet, only unit-level scope tests
- [ ] macOS/Linux smoke on a clean VM

## Runner screen and sidebar-hosted plan addendum (2026-12-13)

Verified with `node scripts/ui-qa/run.mjs` on a release build driven over WebView2 CDP
(116/116 checks: 55 `collection-runner`, 29 `composite-fields`, 14 `response-tree`,
18 `sse-stream`), `npm run check` (197 frontend tests over 31 files) and `npm run check:rust`
(117 tests, clippy with warnings denied).
The isolated QA identifier is `dev.nixman.qa`; the runner spec now owns the shared sidebar
state, so its teardown restores it.

- [x] *Run collection…* replaces the request workspace and the plan replaces the library tree in
      the sidebar slot (`panel: true`, `tree: false`) — one column, not a dialog
- [x] The panel collapses with the shared sidebar toggle (`280px → 0px`) and expanding it brings
      back the identical plan (`2/2 selected`), so Ctrl+B behaves the same as in the library
- [x] Unticking one of two requests gives `1/2 selected`, footer `1 request · 1 iteration`, and
      the run reports exactly that step (`200`, `1/1` assertions, `1/1 steps passed`)
- [x] *None* gives `0/2 selected` and disables the footer run control; *All* restores `2/2`
- [x] A live summary toast no longer covers the footer: with the toast stack present, the run
      button is still the topmost element at its own centre (`toastUp: true`, no cover hit)
- [x] Pause lets the in-flight step land and starts no new one (`before: 0`, `after: 1`,
      chip `paused`); *Resume* continues the plan; *Stop* keeps finished steps
- [x] A hidden run keeps producing steps and its report survives the return (pill
      `Runner Runner QA 0/6` → 3 steps while hidden → 6 rows after reopening the pill)
- [x] Runner teardown leaves the sidebar expanded, closes the tabs it opened and deletes the QA
      collection, so the three specs that share this app instance stay isolated
- [x] Real `%APPDATA%\dev.nixman.app` unchanged (22 files, sha256 of the walked tree equal
      before and after: `1a2e2486b71038616aa9f4df35e04df6fdf4484c1b97b3f6abba071aea195e83`)
- [x] Stored run history for comparison — covered by the saved-runs addendum below
- [ ] Concurrent runs — deferred in that build, shipped later the same day (batch 4 addendum)
- [ ] A run where a pre-request `pm.environment.set` value is read by the following step —
      the loopback QA server has no such flow yet, only unit-level scope tests
- [ ] macOS/Linux smoke on a clean VM

## Saved runs and run comparison addendum (2026-12-13)

Verified with `node scripts/ui-qa/run.mjs` on the release build driven over WebView2 CDP
(137/137 checks: 76 `collection-runner`, 29 `composite-fields`, 14 `response-tree`,
18 `sse-stream`), `npm run check` (205 frontend tests over 32 files) and `npm run check:rust`
(122 tests, `cargo fmt --all --check` and clippy with warnings denied).
The QA identifier stays `dev.nixman.qa`; one suite run at a time, because the specs share that
data directory and a second concurrent run makes unrelated checks fail.

- [x] The report chip shows `avg … · p50 … · p95 …` and names the excluded failures
      (`1 failed excluded`), so one timeout cannot bend the average
- [x] Every finished or stopped run lands in `runs.jsonl` (5 stored after the run sequence) and a
      record holds only `collectionId/endedAt/environmentId/folderId/id/label/options/outcome/
      plan/startedAt/stats/steps` — no body, no headers, no resolved secret
- [x] The **Runs (5)** segment count equals the number of rendered rows
- [x] A row carries steps `1/2`, assertions `1/2`, avg `4 ms`, Δ avg `—` before any comparison,
      wall-clock `491 ms` Took, and the `this run` marker; its title names the outcome the report
      only hinted at (`Runner QA · stopped · 2 steps`)
- [x] One tick shows no diff; two ticks produce a 6-row comparison whose header puts the earlier
      run first (`09:11:40 AM → 09:11:47 AM`) with `avg … → … (±0 ms)` plus p95
- [x] Every diff row either shows `status → status` with `time → time`, or says
      `only in baseline` / `only in this run` (2 comparable + 4 one-sided here, because the two
      runs had different plans); rows matching neither form: `odd: null`
- [x] The notes line names what actually differed (`retries 0 → 1 · stop on failure false → true`)
      and candidate rows show Δ avg (`±0 ms`, `—`, `−2 ms`, `−1 ms`, `+10 ms`)
- [x] Un-ticking removes the table; **Delete** drops one row *and* one line in `runs.jsonl`
      (5 → 4 on both sides)
- [x] **Clear runs** confirms with `Clear saved runs?`, empties the table and the file (0 left),
      then disables itself; switching back to Report restores the 2 step rows
- [ ] Settings → Runs off-switch and the per-target retention cap have Rust storage tests but no
      UI QA yet
- [ ] Concurrent runs — verified in the batch 4 addendum below, not in this run
- [ ] A run where a pre-request `pm.environment.set` value is read by the following step —
      the loopback QA server has no such flow yet, only unit-level scope tests
- [ ] macOS/Linux smoke on a clean VM

## Batch 4 runner completion addendum (2026-12-13)

Verified with `node scripts/ui-qa/run.mjs` on the release build driven over WebView2 CDP
(180/180 checks: 119 `collection-runner`, 29 `composite-fields`, 14 `response-tree`,
18 `sse-stream`), `npm run check` (247 frontend tests over 35 files), `npm run check:rust`
(122 tests, `cargo fmt --all --check` and clippy with warnings denied) and `npm run check:bindings`.
Logs: `logs/uiqa-20261213-201720.log`, `logs/check-20261213-201625.log`,
`logs/checkrust-20261213-202431.log`. The QA identifier stays `dev.nixman.qa`; one suite run at a
time, because the specs share that data directory.

### Chạy đồng thời

- [x] `Parallel` bị chặn ở 6 ngay trên ô nhập (`the lane count stops at the transport permit
      limit`, `capped: "6"`) vì `Semaphore::new(6)` ở `src-tauri/src/state.rs:83` giữ permit suốt
      một lượt gửi
- [x] Một lane không bao giờ có hai request đồng thời: probe phía loopback server báo
      `peak: 1` cho run `Parallel = 1`, và record lưu `options.concurrency: 1`
- [x] Ba lane thực sự chạm server cùng lúc: `peak: 3`, mỗi step chậm vẫn chờ đúng latency của nó
      (`[353, 364, 358]` ms cho `?ms=350`), wall time 497 ms < 1096 ms tổng step (`< 0.75×`)
- [x] Cảnh báo xuất hiện đúng lúc và nói đủ điều người dùng phải biết: `3 iterations run at once,
      in request order inside each one. Variables are shared, so a script in one iteration can
      change what another sends — keep chained flows at 1. Timings widen under parallelism.`,
      và khi số lane lớn hơn số iteration thì thêm `Only 3 iterations planned, so fewer lanes start.`
- [x] `Stop` trả lời mọi lane chứ không chỉ lane đầu: `stopLatencyMs: 246` trong khi mỗi lane đang
      giữ request 900 ms; run stopped lưu `concurrency: 2`, `iterations: 6` và đúng số step đã
      thực sự rơi xuống (`steps: 2`, `phase: stopped at 2 steps`)

### Regression so với baseline

- [x] Chọn baseline từ danh sách run đã lưu, note nói rõ luật: `Baseline: Runner QA · 08:23:10 PM
      — a step is red only when both gates are exceeded.`
- [x] Step vượt **cả hai** ngưỡng (>20% và >150 ms) thì đỏ: ba step `/slow` bị kéo từ ~350 ms lên
      ~910 ms đều `regressed` (`909 ms +556 ms`), sáu step nhanh vẫn `same`/trống
- [x] Chip tổng hợp đếm đúng số step đã xét: `3 slower · 0 faster of 6 vs baseline`
- [x] So khớp theo ô plan `iteration:requestId` chứ không theo URL, vì redirect biến
      `/slow?ms=350` thành `/ok` trong tiêu đề row; record trên đĩa vẫn giữ URL nguyên văn
- [x] Cùng verdict lặp lại trong bảng diff 2 run (`parallel 3 → 1`,
      `flagged: [same, same, same, regressed, regressed, regressed]`)

### Xuất kết quả run

- [x] Report xuất CSV cho run đang hiển thị: file `Runner QA-run-20261213-202315162.csv` có
      10 dòng (header + 9 step), mở đầu bằng BOM (`charCodeAt(0) === 65279`), toast
      `Exported 1 run · 1149 bytes`
- [x] Cột `url` là URL collection đang giữ (`http://127.0.0.1:…/slow?ms=350`) trong khi `status`
      là `200` — vừa chứng minh xuất raw URL, vừa chứng minh app có theo redirect
- [x] JSON là tài liệu `nixman-run-export` v1, metadata-only: keys của một step là
      `attempts, error, failed, iteration, method, name, passed, requestId, sizeBytes, status,
      timeMs, url` — không body, không header, không secret
- [x] Tab Runs không tick run nào thì xuất cả lịch sử: `Runner QA-run-20261213-202323266.csv`
      19 dòng (header + 2 run × 9 step)
- [x] Đường lưu đi theo Settings → Save (`defaultSavePath` + `saveWithoutPrompt`), spec tự bật
      rồi tắt lại và trả nguyên trạng cho các spec dùng chung instance

### Sửa phát hiện từ chính spec này

- [x] `saveSettings` từng nhận nguyên object settings do section dựng lại từ render của nó, nên
      blur ô folder rồi tick checkbox ngay dưới đã ghi đè folder về rỗng. API giờ là patch
      (`Partial<AppSettings_Serialize>`); `the folder survives the write that follows it` và
      `src/stores/library.test.ts` giữ cho hai write trong cùng interaction không xoá nhau
- [x] Tên file export từng mang dấu thời gian hai lần (`…-run-<stamp>-<stamp>.csv`) vì cả
      `runExportFileName` lẫn `resolveSavePath` cùng đóng dấu; chỉ `resolveSavePath` stamp nữa
- [x] Ba chuỗi `.replace(/\s+/g, " ")` trong spec nằm trong template literal nên sang trang thành
      `/s+/g`, tức **ăn mất chữ "s"** của văn bản đo được — thủ phạm của 3 check "text mismatch"
      ở lượt chạy 169/179 trước, không phải lỗi app (screenshot xác nhận UI hiển thị đủ chữ)
- [x] Real `%APPDATA%\dev.nixman.app` unchanged (23 files) sau cả lượt chạy

## M7 gRPC pane addendum (2026-12-26)

Verified on the branch `feature/m7-grpc` with `node scripts/ui-qa/run.mjs --spec=grpc` — 62/62
checks in `logs/uiqa-20261226-082845.log`, release build driven over WebView2 CDP (port 9344),
identifier `dev.nixman.qa`, one suite at a time because the specs share that data directory.
The peer is `scripts/ui-qa/grpc-peer.mjs`: a dependency-free cleartext HTTP/2 server that frames
the messages, the trailing `grpc-status` and the stream timing itself, so nothing in these
checks depends on a third-party gRPC implementation. Also green: `npm run check` (289 tests over
37 files, then the vite build) in `logs/check-20261226-083510.log`, and `npm run check:rust`
(144 tests over 11 suites, `cargo fmt --all --check` plus clippy with warnings denied) in
`logs/checkrust-20261226-075036.log`.

### Proto manager

- [x] Một request gRPC chưa có proto thì tự nói rõ: tab Protos hiện `No protos yet`, và Invoke
      bị disable kèm lý do đọc được (`title: "Compile at least one .proto file in the Protos tab"`)
- [x] `Add empty proto` seed một schema mẫu (`service Greeter { rpc SayHello … }`), tự chọn file
      mới và ô tên nhận `service-1.proto`; sau lượt lưu thì collection trên đĩa có `protoFiles[0]`
      (`protoFiles: 1`)
- [x] Đổi tên và gõ schema không tự động ghi: `an edited proto stays unsaved until it is compiled`
      PASS, chỉ sau **Save & compile** dòng file mới hiện summary theo descriptor
- [x] Proto là tài sản của collection chứ không của request: file request đã lưu không chứa
      `protoFileIds` cũng không chứa `"streaming"` (`{"streaming":false,"protoFileIds":false}`)

### Service / method picker

- [x] Service nhóm theo package trong menu (`groups: "qa"`), mỗi dòng ghi tên service kèm số method
      (`GrpcMethodBar.tsx:178`); chọn xong thì trigger hiển thị đúng service đã chọn (`Echo`)
- [x] Danh sách method mang theo kind lấy từ descriptor:
      `["Unary Unary","Stream Server streaming","Fail Unary","Push Client streaming"]`
- [x] Kind chưa hỗ trợ thì hiển thị nhưng không chọn được: `Push Client streaming=true` (disabled)
- [x] Chọn method xong thì wire path hiện ra (`title="Request path /qa.Echo/Unary"`), và Invoke
      đổi title thành `Invoke (Ctrl+Enter)`
- [x] Toolbar và response pane mỗi nơi đúng một nút Invoke (`controls: 2`), cùng state nhưng khác
      title: `Invoke (Ctrl+Enter)` cho toolbar, `Invoke the selected method` cho pane

### Deadline và metadata

- [x] Gõ `50` giữ nguyên `50` trong lúc gõ (`kept: "50"`), Tab khỏi ô mới snap lên ngưỡng tối thiểu
      (`snapped: "100"`) — ô không còn viết lại chữ số đang nhập
- [x] Deadline và metadata đi qua socket thật chứ không chỉ nằm trong state: check assert trực tiếp
      trên call unary (`grpc-timeout: "30000000u"`, `x-nixman-qa: hello-meta`), và bản ghi của peer
      cho thấy cả **năm** call (`/qa.Echo/Unary`, `/qa.Echo/Stream` ×3, `/qa.Echo/Fail`) đều mang
      đúng cặp header đó

### Unary, stream, cancel

- [x] Unary: pill `0 OK`, header `0 OK 1 msg · 19 B · 17 ms Invoke`, một row `#0 19 B { "text": "hello
      qa-client", "seq": 1 }`; headers tách trailers (`x-qa-header unary-hello` vs
      `grpc-status 0 ~ x-qa-trailer unary-end`); click row mở pretty JSON
- [x] Server streaming: message render khi stream còn mở (`rowsWhileOpen: 2`), nhận đủ 6 message
      đúng thứ tự `tick 1…6` rồi pill mới settle
- [x] Cancel giữa stream: pane báo `CANCELLED: request cancelled`, giữ 2 row đã nhận, Trailers 0,
      và peer xác nhận call 40 message đang thực sự chạy rồi dừng hẳn
      (`count: 40, sent: 2, aborted: true`)
- [x] Clear giữa stream: pane về `idle` và **không** tự nạp lại sau 2,5 s (`rows: 0`), server cũng
      dừng (`sent: 2, aborted: true`) — Clear không chỉ ẩn đi mà hủy thật

### Status là kết quả, không phải lỗi transport

- [x] `/qa.Echo/Fail` trả lời trước rồi fail sau: pill `5 NOT_FOUND`, `widget missing` hiển thị
      cạnh pill, message gửi trước lỗi vẫn còn (`rows: 1`), Trailers 1
- [x] Host không nghe máy thì mới thành lỗi: pill `error` kèm
      `NETWORK: network error: transport error: tcp connect error … (os error 10061)`
- [x] Sau clear + cancel + error, pane vẫn chạy được call mới (`calls: 6`, pill `0 OK`)

### Sửa phát hiện từ chính spec này

- [x] `crates/nixman-core/src/grpc/client.rs` dừng đọc ngay sau khi decode xong reply unary, nên
      status chỉ nằm trong trailer block bị bỏ: server trả lời rồi set `grpc-status: 5` vẫn
      hiển thị `0 OK` với Trailers 0. Giờ client đi hết stream; test hồi quy
      `unary_status_after_the_reply_overrides_the_ok_default` (`tests/grpc_transport.rs`) fail
      `left: 0, right: 5` trước khi sửa và PASS sau khi sửa
- [x] `grpc-message` của status non-OK từng **không được render ở đâu cả** (`result.statusMessage`
      là dữ liệu chết). Đó là dòng chẩn đoán duy nhất server gửi về nên giờ nó hiện cạnh pill; check
      bám vào phần tử đó thay vì đọc cả pane
- [x] `clear()` từng giữ nguyên generation nên call đang chạy vẫn đổ event vào pane vừa xóa, mà
      `sendId` đã mất nên Cancel thành no-op: stream tiếp tục chạy và giữ một trong sáu permit
      dùng chung với HTTP. Clear giờ hủy call đang chạy và sang generation mới; `invoke()` cũng hủy
      call nó thay thế (Ctrl+Enter giữa stream không còn bỏ rơi request cũ)
- [x] `ensureProtos()` trả catalog cũ hoặc trống khi một lượt compile đang chạy, nên Invoke giữa chừng
      báo nhầm "The protos did not compile". Store giờ giữ promise của lượt compile và chờ nó
- [x] Shell nhớ descriptor tối đa 16 scope và xóa sạch khi scope thứ 17 compile, còn memo phía UI
      thì không — kết quả là `no protos are loaded for '<id>'` vĩnh viễn vì UI cứ tưởng đã compile.
      Memo nay forget đúng các scope shell đã bỏ (`GRPC_MAX_CACHED_SCOPES`)
- [x] Hai effect trong `GrpcProtosPanel.tsx` (sửa id đang chọn + reset buffer) và effect reset
      message đang chọn trong `GrpcPane.tsx` chuyển thành state suy ra từ danh sách đang có — cùng
      bài học với lỗi ghi đè settings ở batch 4: trạng thái phái sinh thì không cần hiệu ứng để
      "sửa lại"
- [x] Hai lượt chạy QA chồng nhau (port 9344 + cùng data dir) cho kết quả giả; mỗi lần chỉ chạy
      một spec, và Rust đổi thì phải build lại vì `--no-build` dùng exe đang có trên đĩa
- [x] Real `%APPDATA%\dev.nixman.app` unchanged (23 files) sau cả lượt chạy

Use this checklist on a clean Windows VM (primary) and smoke-test macOS/Linux
before publishing. Mark each item with date, OS and result.

## 1. Automated gates

- [ ] `npm ci`
- [ ] `npm run check` (typecheck, lint, full Vitest suite, production build)
- [ ] `cargo fmt --all --check`
- [ ] `cargo clippy --workspace --all-targets -- -D warnings`
- [ ] `cargo test --workspace`
- [ ] `cargo deny check`
- [ ] `npm run gen:bindings` produces no diff
- [ ] CI green on Windows + Linux; release workflow builds bundles

## 2. Clean install (Windows)

- [ ] Install NSIS package on clean VM; WebView2 bootstrapper path works
- [ ] Unsigned SmartScreen instructions reachable from README/user guide
- [ ] App opens to interactive UI; no crash on second launch
- [ ] Uninstall removes app binaries but leaves user library intact

## 3. Core flows

- [ ] Create collection/folder/request; rename; delete with confirm
- [ ] Send GET/POST; query/header variables resolve; unresolved token warning
- [ ] Auth Basic/Bearer/API key; inheritance and manual header override warning
- [ ] Body raw/urlencoded/form-data/binary/GraphQL round-trip
- [ ] Cookies persist across restart; cookie manager delete
- [ ] History records, filters, reopens, redacts secrets; clear works
- [ ] Save response text/binary byte-exact; Send and Download
- [ ] Proxy/manual, redirects, TLS warning, per-request timeout

## 4. Collections, variables and scripts

- [ ] Environment/globals/collection/folder variables priority and token colors
- [ ] Scripts: pre/tests at 3 levels, console, test summary, script error keeps response
- [ ] `pm.sendRequest` works; disabled setting produces a test failure without losing response
- [ ] Runaway script stops within 5.5s
- [ ] Script-changed environment shows warning dot; Save persists, restart keeps values
- [ ] Import collection with scripts shows `SCRIPTS_PRESENT`; scripts do not auto-run

## 5. M6 polish

- [ ] `Ctrl+K` searches requests/history; arrows/Enter open; Escape closes
- [ ] `Ctrl+W`, `Ctrl+Tab`, `Ctrl+1…9`, `Ctrl+L`, `Ctrl+E`, `Ctrl+,`, `Ctrl+B`
- [ ] Modal focus trap, Tab cycle, Escape closes only topmost, focus returns
- [ ] Tree arrows expand/collapse, Enter opens, type-ahead, F2 rename, Delete confirm
- [ ] Splitter drag and keyboard resize persist across restart; collapse response
- [ ] 800×600 and 1280×720 layouts usable; no clipped critical controls
- [ ] Lazy-loaded settings/search/workspace load without blank screen
- [ ] Theme dark/light/system; reduced-motion preference respected

## 6. Import/export and data safety

- [ ] Import v2.1/v2.0 collection, environment; report counts/warnings
- [ ] Round-trip supported subset; 500 requests import ≤ 2s
- [ ] Export secret confirmation; exported JSON valid and deterministic
- [ ] Invalid JSON/v1/globals/oversized files show clear errors
- [ ] Change library location copies data and survives restart
- [ ] Read-only library shows save error banner; no draft loss

## 7. Performance measurements

| Metric | Target | Measured | Notes |
|---|---|---|---|
| Cold start to interactive (Windows SSD, median of 10) | ≤ 1.5s | TBD | Measure with release build |
| Initial JS bundle gzip | ≤ 700KB | 146.67KB (+8.58KB CSS) | Main `index-*.js`, empty workspace, v1.1.0 |
| Core overhead per request | ≤ 10ms p95 | TBD | Criterion/httpmock |
| Simple script (5 assertions) | ≤ 50ms | 49ms dev | Release bench M6/M7 |
| Import 500 requests | ≤ 2s | ~0.1s | M4 fixture |
| Search 10,000 history entries | ≤ 100ms | TBD | Palette fetches 1,000 recent |
| Windows installer size | ≤ 15MB | NSIS 8.23 MiB; MSI 11.60 MiB | `target/release/bundle`, v1.0.0 |
| RAM with 10MB response | ≤ 250MB | TBD | Task Manager |
| P0/P1 bugs | 0 | TBD | After dogfood |

## 8. Release

- [x] Version `1.0.0` in `package.json`, `Cargo.toml`, `tauri.conf.json`
- [x] CHANGELOG and release notes updated
- [x] Release build (CSP active): line numbers render left of code, variable colors
      and dark editor surfaces are visible, and the tab right-click menu opens
      (verified 2026-11-21 with isolated `dev.nixman.qa1` binary)
- [x] Artifacts built locally: NSIS/MSI; release workflow configured for DMG/AppImage/DEB
- [ ] `production` branch updated and tag pushed from it; GitHub Release contains
      installers and `SHA256SUMS.txt`
- [x] `SHA256SUMS.txt` generated next to local artifacts
- [ ] Tag `v1.0.0` after dogfood sign-off
- [ ] Release marked unsigned with install instructions

## 9. E2E evidence (2026-11-21, isolated identifier)

- Ctrl+K palette: input focused, request search opened `Get users`, history result
  search opened a history tab.
- Ctrl+L focused URL; Ctrl+N created a tab and focused URL; Ctrl+W confirmed and
  closed it; Ctrl+1/2/Ctrl+Tab/Ctrl+Shift+Tab switched active tab indices.
- Ctrl+B hid/showed sidebar; Ctrl+E opened the environment menu; Ctrl+, opened
  Settings with focus trapped and restored to the splitter on Escape.
- Tree: ArrowLeft/Right collapsed/expanded, ArrowDown moved focus, type-ahead
  jumped to `Get users`, F2 opened Rename and restored focus on cancel, Delete
  opened the confirm dialog.
- Splitter drag changed response height from 253.8px to 366.6px; persisted
  `responseRatio: 0.65`; two tabs and splitter restored after restart/reload.
- Search, response and 800×600/1280×720 window screenshots captured.

## 10. M6b feature evidence (2026-11-21, isolated identifier)

- OpenAPI 3 import created `Pet Store` with 3 requests/1 folder; `baseUrl` and
  path variables were generated.
- Right inspector edited `baseUrl` inline; cURL updated to
  `http://127.0.0.1:8787/pets?limit=10`; copy button present.
- Response viewer showed line numbers, JSON filter `data.items[0].name` returned
  `"one"`, Fold all produced a fold placeholder, find panel opened.
- Long URL auto-wrapped to 48px at 1280 (no horizontal scroller); cURL paste
  populated POST URL/body; request body had line numbers and find.
- Script completion listed `pm.*`, `pm.response.*`, `console.*`, `pm.sendRequest`.
- Folder/request Duplicate produced `pets copy` / `List pets copy`.
- Save without prompt wrote `pets-YYYYMMDD-HHmmssSSS.json` into the configured folder.
- Clicking after a trailing `{{token}}` no longer opened the variable dialog.
- OpenAPI integration tests: 4 passed; frontend unit tests: 56 passed.
- Bundle after editor upgrade: initial JS 137.64KB gzip; workspace/editor shared
  chunk 164.30KB gzip (loaded only when a request/script editor opens).

## 11. M6c UI regression evidence (2026-11-21)

- 800×600, sidebar + inspector open: collapse button inside viewport; panel width
  300px → 36px after click.
- Inspector listed only `baseUrl` for the imported request (petId not used).
- `.cm-gutters` backgrounds dark (`rgb(22,26,32)`); autocomplete/variable tooltip dark
  (`rgb(29,35,43)`) instead of white.
- Search labels and 12px checkboxes have 0px vertical center delta.
- Body/Scripts fixed headers: gap 0 to content container; editor scrollers moved (body
  1423/1664px, scripts 1433/1624px) while window scroll stayed 0; snippets menu inserts
  status test.
- Frontend tests: 60; OpenAPI/Rust suites unchanged.

## 12. UI and Application data evidence (2026-11-28, isolated `dev.nixman.qa2`)

- Add row focused `Param key 1`, `Header key 1` and `URL encoded key 1`; no duplicate
  trailing blank rows were created.
- Body caret measured 1×13px inside a 192.66px editor after CodeMirror custom selection
  drawing was enabled; Search focus measured 1px border, 6px radius and no outline.
- Method, auth type, form-data type and snippet dropdowns opened by keyboard and preserved
  selected values; snippet insertion switched to the correct script phase.
- Request tabs showed `+7` at 1280×720 and `+3` at 800×600 with no horizontal tab scroll;
  Windows titlebar minimize/maximize/close controls were visible.
- Application data migration copied settings/UI state/history/cookies, wrote a pending
  pointer, restarted, promoted the pointer and preserved source data. A second migration
  preserved all 5 open tabs; the external library stayed in its original folder.
- Frontend: 69 tests passed; Rust workspace: 74 tests passed; Clippy passed with warnings
  denied; production frontend and isolated release binary built successfully.

## 13. Drag, editor and folder-opener evidence (2026-11-28, isolated `dev.nixman.qa3`)

- Windows titlebar rendered the brand icon and deep drag region; native mousedown was
  prevented by Tauri's drag handler and `start_dragging` was permitted.
- Native mouse drag changed request-tab order; tree drop moved `request-a` into
  `Folder B`, and a before-drop moved `request-b` ahead of `Folder A` in persisted data.
- Body caret measured `rgb(230,233,238)` at 1px; editor scrollbar was `thin`.
- Response viewer had `contenteditable=false`, selected/copied response text, and rejected
  an attempted edit without changing the body.
- Search/filter focus measured 1px rounded border with no stacked outline; dropdown
  content measured 1px light border.
- Safe folder opener accepted the normalized Application data path and rejected an
  unrelated `C:\\Windows` path; Settings Open produced no “Not allowed” toast.
- Frontend: 91 tests passed; Rust workspace: 74 tests passed; Clippy passed with warnings
  denied; production frontend and isolated release binary built successfully.

## 14. Drag reliability and input responsiveness evidence (2026-11-28, isolated `dev.nixman.qa4`)

- Request tabs had no grip icon or drag tooltip; native pointer drag changed tab order.
- Tree native drag moved `request-a` into `Folder B`; a native before-drop on `Folder A`
  emitted `drop` and persisted `request-b` ahead of the folder.
- Long URL rendered one `.cm-line`, 30px editor height, `white-space: pre`, with internal
  horizontal scroll; a 360+ character insert produced no long tasks.
- URL, Params and Headers selected `{{...}}` tokens by mouse without opening the variable
  dialog; URL token was verified after scrolling the single-line editor to its start.
- Frontend: 91 tests passed; production frontend and isolated release binary built.

## 15. Pointer tree and selection background evidence (2026-11-28, isolated `dev.nixman.qa5`)

- Native mouse pointer drag moved `request-a` into `Folder B` and moved `request-b`
  before `Folder A`; persisted snapshot matched both operations.
- URL/Params/Headers selection remained functional; native selection background measured
  `color(srgb ... / 0.16)` and no variable dialog opened while dragging.
- CodeMirror custom selection opacity reduced from 30% to 18%; native selection from
  transparent to 16% accent.
- Frontend: 91 tests passed; typecheck/lint/build and isolated release binary passed.

## 16. Compact editor caret evidence (2026-11-28, isolated `dev.nixman.qa6`)

- Params, Headers and URL-encoded Body editors measured `.cm-line` height 18px inside
  a 28px content row with 5px top/bottom padding; selection background remained the
  light 16% accent.
- Frontend: 91 tests passed; production frontend and isolated release binary built.

## 17. Selection zones and sidebar toggle evidence (2026-11-28, isolated `dev.nixman.qa7`)

- App body/sidebar labels/request tabs computed `user-select: none`; mouse drag on UI
  labels produced no text selection.
- Compact inputs computed `user-select: text` and selected populated text successfully.
- Expanded state placed Hide sidebar inside the Sidebar header; collapsed state showed
  Show sidebar in a 32px rail, with Sidebar width 0 and no titlebar toggle.
- Frontend: 91 tests passed; typecheck/lint/build and isolated release binary passed.
