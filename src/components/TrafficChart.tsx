import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { formatBytes } from '../lib/traffic';
import type { HistoryPoint, TimeSelection } from '../lib/types';
import { selectionBounds } from '../lib/usage';
import { chartGeometry } from '../lib/chart';

export const timeLabel = (timestamp: number, seconds = false) =>
  new Date(timestamp).toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    ...(seconds ? { second: '2-digit' } : {}),
  });
const units = { B: 1, KB: 1000, MB: 1_000_000, GB: 1_000_000_000 } as const;

export function TrafficChart({
  points,
  start,
  end,
  large = false,
  selection,
  onSelect,
  bucketMs = 1000,
  loading = false,
  unavailable = false,
}: {
  points: HistoryPoint[];
  start: number;
  end: number;
  large?: boolean;
  bucketMs?: number;
  loading?: boolean;
  unavailable?: boolean;
  selection?: TimeSelection | null;
  onSelect?: (selection: TimeSelection | null) => void;
}) {
  const id = useId().replaceAll(':', '');
  const [hover, setHover] = useState<number | null>(null);
  const [drag, setDrag] = useState<[number, number] | null>(null);
  const [autoScale, setAutoScale] = useState(true);
  const [manualMaximum, setManualMaximum] = useState<number | null>(null);
  const [unit, setUnit] = useState<keyof typeof units>('MB');
  const [scaleOpen, setScaleOpen] = useState(false);
  const scaleButton = useRef<HTMLButtonElement>(null);
  const scalePanel = useRef<HTMLDivElement>(null);
  const scaleId = `${id}-scale`;
  useEffect(() => {
    const panel = scalePanel.current;
    if (!panel) return;
    const place = () => {
      const trigger = scaleButton.current;
      if (!trigger || !panel.matches(':popover-open')) return;
      const rect = trigger.getBoundingClientRect();
      panel.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - panel.offsetWidth - 8))}px`;
      panel.style.top = `${rect.bottom + 6}px`;
    };
    const onToggle = () => {
      const open = panel.matches(':popover-open');
      setScaleOpen(open);
      if (open) place();
    };
    panel.addEventListener('toggle', onToggle);
    window.addEventListener('resize', place);
    return () => {
      panel.removeEventListener('toggle', onToggle);
      window.removeEventListener('resize', place);
    };
  }, []);
  const width = 1600,
    height = large ? 360 : 52,
    duration = Math.max(1, end - start);
  const automatic = chartGeometry(points, start, end, width, height, bucketMs, undefined, !large);
  const geometry = autoScale
    ? automatic
    : chartGeometry(points, start, end, width, height, bucketMs, manualMaximum ?? automatic.maximum, !large);
  const bucketLabel =
    geometry.bucketMs >= 86_400_000
      ? `${geometry.bucketMs / 86_400_000} day`
      : geometry.bucketMs >= 3_600_000
        ? `${geometry.bucketMs / 3_600_000} hour`
        : geometry.bucketMs >= 60_000
          ? `${geometry.bucketMs / 60_000} minute`
          : `${geometry.bucketMs / 1000} second`;
  const handles: [number, number] =
    drag ??
    (selection
      ? [
          Math.max(0, Math.min(100, ((selection.since - start) / duration) * 100)),
          Math.max(0, Math.min(100, ((selection.until - start) / duration) * 100)),
        ]
      : [0, 100]);
  const focus =
    hover === null || loading || unavailable
      ? null
      : (geometry.values.find((point) => hover >= point.timestamp && hover < point.timestamp + geometry.bucketMs) ??
        null);
  const x = (timestamp: number) => Math.max(0, Math.min(width, ((timestamp - start) / duration) * width));
  function change(index: 0 | 1, value: number, commit: boolean) {
    const next: [number, number] =
      index === 0
        ? [Math.max(0, Math.min(value, handles[1] - 1)), handles[1]]
        : [handles[0], Math.min(100, Math.max(value, handles[0] + 1))];
    if (commit) {
      onSelect?.(next[0] === 0 && next[1] === 100 ? null : selectionBounds(start, end, next));
      setDrag(null);
    } else setDrag(next);
  }
  return (
    <div className={`traffic-chart ${large ? 'large' : 'timeline'}`} aria-busy={loading}>
      {large && (
        <div className="graph-control-row">
          <div className="graph-scale-control">
            <button
              ref={scaleButton}
              type="button"
              className="graph-scale-trigger"
              aria-label="Graph scale"
              aria-haspopup="dialog"
              aria-expanded={scaleOpen}
              popoverTarget={scaleId}
            >
              <span className="graph-maximum" aria-label="Graph maximum">
                {formatBytes(geometry.maximum)}
              </span>
              <ChevronDown size={11} />
            </button>
            <div ref={scalePanel} id={scaleId} popover="auto" className="scale-popup">
              <label>
                <input
                  type="checkbox"
                  aria-label="Auto-Scale"
                  checked={autoScale}
                  onChange={(event) => {
                    setAutoScale(event.target.checked);
                    if (!event.target.checked) setManualMaximum(automatic.maximum);
                  }}
                />
                Auto-Scale
              </label>
              <p>Uncheck Auto-Scale to set the desired graph scale manually.</p>
              {!autoScale && (
                <div className="manual-scale">
                  <input
                    type="number"
                    aria-label="Manual graph maximum"
                    min="0.000001"
                    step="any"
                    value={(manualMaximum ?? automatic.maximum) / units[unit]}
                    onChange={(event) => setManualMaximum(Math.max(1, Number(event.target.value) * units[unit]))}
                  />
                  <select
                    aria-label="Scale unit"
                    value={unit}
                    onChange={(event) => setUnit(event.target.value as keyof typeof units)}
                  >
                    {Object.keys(units).map((value) => (
                      <option key={value}>{value}</option>
                    ))}
                  </select>
                </div>
              )}
              <small>Recorded bytes per {bucketLabel} bucket.</small>
            </div>
          </div>
          <span className="graph-top-rule" />
        </div>
      )}
      <div className="plot-area">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={large ? 'Traffic graph' : 'Traffic timeline'}
          aria-description={`Recorded bytes per ${bucketLabel} ${large ? '' : 'display '}bucket. Unobserved intervals are gaps.`}
          onMouseLeave={() => setHover(null)}
          onMouseMove={(event) => {
            const bounds = event.currentTarget.getBoundingClientRect();
            setHover(start + ((event.clientX - bounds.left) / Math.max(1, bounds.width)) * duration);
          }}
        >
          <defs>
            <clipPath id={`${id}-clip`}>
              <rect width={width} height={height} />
            </clipPath>
            <linearGradient id={`${id}-down`} x1="0" y1="0" x2="0" y2={height} gradientUnits="userSpaceOnUse">
              <stop offset="0" stopColor="var(--down-fill-start)" stopOpacity=".82" />
              <stop offset="1" stopColor="var(--down-fill-end)" stopOpacity=".40" />
            </linearGradient>
            <linearGradient id={`${id}-up`} x1="0" y1="0" x2="0" y2={height} gradientUnits="userSpaceOnUse">
              <stop offset="0" stopColor="var(--up-fill-start)" stopOpacity=".50" />
              <stop offset="1" stopColor="var(--up-fill-end)" stopOpacity=".50" />
            </linearGradient>
          </defs>
          <g clipPath={`url(#${id}-clip)`}>
            {!large && (selection || drag) && (
              <rect
                x={(width * handles[0]) / 100}
                width={(width * (handles[1] - handles[0])) / 100}
                height={height}
                fill="var(--summary)"
              />
            )}
            {(large ? [0, 1] : [1]).map((scale) => (
              <line key={scale} x1="0" x2={width} y1={height * scale} y2={height * scale} className="graph-grid" />
            ))}
            <path d={geometry.down} className="download-area" fill={`url(#${id}-down)`} />
            <path d={geometry.up} className="upload-area" fill={`url(#${id}-up)`} />
            {!large && onSelect && (
              <>
                <rect className="overview-mask" width={(width * handles[0]) / 100} height={height} />
                <rect
                  className="overview-mask"
                  x={(width * handles[1]) / 100}
                  width={(width * (100 - handles[1])) / 100}
                  height={height}
                />
              </>
            )}
            {focus && <line x1={x(focus.timestamp)} x2={x(focus.timestamp)} y1="0" y2={height} className="crosshair" />}
          </g>
        </svg>
        {focus && (
          <div className="graph-tooltip">
            {timeLabel(focus.timestamp, true)}
            <span className="down-text">↓ {formatBytes(focus.down)}</span>
            <span className="up-text">↑ {formatBytes(focus.up)}</span>
            <small>Recorded {bucketLabel} bucket bytes</small>
          </div>
        )}
        {large && (loading || unavailable || !geometry.values.length) && (
          <span className="graph-empty">
            {loading
              ? 'Updating traffic…'
              : unavailable
                ? 'Unable to load traffic.'
                : 'No recorded traffic in this interval.'}
          </span>
        )}
        <div className="time-ticks">
          {Array.from({ length: 15 }, (_, i) => {
            const timestamp = start + (duration * i) / 14;
            return (
              <span key={i}>
                {duration >= 86_400_000
                  ? new Date(timestamp).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })
                  : timeLabel(timestamp, duration <= 10_800_000)}
              </span>
            );
          })}
        </div>
        {onSelect && (
          <div className="selection-track">
            <span className="selection-fill" style={{ left: `${handles[0]}%`, right: `${100 - handles[1]}%` }} />
            {([0, 1] as const).map((index) => (
              <input
                key={index}
                type="range"
                min="0"
                max="100"
                step="1"
                value={handles[index]}
                aria-label={index === 0 ? 'Selection start' : 'Selection end'}
                onChange={(event) => change(index, Number(event.target.value), false)}
                onPointerUp={(event) => change(index, Number(event.currentTarget.value), true)}
                onPointerCancel={() => setDrag(null)}
                onKeyUp={(event) => {
                  if (
                    ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(
                      event.key,
                    )
                  )
                    change(index, Number(event.currentTarget.value), true);
                }}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
