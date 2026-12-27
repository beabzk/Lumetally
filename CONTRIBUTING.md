# Contributing to Lumetally

Thanks for your interest in improving Lumetally! Bug reports, fixes, documentation and focused features are welcome.

## Development environment

- Windows 10/11 x64 (Lumetally is Windows-only)
- Node.js 22.12+ or 24+ and pnpm 12+ (`corepack enable` or the pnpm installer)
- Rust stable with `rustfmt` and `clippy`
- Visual Studio C++ Build Tools (Desktop development with C++)
- Microsoft Edge for the browser tests

## Getting started

```powershell
git clone https://github.com/beabzk/Lumetally.git
cd Lumetally
pnpm install
pnpm desktop
```

The first run downloads the checksum-verified country database into `data/`, stages the collector binary and starts the Tauri dev app. Approve the UAC prompt when you click **Start monitoring**.

`pnpm dev` serves the frontend alone for UI work; it reports the collector as offline and does not invent traffic.

## Before opening a pull request

Run the same checks as CI:

```powershell
pnpm version:check
pnpm lint
pnpm format:check
pnpm test
pnpm build
pnpm data:prepare
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
pnpm test:ui
```

For manual desktop checks, see [docs/manual-testing.md](docs/manual-testing.md).

## Tooling

- **Package manager:** pnpm (`pnpm-lock.yaml` is committed; do not use npm or yarn).
- **Linting:** oxlint via `pnpm lint`.
- **Formatting:** oxfmt via `pnpm format` (write) and `pnpm format:check` (verify). Rust is formatted with `cargo fmt`.

## Guidelines

- **Keep accounting conservative and tested.** Changes to capture, flow attribution, history storage, projection or export need Rust tests that prove byte conservation and no duplication on retries. Do not silently change existing accounting semantics.
- **No packet payloads, no telemetry.** Lumetally records transfer metadata only. Do not add payload inspection, telemetry, cloud services or network calls that run without the user's action.
- **Protect privacy.** Hostnames, addresses and process paths are personal data. Do not add logs, crash reports or fixtures containing real traffic history; use documentation/reserved addresses (`192.0.2.0/24`, `example.test`) and synthetic fixtures.
- **UI changes** should keep the 900×600 minimum layout, keyboard access and the four-column usage view. The browser tests run with a synthetic IPC fixture; add or update tests in `tests/ui/` when behavior changes.
- **Assets and dependencies**: only add third-party assets or crates/packages with a compatible license (MIT/ISC/Apache-2.0/OFL/PDDL for the country database). Do not copy GlassWire code, fonts, icons or artwork.
- **Keep pull requests focused.** Open an issue before large refactors or behavior changes. Include the motivation and manually verified scenarios in the PR description.

## Reporting bugs

Use the issue templates. Include your Lumetally version, Windows build, display scaling and steps to reproduce. Do not attach `traffic.db` or exported CSVs — they contain your personal traffic history.

## Code of Conduct

This project follows the [Code of Conduct](CODE_OF_CONDUCT.md). Report unacceptable behavior privately as described there.

## Security

Please report vulnerabilities privately; see [SECURITY.md](SECURITY.md).
