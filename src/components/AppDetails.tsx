import { useEffect, useState } from 'react';
import { X, ArrowDown, ArrowUp, ChevronDown } from 'lucide-react';
import type { AppGroup, Connection, Flow } from '../lib/types';
import { appDisplayName, formatBytes } from '../lib/traffic';
import { showNativeMenu } from '../lib/menu';
import { copyText, tableCellsText, useRovingRows } from '../lib/roving';
import { AppIcon, CountryFlag } from './AppIcon';
import { DetailsPopup } from './DetailsPopup';

export function AppDetails({
  app,
  connections,
  flows = [],
  anchor,
  close,
  filter,
}: {
  app: AppGroup;
  connections: Connection[];
  flows?: Flow[];
  anchor: DOMRect;
  close: () => void;
  filter: () => void;
}) {
  const [tab, setTab] = useState<'info' | 'hosts' | 'connections'>('info');
  const [copied, setCopied] = useState(false);
  const rows = connections.filter((row) => app.members.includes(row.appId));
  function rowMenu(element: HTMLTableRowElement, position: { x: number; y: number }) {
    void showNativeMenu([{ id: 'copy-row', label: 'Copy row' }], position).then((action) => {
      if (action === 'copy-row') copyText(tableCellsText(element).join('\t'));
    });
  }
  const hostsRoving = useRovingRows<HTMLTableRowElement>({
    count: flows.length,
    onCopy: (_index, element) => copyText(tableCellsText(element).join('\t')),
    onContextMenu: (_index, element) => {
      const rect = element.getBoundingClientRect();
      rowMenu(element, { x: rect.left + 24, y: rect.bottom });
    },
  });
  const connectionsRoving = useRovingRows<HTMLTableRowElement>({
    count: rows.length,
    onCopy: (_index, element) => copyText(tableCellsText(element).join('\t')),
    onContextMenu: (_index, element) => {
      const rect = element.getBoundingClientRect();
      rowMenu(element, { x: rect.left + 24, y: rect.bottom });
    },
  });
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <DetailsPopup anchor={anchor} label={appDisplayName(app)} close={close}>
      <header className="popup-header">
        <AppIcon name={appDisplayName(app)} path={app.path} />
        <h2>{appDisplayName(app)}</h2>
        <div className="popup-tabs" role="tablist" aria-label="Application details">
          {(['info', 'hosts', 'connections'] as const).map((value) => (
            <button
              key={value}
              role="tab"
              aria-selected={tab === value}
              aria-controls={`app-${value}`}
              id={`app-tab-${value}`}
              onClick={() => setTab(value)}
            >
              {value === 'info' ? 'Info' : value === 'hosts' ? 'Hosts' : 'Connections'}
            </button>
          ))}
        </div>
        <button className="icon-button" aria-label="Close application details" onClick={close}>
          <X size={14} />
        </button>
      </header>
      {tab === 'info' && (
        <section className="popup-info" role="tabpanel" id="app-info" aria-labelledby="app-tab-info">
          <dl>
            <dt>Bandwidth:</dt>
            <dd>
              <span className="down-text">↓ {formatBytes(app.downloadBytes)}</span>
              <span className="up-text">↑ {formatBytes(app.uploadBytes)}</span>
            </dd>
            <dt>Name:</dt>
            <dd>{app.name}</dd>
            <dt>Path:</dt>
            <dd title={app.path ?? ''}>{app.path ?? 'Process identity unavailable'}</dd>
            <dt>Version:</dt>
            <dd>{app.version || 'Not available'}</dd>
            <dt>Publisher:</dt>
            <dd title="From the executable version resource, not a verified digital signature">
              {app.publisher || 'Unknown publisher'}
            </dd>
            <dt>Process IDs:</dt>
            <dd>{[...new Set(app.pids)].join(', ')}</dd>
          </dl>
          <footer className="popup-actions">
            <span>
              {rows.length} current {rows.length === 1 ? 'connection' : 'connections'}
            </span>
            <button
              type="button"
              className="popup-more-button"
              aria-haspopup="menu"
              onClick={(event) => {
                const rect = event.currentTarget.getBoundingClientRect();
                void showNativeMenu(
                  [
                    { id: 'filter', label: 'Filter this app' },
                    {
                      id: 'copy',
                      label: copied ? 'Copied' : 'Copy executable path',
                      enabled: !!app.path,
                    },
                  ],
                  { x: rect.left, y: rect.bottom + 2 },
                ).then((action) => {
                  if (action === 'filter') filter();
                  else if (action === 'copy' && app.path) {
                    void navigator.clipboard
                      .writeText(app.path)
                      .then(() => setCopied(true))
                      .catch(() => setCopied(false));
                  }
                });
              }}
            >
              More <ChevronDown size={11} />
            </button>
          </footer>
        </section>
      )}
      {tab === 'hosts' && (
        <section className="popup-table-panel" role="tabpanel" id="app-hosts" aria-labelledby="app-tab-hosts">
          <table>
            <thead>
              <tr>
                <th>Host</th>
                <th>
                  <ArrowDown size={12} />
                </th>
                <th>
                  <ArrowUp size={12} />
                </th>
              </tr>
            </thead>
            <tbody>
              {flows.map((flow, index) => (
                <tr
                  key={flow.id}
                  {...hostsRoving.rowProps(index)}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    rowMenu(event.currentTarget, { x: event.clientX, y: event.clientY });
                  }}
                >
                  <td>
                    <div className="popup-host">
                      <CountryFlag code={flow.local ? 'LAN' : (flow.country ?? 'ZZ')} />
                      <span>
                        {flow.hostname ?? flow.remoteIp}
                        <small>
                          {flow.remoteIp}:{flow.remotePort} · {flow.protocol}
                        </small>
                      </span>
                    </div>
                  </td>
                  <td>{formatBytes(flow.downloadBytes)}</td>
                  <td>{formatBytes(flow.uploadBytes)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!flows.length && <p className="popup-empty">No endpoint history for this interval.</p>}
        </section>
      )}
      {tab === 'connections' && (
        <section
          className="popup-table-panel"
          role="tabpanel"
          id="app-connections"
          aria-labelledby="app-tab-connections"
        >
          <table>
            <thead>
              <tr>
                <th>Protocol</th>
                <th>Remote endpoint</th>
                <th>State</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr
                  key={`${row.appId}-${index}`}
                  {...connectionsRoving.rowProps(index)}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    rowMenu(event.currentTarget, { x: event.clientX, y: event.clientY });
                  }}
                >
                  <td>{row.protocol}</td>
                  <td>{row.remoteAddress}</td>
                  <td>{row.state}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && <p className="popup-empty">No current socket entries.</p>}
        </section>
      )}
    </DetailsPopup>
  );
}
