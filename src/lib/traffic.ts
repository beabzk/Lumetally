import type { AppGroup, AppTraffic, Frame, Rates } from './types';

export function rates(current: Frame, previous: Frame | null): Map<string, Rates> {
  const comparable = previous && current.sessionId === previous.sessionId && current.timestamp > previous.timestamp;
  const before = new Map(previous?.apps.map((app) => [app.id, app]) ?? []);
  const seconds = comparable ? (current.timestamp - previous.timestamp) / 1_000 : 0;
  return new Map(
    current.apps.map((app) => {
      const prior = before.get(app.id);
      return [
        app.id,
        {
          upload: seconds ? Math.max(0, app.uploadBytes - (prior?.uploadBytes ?? 0)) / seconds : 0,
          download: seconds ? Math.max(0, app.downloadBytes - (prior?.downloadBytes ?? 0)) / seconds : 0,
        },
      ];
    }),
  );
}

export function groupApps(apps: AppTraffic[], appRates: Map<string, Rates>): AppGroup[] {
  const groups = new Map<string, AppGroup>();
  for (const app of apps) {
    const key = app.path?.toLowerCase() ?? app.id;
    const rate = appRates.get(app.id) ?? { upload: 0, download: 0 };
    const existing = groups.get(key);
    if (existing) {
      existing.uploadBytes += app.uploadBytes;
      existing.downloadBytes += app.downloadBytes;
      existing.rates.upload += rate.upload;
      existing.rates.download += rate.download;
      existing.members.push(app.id);
      existing.pids.push(app.pid);
    } else {
      groups.set(key, { ...app, members: [app.id], pids: [app.pid], rates: { ...rate } });
    }
  }
  return [...groups.values()].sort((a, b) => b.downloadBytes + b.uploadBytes - a.downloadBytes - a.uploadBytes);
}

export function applicationsCsv(apps: AppTraffic[]): string {
  const field = (value: string) => `"${(/^[=+\-@\t\r]/.test(value) ? `'${value}` : value).replaceAll('"', '""')}"`;
  return [
    'application,pid,download_bytes,upload_bytes,executable',
    ...apps.map((app) =>
      [field(app.name), app.pid, app.downloadBytes, app.uploadBytes, field(app.path ?? '')].join(','),
    ),
  ].join('\r\n');
}

export function bytes(value: number): { value: string; unit: string } {
  const safe = Number.isFinite(value) ? Math.max(0, value) : 0;
  const exponent = safe > 0 ? Math.min(4, Math.floor(Math.log10(safe) / 3)) : 0;
  return {
    value: (safe / 1000 ** exponent).toLocaleString('en-US', { maximumFractionDigits: exponent > 0 ? 1 : 0 }),
    unit: ['B', 'KB', 'MB', 'GB', 'TB'][exponent],
  };
}

export function formatBytes(value: number): string {
  const b = bytes(value);
  return `${b.value} ${b.unit}`;
}
export function shortName(name: string): string {
  return name.replace(/\.exe$/i, '');
}
export function appDisplayName(app: Pick<AppTraffic, 'name' | 'description' | 'productName'>): string {
  return app.description?.trim() || app.productName?.trim() || shortName(app.name);
}
export function clock(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}
