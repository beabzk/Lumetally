import { TrafficChart } from './TrafficChart';
import { UsageColumn } from './UsageColumn';
import type { HistoryPoint, UsageView } from '../lib/types';
import type { Filters, UsageRow, UsageSummary } from '../lib/usage';

type FilterKey = 'app' | 'host' | 'service' | 'country';

export function MonitorContent({
  view,
  filterOpen,
  filters,
  apps,
  usage,
  hasFilters,
  loading,
  queryError,
  selectedHistory,
  selectedStart,
  selectedEnd,
  selectedBucketMs,
  onToggle,
  onDetails,
}: {
  view: UsageView;
  filterOpen: boolean;
  filters: Filters;
  apps: UsageRow[];
  usage: UsageSummary;
  hasFilters: boolean;
  loading: boolean;
  queryError: string | null;
  selectedHistory: HistoryPoint[];
  selectedStart: number;
  selectedEnd: number;
  selectedBucketMs: number;
  onToggle: (key: FilterKey, row: UsageRow) => void;
  onDetails: (kind: 'app' | 'host', row: UsageRow, anchor: DOMRect) => void;
}) {
  return (
    <>
      {view === 'usage' ? (
        <div className={`usage-columns ${filterOpen ? 'three-columns' : ''}`}>
          {!filterOpen && (
            <UsageColumn
              title="Apps"
              kind="apps"
              rows={apps}
              selected={filters.app}
              select={(row) => onToggle('app', row)}
              details={(row, anchor) => onDetails('app', row, anchor)}
            />
          )}
          <UsageColumn
            title="Hosts"
            kind="hosts"
            rows={usage.hosts}
            selected={filters.host}
            select={(row) => onToggle('host', row)}
            details={(row, anchor) => onDetails('host', row, anchor)}
          />
          <UsageColumn
            title="Traffic Type"
            kind="services"
            rows={usage.services}
            selected={filters.service}
            select={(row) => onToggle('service', row)}
            details={() => {}}
          />
          <UsageColumn
            title="Countries"
            kind="countries"
            rows={usage.countries}
            selected={filters.country}
            select={(row) => onToggle('country', row)}
            details={() => {}}
          />
        </div>
      ) : (
        <div className="graph-view" aria-label={hasFilters ? 'Filtered traffic' : 'All applications'}>
          <TrafficChart
            large
            points={selectedHistory}
            start={selectedStart}
            end={selectedEnd}
            bucketMs={selectedBucketMs}
            loading={loading}
            unavailable={queryError !== null}
          />
        </div>
      )}
      {view === 'usage' && (loading || queryError) && (
        <span className="query-state" aria-live="polite">
          {loading ? 'Updating traffic…' : 'Unable to load traffic.'}
        </span>
      )}
    </>
  );
}
