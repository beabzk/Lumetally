# Manual Windows verification

Automated tests cover accounting, history, DNS helpers, state/geometry logic and the browser frontend with an IPC fixture. Native Windows behavior is verified manually before a release.

## Install and upgrade

- Install the NSIS installer (`Lumetally_<version>_x64-setup.exe`) on a clean Windows 10/11 x64 profile; confirm it installs per-user without an administrator prompt.
- Upgrade over an existing install; confirm About/version, existing history and retention settings are preserved.
- Confirm the expected SmartScreen warning for the unsigned installer and verify the attached SHA-256 checksum.

## Window and tray

- Drag the integrated title bar; check minimize, maximize/restore, Windows snap, resizing and the 900×600 minimum at 125% display scaling. A maximize press released outside its button must cancel rather than toggle.
- Close the window; confirm Lumetally lowers to the tray and keeps monitoring in the background.
- Turn off Settings > Close button minimizes to tray, close the window, and confirm Lumetally quits cleanly (including the collector); turn it back on and confirm close-to-tray resumes.
- Resize, move and maximize the window, quit, and relaunch; confirm size, position and maximized state are restored. On first run confirm the window is centered.
- On Windows 11 confirm the Mica backdrop shows through the translucent surfaces; on Windows 10 (or when Mica is unavailable) confirm the solid dark background renders without transparency artifacts, and confirm DWM shadow and rounded corners.
- Left-click the tray icon to restore the window; right-click for status, Open, Start/Stop monitoring, Settings and Quit Lumetally.
- Confirm single-instance restoration (launching again focuses the existing window).
- Quit from the tray and confirm both the desktop app and collector processes exit.

## Capture and attribution

- Click **Start monitoring** and approve the UAC prompt; confirm the UI stays unelevated and the collector starts.
- Generate traffic from several applications. Inspect applications, endpoints, current connections, icons and executable metadata.
- Confirm friendly names prefer executable descriptions, then product names, then filenames; original names and paths remain in details.
- Check shared hosts (application-count indicator), duplicate hostnames, **+N more** totals, keyboard expansion/collapse and focused-row resizing.
- Check a known remote TCP download is attributed to the remote address (not this computer's LAN address) and appears under the matching Hosts row.
- Stop and restart monitoring; confirm history persists without duplicate totals.

## DNS enrichment

- During a new capture, confirm ordinary Windows DNS answers (for example a domain resolved by a browser using system DNS) name the corresponding host.
- Resolve a domain before starting monitoring while its answer remains in `Get-DnsClientCache`, start monitoring, and confirm the cached name appears without sending a new DNS query.
- Confirm a public IP without observed DNS answers or a local cache entry falls back to reverse DNS (PTR) when one exists.
- Confirm names persist for long-lived connections within the selected interval and do not leak future answers into older selections.
- Confirm browser-internal DNS-over-HTTPS names are not invented and older captures are not backfilled.
- Stop and Quit while PTR lookups are pending; confirm clean shutdown.

## Views, filters and timeline

- Check details popups, the Filter pane (Apps/Publishers/Traffic/Countries, All/LAN/WAN, direction), search (`/`) and closing filters.
- Check calendar ranges, previous/next navigation, Custom date/time bounds and Daylight Saving boundaries.
- Drag overview handles and use arrow/Home/End keys; reset selection; compare the broader overview with the detailed graph and hover inside a genuine gap.
- Pause the view, change filters/ranges and toggle monitoring from the tray; confirm the selected interval stays anchored while collection continues.
- Confirm totals, WAN/LAN bars and timeline selection remain available in the lower dock; diagnostics are in Settings and version/About dialog is reachable.
- Confirm row context menus and text-field Cut/Copy/Paste use native Windows menus, while the app menu and select-style controls (time range, filters, retention, interface scale, graph scale) use app-styled dropdowns with check marks and accelerators.
- Navigate usage columns, filter rows, Connections and detail tables with the keyboard (arrows, Home/End, PageUp/PageDown, Enter, Ctrl+C, Shift+F10). Select and sort Connections rows; confirm Ctrl+E exports, Ctrl+F focuses search, Ctrl+, opens Settings, F1 opens About, Space pauses, and Escape closes transient UI without clearing filters.
- Hover and keyboard-focus controls with tooltips; confirm themed tooltips appear inside the window and titles return when leaving.
- Change Windows Settings > Accessibility > Text size while Lumetally uses the default Interface scale (Match Windows); return focus to Lumetally and confirm the interface rescales to the detected percentage. Then choose a manual 100/115/130/150% scale, confirm it overrides the system scale, applies immediately and persists after relaunch without breaking the 900x600 layout.
- Enable a Windows Contrast theme (forced colors) and confirm system colors, selection highlights, progress bars and focus outlines remain legible.

## Export and notifications

- Export a selected, filtered interval through the real Save dialog and compare CSV bytes/direction with the displayed values.
- Cancel a save and confirm there is no success notice.
- Check desktop notifications for completed export, retention change and monitoring start/stop: no focus theft, working dismissal, automatic expiry and no repeated error notices until recovery.
