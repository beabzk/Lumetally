# Changelog

All notable changes to Lumetally are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.0-beta.1] - 2026-12-27

First public beta.

### Highlights

- Local-first Windows network monitor with an elevated Rust ETW collector and an unelevated Tauri + React desktop app.
- Usage view with **Apps, Hosts, Traffic Type and Countries** columns, anchored details, Publisher/Traffic/Countries filtering, search and WAN/LAN/direction scopes.
- Per-application and per-endpoint accounting with observed Windows DNS answers, persisted DNS history, PTR fallback, offline country lookup and native executable icons/metadata.
- Time ranges from 5 minutes to 30 days, calendar periods, Custom bounds, pause, and drag/selectable overview with a wider summarized graph.
- Transactional SQLite history with 1/7/30/90-day retention, read-only query snapshots and CSV export through the native save dialog.
- Integrated title bar, system tray with live rates, custom desktop notifications for export, retention and monitoring transitions, and capture diagnostics.
- Per-user NSIS installer built with Tauri.

[Unreleased]: https://github.com/beabzk/Lumetally/compare/v0.1.0-beta.1...HEAD
[0.1.0-beta.1]: https://github.com/beabzk/Lumetally/releases/tag/v0.1.0-beta.1
