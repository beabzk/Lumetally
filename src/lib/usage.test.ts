import { expect, it } from 'vitest';
import { summarize, matches, selectionBounds, completeFlows } from './usage';
import type { Flow } from './types';
const app = { id: '1:1', pid: 1, name: 'Browser.exe', path: 'C:\\Browser.exe', uploadBytes: 0, downloadBytes: 0 };
const rows: Flow[] = [
  {
    id: 'a',
    app,
    remoteIp: '1.1.1.1',
    remotePort: 443,
    protocol: 'TCP',
    hostname: 'one.one.one.one',
    service: 'HTTPS',
    local: false,
    country: 'US',
    uploadBytes: 100,
    downloadBytes: 900,
  },
  {
    id: 'b',
    app: { ...app, id: '2:1', pid: 2 },
    remoteIp: '192.168.1.2',
    remotePort: 445,
    protocol: 'TCP',
    hostname: null,
    service: 'Windows file sharing (SMB)',
    local: true,
    country: null,
    uploadBytes: 300,
    downloadBytes: 100,
  },
];
it('keeps four-column totals consistent and groups executable instances', () => {
  const result = summarize(rows);
  expect(result.apps).toHaveLength(1);
  for (const column of [result.apps, result.hosts, result.services, result.countries])
    expect(column.reduce((sum, row) => sum + row.upload + row.download, 0)).toBe(1400);
  expect(result.lan.download + result.lan.upload).toBe(400);
  expect(result.wan.download + result.wan.upload).toBe(1000);
});
it('cross-filters hosts, applications, services and countries', () => {
  expect(rows.filter((row) => matches(row, { country: 'LAN' }))).toEqual([rows[1]]);
  expect(rows.filter((row) => matches(row, { host: '1.1.1.1', service: 'HTTPS', query: 'BROWSER' }))).toEqual([
    rows[0],
  ]);
  expect(rows.filter((row) => matches(row, { country: 'US', service: 'Windows file sharing (SMB)' }))).toEqual([]);
});
it('converts timeline handles into a clamped time selection', () => {
  expect(selectionBounds(1000, 11000, [25, 75])).toEqual({ since: 3500, until: 8500, anchor: 11000 });
  expect(selectionBounds(1000, 11000, [-10, 200])).toEqual({ since: 1000, until: 11000, anchor: 11000 });
});

it('retains older application totals when endpoint metadata is missing', () => {
  const completed = completeFlows(rows, [{ ...app, uploadBytes: 900, downloadBytes: 2000 }]);
  const result = summarize(completed);
  expect(result.apps[0].upload).toBe(900);
  expect(result.apps[0].download).toBe(2000);
  expect(result.unknown).toEqual({ upload: 500, download: 1000 });
  expect(completed.find((flow) => flow.remoteIp === 'Unclassified traffic')?.downloadBytes).toBe(1000);
  expect(completeFlows(rows, [{ ...app, uploadBytes: 400, downloadBytes: 1000 }])).toHaveLength(2);
});

it('separates LAN, WAN and unclassified traffic when filtering', () => {
  const unclassified = { ...rows[0], id: 'old', remoteIp: 'Unclassified traffic', local: false };
  const source = [...rows, unclassified];
  expect(source.filter((row) => matches(row, { query: '', network: 'wan' }))).toEqual([rows[0]]);
  expect(source.filter((row) => matches(row, { query: '', network: 'lan' }))).toEqual([rows[1]]);
});

it('uses publisher metadata rather than an application-name guess', () => {
  const source = rows.map((row, i) => ({
    ...row,
    app: { ...row.app, publisher: i ? 'Example Software' : 'Example Browser' },
  }));
  expect(source.filter((row) => matches(row, { query: '', publisher: 'Example Browser' }))).toEqual([source[0]]);
});

it('conserves incoming-only totals in every column and network band', () => {
  const result = summarize(rows, 'incoming');
  for (const column of [result.apps, result.hosts, result.services, result.countries]) {
    expect(column.reduce((sum, row) => sum + row.upload, 0)).toBe(0);
    expect(column.reduce((sum, row) => sum + row.download, 0)).toBe(1000);
  }
  expect(result.lan).toEqual({ upload: 0, download: 100 });
  expect(result.wan).toEqual({ upload: 0, download: 900 });
});

it('groups publishers without changing application totals', () => {
  const source = rows.map((row) => ({ ...row, app: { ...row.app, publisher: 'Example Software' } }));
  expect(summarize(source).publishers).toEqual([
    expect.objectContaining({ id: 'Example Software', label: 'Example Software', upload: 400, download: 1000 }),
  ]);
});

it('uses executable descriptions for display without changing application identities', () => {
  const source = [{ ...rows[0], app: { ...app, name: 'browser.exe', description: 'Example Browser' } }];
  const result = summarize(source);
  expect(result.apps[0]).toMatchObject({ id: 'c:\\browser.exe', label: 'Example Browser', upload: 100, download: 900 });
  expect(result.apps[0].app?.name).toBe('browser.exe');
  expect(source[0].app.name).toBe('browser.exe');
});

it('falls back from blank descriptions to product names and then executable names', () => {
  const product = [{ ...rows[0], app: { ...app, name: 'tool.exe', description: '  ', productName: 'Example Tool' } }];
  expect(summarize(product).apps[0].label).toBe('Example Tool');
  expect(summarize([{ ...rows[0], app: { ...app, name: 'tool.exe', description: '  ' } }]).apps[0].label).toBe('tool');
});

it('searches friendly descriptions as well as the original executable', () => {
  const source = {
    ...rows[0],
    app: { ...app, name: 'browser.exe', description: 'Example Browser', productName: 'Example Suite' },
  };
  for (const query of ['Example Browser', 'browser.exe', 'c:\\browser.exe', 'EXAMPLE'])
    expect(matches(source, { query })).toBe(true);
});

it('keeps a later resolved hostname when the first contribution has no name', () => {
  const source = [
    { ...rows[0], hostname: null },
    { ...rows[0], id: 'later', hostname: 'cdn.example.test', downloadBytes: 50 },
  ];
  expect(summarize(source).hosts[0]).toMatchObject({
    id: '1.1.1.1',
    label: 'cdn.example.test',
    download: 950,
    upload: 200,
  });
});

it('does not attribute a shared host to one application', () => {
  const source = [
    rows[0],
    {
      ...rows[0],
      id: 'other-app',
      app: { ...app, id: '2:1', path: 'C:\\Other.exe', name: 'other.exe' },
      downloadBytes: 50,
    },
  ];
  const host = summarize(source).hosts[0];
  expect(host.app).toBeUndefined();
  expect(host).toMatchObject({ appCount: 2, download: 950, upload: 200 });
  expect(summarize(source).apps).toHaveLength(2);
});

it('disambiguates duplicate hostnames without merging their IP identities', () => {
  const source = [rows[0], { ...rows[0], id: 'ipv6', remoteIp: '2606:4700:4700::1111', downloadBytes: 50 }];
  const hosts = summarize(source).hosts;
  expect(hosts.map((host) => host.label)).toEqual([
    'one.one.one.one · 1.1.1.1',
    'one.one.one.one · 2606:4700:4700::1111',
  ]);
  expect(hosts.map((host) => host.id)).toEqual(['1.1.1.1', '2606:4700:4700::1111']);
  expect(hosts.reduce((sum, host) => sum + host.upload + host.download, 0)).toBe(1150);
});

it('does not imply one exclusive domain when an IP has multiple observed names', () => {
  const source = [rows[0], { ...rows[0], id: 'other-name', hostname: 'cdn.example.test', downloadBytes: 50 }];
  const host = summarize(source).hosts[0];
  expect(host.label).toBe('1.1.1.1');
  expect(host).toMatchObject({ names: ['cdn.example.test', 'one.one.one.one'] });
  expect(host.hint).toContain('cdn.example.test');
  expect(host.hint).toContain('one.one.one.one');
});

it('searches observed aliases while keeping a shared IP as one host group', () => {
  const source = {
    ...rows[0],
    hostname: null,
    hostnames: ['one.example.test', 'two.example.test'],
    hostnameSource: 'dns' as const,
  };
  const host = summarize([source]).hosts[0];
  expect(host).toMatchObject({ id: '1.1.1.1', label: '1.1.1.1', names: ['one.example.test', 'two.example.test'] });
  expect(matches(source, { query: 'TWO.EXAMPLE.TEST' })).toBe(true);
});
