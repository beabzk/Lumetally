# AGENTS.md

Lumetally is a Windows-only, local-first network monitor: an elevated Rust ETW collector (`lumetally-collector.exe`) streams snapshots over a per-user named pipe to an unelevated Tauri 2 + React host (`lumetally`), which stores history in SQLite. Run all commands from the repo root in PowerShell.

## Commands

- Use **pnpm only** (`packageManager: pnpm@12.23.0`, Node >=22.12, `pnpm-lock.yaml` committed). Never npm or yarn.
- Before compiling/testing anything in `src-tauri` on a fresh clone, run both prerequisites (CI does `node scripts/prepare-geodata.mjs` and `node scripts/prepare-collector.mjs --debug`):
  - `pnpm data:prepare` — downloads the checksum-verified, gitignored `data/server-country.mmdb`, which `src-tauri/src/enrichment.rs` embeds with `include_bytes!`.
  - `pnpm collector:build` — stages `src-tauri/binaries/lumetally-collector-<target>.exe`; `tauri_build::build()` errors if the `externalBin` sidecar is missing.
- `pnpm desktop` = full Tauri dev app (runs both prerequisites plus Vite on :1420). `pnpm dev` = web-only UI preview on :1420 (no IPC; reports collector offline and invents no traffic).
- Checks mirroring CI:
  - Frontend: `pnpm version:check && pnpm lint && pnpm format:check && pnpm test && pnpm build`, then `pnpm test:ui` (Playwright in Edge; rebuilds the frontend and serves preview on :1421; CI runs `pnpm exec playwright test --workers=1`).
  - Rust: `cargo fmt --all -- --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace`.
- Focused tests:
  - JS unit (Vitest, `src/**/*.test.ts`): `pnpm exec vitest run src/lib/usage.test.ts` (add `-t "name"` to filter).
  - Browser: `pnpm exec playwright test tests/ui/dashboard.spec.ts -g "pattern"`.
  - Rust core integration tests live in `crates/core/tests/`: `cargo test -p lumetally-core --test accounting`. Host unit tests live in `src-tauri/src/*.rs`: `cargo test -p lumetally` (needs the prerequisites above).
- Cargo workspace members are `crates/core`, `crates/collector`, `src-tauri`, but `default-members` excludes `src-tauri` — bare `cargo build`/`cargo test` at the root skips the desktop host. Use `--workspace` or `-p lumetally`. `pnpm test:rust` only runs `cargo test -p lumetally-core`.
- Formatting/linting: oxfmt via `pnpm format` (write) / `pnpm format:check` (verify) covers TS/TSX/JSON/CSS/MD and ignores `Cargo.toml` and `pnpm-lock.yaml`; `cargo fmt` handles Rust. `pnpm lint` is `oxlint --deny-warnings`.

## Layout and wiring

- `crates/collector/`: TCP/UDP ETW + optional DNS event-3008 capture, process attribution, IP Helper sockets, named-pipe server.
- `crates/core/`: shared types, flow/byte ledgers, DNS helpers, transactional SQLite `HistoryStore`.
- `src-tauri/`: Tauri host. `main.rs` (IPC commands + manual window creation), `desktop.rs` (sampling worker, tray, notifications, quit), `capture.rs`, `platform.rs` (collector launch via `ShellExecuteExW` `runas` and pipe snapshots), `queries.rs` (`build_usage`/`export_rows` projections), `enrichment.rs` (DNS index + offline country lookup), `chrome.rs` (Win32 subclass giving the custom title bar real Windows snap hit-testing), `ptr.rs`, `tray.rs`, `notifications.rs`.
- `src/`: React frontend. `App.tsx` is the shell (monitor/connections/history/settings); `lib/backend.ts` `useMonitor` polls `get_dashboard` every second and listens for capture events; `lib/usage.ts` filtering/aggregation; `lib/chart.ts` + `components/TrafficChart.tsx` graphs. Two Vite entries: `index.html` (main window) and `notification.html` (`DesktopNotification.tsx`, separate non-activating toast window).
- Window quirks: both windows in `src-tauri/tauri.conf.json` have `"create": false` and are built in `main.rs` `setup()` after state is managed — don't flip this back to `true` (a test enforces it). The main window has `decorations: false`; every IPC command calls `require_window` and rejects calls from other window labels. `src-tauri/gen/schemas/*` are tracked, Tauri-generated ACL schemas — commit regenerated copies when capabilities change.
- Byte accounting is deliberately conservative (deltas recorded transactionally with checkpoints, no double counting on retry; README "Measurement semantics"). Changes to capture, flow attribution, history, projection or export need Rust tests proving byte conservation and no duplication on retries.

## Tests and fixtures

- `tests/ui/*.spec.ts` run the production frontend in Microsoft Edge against an IPC-only fixture: `tests/ui/fixtures.ts` `withCollector()` sets `window.isTauri = true` and stubs `window.__TAURI_INTERNALS__`. They never launch the real app, collector, UAC, native title bars, tray menus or Save dialogs. Desktop/native behavior is checked manually via `docs/manual-testing.md`.
- All fixture names, hosts, IPs and paths are synthetic (`*.example.test`, `192.0.2.0/24`, `198.51.100.0/24`, `C:\Apps\...`). Never put real traffic, hostnames, process paths, `traffic.db` or CSV exports into tests, docs or logs.
- The overview timeline buckets by epoch 5-second intervals, not window start. `tests/ui/timeline-fidelity.spec.ts` aligns its fixture window to that grid and hovers bucket midpoints; keep it that way or tooltip tests flake.
- `docs/manual-testing.md` lists native behavior automated tests can't cover (installer, UAC, tray, title bar, DNS enrichment, Save dialog, notifications).

## Versioning and release

- Never hand-edit version numbers. `scripts/version.mjs` is the single source: `pnpm version:set <semver>`, `pnpm version:bump patch|minor|major|prerelease [preid]`, `pnpm version:tag [--push]`, `pnpm version:notes [version]`, `pnpm version:check [--tag vX.Y.Z]`.
- `set`/`bump` update `package.json`, `Cargo.toml` `[workspace.package]`, `Cargo.lock` entries for the three workspace crates, `src-tauri/tauri.conf.json`, and `CHANGELOG.md` (renames `[Unreleased]` and rewrites links). `version:check` fails unless all agree and the CHANGELOG heading and links exist.
- Release flow: put user-facing notes under `## [Unreleased]` in `CHANGELOG.md`, run `pnpm version:bump …`, commit, then `pnpm version:tag --push` (requires a clean tree; creates an annotated `v<version>` tag and pushes it). A pushed `v*` tag triggers `.github/workflows/release.yml`: builds the NSIS installer, writes its `.sha256`, uploads an artifact, and creates a draft GitHub release (`--prerelease` when the tag contains `-`) using `pnpm version:notes` as the body, falling back to `--generate-notes`.
- Branch is `master`; CI (`.github/workflows/ci.yml`) runs on pushes to `master` and PRs. Commits follow Conventional Commits (`feat(scope):`, `fix(ui):`, `ci(release):`, …). Keep author identity `Beabfekad Zikie` (repo-local git config, manifests, LICENSE).

## Constraints

- Windows 10/11 x64 only, MIT licensed. No telemetry, cloud calls, payload/TLS/SNI inspection or DoH interception. Only add dependencies/assets with compatible licenses (MIT/ISC/Apache-2.0/OFL/PDDL); never copy GlassWire code, fonts, icons or artwork.
- UI changes must keep the 900×600 minimum layout, keyboard access and the four-column usage view; update or add `tests/ui/` coverage when behavior changes. See `CONTRIBUTING.md` for project guidelines.
- `_internal/` at the repo root is the author's local scratch (research/backups) and is gitignored - never commit from it or treat it as source truth. Other gitignored local state: `data/server-country.mmdb`, `src-tauri/binaries/`, `dist/`, `target/`, `node_modules/`, `*.db`.
