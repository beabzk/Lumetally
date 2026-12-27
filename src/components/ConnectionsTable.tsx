import { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, ChevronsUpDown } from 'lucide-react';
import { AppIcon } from './AppIcon';
import { appDisplayName } from '../lib/traffic';
import { appKey } from '../lib/usage';
import { showNativeMenu } from '../lib/menu';
import { copyText, useRovingRows } from '../lib/roving';
import type { AppTraffic, Connection } from '../lib/types';

type SortColumn = 'application' | 'pid' | 'protocol' | 'local' | 'remote' | 'state';

interface ConnectionRow {
  key: string;
  application: string;
  path?: string | null;
  pid: number;
  protocol: string;
  local: string;
  remote: string;
  state: string;
  cells: string[];
}

const columns: { id: SortColumn; label: string }[] = [
  { id: 'application', label: 'Application' },
  { id: 'pid', label: 'PID' },
  { id: 'protocol', label: 'Protocol' },
  { id: 'local', label: 'Local endpoint' },
  { id: 'remote', label: 'Remote endpoint' },
  { id: 'state', label: 'State' },
];

export function ConnectionsTable({
  connections,
  processes,
  applications,
}: {
  connections: Connection[];
  processes: AppTraffic[];
  applications: AppTraffic[];
}) {
  const [sort, setSort] = useState<{ column: SortColumn; descending: boolean }>({
    column: 'application',
    descending: false,
  });
  const [selected, setSelected] = useState<string | null>(null);
  const rows = useMemo<ConnectionRow[]>(() => {
    const data = connections.map((row, index) => {
      const app = processes.find((candidate) => candidate.id === row.appId);
      const display = (app && applications.find((candidate) => appKey(candidate) === appKey(app))) || app;
      const application = appDisplayName(display ?? { name: row.appId });
      return {
        key: `${index}:${row.appId}:${row.localAddress}:${row.remoteAddress}:${row.protocol}`,
        application,
        path: app?.path,
        pid: app ? app.pid : -1,
        protocol: row.protocol,
        local: row.localAddress,
        remote: row.remoteAddress,
        state: row.state,
        cells: [application, app ? String(app.pid) : '—', row.protocol, row.localAddress, row.remoteAddress, row.state],
      };
    });
    const direction = sort.descending ? -1 : 1;
    return data.sort((a, b) => {
      const comparison =
        sort.column === 'pid'
          ? a.pid - b.pid
          : String(a[sort.column]).localeCompare(String(b[sort.column]), undefined, {
              numeric: true,
              sensitivity: 'base',
            });
      return (comparison || a.key.localeCompare(b.key)) * direction;
    });
  }, [connections, processes, applications, sort]);

  function openMenu(row: ConnectionRow, cellIndex: number | null, position: { x: number; y: number }) {
    const items =
      cellIndex === null
        ? [{ id: 'copy-row', label: 'Copy row' }]
        : [
            { id: 'copy-cell', label: 'Copy cell' },
            { id: 'copy-row', label: 'Copy row' },
          ];
    void showNativeMenu(items, position).then((action) => {
      if (action === 'copy-row') copyText(row.cells.join('\t'));
      else if (action === 'copy-cell' && cellIndex !== null) copyText(row.cells[cellIndex] ?? '');
    });
  }

  const roving = useRovingRows<HTMLTableRowElement>({
    count: rows.length,
    page: 10,
    onCopy: (index) => {
      const row = rows[index];
      if (row) copyText(row.cells.join('\t'));
    },
    onContextMenu: (index, element) => {
      const row = rows[index];
      if (!row) return;
      const rect = element.getBoundingClientRect();
      openMenu(row, null, { x: rect.left + 24, y: rect.bottom });
    },
  });

  return (
    <table className="connections-table">
      <thead>
        <tr>
          {columns.map((column) => {
            const active = sort.column === column.id;
            return (
              <th key={column.id} aria-sort={active ? (sort.descending ? 'descending' : 'ascending') : 'none'}>
                <button
                  type="button"
                  className={`table-sort ${active ? 'active' : ''}`}
                  onClick={() =>
                    setSort((previous) =>
                      previous.column === column.id
                        ? { column: column.id, descending: !previous.descending }
                        : { column: column.id, descending: false },
                    )
                  }
                >
                  {column.label}
                  {active ? (
                    sort.descending ? (
                      <ChevronDown size={12} aria-hidden="true" />
                    ) : (
                      <ChevronUp size={12} aria-hidden="true" />
                    )
                  ) : (
                    <ChevronsUpDown size={12} aria-hidden="true" />
                  )}
                </button>
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, index) => (
          <tr
            key={row.key}
            {...roving.rowProps(index)}
            className={selected === row.key ? 'selected' : ''}
            onFocus={() => {
              roving.setActiveIndex(index);
              setSelected(row.key);
            }}
            onClick={() => {
              roving.setActiveIndex(index);
              setSelected(row.key);
            }}
            onContextMenu={(event) => {
              event.preventDefault();
              const cell = event.target instanceof HTMLElement ? event.target.closest('td') : null;
              const cellIndex = cell?.parentElement ? Array.from(cell.parentElement.children).indexOf(cell) : null;
              const rect = event.currentTarget.getBoundingClientRect();
              openMenu(row, cellIndex, {
                x: event.clientX || rect.left + 24,
                y: event.clientY || rect.bottom,
              });
            }}
          >
            <td>
              <span className="connection-app">
                <AppIcon name={row.application} path={row.path} />
                {row.application}
              </span>
            </td>
            <td>{row.cells[1]}</td>
            <td>{row.protocol}</td>
            <td>{row.local}</td>
            <td>{row.remote}</td>
            <td>{row.state}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
