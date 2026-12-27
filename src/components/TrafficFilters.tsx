import { ArrowDown, ArrowUp, Search, X, PanelsTopLeft } from 'lucide-react';
import { AppIcon, CountryFlag } from './AppIcon';
import { MenuSelect, type MenuSelectOption } from './MenuSelect';
import { formatBytes } from '../lib/traffic';
import { showNativeMenu } from '../lib/menu';
import { copyText, useRovingRows } from '../lib/roving';
import { networkScopes, type FilterDimension, type Filters, type UsageRow } from '../lib/usage';

const dimensions: MenuSelectOption[] = [
  { value: 'apps', label: 'Apps' },
  { value: 'publishers', label: 'Publishers' },
  { value: 'services', label: 'Traffic' },
  { value: 'countries', label: 'Countries' },
];
const scopes: MenuSelectOption[] = [
  { value: 'all', label: 'All' },
  { value: 'lan', label: 'LAN' },
  { value: 'wan', label: 'WAN' },
];
const directions: MenuSelectOption[] = [
  { value: 'both', label: '↕ Incoming & Outgoing' },
  { value: 'incoming', label: '↓ Incoming Only' },
  { value: 'outgoing', label: '↑ Outgoing Only' },
];

export function TrafficFilters({
  dimension,
  filters,
  rows,
  onDimension,
  onChange,
  onSelect,
  onClose,
}: {
  dimension: FilterDimension;
  filters: Filters;
  rows: UsageRow[];
  onDimension: (value: FilterDimension) => void;
  onChange: (value: Filters) => void;
  onSelect: (row: UsageRow | null) => void;
  onClose: () => void;
}) {
  const selected =
    dimension === 'apps'
      ? filters.app
      : dimension === 'publishers'
        ? filters.publisher
        : dimension === 'services'
          ? filters.service
          : filters.country;
  const allLabel =
    dimension === 'apps'
      ? 'All apps'
      : dimension === 'publishers'
        ? 'All publishers'
        : dimension === 'services'
          ? 'All traffic'
          : 'All countries';
  const totals = rows.reduce(
    (sum, row) => ({ upload: sum.upload + row.upload, download: sum.download + row.download }),
    { upload: 0, download: 0 },
  );
  const entries: { key: string; label: string; download: number; upload: number; row: UsageRow | null }[] = [
    { key: '__all__', label: allLabel, download: totals.download, upload: totals.upload, row: null },
    ...rows.map((row) => ({
      key: row.id,
      label: row.label,
      download: row.download,
      upload: row.upload,
      row,
    })),
  ];
  function openRowMenu(index: number, position: { x: number; y: number }) {
    const entry = entries[index];
    void showNativeMenu([{ id: 'select', label: entry.row ? `Filter by ${entry.label}` : allLabel }], position).then(
      (action) => {
        if (action === 'select') onSelect(entry.row);
      },
    );
  }
  const roving = useRovingRows<HTMLButtonElement>({
    count: entries.length,
    onCopy: (index) => {
      const entry = entries[index];
      copyText(`${entry.label}\t${formatBytes(entry.download)}\t${formatBytes(entry.upload)}`);
    },
    onContextMenu: (index, element) => {
      const rect = element.getBoundingClientRect();
      openRowMenu(index, { x: rect.left + 16, y: rect.bottom });
    },
  });
  return (
    <section className="traffic-filters" aria-label="Traffic filters">
      <div className="filter-controls">
        <MenuSelect
          label="Filter dimension"
          value={dimension}
          options={dimensions}
          onChange={(value) => onDimension(value as FilterDimension)}
        />
        <MenuSelect
          label="Network scope"
          value={filters.network ?? 'all'}
          options={scopes}
          ariaDescription={networkScopes[filters.network ?? 'all'].description}
          title={networkScopes[filters.network ?? 'all'].description}
          onChange={(value) => onChange({ ...filters, network: value as Filters['network'] })}
        />
        <MenuSelect
          label="Traffic direction"
          className="direction-select"
          value={filters.direction ?? 'both'}
          options={directions}
          title="Traffic direction"
          onChange={(value) => onChange({ ...filters, direction: value as Filters['direction'] })}
        />
        <button
          className="icon-button filter-close"
          aria-label="Close filters"
          title="Close filtering and show all traffic"
          onClick={onClose}
        >
          <X size={14} />
        </button>
      </div>
      <div className="filter-table-heading">
        <span>
          {dimension === 'apps'
            ? 'App'
            : dimension === 'publishers'
              ? 'Publisher'
              : dimension === 'services'
                ? 'Traffic'
                : 'Country'}
        </span>
        <ArrowDown size={11} />
        <ArrowUp size={11} />
      </div>
      <div className="filter-table">
        {entries.map((entry, index) => {
          const row = entry.row;
          const isSelected = row ? selected === row.id : !selected;
          return (
            <button
              key={entry.key}
              {...roving.rowProps(index)}
              className={`filter-table-row ${isSelected ? 'selected' : ''}`}
              aria-label={row ? `Filter by ${row.label}` : allLabel}
              aria-pressed={isSelected}
              title={row ? (row.hint ?? row.label) : allLabel}
              onClick={() => onSelect(row)}
              onContextMenu={(event) => {
                event.preventDefault();
                const rect = event.currentTarget.getBoundingClientRect();
                openRowMenu(index, {
                  x: event.clientX || rect.left + 16,
                  y: event.clientY || rect.bottom,
                });
              }}
            >
              {row ? (
                dimension === 'apps' ? (
                  <AppIcon name={row.label} path={row.app?.path} />
                ) : dimension === 'countries' ? (
                  <CountryFlag code={row.country} />
                ) : (
                  <PanelsTopLeft size={16} />
                )
              ) : (
                <PanelsTopLeft className="filter-all-icon" size={16} />
              )}
              <span>{entry.label}</span>
              <b>{formatBytes(entry.download)}</b>
              <b>{formatBytes(entry.upload)}</b>
            </button>
          );
        })}
        {!rows.length && <p className="filter-empty">No traffic in this interval.</p>}
      </div>
      <label className="filter-search">
        <Search size={14} />
        <input
          type="search"
          autoFocus
          aria-label="Search traffic"
          placeholder="Search traffic"
          value={filters.query ?? ''}
          onChange={(e) => onChange({ ...filters, query: e.target.value })}
        />
        <kbd>/</kbd>
      </label>
      <div className="filter-footer">
        <button
          onClick={() => onChange({})}
          disabled={!Object.values(filters).some((value) => value && value !== 'all' && value !== 'both')}
        >
          Clear filters
        </button>
        <span>Incoming / Outgoing</span>
      </div>
    </section>
  );
}
