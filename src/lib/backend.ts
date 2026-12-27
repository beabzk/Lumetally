import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { useEffect, useState } from 'react';
import { applicationsCsv, rates } from './traffic';
import type { AppTraffic, CaptureState, Dashboard, Range, Rates, TimeSelection, TimeWindow } from './types';
import type { Filters } from './usage';
import { previewWindow } from './ranges';
import { desktop, reportDesktopError } from './desktop';

export { desktop } from './desktop';
const empty: Dashboard = {
  connected: false,
  captureStatus: 'stopped',
  captureRevision: 0,
  frame: null,
  history: [],
  selectedHistory: [],
  selectedStart: Date.now() - 300_000,
  selectedEnd: Date.now(),
  bucketMs: 1000,
  selectedBucketMs: 1000,
  applications: [],
  flows: [],
  windowStart: Date.now() - 300_000,
  windowEnd: Date.now(),
  retentionDays: 7,
  databasePath: '',
  error: null,
};
export interface MonitorState extends Dashboard {
  appRates: Map<string, Rates>;
  loading: boolean;
  queryError: string | null;
}
interface Snapshot extends Dashboard {
  appRates: Map<string, Rates>;
  queryKey: string | null;
  intervalKey: string | null;
  queryError: string | null;
}

function dashboardRequest(
  range: Range,
  pausedAt: number | null,
  selection: TimeSelection | null,
  filters: Filters,
  period: TimeWindow | null,
) {
  return {
    range,
    since: selection?.since,
    until: selection?.until,
    startTime: period?.start,
    endTime: selection?.anchor ?? period?.end ?? pausedAt ?? undefined,
    filters: {
      app: filters.app || undefined,
      host: filters.host || undefined,
      service: filters.service || undefined,
      country: filters.country || undefined,
      publisher: filters.publisher || undefined,
      query: filters.query || undefined,
      network: filters.network ?? 'all',
      direction: filters.direction ?? 'both',
    },
  };
}

export function useMonitor(
  range: Range,
  pausedAt: number | null,
  selection: TimeSelection | null = null,
  filters: Filters = {},
  period: TimeWindow | null = null,
): MonitorState {
  const [state, setState] = useState<Snapshot>({
    ...empty,
    appRates: new Map(),
    queryKey: null,
    intervalKey: null,
    queryError: null,
  });
  const request = dashboardRequest(range, pausedAt, selection, filters, period);
  const queryKey = JSON.stringify(request);
  const intervalKey = JSON.stringify([request.range, request.since, request.until, request.startTime, request.endTime]);
  const frozen = pausedAt !== null;
  useEffect(() => {
    if (!desktop) return;
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    function updateCapture(next: CaptureState) {
      if (!cancelled)
        setState((previous) =>
          next.captureRevision < previous.captureRevision
            ? previous
            : { ...previous, ...next, appRates: next.connected ? previous.appRates : new Map() },
        );
    }
    void listen<CaptureState>('lumetally://capture', (event) => updateCapture(event.payload))
      .then(async (remove) => {
        if (cancelled) {
          remove();
          return;
        }
        unlisten = remove;
        updateCapture(await invoke<CaptureState>('get_capture_state'));
      })
      .catch((error) => {
        if (!cancelled) void reportDesktopError('capture', error);
      });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);
  useEffect(() => {
    if (!desktop) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function poll() {
      const args: ReturnType<typeof dashboardRequest> = JSON.parse(queryKey);
      let failed = false;
      try {
        const next = await invoke<Dashboard>('get_dashboard', args);
        if (!cancelled)
          setState((previous) => {
            const frame = frozen && previous.frame ? previous.frame : next.frame;
            const capture: CaptureState = previous.captureRevision > next.captureRevision ? previous : next;
            return {
              ...next,
              connected: capture.connected,
              captureStatus: capture.captureStatus,
              captureRevision: capture.captureRevision,
              frame,
              queryKey,
              intervalKey,
              queryError: null,
              appRates:
                !capture.connected || !frame
                  ? new Map()
                  : frame.sessionId === previous.frame?.sessionId && frame.sequence === previous.frame?.sequence
                    ? previous.appRates
                    : rates(frame, previous.connected ? previous.frame : null),
            };
          });
      } catch (error) {
        failed = true;
        if (!cancelled)
          setState((previous) => {
            const period =
              args.startTime !== undefined && args.endTime !== undefined
                ? { start: args.startTime, end: args.endTime }
                : null;
            const window = previewWindow(args.range, period, args.endTime ?? previous.windowEnd);
            return {
              ...previous,
              queryKey,
              intervalKey,
              history: [],
              selectedHistory: [],
              applications: [],
              flows: [],
              queryError: `History query: ${String(error)}`,
              windowStart: window.start,
              windowEnd: window.end,
              selectedStart: args.since ?? window.start,
              selectedEnd: args.until ?? window.end,
            };
          });
      }
      if (!cancelled && (!frozen || failed)) timer = setTimeout(poll, 1_000);
    }
    void poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [queryKey, intervalKey, frozen]);
  const loading = desktop && state.queryKey !== queryKey;
  useEffect(() => {
    if (desktop && !loading) void reportDesktopError('history-query', state.queryError);
  }, [loading, state.queryError]);
  const sameInterval = state.intervalKey === intervalKey;
  const window = previewWindow(range, period, request.endTime ?? state.windowEnd);
  if (!desktop)
    return {
      ...state,
      loading: false,
      windowStart: window.start,
      windowEnd: window.end,
      selectedStart: selection?.since ?? window.start,
      selectedEnd: selection?.until ?? window.end,
    };
  if (!loading) return { ...state, loading: false, error: state.queryError ?? state.error };
  // Unfiltered options are safe to retain only for the same interval. A new
  // scope never borrows the previous scope's graph, even for one render.
  return {
    ...state,
    loading: true,
    error: null,
    queryError: null,
    history: [],
    selectedHistory: [],
    applications: sameInterval ? state.applications : [],
    flows: sameInterval ? state.flows : [],
    windowStart: sameInterval ? state.windowStart : window.start,
    windowEnd: sameInterval ? state.windowEnd : window.end,
    selectedStart: selection?.since ?? window.start,
    selectedEnd: selection?.until ?? window.end,
  };
}

export async function startCollector() {
  if (!desktop)
    throw new Error('Open the Windows desktop app to capture traffic. From this project, run pnpm desktop.');
  await invoke('start_collector');
}
export async function stopCollector() {
  await invoke('stop_collector');
}
export async function setRetention(days: number) {
  await invoke('set_retention', { days });
}
export async function setCloseToTray(enabled: boolean) {
  if (desktop) await invoke('set_close_to_tray', { enabled });
}
export async function openDatabaseFolder() {
  if (desktop) await invoke('open_database_folder');
}
export async function windowBackdrop() {
  if (!desktop) return false;
  try {
    return await invoke<boolean>('window_backdrop');
  } catch {
    return false;
  }
}
export async function systemTextScale() {
  if (!desktop) return 1;
  try {
    const scale = await invoke<number>('system_text_scale');
    return Number.isFinite(scale) ? scale : 1;
  } catch {
    return 1;
  }
}
export async function setUiScale(scale: number) {
  if (desktop) await invoke('set_ui_scale', { scale });
}

export async function exportCsv(
  range: Range,
  apps: AppTraffic[],
  selection: TimeSelection | null = null,
  filters: Filters = {},
  period: TimeWindow | null = null,
): Promise<boolean> {
  if (desktop)
    return !!(await invoke<string | null>('export_history', dashboardRequest(range, null, selection, filters, period)));
  const url = URL.createObjectURL(new Blob([applicationsCsv(apps)], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `lumetally-${range}.csv`;
  link.click();
  URL.revokeObjectURL(url);
  return true;
}
