import { MenuSelect } from './MenuSelect';
import { manualUiScales } from '../hooks/useAppSettings';
import { desktop } from '../lib/backend';
import { formatBytes } from '../lib/traffic';
import { networkScopes } from '../lib/usage';
import type { Frame } from '../lib/types';

export function SettingsPage({
  connected,
  captureDisabled,
  onCapture,
  closeToTray,
  onChangeCloseToTray,
  uiScale,
  systemScale,
  onChangeUiScale,
  retentionDays,
  onRetentionChange,
  databasePath,
  copiedPath,
  onCopyPath,
  onOpenFolder,
  frame,
}: {
  connected: boolean;
  captureDisabled: boolean;
  onCapture: () => void;
  closeToTray: boolean;
  onChangeCloseToTray: (enabled: boolean) => void;
  uiScale: string;
  systemScale: number | null;
  onChangeUiScale: (value: string) => void;
  retentionDays: number;
  onRetentionChange: (days: number) => void;
  databasePath: string;
  copiedPath: boolean;
  onCopyPath: () => void;
  onOpenFolder: () => void;
  frame: Frame | null;
}) {
  return (
    <div className="settings-page">
      <h1>Settings</h1>
      <section>
        <h2>Monitoring</h2>
        <div className="setting-row">
          <div>
            <h3>Traffic collection</h3>
            <p>Windows ETW · TCP and UDP · IPv4 and IPv6</p>
          </div>
          <button className="button" onClick={onCapture} disabled={captureDisabled}>
            {connected ? 'Stop monitoring' : 'Start monitoring'}
          </button>
        </div>
        <div className="setting-row">
          <div>
            <h3>Close button minimizes to tray</h3>
            <p>
              Closing the window keeps Lumetally and collection running in the system tray. Turn off to quit when the
              window is closed.
            </p>
          </div>
          <button
            type="button"
            className="switch"
            role="switch"
            aria-label="Close to tray"
            aria-checked={closeToTray}
            onClick={() => onChangeCloseToTray(!closeToTray)}
          >
            <span className="switch-thumb" />
          </button>
        </div>
      </section>
      <section>
        <h2>Appearance</h2>
        <div className="setting-row">
          <div>
            <h3>Interface scale</h3>
            <p>Scale text and controls in this window for large or high-density displays.</p>
          </div>
          <MenuSelect
            label="Interface scale"
            value={uiScale}
            options={[
              { value: 'auto', label: `Match Windows (${Math.round((systemScale ?? 1) * 100)}%)` },
              ...manualUiScales,
            ]}
            onChange={onChangeUiScale}
          />
        </div>
      </section>
      <section>
        <h2>History & storage</h2>
        <div className="setting-row">
          <div>
            <h3>History retention</h3>
            <p>Older records are removed automatically. Shortening retention removes older history immediately.</p>
          </div>
          <MenuSelect
            label="History retention"
            value={String(retentionDays)}
            disabled={!desktop}
            options={[1, 7, 30, 90].map((days) => ({
              value: String(days),
              label: `${days} ${days === 1 ? 'day' : 'days'}`,
            }))}
            onChange={(value) => onRetentionChange(Number(value))}
          />
        </div>
        <div className="setting-row">
          <div>
            <h3>Local database</h3>
            <p className="database-path">{databasePath || 'Available in the desktop app'}</p>
          </div>
          <div className="setting-actions">
            <button className="button" disabled={!desktop || !databasePath} onClick={onCopyPath}>
              {copiedPath ? 'Copied' : 'Copy path'}
            </button>
            <button className="button" disabled={!desktop || !databasePath} onClick={onOpenFolder}>
              Open folder
            </button>
          </div>
        </div>
      </section>
      <section>
        <h2>Capture diagnostics</h2>
        <div className="diagnostics">
          <span>
            Dropped events <b>{frame?.droppedEvents ?? '—'}</b>
          </span>
          <span>
            Unparsed events <b>{frame?.parseErrors ?? '—'}</b>
          </span>
          <span>
            Lost ETW buffers <b>{frame?.lostBuffers ?? '—'}</b>
          </span>
          <span>
            Unattributed traffic <b>{formatBytes(frame?.unattributedBytes ?? 0)}</b>
          </span>
        </div>
        <p className="setting-note">
          {networkScopes.all.description} {networkScopes.lan.description} {networkScopes.wan.description} Transport byte
          counts may differ from ISP totals.
        </p>
        <p className="setting-note">
          Hostnames prefer observed Windows DNS answers (live events or entries already present in the local DNS cache
          at capture start, saved with new history), with reverse DNS (PTR) as fallback. Names are best-effort IP
          metadata, not proof of a visited site; older captures and browser-internal DNS-over-HTTPS may have no observed
          names. Countries are approximate server locations from the bundled server-country database (PDDL). Traffic
          types are inferred from remote ports.
        </p>
      </section>
    </div>
  );
}
