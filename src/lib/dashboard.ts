import type { AppGroup, AppTraffic, CaptureStatus, Connection, Rates } from './types';
import { appKey, type Filters, type UsageRow, type UsageSummary } from './usage';

export interface UsageDetail {
  kind: 'app' | 'host';
  row: UsageRow;
  anchor: DOMRect;
}

export interface CaptureControls {
  disabled: boolean;
  label: string;
}

export function captureControls(
  desktop: boolean,
  busy: boolean,
  capture: { connected: boolean; captureStatus: CaptureStatus },
): CaptureControls {
  const disabled = !desktop || busy || capture.captureStatus === 'starting' || capture.captureStatus === 'stopping';
  const label =
    capture.captureStatus === 'starting'
      ? 'Starting…'
      : capture.captureStatus === 'stopping'
        ? 'Stopping…'
        : busy
          ? capture.connected
            ? 'Stopping…'
            : 'Starting…'
          : capture.connected
            ? 'Monitoring'
            : 'Start monitoring';
  return { disabled, label };
}

export function hasActiveFilters(filters: Filters): boolean {
  return Object.values(filters).some((value) => !!value && value !== 'all' && value !== 'both');
}

export function sumUsage(rows: Pick<UsageRow, 'upload' | 'download'>[]): Rates {
  return rows.reduce((sum, row) => ({ upload: sum.upload + row.upload, download: sum.download + row.download }), {
    upload: 0,
    download: 0,
  });
}

export function sumRates(rates: Iterable<Rates>): Rates {
  return [...rates].reduce(
    (sum, rate) => ({ upload: sum.upload + rate.upload, download: sum.download + rate.download }),
    { upload: 0, download: 0 },
  );
}

export function selectAppDetails(
  detail: UsageDetail | null,
  allUsage: UsageSummary,
  liveGroups: AppGroup[],
): AppGroup | null {
  if (detail?.kind !== 'app') return null;
  const selectedRow = allUsage.apps.find((app) => app.id === detail.row.id) ?? detail.row;
  const matchingLive = liveGroups.find((app) => appKey(app) === detail.row.id);
  return selectedRow.app
    ? {
        ...selectedRow.app,
        uploadBytes: selectedRow.upload,
        downloadBytes: selectedRow.download,
        members: matchingLive?.members ?? [selectedRow.app.id],
        pids: matchingLive?.pids ?? [selectedRow.app.pid],
        rates: matchingLive?.rates ?? { upload: 0, download: 0 },
      }
    : null;
}

export function filterConnections(
  connections: Connection[],
  processes: AppTraffic[],
  applications: AppTraffic[],
  filters: Filters,
): Connection[] {
  return connections.filter((row) => {
    const app = processes.find((candidate) => candidate.id === row.appId);
    const display = (app && applications.find((candidate) => appKey(candidate) === appKey(app))) || app;
    return (
      (!filters.app || (app && appKey(app) === filters.app)) &&
      (!filters.query ||
        `${app?.name} ${app?.path ?? ''} ${display?.description ?? ''} ${display?.productName ?? ''} ${row.localAddress} ${row.remoteAddress} ${row.protocol}`
          .toLowerCase()
          .includes(filters.query.toLowerCase()))
    );
  });
}
