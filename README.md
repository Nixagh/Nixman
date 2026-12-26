# Nixman

A fast, local-first HTTP, WebSocket and gRPC client built with Rust and Tauri. No accounts, no
cloud, no AI, no telemetry — collections live as JSON files you can read, diff, and commit.

> Status: v2.0.0 — HTTP, WebSocket and gRPC clients (unary + server streaming, `.proto`
> embedded in the collection), streaming SSE/NDJSON responses, collections/environments,
> OS keychain,
> OAuth2 PKCE, auth/body/cookies/history, Postman + OpenAPI/Swagger import, Boa
> scripting/tests, collection runner with parallel lanes, saved run history, baseline
> regression and CSV/JSON export, global search, JSON viewer with tree/filter and response-to-variable
> capture, keyboard-first tree navigation and release packaging are implemented.
> UI behaviour is checked on a real build with `npm run verify:ui`. Dogfood/QA sign-off is
> the final step before tagging. See
> [docs/README.md](docs/README.md) for the plan and
> [docs/09-user-guide.md](docs/09-user-guide.md) for usage.
>
> Installers are **unsigned**; see the user guide for SmartScreen/Gatekeeper steps.

## Requirements

- Rust stable (MSVC toolchain) — see `rust-toolchain.toml`
- Visual Studio 2022 Build Tools with the **Desktop development with C++** workload
- Node.js >= 22.12 and npm
- WebView2 runtime (preinstalled on Windows 10/11)

## Quick start

```bash
npm install
npm run tauri dev
```

Frontend-only preview (no IPC, useful for UI work):

```bash
npm run dev
```

## Scripts

| Command | Purpose |
|---|---|
| `npm run tauri dev` | Run the desktop app with HMR |
| `npm run dev` | Run the Vite frontend in a browser |
| `npm run build` | Typecheck + production frontend build |
| `npm run typecheck` | TypeScript only |
| `npm run lint` / `npm test` | ESLint / Vitest |
| `npm run check` / `npm run check:rust` | Full frontend / Rust check suite |
| `npm run verify` | Frontend + Rust + cargo-deny + bindings verification |
| `npm run verify:ui` | Build an isolated app instance, drive its UI over WebView2 CDP, and prove the real library stayed untouched |
| `npm run check:bindings` | Regenerate and verify typed IPC bindings |
| `npm run release:build` | Build installers, checksum and collect into `release/v<version>/` |
| `npm run version:bump -- 1.1.1` | Update version in package/Cargo/Tauri files |
| `npm run gen:bindings` | Regenerate typed IPC bindings from Rust |
| `npm run icon` | Regenerate app icons from `assets/app-icon.png` |
| `npm run checksums` | Write SHA-256 checksums for built installer artifacts |

## Build installers

```bash
npm run tauri build
npm run checksums
```

Artifacts are written under `target/release/bundle/` (NSIS/MSI on Windows,
DMG/APP on macOS, AppImage/DEB/RPM on Linux). The build is unsigned; code
signing/notarization is planned for a later release. Release notes and QA checklist live in
[docs/releases/v2.0.0.md](docs/releases/v2.0.0.md) and
[docs/10-qa-checklist.md](docs/10-qa-checklist.md).

## Branching and releases

- `master` — development branch.
- `production` — release-ready source. Push to this branch does not build bundles;
  installers are built by the tagged Release run or a manual Release workflow run.
- Publishing: merge `master` into `production`, push it, then create and push an
  annotated tag `vX.Y.Z` from `production`. The tagged run builds Windows, macOS
  and Linux installers and creates a GitHub Release with the artifacts and
  `SHA256SUMS.txt`; rerunning the same tag overwrites existing release assets.
- CI runs on development pushes and pull requests, but skips `production` and tags
  so validation/build jobs are not duplicated. Both CI and Release call
  `.github/workflows/quality.yml`.
- Third-party Actions are pinned to commit SHAs.
- Before bundling, release tags must match every package/Cargo/Tauri version, have
  `docs/releases/vX.Y.Z.md`, and be contained in `origin/production`.
- The publish job uses the `production` GitHub Environment so required reviewers
  can approve publication.
- Release bundles cover Windows x64, Intel and Apple Silicon macOS, and Linux x64;
  the workflow smoke-tests the Windows NSIS install/uninstall flow and validates
  macOS DMG and Linux package contents before upload.

Required GitHub settings before the next release:

- Enable the `PROD` ruleset for `production`, require a pull request and the
  `Quality / ...` status checks, and block deletion/force pushes.
- Restrict creation of `v*` tags to release maintainers.
- Create the `production` Environment with required reviewers.

Installers are never committed to git; `release/` and `target/` stay ignored.

Rust checks:

```bash
cargo fmt --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
```

## Layout

```
crates/nixman-core/   Domain, HTTP, variables, scripts, storage, Postman compat
src-tauri/            Tauri shell, IPC commands, capabilities, plugins
src/                  React + TypeScript UI
docs/                 Product plan, architecture, specs, roadmap
```

## Principles

1. Local-first: works offline, data is file-based JSON.
2. Rust owns HTTP, files, cookies and the JS sandbox; the webview only renders.
3. No AI, no account, no telemetry.
