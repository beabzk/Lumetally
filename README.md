# Lumetally

**Local-first network monitoring for Windows.** See which applications, hosts, traffic types and countries are using your connection.

> **Beta:** Lumetally 0.1 is in public beta. Features and the local history schema may still change between pre-releases, so don't rely on history surviving an upgrade yet. The installer is unsigned and there is no auto-update. Please report issues via [GitHub Issues](https://github.com/beabzk/Lumetally/issues) — and don't attach `traffic.db` or CSV exports, since they contain your personal traffic history.

Lumetally pairs an elevated Rust collector with an unelevated Tauri + React desktop app. It measures TCP/UDP traffic using Windows ETW, attributes transfers to process instances, lists current sockets through IP Helper, enriches endpoints with observed DNS names and offline country data, and stores usage history locally in SQLite.

## Install

Download the latest installer from the [Releases](https://github.com/beabzk/Lumetally/releases) page.

- `Lumetally_<version>_x64-setup.exe` — per-user installer for Windows 10/11 x64 (NSIS). A matching `.sha256` checksum is attached.
- The installer is currently **unsigned**, so Windows SmartScreen may warn you. Verify the checksum and only run installers downloaded from this repository.
- Lumetally's interface uses Microsoft Edge **WebView2**: it is built into Windows 11, and Windows Update has installed it on most Windows 10 devices. If it is missing (for example on some LTSC, managed or offline systems), the installer downloads and installs it automatically (internet connection required), or you can install the [Evergreen WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) manually.

Click **Start monitoring** and approve the Windows administrator prompt. The desktop UI stays unelevated; only the collector runs elevated while monitoring. Closing the window hides Lumetally in the system tray — left-click the tray icon to reopen it, or right-click for status, **Open**, **Start/Stop monitoring**, **Settings** and **Quit Lumetally**. Quit stops both processes; Stop monitoring keeps the UI and recorded history available.

## Features

### Usage view

- Four whole-row columns: **Apps**, **Hosts**, **Traffic Type** and **Countries**, with **+N more** overflow rows that keep hidden usage aggregated.
- Single-click an application or host row for anchored details. Friendly names prefer executable descriptions, then product names, then filenames; original executable names, paths and process identities stay visible in details and CSV exports. Shared hosts show an application count instead of one misleading app icon.
- A separate **Filter** pane replaces Apps. Filter by Apps, Publishers, Traffic or Countries, by All/LAN/WAN, and by incoming/outgoing direction. Closing the pane clears filters.
- Search friendly and executable names, paths, publisher names, addresses, observed hostname aliases, services or country names (keyboard shortcut `/`).
- Per-application and per-endpoint accounting with best-effort Windows DNS answer names, PTR fallback, offline country lookup and WAN/LAN breakdown.

### History and graphs

- Ranges: **5 Minutes, 3 Hours, 24 Hours, Last 7 Days, Last 30 Days, Day, Week, Month, Unlimited** and **Custom**.
- Local-time calendar periods with previous/next-period navigation and a Custom date/time picker. Weeks start Monday; calendar arithmetic respects daylight-saving boundaries. Unlimited covers retained history.
- Drag either overview handle, or use its arrow/Home/End keys, to inspect an exact interval. Reset or return both handles to the ends to restore the moving window.
- Smooth, overlapping byte-based graphs with shared-baseline palette gradients, automatic/manual scale, and a wider filtered overview that targets about 60 display buckets (five seconds for five minutes) while the detailed graph keeps the source resolution.
- Pause the displayed window without stopping collection; filter and range changes still query the anchored history. Pending graphs are cleared and superseded responses cannot restore old traffic.
- The bottom totals, WAN/LAN bars and graphs share the selected filters and direction. Adjacent instantaneous rates are overall snapshot rates, not filtered rates. Graph labels and tooltips report recorded bytes per bucket, not bytes per second. Smoothing is presentation only and does not alter totals.

### Desktop app

- IPv4/IPv6 TCP socket states and UDP bound endpoints on the **Connections** page.
- Transactional local history with configurable 1/7/30/90-day retention and automatic pruning.
- CSV application-usage export for the displayed interval, filters and direction through a native save dialog.
- Integrated draggable title bar with minimize, maximize/restore, Windows snap hit testing and close-to-tray.
- Lumetally-styled, separate, nonactivating desktop notifications for completed exports, retention changes and actual monitoring transitions. Canceled exports stay silent; repeated errors are suppressed until recovery. These are custom popups, not Windows Notification Center toasts.
- Status-aware tray icon with overall live download/upload rates and background monitoring.
- Capture diagnostics (dropped/unparsed events, lost buffers, unattributed bytes) in **Settings** and version information in **About**.

## Screenshots

<table width="100%">
  <tr>
    <td width="50%"><img src="docs/screenshots/traffic-monitor.png" alt="Lumetally Traffic Monitor showing synthetic traffic data" width="100%"></td>
    <td width="50%"><img src="docs/screenshots/traffic-graph.png" alt="Traffic graph view with synthetic data" width="100%"></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/filter-pane.png" alt="Filter pane with synthetic traffic data" width="100%"></td>
    <td width="50%"><img src="docs/screenshots/app-details.png" alt="Anchored application details popup with synthetic data" width="100%"></td>
  </tr>
</table>

## Privacy and security

- **Local by default.** Usage history is stored in `%LOCALAPPDATA%\dev.lumetally.desktop\traffic.db` on this computer. There is no account, telemetry, cloud service or automatic update check.
- **No payload capture.** Lumetally records transfer sizes, remote endpoints, process identities and DNS answer metadata from Windows ETW. It does not inspect packet payloads, TLS/SNI or DNS-over-HTTPS internals.
- **Offline country lookup.** Country flags come from a bundled database; no destination addresses are sent to a geolocation API. The database is downloaded once at build time with SHA-256 verification.
- **Least privilege.** The Tauri desktop app runs as your normal user. When you start monitoring it launches the collector through UAC; the collector keeps counters in memory and does not write the app's database.
- **Restricted IPC.** The app and collector communicate over a per-user named pipe (`\\.\pipe\Lumetally-v1-<user SID>`) that rejects remote clients and grants access only to the signed-in user, Administrators and SYSTEM. No HTTP control server is used.
- **Best-effort metadata.** Hostnames are inferred from Windows DNS Client answers (persisted with new captures) with reverse DNS (PTR) as fallback; executable publisher/version details come from local version resources, not verified digital signatures.

See [SECURITY.md](SECURITY.md) for reporting vulnerabilities.

## Build from source

Requirements: Windows 10/11 x64, Node.js 22.12+ or 24+, pnpm 12+, Rust stable, Visual Studio C++ Build Tools, and Microsoft Edge WebView2 to run the app (see [Install](#install)).

```powershell
pnpm install
pnpm desktop
```

The first run downloads the checksum-verified, PDDL-licensed `server-country.mmdb` database into `data/`, builds and stages the collector, and starts the Tauri dev app.

For a web-only interface preview (reports the collector as offline and generates no sample traffic):

```powershell
pnpm dev
```

### Build an installer

```powershell
pnpm desktop:build
```

This builds the release collector and desktop executable and writes the NSIS installer to `target/release/bundle/nsis/`. The installer is per-user; the collector requests elevation when capture starts.

### Verification

```powershell
pnpm version:check
pnpm lint
pnpm format:check
pnpm test
pnpm build
pnpm data:prepare
cargo test --workspace
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
pnpm test:ui
```

JavaScript and TypeScript are linted with **oxlint** (`pnpm lint`) and formatted with **oxfmt** (`pnpm format` to apply, `pnpm format:check` to verify).

`pnpm data:prepare` is required before compiling `src-tauri` on a fresh clone, because the country database is embedded at build time. `pnpm test:ui` builds the production frontend and runs the browser tests in Microsoft Edge against an explicit IPC fixture; it never launches Lumetally or its elevated collector and never operates native title bars, tray menus or Save dialogs.

Desktop, collector launch/stop, native CSV export and install/upgrade behavior are verified manually on Windows — see [`docs/manual-testing.md`](docs/manual-testing.md).

## Architecture

```text
Windows ETW                         IP Helper
    │ TCP/UDP events                   │ sockets
    └────────── Rust collector ────────┘
                    │
          per-user local named pipe
                    │
          Tauri host (normal user)
             │              │
       SQLite history   React interface
```

| Path                | Purpose                                                                                         |
| ------------------- | ----------------------------------------------------------------------------------------------- |
| `crates/collector/` | TCP/UDP ETW capture, optional DNS answer metadata, process attribution, sockets and pipe server |
| `crates/core/`      | Shared types, byte and flow ledgers, bounded DNS/cache helpers, transactional SQLite history    |
| `src-tauri/`        | Desktop host, capture lifecycle, persistence worker, tray, notifications and native export      |
| `src/`              | React interface, charting, rate calculations and presentation                                   |
| `data/`             | Offline IPv4/IPv6 country database metadata and region names                                    |
| `scripts/`          | Sidecar/data packaging and controlled network payload generation                                |
| `docs/`             | Manual Windows verification checklist                                                           |
| `tests/ui/`         | Playwright browser-IPC fixture tests                                                            |

### Measurement semantics

- Rates use elapsed snapshot time, not an assumed one-second timer.
- Counters represent observed transport transfers and exclude retransmission events. Loopback client/server traffic is counted at both endpoints and is included in the default **All traffic** scope, so totals are not link-layer or ISP billing totals.
- Kernel event payload PIDs are used instead of event-header thread PIDs. PID plus process creation time distinguishes reused PIDs. Unresolvable events stay unattributed.
- Collector queue capacity is bounded at 65,536 events. Queue drops, ETW loss and parser failures are reported. A zero counter is not proof of exhaustive capture.
- Hardware offloading, VPNs and virtual adapters can affect measurement and attribution; field validation against interface counters is ongoing.
- Socket snapshots are capped at 512 entries. UDP sockets do not establish a fixed remote endpoint. Historical application queries do not truncate executable groups after 500.
- Host accounting uses the remote IP and port from individual TCP/UDP transfer events, independently of the current socket snapshot. For TCP, the same connection endpoint (`daddr`/`dport`) identifies the remote peer for both sends and receives; UDP receive events use the datagram source. After 8,192 endpoint groups, new groups are folded into per-app **Other endpoints** counters to preserve byte totals.
- A separate, optional Windows DNS Client event-3008 trace supplies successful A/AAAA answer metadata for new captures. At capture start the collector also imports still-cached A/AAAA answers from the local Windows DNS Client cache using cache-only lookups; no DNS query is sent. This lets a connection opened before monitoring started keep its name while the OS still caches it. Root-hint glue records included in Windows' query results are discarded instead of being attributed to the queried name. The collector retains at most 1,024 observations; the host cache is bounded at 4,096 with a five-minute validity window and excludes future observations from older selections. Observed answers are also stored in SQLite with each new capture session and pruned with retention, so a long-lived connection keeps its last observed name instead of reverting to the IP after five minutes. Aliases and their source appear in host details; grouping and filtering stay IP-based.
- PTR fallback uses bounded, cancellable Windows `DnsQueryEx` requests instead of a permanent blocking cache. Its 8,192-entry cache coalesces pending requests and expires successes after five minutes, negatives after one minute and pending tickets after 30 seconds. Lookups have a two-second budget; late callbacks retain their buffers and cannot overwrite a newer ticket. The owned worker is canceled and joined on Quit. Resolver traffic is ordinary observed network traffic.
- Country flags represent approximate server locations from the bundled **server-country** database. Local, multicast and loopback addresses are classified as **Local Network**. Unresolved endpoint groups have no WAN/LAN classification.
- Service labels such as HTTPS, DNS and QUIC are inferred from remote ports, not packet-content inspection.
- Byte counts are cumulative in collector snapshots. SQLite records deltas and the checkpoint in the same transaction, preventing duplicate counting after retries or UI restarts.
- History and export queries run on separate read-only WAL snapshots outside the collector mutex. Filtering projects recorded endpoint deltas and explicit unclassified residuals; it never scales the overall timeline by an application's aggregate share. Superseded frontend results are ignored; native queries already running may finish in the background.
- Rolling ranges use fixed elapsed durations. Calendar and custom bounds are absolute local-time intervals. Retention follows Lumetally's own 1/7/30/90-day policy.

### Local data

The desktop app owns `%LOCALAPPDATA%\dev.lumetally.desktop\traffic.db` (the exact path is shown in **Settings**). It contains your recorded usage history, including hostnames and addresses observed on this computer. Treat the database and CSV exports as personal data.

## Known limitations

- Windows 10/11 x64 only; there is no macOS or Linux port.
- The collector is a user-session background process started on demand. Boot-time service installation is not available yet.
- Default totals include same-computer (loopback) traffic, counted at both endpoints. Other monitors may exclude it, so compare the same precise interval, direction and scope.
- Hostnames resolved by browsers or apps through their own DNS-over-HTTPS are not visible to Windows DNS Client and may appear as raw IP addresses when no PTR record exists. Local DNS cache entries are only imported when capture starts and expire with the OS cache; older captures are not backfilled with names.
- Countries are approximate server locations and differ from GeoIP databases for anycast and CDN ranges (for example Cloudflare or Fastly).
- Traffic types are inferred from remote ports only.
- The installer is unsigned and not code-signed.
- Native Windows interaction, DNS collection, the CSV save dialog and install/upgrade behavior are manually verified; the automated browser suite uses synthetic IPC fixtures.

## Roadmap

- Field validation against interface counters, VPNs, sleep/resume and sustained high traffic.
- Boot-time service installation and lifecycle management.
- Per-interface filtering, Windows service/process-owner details and alert rules.
- Manual per-app firewall controls in a later release.

## Contributing

Contributions are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) for setup, test commands and guidelines. Please follow the [Code of Conduct](CODE_OF_CONDUCT.md) and report security issues privately per [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE) © Beabfekad Zikie.

Lumetally is an independent implementation and is not affiliated with, endorsed by or sponsored by GlassWire. It does not bundle GlassWire code, fonts or artwork. Third-party asset notices:

- **Roboto**, **Manrope** and **IBM Plex Mono** fonts via `@fontsource` packages — SIL Open Font License 1.1.
- **flag-icons** — MIT.
- **Lucide** icons — ISC.
- Country database: [sapics/ip-location-db](https://github.com/sapics/ip-location-db) `server-country.mmdb` — PDDL 1.0 (downloaded at build time; see [`data/README.md`](data/README.md)).
- Rust and JavaScript dependencies retain their respective licenses.
