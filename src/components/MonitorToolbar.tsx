import { Activity, Columns3, ExternalLink, Filter, Pause, Play, RotateCcw, Square } from 'lucide-react';
import { RangeControl } from './RangeControl';
import { timeLabel } from './TrafficChart';
import type { Range, TimeSelection, TimeWindow, UsageView } from '../lib/types';
import { networkScopes, type Filters } from '../lib/usage';

export function MonitorToolbar({
  isHistory,
  filterOpen,
  hasFilters,
  onOpenFilters,
  selection,
  onResetSelection,
  network,
  view,
  onViewChange,
  connected,
  captureDisabled,
  captureLabel,
  onCapture,
  frozen,
  onTogglePause,
  loading,
  hasApps,
  onExport,
  range,
  period,
  onRangeChange,
}: {
  isHistory: boolean;
  filterOpen: boolean;
  hasFilters: boolean;
  onOpenFilters: () => void;
  selection: TimeSelection | null;
  onResetSelection: () => void;
  network: Filters['network'];
  view: UsageView;
  onViewChange: (view: UsageView) => void;
  connected: boolean;
  captureDisabled: boolean;
  captureLabel: string;
  onCapture: () => void;
  frozen: boolean;
  onTogglePause: () => void;
  loading: boolean;
  hasApps: boolean;
  onExport: () => void;
  range: Range;
  period: TimeWindow | null;
  onRangeChange: (range: Range, period: TimeWindow | null) => void;
}) {
  return (
    <div className="toolbar">
      <div className="toolbar-left">
        {!filterOpen && (
          <button className={`pill-button ${hasFilters ? 'active' : ''}`} onClick={onOpenFilters} aria-expanded={false}>
            <Filter size={13} /> Filter
          </button>
        )}
        {selection && (
          <button
            className="icon-button"
            title="Reset time selection"
            aria-label="Reset time selection"
            onClick={onResetSelection}
          >
            <RotateCcw size={16} />
          </button>
        )}
        <span className="scope-label" title={networkScopes[network ?? 'all'].description}>
          {[
            networkScopes[network ?? 'all'].label,
            selection
              ? `${timeLabel(selection.since, true)} – ${timeLabel(selection.until, true)}`
              : isHistory
                ? 'Recorded usage'
                : '',
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </div>
      <div className="view-switch" aria-label="Display mode">
        <button
          className={view === 'graph' ? 'active' : ''}
          onClick={() => onViewChange('graph')}
          aria-label="Graph view"
          title="Graph view"
          aria-pressed={view === 'graph'}
        >
          <Activity size={24} strokeWidth={1.3} />
        </button>
        <button
          className={view === 'usage' ? 'active' : ''}
          onClick={() => onViewChange('usage')}
          aria-label="Usage view"
          title="Usage view"
          aria-pressed={view === 'usage'}
        >
          <Columns3 size={23} strokeWidth={1.3} />
        </button>
      </div>
      <div className="toolbar-right">
        <button
          className="capture-control"
          disabled={captureDisabled}
          onClick={onCapture}
          aria-label={connected ? 'Stop monitoring' : 'Start monitoring'}
          title={connected ? 'Stop monitoring' : 'Start monitoring'}
        >
          {connected ? <Square size={11} /> : <Play size={13} />}
          <span>{captureLabel}</span>
        </button>
        <button
          className="icon-button round"
          onClick={onTogglePause}
          aria-label={frozen ? 'Resume live view' : 'Pause live view'}
          title={frozen ? 'Resume live view' : 'Pause display'}
        >
          {frozen ? <Play size={14} /> : <Pause size={14} />}
        </button>
        <button
          className="icon-button round"
          aria-label="Export"
          title="Export selected usage to CSV"
          disabled={loading || !hasApps}
          onClick={onExport}
        >
          <ExternalLink size={17} />
        </button>
        <RangeControl range={range} period={period} onChange={onRangeChange} />
      </div>
    </div>
  );
}
