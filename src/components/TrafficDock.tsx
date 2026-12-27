import { ArrowDown, ArrowUp, Bell } from 'lucide-react';
import { TrafficChart } from './TrafficChart';
import { formatBytes } from '../lib/traffic';
import { networkScopes, type summarize } from '../lib/usage';
import type { HistoryPoint, Rates, TimeSelection } from '../lib/types';

export function TrafficDock({
  totals,
  rates,
  usage,
  history,
  start,
  end,
  selection,
  onSelect,
  loading = false,
  unavailable = false,
  bucketMs = 1000,
}: {
  totals: Rates;
  rates: Rates;
  usage: ReturnType<typeof summarize>;
  history: HistoryPoint[];
  start: number;
  end: number;
  selection: TimeSelection | null;
  onSelect: (value: TimeSelection | null) => void;
  loading?: boolean;
  unavailable?: boolean;
  bucketMs?: number;
}) {
  const total = loading || unavailable ? 0 : totals.upload + totals.download;
  const maximum = Math.max(1, usage.wan.upload + usage.wan.download, usage.lan.upload + usage.lan.download);
  const selectedBytes = (bytes: number) => (loading ? '…' : unavailable ? '—' : formatBytes(bytes));
  return (
    <footer className="traffic-dock" aria-busy={loading}>
      <div className="network-summary">
        <div className="transfer-summary">
          <div className="direction-total">
            <strong aria-label="Selected download total">{selectedBytes(totals.download)}</strong>
            <span title="Current overall download rate">{formatBytes(rates.download)}/s</span>
            <ArrowDown className="down-text" size={20} />
          </div>
          <div className="total-gauge">
            <svg viewBox="0 0 150 82" aria-hidden="true">
              <path d="M 9 76 A 66 66 0 0 1 141 76" className="gauge-track" />
              <path
                d="M 9 76 A 66 66 0 0 1 141 76"
                className="gauge-download"
                pathLength="100"
                strokeDasharray={`${total ? (totals.download / total) * 100 : 0} 100`}
              />
              <path
                d="M 9 76 A 66 66 0 0 1 141 76"
                className="gauge-upload"
                pathLength="100"
                strokeDasharray={`${total ? (totals.upload / total) * 100 : 0} 100`}
                strokeDashoffset={total ? (-totals.download / total) * 100 : 0}
              />
            </svg>
            <div>
              <Bell size={17} />
              <strong aria-label="Selected traffic total">{selectedBytes(total)}</strong>
            </div>
          </div>
          <div className="direction-total upload-total">
            <strong aria-label="Selected upload total">{selectedBytes(totals.upload)}</strong>
            <span title="Current overall upload rate">{formatBytes(rates.upload)}/s</span>
            <ArrowUp className="up-text" size={20} />
          </div>
        </div>
        <div className="network-bars">
          {(
            [
              ['WAN', usage.wan],
              ['LAN', usage.lan],
            ] as const
          ).map(([label, network]) => (
            <div key={label}>
              <span title={networkScopes[label === 'LAN' ? 'lan' : 'wan'].description}>{label}</span>
              <strong aria-label={`Selected ${label} total`}>{selectedBytes(network.upload + network.download)}</strong>
              <div className="network-bar">
                <i
                  className="download-fill"
                  style={{ width: `${loading || unavailable ? 0 : (network.download / maximum) * 100}%` }}
                />
                <i
                  className="upload-fill"
                  style={{ width: `${loading || unavailable ? 0 : (network.upload / maximum) * 100}%` }}
                />
              </div>
            </div>
          ))}
          {usage.unknown.upload + usage.unknown.download > 0 && (
            <small
              className="network-unclassified"
              title="Earlier captures or unresolved endpoints have application totals but no network classification."
            >
              Unclassified: {formatBytes(usage.unknown.upload + usage.unknown.download)}
            </small>
          )}
        </div>
      </div>
      <TrafficChart
        points={history}
        start={start}
        end={end}
        selection={selection}
        onSelect={onSelect}
        bucketMs={bucketMs}
        loading={loading}
        unavailable={unavailable}
      />
    </footer>
  );
}
