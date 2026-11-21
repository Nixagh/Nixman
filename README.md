# Nixman

A fast, local-first HTTP client built with Rust and Tauri. No accounts, no cloud, no AI,
no telemetry — collections live as JSON files you can read, diff, and commit.

> Status: M5 complete — HTTP client, collections/environments, auth/body/cookies/history,
> Postman v2.1 import/export, and a Boa-based scripting sandbox with `pm.*`, tests and
> console are implemented end-to-end. See [docs/README.md](docs/README.md) for the plan.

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
| `npm run gen:bindings` | Regenerate typed IPC bindings from Rust |
| `npm run icon` | Regenerate app icons from `assets/app-icon.png` |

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
