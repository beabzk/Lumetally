# Security Policy

## Reporting a vulnerability

Please **do not** open a public issue for security vulnerabilities.

Report them privately through GitHub's private vulnerability reporting: open the repository's **Security** tab and choose **Report a vulnerability** (or use the contact link in the new issue chooser). Include:

- Lumetally version (Settings → About) and Windows build
- Steps to reproduce and the expected impact
- Whether the collector or desktop process is involved
- Any relevant logs or captured diagnostics; remove personal hostnames and addresses

We aim to acknowledge reports within a few days and will coordinate disclosure with you. This is a volunteer project, so fixes are best-effort.

## Supported versions

The latest 0.1.x release (currently a beta) receives security fixes.

## Security model and scope

- **Desktop app (unelevated).** Runs as the signed-in user, owns the history database and the UI.
- **Collector (elevated on demand).** Started through a UAC prompt when monitoring begins. It captures TCP/UDP transfer metadata through Windows ETW, reads socket information and keeps counters in memory; it does not write the app's database.
- **IPC.** A named pipe named `\\.\pipe\Lumetally-v1-<user SID>` uses message mode, rejects remote clients and grants access only to the selected user, Administrators and SYSTEM. There is no HTTP control server.
- **Data at rest.** History is stored in `%LOCALAPPDATA%\dev.lumetally.desktop\traffic.db` under the user's profile. It contains hostnames and addresses observed on this computer.
- **No payload capture.** Lumetally does not capture packet contents, TLS/SNI or DNS-over-HTTPS queries.
- **Build-time downloads.** `pnpm data:prepare` downloads the country database with a SHA-256 check; installed apps perform country lookups offline. Rust and npm dependencies are fetched during development only.
- **Executable metadata.** Publisher/version strings come from local version resources and are not authenticated signatures.

### Out of scope

- The installer is unsigned, so Windows SmartScreen warnings are expected until code signing is configured.
- Attackers who already have administrator or local user access on the computer.
- Measurement differences caused by ETW loss, VPNs, hardware offloading or virtual adapters, which are accuracy rather than security issues.
- Third-party dependencies; please report those upstream as well.
