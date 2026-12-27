import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Layers } from 'lucide-react';
import { AppIcon, CountryFlag } from './AppIcon';
import { formatBytes } from '../lib/traffic';
import { showNativeMenu, type NativeMenuItem } from '../lib/menu';
import { copyText, useRovingRows } from '../lib/roving';
import type { UsageRow } from '../lib/usage';

export function UsageColumn({
  title,
  kind,
  rows,
  selected,
  select,
  details,
}: {
  title: string;
  kind: 'apps' | 'hosts' | 'services' | 'countries';
  rows: UsageRow[];
  selected?: string;
  select: (row: UsageRow) => void;
  details: (row: UsageRow, anchor: DOMRect) => void;
}) {
  const [sort, setSort] = useState<'usage' | 'name'>('usage');
  const [expanded, setExpanded] = useState(false);
  const [slots, setSlots] = useState(1);
  const body = useRef<HTMLDivElement>(null);
  const listId = useId();
  const ordered = useMemo(
    () => (sort === 'name' ? [...rows].sort((a, b) => a.label.localeCompare(b.label)) : rows),
    [rows, sort],
  );
  const maximum = rows.reduce((maximum, row) => Math.max(maximum, row.upload + row.download), 1);
  const overflow = ordered.length > slots;
  const visibleCount = overflow ? Math.max(0, slots - 1) : ordered.length;
  const visible = expanded ? ordered : ordered.slice(0, visibleCount);
  const hidden = ordered.slice(visibleCount);
  const hiddenUsage = hidden.reduce(
    (sum, row) => ({ upload: sum.upload + row.upload, download: sum.download + row.download }),
    { upload: 0, download: 0 },
  );
  const hiddenMaximum = Math.max(maximum, hiddenUsage.upload + hiddenUsage.download);

  function openRowMenu(row: UsageRow, anchor: DOMRect, position: { x: number; y: number }) {
    const items: NativeMenuItem[] = [{ id: 'filter', label: `Filter by ${row.label}` }];
    if (kind === 'apps' || kind === 'hosts') items.push({ id: 'details', label: 'View details' });
    void showNativeMenu(items, position).then((action) => {
      if (action === 'filter') select(row);
      else if (action === 'details') details(row, anchor);
    });
  }

  const roving = useRovingRows<HTMLButtonElement>({
    count: visible.length,
    page: Math.max(1, slots - 1),
    onCopy: (index) => {
      const row = visible[index];
      if (row) copyText(`${row.label}\t${formatBytes(row.upload + row.download)}`);
    },
    onContextMenu: (index, element) => {
      const row = visible[index];
      if (!row) return;
      const rect = element.getBoundingClientRect();
      openRowMenu(row, rect, { x: rect.left + 24, y: rect.bottom });
    },
  });

  useLayoutEffect(() => {
    const element = body.current;
    if (!element) return;
    const measure = () => {
      const height = parseFloat(getComputedStyle(element).getPropertyValue('--row-height'));
      if (!(height > 0)) return;
      const capacity = Math.max(1, Math.floor(element.getBoundingClientRect().height / height));
      const count = Number(element.dataset.count);
      const limit = count > capacity ? Math.max(0, capacity - 1) : count;
      const active = document.activeElement;
      const focused =
        active instanceof HTMLElement && element.contains(active)
          ? active.closest<HTMLElement>('[data-row-index]')
          : null;
      // Expand before a resize can unmount the currently focused row.
      if (focused && Number(focused.dataset.rowIndex) >= limit) setExpanded(true);
      setSlots(capacity);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (
      expanded &&
      active instanceof HTMLElement &&
      body.current?.contains(active) &&
      active.closest('[data-row-index]')
    )
      active.scrollIntoView({ block: 'nearest' });
  }, [expanded, slots]);

  return (
    <section className={`usage-column ${kind}`} aria-label={title}>
      <div className="column-heading">
        <h2>
          <button
            type="button"
            className="column-sort"
            title={`Sort by ${sort === 'usage' ? 'name' : 'usage'}`}
            onClick={() => setSort(sort === 'usage' ? 'name' : 'usage')}
          >
            <span>{title}</span>
            {sort === 'usage' ? (
              <ChevronDown size={12} aria-hidden="true" />
            ) : (
              <ChevronUp size={12} aria-hidden="true" />
            )}
          </button>
        </h2>
      </div>
      <div className="column-body" ref={body} data-count={rows.length}>
        <div className={`column-list ${expanded ? 'expanded' : 'collapsed'}`} id={listId}>
          {visible.map((row, index) => (
            <div
              className={`usage-row ${selected === row.id ? 'selected' : ''}`}
              data-row-index={index}
              key={row.id}
              onContextMenu={(event) => {
                event.preventDefault();
                const rect = event.currentTarget.getBoundingClientRect();
                const anchor =
                  event.currentTarget.querySelector<HTMLElement>('.usage-hit')?.getBoundingClientRect() ?? rect;
                openRowMenu(row, anchor, {
                  x: event.clientX || rect.left + 24,
                  y: event.clientY || rect.top + rect.height / 2,
                });
              }}
            >
              <button
                {...roving.rowProps(index)}
                className="usage-hit"
                aria-label={
                  kind === 'apps' || kind === 'hosts' ? `View ${row.label} details` : `Filter by ${row.label}`
                }
                onClick={(event) => {
                  roving.setActiveIndex(index);
                  if (kind === 'apps' || kind === 'hosts') details(row, event.currentTarget.getBoundingClientRect());
                  else select(row);
                }}
                title={row.hint ?? row.label}
              >
                {kind === 'apps' && <AppIcon name={row.app?.name ?? row.label} path={row.app?.path} />}
                {(kind === 'hosts' || kind === 'countries') && <CountryFlag code={row.country} />}
                <span className="row-content">
                  <span className="row-description">
                    <span className="row-label">{row.label}</span>
                    <span className="row-total">{formatBytes(row.upload + row.download)}</span>
                  </span>
                  <span className="usage-bar">
                    <i className="download-fill" style={{ width: `${(row.download / maximum) * 100}%` }} />
                    <i className="upload-fill" style={{ width: `${(row.upload / maximum) * 100}%` }} />
                  </span>
                </span>
                {kind === 'apps' && <CountryFlag code={row.country} />}
                {kind === 'hosts' && row.app && <AppIcon name={row.app.name} path={row.app.path} />}
                {kind === 'hosts' && (row.appCount ?? 0) > 1 && (
                  <span
                    className="host-app-count"
                    role="img"
                    aria-label={`${row.appCount} applications use this host`}
                    title={`${row.appCount} applications use this host`}
                  >
                    <Layers size={13} aria-hidden="true" />
                    <small>{row.appCount! > 99 ? '99+' : row.appCount}</small>
                  </span>
                )}
              </button>
            </div>
          ))}
          {!rows.length && <p className="column-empty">No traffic in this selection</p>}
        </div>
        {(overflow || expanded) && (
          <div className="usage-row overflow-row">
            <button
              className="usage-hit overflow-toggle"
              aria-label={expanded ? `Show fewer ${title}` : `Show ${hidden.length} more ${title}`}
              aria-expanded={expanded}
              aria-controls={listId}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? <ChevronUp size={13} aria-hidden="true" /> : <ChevronDown size={13} aria-hidden="true" />}
              <span className="row-content">
                <span className="row-description">
                  <span className="row-label">{expanded ? 'Show fewer' : `+${hidden.length} more`}</span>
                  {!expanded && (
                    <span className="row-total">{formatBytes(hiddenUsage.upload + hiddenUsage.download)}</span>
                  )}
                </span>
                {!expanded && (
                  <span className="usage-bar">
                    <i
                      className="download-fill"
                      style={{ width: `${(hiddenUsage.download / hiddenMaximum) * 100}%` }}
                    />
                    <i className="upload-fill" style={{ width: `${(hiddenUsage.upload / hiddenMaximum) * 100}%` }} />
                  </span>
                )}
              </span>
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
