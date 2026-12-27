import { useEffect, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import {
  Activity,
  Columns3,
  Network,
  History,
  Settings2,
  Filter,
  ChevronDown,
  ExternalLink,
  Pause,
  Play,
  Square,
  RotateCcw,
  Info,
} from 'lucide-react';
import { AppDetails } from './components/AppDetails';
import { ConnectionsTable } from './components/ConnectionsTable';
import { Dropdown } from './components/Dropdown';
import { MenuSelect } from './components/MenuSelect';
import { TrafficFilters } from './components/TrafficFilters';
import { HostDetails } from './components/HostDetails';
import { UsageColumn } from './components/UsageColumn';
import { TrafficChart, timeLabel } from './components/TrafficChart';
import { TrafficDock } from './components/TrafficDock';
import { AboutDialog } from './components/AboutDialog';
import { RangeControl } from './components/RangeControl';
import { WindowControls } from './components/WindowControls';
import { reportDesktopError } from './lib/desktop';
import { formatBytes, groupApps } from './lib/traffic';
import {
  appKey,
  completeFlows,
  matches,
  networkScopes,
  summarize,
  type FilterDimension,
  type Filters,
  type UsageRow,
} from './lib/usage';
import {
  desktop,
  exportCsv,
  openDatabaseFolder,
  setCloseToTray,
  setRetention,
  setUiScale,
  startCollector,
  stopCollector,
  systemTextScale,
  useMonitor,
  windowBackdrop,
} from './lib/backend';
import type { AppGroup, Range, TimeSelection, TimeWindow } from './lib/types';

type Page = 'monitor' | 'connections' | 'history' | 'settings';
const facetKeys = { apps: 'app', publishers: 'publisher', services: 'service', countries: 'country' } as const;
type Detail = { kind: 'app' | 'host'; row: UsageRow; anchor: DOMRect };
const tabs = [
  { id: 'monitor', label: 'Traffic Monitor', icon: Activity },
  { id: 'connections', label: 'Connections', icon: Network },
  { id: 'history', label: 'Usage History', icon: History },
  { id: 'settings', label: 'Settings', icon: Settings2 },
] as const;
const manualUiScales = [
  { value: '1', label: '100%' },
  { value: '1.15', label: '115%' },
  { value: '1.3', label: '130%' },
  { value: '1.5', label: '150%' },
];

export default function App() {
  const [page, setPage] = useState<Page>('monitor');
  const [view, setView] = useState<'usage' | 'graph'>('usage');
  const [range, setRange] = useState<Range>('five');
  const [period, setPeriod] = useState<TimeWindow | null>(null);
  const [selection, setSelection] = useState<TimeSelection | null>(null);
  const [filters, setFilters] = useState<Filters>({});
  const [filterOpen, setFilterOpen] = useState(false);
  const [dimension, setDimension] = useState<FilterDimension>('apps');
  const [pausedAt, setPausedAt] = useState<number | null>(null);
  const frozen = pausedAt !== null;
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [about, setAbout] = useState(false);
  const [closeToTray, setCloseToTrayState] = useState(() => {
    try {
      return window.localStorage.getItem('lumetally.closeToTray') !== 'false';
    } catch {
      return true;
    }
  });
  const [copiedPath, setCopiedPath] = useState(false);
  const [uiScale, setUiScaleState] = useState(() => {
    try {
      const stored = window.localStorage.getItem('lumetally.uiScale');
      return stored === 'auto' || manualUiScales.some((option) => option.value === stored) ? stored! : 'auto';
    } catch {
      return 'auto';
    }
  });
  const [systemScale, setSystemScale] = useState<number | null>(null);
  const monitor = useMonitor(range, pausedAt, selection, filters, period);
  const captureDisabled =
    !desktop || busy || monitor.captureStatus === 'starting' || monitor.captureStatus === 'stopping';
  const captureLabel =
    monitor.captureStatus === 'starting'
      ? 'Starting…'
      : monitor.captureStatus === 'stopping'
        ? 'Stopping…'
        : busy
          ? monitor.connected
            ? 'Stopping…'
            : 'Starting…'
          : monitor.connected
            ? 'Monitoring'
            : 'Start monitoring';
  const flows = completeFlows(monitor.flows ?? [], monitor.applications);
  const filteredFlows = flows.filter((flow) => matches(flow, filters));
  const usage = summarize(filteredFlows, filters.direction);
  const allUsage = summarize(flows);
  const filterOptions = summarize(
    flows.filter((flow) => matches(flow, { ...filters, [facetKeys[dimension]]: undefined })),
    filters.direction,
  );
  const activeFilters = Object.entries(filters).filter(([, value]) => !!value && value !== 'all' && value !== 'both');
  const hasFilters = activeFilters.length > 0;
  const apps = usage.apps;
  const totals = apps.reduce(
    (sum, app) => ({ upload: sum.upload + app.upload, download: sum.download + app.download }),
    { upload: 0, download: 0 },
  );
  const currentRates = [...monitor.appRates.values()].reduce(
    (sum, rate) => ({ upload: sum.upload + rate.upload, download: sum.download + rate.download }),
    { upload: 0, download: 0 },
  );
  const processes = monitor.frame?.apps ?? [];
  const liveGroups = groupApps(processes, monitor.appRates);
  const selectedRow =
    detail?.kind === 'app' ? (allUsage.apps.find((app) => app.id === detail.row.id) ?? detail.row) : null;
  const matchingLive = liveGroups.find((app) => appKey(app) === detail?.row.id);
  const selectedApp: AppGroup | null = selectedRow?.app
    ? {
        ...selectedRow.app,
        uploadBytes: selectedRow.upload,
        downloadBytes: selectedRow.download,
        members: matchingLive?.members ?? [selectedRow.app.id],
        pids: matchingLive?.pids ?? [selectedRow.app.pid],
        rates: matchingLive?.rates ?? { upload: 0, download: 0 },
      }
    : null;
  const connections = (monitor.frame?.connections ?? []).filter((row) => {
    const app = processes.find((app) => app.id === row.appId);
    const display = (app && monitor.applications.find((candidate) => appKey(candidate) === appKey(app))) || app;
    return (
      (!filters.app || (app && appKey(app) === filters.app)) &&
      (!filters.query ||
        `${app?.name} ${app?.path ?? ''} ${display?.description ?? ''} ${display?.productName ?? ''} ${row.localAddress} ${row.remoteAddress} ${row.protocol}`
          .toLowerCase()
          .includes(filters.query.toLowerCase()))
    );
  });

  useEffect(() => {
    if (!desktop) return;
    void setCloseToTray(closeToTray).catch((error) => void reportDesktopError('settings', error));
  }, [closeToTray]);

  useEffect(() => {
    if (!desktop) return;
    let cancelled = false;
    function refresh() {
      void systemTextScale().then((scale) => {
        if (!cancelled) setSystemScale(scale);
      });
    }
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', refresh);
    };
  }, []);

  const effectiveScale = uiScale === 'auto' ? systemScale : Number(uiScale);
  useEffect(() => {
    if (!desktop || effectiveScale === null) return;
    void setUiScale(effectiveScale).catch((error) => void reportDesktopError('settings', error));
  }, [effectiveScale]);

  useEffect(() => {
    let cancelled = false;
    void windowBackdrop().then((enabled) => {
      if (!cancelled && enabled) document.documentElement.classList.add('mica');
    });
    return () => {
      cancelled = true;
      document.documentElement.classList.remove('mica');
    };
  }, []);

  useEffect(() => {
    if (!copiedPath) return;
    const timer = setTimeout(() => setCopiedPath(false), 2000);
    return () => clearTimeout(timer);
  }, [copiedPath]);

  const exportRef = useRef(exportData);
  useEffect(() => {
    exportRef.current = exportData;
  });

  useEffect(() => {
    function isTyping(target: EventTarget | null) {
      return (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLElement && target.isContentEditable)
      );
    }
    function focusSearch() {
      requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.filter-search input')?.focus());
    }
    function onKey(event: KeyboardEvent) {
      if (document.querySelector('dialog[open]') || document.querySelector(':popover-open')) return;
      const typing = isTyping(event.target);
      const mod = event.ctrlKey || event.metaKey;
      if (mod && !event.altKey && event.key.toLowerCase() === 'f') {
        if (page === 'monitor' || page === 'history') {
          event.preventDefault();
          setFilterOpen(true);
          focusSearch();
        }
        return;
      }
      if (mod && event.key === ',') {
        event.preventDefault();
        navigate('settings');
        return;
      }
      if (event.key === 'F1') {
        event.preventDefault();
        setAbout(true);
        return;
      }
      if (mod && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'e') {
        if (!typing && !monitor.loading && apps.length) {
          event.preventDefault();
          void exportRef.current();
        }
        return;
      }
      if (event.key === '/' && !typing && !mod && (page === 'monitor' || page === 'history')) {
        event.preventDefault();
        setFilterOpen(true);
        focusSearch();
        return;
      }
      if (
        event.key === ' ' &&
        !typing &&
        !mod &&
        (page === 'monitor' || page === 'history') &&
        !(event.target instanceof HTMLButtonElement) &&
        !(event.target instanceof HTMLSelectElement) &&
        !(event.target instanceof HTMLAnchorElement)
      ) {
        event.preventDefault();
        setPausedAt(frozen ? null : monitor.windowEnd);
        return;
      }
      if (event.key === 'Escape' && filterOpen) {
        event.preventDefault();
        setFilterOpen(false);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [page, filterOpen, frozen, monitor.loading, monitor.windowEnd, apps.length, range, selection, filters, period]);

  useEffect(() => {
    if (!desktop) return;
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    void listen<string>('lumetally://navigate', (event) => {
      if (!cancelled && event.payload === 'settings') {
        setPage('settings');
        setDetail(null);
      }
    })
      .then((remove) => {
        if (cancelled) remove();
        else unlisten = remove;
      })
      .catch((error) => {
        if (!cancelled) void reportDesktopError('window-controls', error);
      });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  function navigate(next: Page) {
    setPage(next);
    setDetail(null);
    if (next === 'history') {
      setRange('day');
      setPeriod(null);
      setSelection(null);
    }
  }
  async function capture() {
    if (captureDisabled) return;
    setBusy(true);
    setPausedAt(null);
    try {
      if (monitor.connected) await stopCollector();
      else await startCollector();
    } catch (error) {
      void reportDesktopError('capture', error);
    } finally {
      setBusy(false);
    }
  }
  async function exportData() {
    try {
      await exportCsv(
        range,
        apps.flatMap((row) => (row.app ? [{ ...row.app, uploadBytes: row.upload, downloadBytes: row.download }] : [])),
        selection,
        filters,
        { start: monitor.windowStart, end: monitor.windowEnd },
      );
    } catch (error) {
      void reportDesktopError('export', error);
    }
  }
  async function updateRetention(days: number) {
    try {
      await setRetention(days);
    } catch (error) {
      void reportDesktopError('retention', error);
    }
  }
  function closeFilters() {
    setFilterOpen(false);
    setFilters({});
    setDimension('apps');
  }
  function toggleFilter(key: 'app' | 'host' | 'service' | 'country', row: UsageRow) {
    setFilterOpen(true);
    setDimension(key === 'service' ? 'services' : key === 'country' ? 'countries' : 'apps');
    setFilters((previous) => ({ ...previous, [key]: previous[key] === row.id ? undefined : row.id }));
  }
  function changeDimension(next: FilterDimension) {
    setDimension(next);
    setFilters((previous) => ({ network: previous.network, direction: previous.direction, query: previous.query }));
  }
  function changeCloseToTray(enabled: boolean) {
    setCloseToTrayState(enabled);
    try {
      window.localStorage.setItem('lumetally.closeToTray', String(enabled));
    } catch {
      // Persistence is best-effort in restricted webviews.
    }
  }
  async function copyDatabasePath() {
    if (!monitor.databasePath) return;
    try {
      await navigator.clipboard.writeText(monitor.databasePath);
      setCopiedPath(true);
    } catch {
      setCopiedPath(false);
    }
  }
  async function openFolder() {
    try {
      await openDatabaseFolder();
    } catch (error) {
      void reportDesktopError('settings', error);
    }
  }
  function changeUiScale(value: string) {
    setUiScaleState(value);
    try {
      window.localStorage.setItem('lumetally.uiScale', value);
    } catch {
      // Persistence is best-effort in restricted webviews.
    }
  }

  return (
    <div className="desktop-shell">
      <header className="app-header">
        <WindowControls />
        <Dropdown
          triggerClassName="app-menu"
          triggerAriaLabel="Application menu"
          triggerContent={
            <>
              <span className="app-menu-title">
                Lumetally <ChevronDown size={11} />
              </span>
              <small>NETWORK MONITOR</small>
            </>
          }
          items={[
            {
              id: 'capture',
              label: monitor.connected ? 'Stop monitoring' : 'Start monitoring',
              enabled: !captureDisabled,
            },
            { separator: true },
            { id: 'settings', label: 'Settings', accelerator: 'Ctrl+,' },
            { id: 'about', label: 'About Lumetally', accelerator: 'F1' },
          ]}
          onSelect={(action) => {
            if (action === 'capture') void capture();
            else if (action === 'settings') navigate('settings');
            else if (action === 'about') setAbout(true);
          }}
        />
        <nav className="main-tabs" aria-label="Main navigation">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              className={page === tab.id ? 'active' : ''}
              aria-current={page === tab.id ? 'page' : undefined}
              onClick={() => navigate(tab.id)}
            >
              <tab.icon size={25} strokeWidth={1.8} />
              <span>{tab.label}</span>
            </button>
          ))}
        </nav>
        <button
          className="header-info"
          aria-label="About Lumetally"
          title="About Lumetally"
          onClick={() => setAbout(true)}
        >
          <Info size={18} />
        </button>
      </header>

      <div
        className={`content-workspace ${(page === 'monitor' || page === 'history') && filterOpen ? 'filtering' : ''}`}
      >
        {(page === 'monitor' || page === 'history') && filterOpen && (
          <TrafficFilters
            dimension={dimension}
            filters={filters}
            rows={filterOptions[dimension]}
            onDimension={changeDimension}
            onChange={setFilters}
            onClose={closeFilters}
            onSelect={(row) => setFilters((previous) => ({ ...previous, [facetKeys[dimension]]: row?.id }))}
          />
        )}
        <div className="page-body">
          {(page === 'monitor' || page === 'history') && (
            <div className="toolbar">
              <div className="toolbar-left">
                {!filterOpen && (
                  <button
                    className={`pill-button ${hasFilters ? 'active' : ''}`}
                    onClick={() => setFilterOpen(true)}
                    aria-expanded={false}
                  >
                    <Filter size={13} /> Filter
                  </button>
                )}
                {selection && (
                  <button
                    className="icon-button"
                    title="Reset time selection"
                    aria-label="Reset time selection"
                    onClick={() => setSelection(null)}
                  >
                    <RotateCcw size={16} />
                  </button>
                )}
                <span className="scope-label" title={networkScopes[filters.network ?? 'all'].description}>
                  {[
                    networkScopes[filters.network ?? 'all'].label,
                    selection
                      ? `${timeLabel(selection.since, true)} – ${timeLabel(selection.until, true)}`
                      : page === 'history'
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
                  onClick={() => setView('graph')}
                  aria-label="Graph view"
                  title="Graph view"
                  aria-pressed={view === 'graph'}
                >
                  <Activity size={24} strokeWidth={1.3} />
                </button>
                <button
                  className={view === 'usage' ? 'active' : ''}
                  onClick={() => setView('usage')}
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
                  onClick={() => void capture()}
                  aria-label={monitor.connected ? 'Stop monitoring' : 'Start monitoring'}
                  title={monitor.connected ? 'Stop monitoring' : 'Start monitoring'}
                >
                  {monitor.connected ? <Square size={11} /> : <Play size={13} />}
                  <span>{captureLabel}</span>
                </button>
                <button
                  className="icon-button round"
                  onClick={() => setPausedAt(frozen ? null : monitor.windowEnd)}
                  aria-label={frozen ? 'Resume live view' : 'Pause live view'}
                  title={frozen ? 'Resume live view' : 'Pause display'}
                >
                  {frozen ? <Play size={14} /> : <Pause size={14} />}
                </button>
                <button
                  className="icon-button round"
                  aria-label="Export"
                  title="Export selected usage to CSV"
                  disabled={monitor.loading || !apps.length}
                  onClick={() => void exportData()}
                >
                  <ExternalLink size={17} />
                </button>
                <RangeControl
                  range={range}
                  period={period}
                  onChange={(next, value) => {
                    setRange(next);
                    setPeriod(value);
                    setSelection(null);
                  }}
                />
              </div>
            </div>
          )}

          <main
            id="main-content"
            className={
              page === 'settings'
                ? 'settings-content'
                : page === 'connections'
                  ? 'connections-content'
                  : 'monitor-content'
            }
            aria-busy={monitor.loading}
          >
            {(page === 'monitor' || page === 'history') &&
              (view === 'usage' ? (
                <div className={`usage-columns ${filterOpen ? 'three-columns' : ''}`}>
                  {!filterOpen && (
                    <UsageColumn
                      title="Apps"
                      kind="apps"
                      rows={apps}
                      selected={filters.app}
                      select={(row) => toggleFilter('app', row)}
                      details={(row, anchor) => setDetail({ kind: 'app', row, anchor })}
                    />
                  )}
                  <UsageColumn
                    title="Hosts"
                    kind="hosts"
                    rows={usage.hosts}
                    selected={filters.host}
                    select={(row) => toggleFilter('host', row)}
                    details={(row, anchor) => setDetail({ kind: 'host', row, anchor })}
                  />
                  <UsageColumn
                    title="Traffic Type"
                    kind="services"
                    rows={usage.services}
                    selected={filters.service}
                    select={(row) => toggleFilter('service', row)}
                    details={() => {}}
                  />
                  <UsageColumn
                    title="Countries"
                    kind="countries"
                    rows={usage.countries}
                    selected={filters.country}
                    select={(row) => toggleFilter('country', row)}
                    details={() => {}}
                  />
                </div>
              ) : (
                <div className="graph-view" aria-label={hasFilters ? 'Filtered traffic' : 'All applications'}>
                  <TrafficChart
                    large
                    points={monitor.selectedHistory}
                    start={monitor.selectedStart}
                    end={monitor.selectedEnd}
                    bucketMs={monitor.selectedBucketMs}
                    loading={monitor.loading}
                    unavailable={monitor.queryError !== null}
                  />
                </div>
              ))}
            {(page === 'monitor' || page === 'history') &&
              view === 'usage' &&
              (monitor.loading || monitor.queryError) && (
                <span className="query-state" aria-live="polite">
                  {monitor.loading ? 'Updating traffic…' : 'Unable to load traffic.'}
                </span>
              )}

            {page === 'connections' && (
              <>
                <div className="page-caption">
                  <h2>Connections</h2>
                  <span>
                    {connections.length} {connections.length === 1 ? 'connection' : 'connections'} · current snapshot
                  </span>
                </div>
                <div className="connections-scroll">
                  <ConnectionsTable
                    connections={connections}
                    processes={processes}
                    applications={monitor.applications}
                  />
                  {!connections.length && (
                    <p className="empty-message">
                      {monitor.connected ? 'No matching connections.' : 'Start monitoring to see current connections.'}
                    </p>
                  )}
                </div>
              </>
            )}

            {page === 'settings' && (
              <div className="settings-page">
                <h1>Settings</h1>
                <section>
                  <h2>Monitoring</h2>
                  <div className="setting-row">
                    <div>
                      <h3>Traffic collection</h3>
                      <p>Windows ETW · TCP and UDP · IPv4 and IPv6</p>
                    </div>
                    <button className="button" onClick={() => void capture()} disabled={captureDisabled}>
                      {monitor.connected ? 'Stop monitoring' : 'Start monitoring'}
                    </button>
                  </div>
                  <div className="setting-row">
                    <div>
                      <h3>Close button minimizes to tray</h3>
                      <p>
                        Closing the window keeps Lumetally and collection running in the system tray. Turn off to quit
                        when the window is closed.
                      </p>
                    </div>
                    <button
                      type="button"
                      className="switch"
                      role="switch"
                      aria-label="Close to tray"
                      aria-checked={closeToTray}
                      onClick={() => changeCloseToTray(!closeToTray)}
                    >
                      <span className="switch-thumb" />
                    </button>
                  </div>
                </section>
                <section>
                  <h2>Appearance</h2>
                  <div className="setting-row">
                    <div>
                      <h3>Interface scale</h3>
                      <p>Scale text and controls in this window for large or high-density displays.</p>
                    </div>
                    <MenuSelect
                      label="Interface scale"
                      value={uiScale}
                      options={[
                        { value: 'auto', label: `Match Windows (${Math.round((systemScale ?? 1) * 100)}%)` },
                        ...manualUiScales,
                      ]}
                      onChange={changeUiScale}
                    />
                  </div>
                </section>
                <section>
                  <h2>History & storage</h2>
                  <div className="setting-row">
                    <div>
                      <h3>History retention</h3>
                      <p>
                        Older records are removed automatically. Shortening retention removes older history immediately.
                      </p>
                    </div>
                    <MenuSelect
                      label="History retention"
                      value={String(monitor.retentionDays)}
                      disabled={!desktop}
                      options={[1, 7, 30, 90].map((days) => ({
                        value: String(days),
                        label: `${days} ${days === 1 ? 'day' : 'days'}`,
                      }))}
                      onChange={(value) => void updateRetention(Number(value))}
                    />
                  </div>
                  <div className="setting-row">
                    <div>
                      <h3>Local database</h3>
                      <p className="database-path">{monitor.databasePath || 'Available in the desktop app'}</p>
                    </div>
                    <div className="setting-actions">
                      <button
                        className="button"
                        disabled={!desktop || !monitor.databasePath}
                        onClick={() => void copyDatabasePath()}
                      >
                        {copiedPath ? 'Copied' : 'Copy path'}
                      </button>
                      <button
                        className="button"
                        disabled={!desktop || !monitor.databasePath}
                        onClick={() => void openFolder()}
                      >
                        Open folder
                      </button>
                    </div>
                  </div>
                </section>
                <section>
                  <h2>Capture diagnostics</h2>
                  <div className="diagnostics">
                    <span>
                      Dropped events <b>{monitor.frame?.droppedEvents ?? '—'}</b>
                    </span>
                    <span>
                      Unparsed events <b>{monitor.frame?.parseErrors ?? '—'}</b>
                    </span>
                    <span>
                      Lost ETW buffers <b>{monitor.frame?.lostBuffers ?? '—'}</b>
                    </span>
                    <span>
                      Unattributed traffic <b>{formatBytes(monitor.frame?.unattributedBytes ?? 0)}</b>
                    </span>
                  </div>
                  <p className="setting-note">
                    {networkScopes.all.description} {networkScopes.lan.description} {networkScopes.wan.description}{' '}
                    Transport byte counts may differ from ISP totals.
                  </p>
                  <p className="setting-note">
                    Hostnames prefer observed Windows DNS answers (saved with new history), with reverse DNS (PTR) as
                    fallback. Names are best-effort IP metadata, not proof of a visited site; older captures and
                    browser-internal DNS-over-HTTPS may have no observed names. Countries are approximate server
                    locations from the bundled server-country database (PDDL). Traffic types are inferred from remote
                    ports.
                  </p>
                </section>
              </div>
            )}
          </main>
        </div>
      </div>

      {(page === 'monitor' || page === 'history') && (
        <TrafficDock
          totals={totals}
          rates={currentRates}
          usage={usage}
          history={monitor.history}
          start={monitor.windowStart}
          end={monitor.windowEnd}
          selection={selection}
          onSelect={setSelection}
          loading={monitor.loading}
          unavailable={monitor.queryError !== null}
          bucketMs={monitor.bucketMs}
        />
      )}

      {selectedApp && detail?.kind === 'app' && (
        <AppDetails
          key={detail.row.id}
          app={selectedApp}
          connections={monitor.frame?.connections ?? []}
          flows={flows.filter((flow) => appKey(flow.app) === detail.row.id)}
          anchor={detail.anchor}
          close={() => setDetail(null)}
          filter={() => {
            toggleFilter('app', detail.row);
            setDetail(null);
          }}
        />
      )}
      {detail?.kind === 'host' && (
        <HostDetails
          host={detail.row}
          flows={flows.filter((flow) => flow.remoteIp === detail.row.id)}
          anchor={detail.anchor}
          close={() => setDetail(null)}
        />
      )}
      {about && <AboutDialog close={() => setAbout(false)} />}
    </div>
  );
}
