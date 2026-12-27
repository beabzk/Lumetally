import { expect, it } from 'vitest';
import { appKey, summarize, type Filters } from './usage';
import { groupApps } from './traffic';
import {
  captureControls,
  filterConnections,
  hasActiveFilters,
  selectAppDetails,
  sumRates,
  sumUsage,
  type UsageDetail,
} from './dashboard';
import type { AppTraffic, Connection, Flow } from './types';

const app: AppTraffic = {
  id: '1:1',
  pid: 1,
  name: 'Atlas Browser',
  path: 'C:\\Apps\\Atlas\\atlas.exe',
  description: 'Atlas Browser',
  productName: 'Atlas',
  uploadBytes: 100,
  downloadBytes: 200,
};
const flow: Flow = {
  id: 'flow-1',
  app,
  remoteIp: '192.0.2.10',
  remotePort: 443,
  protocol: 'TCP',
  hostname: 'media-01.example.test',
  service: 'HTTPS',
  local: false,
  country: null,
  uploadBytes: 10,
  downloadBytes: 20,
};
const detailFor = (row: ReturnType<typeof summarize>['apps'][number]): UsageDetail => ({
  kind: 'app',
  row,
  anchor: {} as DOMRect,
});

it('derives capture button state from desktop, busy and capture status', () => {
  expect(captureControls(true, false, { connected: true, captureStatus: 'running' })).toEqual({
    disabled: false,
    label: 'Monitoring',
  });
  expect(captureControls(true, true, { connected: false, captureStatus: 'stopped' }).label).toBe('Starting…');
  expect(captureControls(true, false, { connected: true, captureStatus: 'stopping' })).toEqual({
    disabled: true,
    label: 'Stopping…',
  });
  expect(captureControls(false, false, { connected: false, captureStatus: 'stopped' }).disabled).toBe(true);
});

it('detects only active filters and sums usage and rates', () => {
  expect(hasActiveFilters({ network: 'all', direction: 'both' })).toBe(false);
  expect(hasActiveFilters({ network: 'wan' })).toBe(true);
  expect(hasActiveFilters({ query: 'atlas' })).toBe(true);
  expect(sumUsage([{ upload: 10, download: 20 }])).toEqual({ upload: 10, download: 20 });
  expect(
    sumRates(
      new Map([
        ['a', { upload: 1, download: 2 }],
        ['b', { upload: 3, download: 4 }],
      ]).values(),
    ),
  ).toEqual({ upload: 4, download: 6 });
});

it('merges selected apps with live group metadata', () => {
  const usage = summarize([flow]);
  const row = usage.apps[0];
  const live = groupApps(
    [{ ...app, uploadBytes: 5, downloadBytes: 15 }],
    new Map([[app.id, { upload: 5, download: 15 }]]),
  );
  expect(selectAppDetails(detailFor(row), usage, live)).toMatchObject({
    id: app.id,
    uploadBytes: 10,
    downloadBytes: 20,
    members: [app.id],
    pids: [app.pid],
    rates: { upload: 5, download: 15 },
  });
  const fallbackRow = { ...row, id: 'missing', upload: 7, download: 8 };
  expect(selectAppDetails(detailFor(fallbackRow), usage, live)).toMatchObject({
    uploadBytes: 7,
    downloadBytes: 8,
    rates: { upload: 0, download: 0 },
  });
  expect(selectAppDetails({ kind: 'host', row, anchor: {} as DOMRect }, usage, live)).toBeNull();
});

it('filters connections by app and free-text query', () => {
  const connections: Connection[] = [
    {
      appId: app.id,
      protocol: 'TCP',
      localAddress: '192.0.2.20:50000',
      remoteAddress: '198.51.100.7:443',
      lastSeen: 1,
      state: 'Established',
    },
    {
      appId: '2:1',
      protocol: 'UDP',
      localAddress: '192.0.2.21:5353',
      remoteAddress: '198.51.100.8:53',
      lastSeen: 1,
      state: 'Bound',
    },
  ];
  const processes = [app, { ...app, id: '2:1', pid: 2, name: 'Nimbus Player', path: 'C:\\Apps\\Nimbus\\nimbus.exe' }];
  const match = (filters: Filters) => filterConnections(connections, processes, [app], filters).map((row) => row.appId);
  expect(match({})).toEqual([app.id, '2:1']);
  expect(match({ app: appKey(app) })).toEqual([app.id]);
  expect(match({ query: 'nimbus' })).toEqual(['2:1']);
  expect(match({ query: '198.51.100.7' })).toEqual([app.id]);
  expect(match({ query: 'missing' })).toEqual([]);
});
