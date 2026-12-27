import { ArrowDown, ArrowUp, Search, X, PanelsTopLeft } from 'lucide-react';
import { AppIcon, CountryFlag } from './AppIcon';
import { formatBytes } from '../lib/traffic';
import { networkScopes, type FilterDimension, type Filters, type UsageRow } from '../lib/usage';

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
  return (
    <section className="traffic-filters" aria-label="Traffic filters">
      <div className="filter-controls">
        <select
          aria-label="Filter dimension"
          value={dimension}
          onChange={(e) => onDimension(e.target.value as FilterDimension)}
        >
          <option value="apps">Apps</option>
          <option value="publishers">Publishers</option>
          <option value="services">Traffic</option>
          <option value="countries">Countries</option>
        </select>
        <select
          aria-label="Network scope"
          aria-description={networkScopes[filters.network ?? 'all'].description}
          title={networkScopes[filters.network ?? 'all'].description}
          value={filters.network ?? 'all'}
          onChange={(e) => onChange({ ...filters, network: e.target.value as Filters['network'] })}
        >
          <option value="all">All</option>
          <option value="lan">LAN</option>
          <option value="wan">WAN</option>
        </select>
        <select
          className="direction-select"
          aria-label="Traffic direction"
          title="Traffic direction"
          value={filters.direction ?? 'both'}
          onChange={(e) => onChange({ ...filters, direction: e.target.value as Filters['direction'] })}
        >
          <option value="both">↕ Incoming & Outgoing</option>
          <option value="incoming">↓ Incoming Only</option>
          <option value="outgoing">↑ Outgoing Only</option>
        </select>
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
        <button
          className={`filter-table-row ${!selected ? 'selected' : ''}`}
          aria-label={allLabel}
          aria-pressed={!selected}
          onClick={() => onSelect(null)}
        >
          <PanelsTopLeft className="filter-all-icon" size={16} />
          <span>{allLabel}</span>
          <b>{formatBytes(totals.download)}</b>
          <b>{formatBytes(totals.upload)}</b>
        </button>
        {rows.map((row) => (
          <button
            key={row.id}
            className={`filter-table-row ${selected === row.id ? 'selected' : ''}`}
            aria-label={`Filter by ${row.label}`}
            aria-pressed={selected === row.id}
            title={row.hint ?? row.label}
            onClick={() => onSelect(row)}
          >
            {dimension === 'apps' ? (
              <AppIcon name={row.label} path={row.app?.path} />
            ) : dimension === 'countries' ? (
              <CountryFlag code={row.country} />
            ) : (
              <PanelsTopLeft size={16} />
            )}
            <span>{row.label}</span>
            <b>{formatBytes(row.download)}</b>
            <b>{formatBytes(row.upload)}</b>
          </button>
        ))}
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
