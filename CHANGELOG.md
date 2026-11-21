# Changelog

All notable changes to Nixman are documented here. Format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), versioning follows
[Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.0.0] — 2026-11-21

### Added

- Local-first HTTP client with method/URL bar, query params, headers, body modes
  (raw, urlencoded, multipart, binary, GraphQL), per-request network settings.
- Collections, folders, environments, globals, folder/collection variables,
  token-aware editors, autocomplete and quick variable editing.
- Auth inheritance at collection → folder → request with Basic, Bearer and API key.
- Cookie jar with persistence and response cookie viewer.
- History with redaction, filtering, reopen and retention controls.
- Postman v2.1/v2.0 collection import/export and environment import, with
  compatibility reports and round-trip tests.
- Boa-based script sandbox with collection/folder/request pre-request and test
  scripts, `pm.*` variable scopes, `pm.test`/`pm.expect`, console capture and
  bounded `pm.sendRequest`.
- Tests/Console response panels with per-source grouping and script error badges.
- Global search palette (`Ctrl+K`) across requests and history.
- Keyboard-first navigation: shortcuts for tabs, send/save, URL focus,
  environments, settings and sidebar; collections tree supports arrow keys,
  type-ahead, F2 rename and Delete.
- Resizable request/response splitter with persisted layout and keyboard resizing.
- Lazy-loaded request workspace, search palette, settings and secondary modals.
- Release packaging: NSIS/MSI, DMG and AppImage/DEB/RPM metadata, checksum script
  and cross-platform release workflow.

### Changed

- Nixman version is now `1.0.0`.
- The empty-workspace bundle no longer loads the editor bundle up front.
- Modal dialogs trap keyboard focus, restore focus on close and close only the
  topmost dialog on Escape.

### Known limitations

- Installers are unsigned; Windows SmartScreen and macOS Gatekeeper warnings are
  expected. Code signing/notarization is planned after v1.0.
- `pm.request.body` mutation, `pm.cookies`, async `pm.sendRequest` and automatic
  persistence of environment variables changed by scripts are not supported.
- Script timeout uses a loop-instruction budget plus remaining-time checks rather
  than a hard wall-clock interrupt.
- Response-body search highlighting and tree virtualization for very large
  collections are deferred to v1.x.
- WebSocket, gRPC and SSE clients are planned for separate milestones.
