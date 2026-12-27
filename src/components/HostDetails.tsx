import { ArrowDown, ArrowUp, X } from 'lucide-react';
import { DetailsPopup } from './DetailsPopup';
import { AppIcon, CountryFlag } from './AppIcon';
import { countryName, summarize, type UsageRow } from '../lib/usage';
import type { Flow } from '../lib/types';
import { showNativeMenu } from '../lib/menu';
import { copyText, tableCellsText, useRovingRows } from '../lib/roving';
import { formatBytes } from '../lib/traffic';

export function HostDetails({
  host,
  flows,
  anchor,
  close,
}: {
  host: UsageRow;
  flows: Flow[];
  anchor: DOMRect;
  close: () => void;
}) {
  const usage = summarize(flows),
    apps = usage.apps;
  const current = usage.hosts.find((row) => row.id === host.id) ?? host;
  function rowMenu(element: HTMLTableRowElement, position: { x: number; y: number }) {
    void showNativeMenu([{ id: 'copy-row', label: 'Copy row' }], position).then((action) => {
      if (action === 'copy-row') copyText(tableCellsText(element).join('\t'));
    });
  }
  const roving = useRovingRows<HTMLTableRowElement>({
    count: apps.length,
    onCopy: (_index, element) => copyText(tableCellsText(element).join('\t')),
    onContextMenu: (_index, element) => {
      const rect = element.getBoundingClientRect();
      rowMenu(element, { x: rect.left + 24, y: rect.bottom });
    },
  });
  const sources = [...new Set(flows.map((flow) => flow.hostnameSource).filter(Boolean))];
  const provenance = sources
    .map((source) =>
      source === 'dns' ? 'Windows DNS answers' : source === 'ptr' ? 'Reverse DNS (PTR)' : 'Local address',
    )
    .join(' · ');
  return (
    <DetailsPopup anchor={anchor} label={current.label} close={close}>
      <header className="popup-header">
        <CountryFlag code={current.country} />
        <h2>{current.label}</h2>
        <button className="icon-button" aria-label="Close host details" onClick={close}>
          <X size={14} />
        </button>
      </header>
      <div className="popup-info">
        <dl>
          <dt>Region:</dt>
          <dd>{countryName(current.country ?? 'ZZ')}</dd>
          <dt>IP:</dt>
          <dd>{current.id}</dd>
          {!!current.names?.length && (
            <>
              <dt>Names:</dt>
              <dd className="host-names" title={current.names.join(' · ')}>
                {current.names.join(' · ')}
              </dd>
            </>
          )}
          {provenance && (
            <>
              <dt>Source:</dt>
              <dd title={provenance}>{provenance}</dd>
            </>
          )}
        </dl>
      </div>
      <div className="popup-table-panel">
        <table>
          <thead>
            <tr>
              <th>App</th>
              <th>
                <ArrowDown size={12} />
              </th>
              <th>
                <ArrowUp size={12} />
              </th>
            </tr>
          </thead>
          <tbody>
            {apps.map((app, index) => (
              <tr
                key={app.id}
                {...roving.rowProps(index)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  rowMenu(event.currentTarget, { x: event.clientX, y: event.clientY });
                }}
              >
                <td>
                  <div className="popup-host">
                    <AppIcon name={app.label} path={app.app?.path} />
                    <span>{app.label}</span>
                  </div>
                </td>
                <td>{formatBytes(app.download)}</td>
                <td>{formatBytes(app.upload)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!apps.length && <p className="popup-empty">No traffic for this host in the selected interval.</p>}
      </div>
    </DetailsPopup>
  );
}
