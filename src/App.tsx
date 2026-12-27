import { useEffect, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { AboutDialog } from './components/AboutDialog';
import { AppDetails } from './components/AppDetails';
import { AppHeader } from './components/AppHeader';
import { ConnectionsPage } from './components/ConnectionsPage';
import { HostDetails } from './components/HostDetails';
import { MonitorContent } from './components/MonitorContent';
import { MonitorToolbar } from './components/MonitorToolbar';
import { SettingsPage } from './components/SettingsPage';
import { TrafficDock } from './components/TrafficDock';
import { TrafficFilters } from './components/TrafficFilters';
import { useAppSettings } from './hooks/useAppSettings';
import { useHotkeys } from './hooks/useHotkeys';
import {
  desktop,
  exportCsv,
  openDatabaseFolder,
  setRetention,
  startCollector,
  stopCollector,
  useMonitor,
  windowBackdrop,
} from './lib/backend';
import {
  captureControls,
  filterConnections,
  hasActiveFilters,
  selectAppDetails,
  sumRates,
  sumUsage,
  type UsageDetail,
} from './lib/dashboard';
import { reportDesktopError } from './lib/desktop';
import { groupApps } from './lib/traffic';
import {
  appKey,
  completeFlows,
  facetKeys,
  matches,
  summarize,
  type FilterDimension,
  type Filters,
  type UsageRow,
} from './lib/usage';
import type { Page, Range, TimeSelection, TimeWindow, UsageView } from './lib/types';

export default function App() {
  const [page, setPage] = useState<Page>('monitor');
  const [view, setView] = useState<UsageView>('usage');
  const [range, setRange] = useState<Range>('five');
  const [period, setPeriod] = useState<TimeWindow | null>(null);
  const [selection, setSelection] = useState<TimeSelection | null>(null);
  const [filters, setFilters] = useState<Filters>({});
  const [filterOpen, setFilterOpen] = useState(false);
  const [dimension, setDimension] = useState<FilterDimension>('apps');
  const [pausedAt, setPausedAt] = useState<number | null>(null);
  const frozen = pausedAt !== null;
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState<UsageDetail | null>(null);
  const [about, setAbout] = useState(false);
  const { closeToTray, changeCloseToTray, uiScale, systemScale, changeUiScale } = useAppSettings();
  const [copiedPath, setCopiedPath] = useState(false);
  const monitor = useMonitor(range, pausedAt, selection, filters, period);
  const { disabled: captureDisabled, label: captureLabel } = captureControls(desktop, busy, monitor);
  const flows = completeFlows(monitor.flows ?? [], monitor.applications);
  const filteredFlows = flows.filter((flow) => matches(flow, filters));
  const usage = summarize(filteredFlows, filters.direction);
  const allUsage = summarize(flows);
  const filterOptions = summarize(
    flows.filter((flow) => matches(flow, { ...filters, [facetKeys[dimension]]: undefined })),
    filters.direction,
  );
  const hasFilters = hasActiveFilters(filters);
  const apps = usage.apps;
  const totals = sumUsage(apps);
  const currentRates = sumRates(monitor.appRates.values());
  const processes = monitor.frame?.apps ?? [];
  const liveGroups = groupApps(processes, monitor.appRates);
  const selectedApp = selectAppDetails(detail, allUsage, liveGroups);
  const connections = filterConnections(monitor.frame?.connections ?? [], processes, monitor.applications, filters);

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

  useHotkeys({
    page,
    filterOpen,
    frozen,
    loading: monitor.loading,
    windowEnd: monitor.windowEnd,
    hasApps: apps.length > 0,
    onOpenFilters: () => setFilterOpen(true),
    onOpenAbout: () => setAbout(true),
    onExport: () => void exportRef.current(),
    onPause: setPausedAt,
    onCloseFilters: () => setFilterOpen(false),
    onSettings: () => navigate('settings'),
  });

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

  return (
    <div className="desktop-shell">
      <AppHeader
        page={page}
        connected={monitor.connected}
        captureDisabled={captureDisabled}
        onCapture={() => void capture()}
        onNavigate={navigate}
        onAbout={() => setAbout(true)}
      />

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
            <MonitorToolbar
              isHistory={page === 'history'}
              filterOpen={filterOpen}
              hasFilters={hasFilters}
              onOpenFilters={() => setFilterOpen(true)}
              selection={selection}
              onResetSelection={() => setSelection(null)}
              network={filters.network}
              view={view}
              onViewChange={setView}
              connected={monitor.connected}
              captureDisabled={captureDisabled}
              captureLabel={captureLabel}
              onCapture={() => void capture()}
              frozen={frozen}
              onTogglePause={() => setPausedAt(frozen ? null : monitor.windowEnd)}
              loading={monitor.loading}
              hasApps={apps.length > 0}
              onExport={() => void exportData()}
              range={range}
              period={period}
              onRangeChange={(next, value) => {
                setRange(next);
                setPeriod(value);
                setSelection(null);
              }}
            />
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
            {(page === 'monitor' || page === 'history') && (
              <MonitorContent
                view={view}
                filterOpen={filterOpen}
                filters={filters}
                apps={apps}
                usage={usage}
                hasFilters={hasFilters}
                loading={monitor.loading}
                queryError={monitor.queryError}
                selectedHistory={monitor.selectedHistory}
                selectedStart={monitor.selectedStart}
                selectedEnd={monitor.selectedEnd}
                selectedBucketMs={monitor.selectedBucketMs}
                onToggle={toggleFilter}
                onDetails={(kind, row, anchor) => setDetail({ kind, row, anchor })}
              />
            )}

            {page === 'connections' && (
              <ConnectionsPage
                connections={connections}
                processes={processes}
                applications={monitor.applications}
                connected={monitor.connected}
              />
            )}

            {page === 'settings' && (
              <SettingsPage
                connected={monitor.connected}
                captureDisabled={captureDisabled}
                onCapture={() => void capture()}
                closeToTray={closeToTray}
                onChangeCloseToTray={changeCloseToTray}
                uiScale={uiScale}
                systemScale={systemScale}
                onChangeUiScale={changeUiScale}
                retentionDays={monitor.retentionDays}
                onRetentionChange={(days) => void updateRetention(days)}
                databasePath={monitor.databasePath}
                copiedPath={copiedPath}
                onCopyPath={() => void copyDatabasePath()}
                onOpenFolder={() => void openFolder()}
                frame={monitor.frame}
              />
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
