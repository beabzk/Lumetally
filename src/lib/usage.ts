import type { AppTraffic, Flow, TimeSelection } from './types';
import { appDisplayName } from './traffic';
import regionNames from '../../data/region-names.json';
export type NetworkScope = 'all' | 'lan' | 'wan';
export const networkScopes = {
  all: {
    label: 'All traffic',
    description:
      'All includes LAN, WAN and unclassified traffic, including communication between processes on the same computer.',
  },
  lan: {
    label: 'LAN traffic',
    description:
      'LAN includes private, loopback, link-local and multicast addresses, including activity on the same computer; it is not only traffic to other devices.',
  },
  wan: {
    label: 'WAN traffic',
    description: 'WAN classifies non-local remote IP addresses. It is not a measured gateway or ISP internet total.',
  },
} as const;
export type TrafficDirection = 'both' | 'incoming' | 'outgoing';
export type FilterDimension = 'apps' | 'publishers' | 'services' | 'countries';
export const facetKeys = {
  apps: 'app',
  publishers: 'publisher',
  services: 'service',
  countries: 'country',
} as const satisfies Record<FilterDimension, keyof Filters>;
export interface Filters {
  app?: string;
  host?: string;
  service?: string;
  country?: string;
  publisher?: string;
  query?: string;
  network?: NetworkScope;
  direction?: TrafficDirection;
}
export interface UsageRow {
  id: string;
  label: string;
  upload: number;
  download: number;
  app?: AppTraffic;
  country?: string;
  hint?: string;
  appCount?: number;
  names?: string[];
}
export const appKey = (app: AppTraffic) => app.path?.toLowerCase() ?? app.id;
export const publisherKey = (app: AppTraffic) => app.publisher || 'Unknown publisher';
export const networkKey = (flow: Flow): 'lan' | 'wan' | 'unknown' =>
  flow.local
    ? 'lan'
    : flow.remoteIp.includes(':') || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(flow.remoteIp)
      ? 'wan'
      : 'unknown';
export function completeFlows(flows: Flow[], apps: AppTraffic[]): Flow[] {
  const accounted = new Map(summarize(flows).apps.map((row) => [row.id, row]));
  const missing = apps.flatMap((app) => {
    const before = accounted.get(appKey(app));
    const uploadBytes = Math.max(0, app.uploadBytes - (before?.upload ?? 0));
    const downloadBytes = Math.max(0, app.downloadBytes - (before?.download ?? 0));
    return uploadBytes + downloadBytes > 0
      ? [
          {
            id: `unclassified:${appKey(app)}`,
            app,
            uploadBytes,
            downloadBytes,
            remoteIp: 'Unclassified traffic',
            remotePort: 0,
            protocol: 'Unknown',
            hostname: null,
            country: null,
            local: false,
            service: 'Unclassified',
          },
        ]
      : [];
  });
  return [...flows, ...missing];
}
export const countryKey = (flow: Flow) => (flow.local ? 'LAN' : (flow.country ?? 'ZZ'));
export const countryName = (code: string) => (regionNames as Record<string, string>)[code] ?? code;
export function matches(row: Flow, filters: Filters): boolean {
  return (
    (!filters.app || appKey(row.app) === filters.app) &&
    (!filters.host || row.remoteIp === filters.host) &&
    (!filters.service || row.service === filters.service) &&
    (!filters.country || countryKey(row) === filters.country) &&
    (!filters.publisher || publisherKey(row.app) === filters.publisher) &&
    (!filters.network || filters.network === 'all' || networkKey(row) === filters.network) &&
    (!filters.query ||
      `${row.app.name} ${row.app.description ?? ''} ${row.app.productName ?? ''} ${row.app.path ?? ''} ${publisherKey(row.app)} ${row.remoteIp} ${row.hostname ?? ''} ${row.hostnames?.join(' ') ?? ''} ${row.service} ${countryName(countryKey(row))}`
        .toLowerCase()
        .includes(filters.query.toLowerCase()))
  );
}
export function summarize(flows: Flow[], direction: TrafficDirection = 'both') {
  const groups = {
    apps: new Map<string, UsageRow>(),
    hosts: new Map<string, UsageRow>(),
    services: new Map<string, UsageRow>(),
    countries: new Map<string, UsageRow>(),
    publishers: new Map<string, UsageRow>(),
  };
  const hostMetadata = new Map<string, { names: Set<string>; apps: Map<string, AppTraffic> }>();
  const lan = { upload: 0, download: 0 },
    wan = { upload: 0, download: 0 },
    unknown = { upload: 0, download: 0 };
  for (const flow of flows) {
    const country = countryKey(flow);
    const upload = direction === 'incoming' ? 0 : flow.uploadBytes;
    const download = direction === 'outgoing' ? 0 : flow.downloadBytes;
    if (upload + download === 0) continue;
    let host = hostMetadata.get(flow.remoteIp);
    if (!host) {
      host = { names: new Set(), apps: new Map() };
      hostMetadata.set(flow.remoteIp, host);
    }
    for (const name of [flow.hostname, ...(flow.hostnames ?? [])]) {
      const hostname = name?.trim().replace(/\.$/, '').toLowerCase();
      if (hostname && hostname !== flow.remoteIp) host.names.add(hostname);
    }
    host.apps.set(appKey(flow.app), flow.app);
    const entries: [keyof typeof groups, string, string, Partial<UsageRow>][] = [
      [
        'apps',
        appKey(flow.app),
        appDisplayName(flow.app),
        { app: flow.app, country, hint: flow.app.path ?? flow.app.name },
      ],
      [
        'hosts',
        flow.remoteIp,
        flow.hostname ?? flow.remoteIp,
        { app: flow.app, country, hint: `${flow.remoteIp} · ${countryName(country)}` },
      ],
      ['services', flow.service, flow.service, { hint: 'Service inferred from the remote port' }],
      [
        'countries',
        country,
        countryName(country),
        {
          country,
          hint:
            country === 'LAN'
              ? 'Private, loopback, link-local and multicast addresses'
              : 'Estimated server location from the offline country database',
        },
      ],
      [
        'publishers',
        publisherKey(flow.app),
        publisherKey(flow.app),
        { hint: 'Publisher from the executable version resource; not a signature verification' },
      ],
    ];
    for (const [column, id, label, extra] of entries) {
      const existing = groups[column].get(id);
      if (existing) {
        existing.upload += upload;
        existing.download += download;
      } else groups[column].set(id, { id, label, upload, download, ...extra });
    }
    const network = networkKey(flow) === 'lan' ? lan : networkKey(flow) === 'wan' ? wan : unknown;
    network.upload += upload;
    network.download += download;
  }
  const duplicateNames = new Map<string, number>();
  for (const row of groups.hosts.values()) {
    const metadata = hostMetadata.get(row.id)!;
    row.names = [...metadata.names].sort();
    row.label = row.names.length === 1 ? row.names[0] : row.id;
    row.appCount = metadata.apps.size;
    row.app = row.appCount === 1 ? metadata.apps.values().next().value : undefined;
    row.hint = [
      row.id,
      countryName(row.country ?? 'ZZ'),
      ...row.names,
      `${row.appCount} ${row.appCount === 1 ? 'application' : 'applications'}`,
    ].join(' · ');
    if (row.names.length === 1) duplicateNames.set(row.label, (duplicateNames.get(row.label) ?? 0) + 1);
  }
  for (const row of groups.hosts.values())
    if ((duplicateNames.get(row.label) ?? 0) > 1) row.label = `${row.label} · ${row.id}`;
  const sorted = (map: Map<string, UsageRow>) =>
    [...map.values()].sort((a, b) => b.download + b.upload - a.download - a.upload);
  return {
    apps: sorted(groups.apps),
    hosts: sorted(groups.hosts),
    services: sorted(groups.services),
    countries: sorted(groups.countries),
    publishers: sorted(groups.publishers),
    lan,
    wan,
    unknown,
  };
}
export type UsageSummary = ReturnType<typeof summarize>;
export function selectionBounds(start: number, end: number, handles: [number, number]): TimeSelection {
  const [low, high] = handles.map((value) => Math.max(0, Math.min(100, value))).sort((a, b) => a - b);
  return {
    since: Math.round(start + ((end - start) * low) / 100),
    until: Math.round(start + ((end - start) * high) / 100),
    anchor: end,
  };
}
