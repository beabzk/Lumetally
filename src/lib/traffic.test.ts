import { describe, expect, it } from 'vitest';
import { applicationsCsv, groupApps, rates } from './traffic';
import type { AppTraffic, Frame } from './types';

const app = (id: string, downloadBytes: number, path = 'C:\\Browser.exe'): AppTraffic => ({
  id,
  pid: 42,
  name: 'Browser.exe',
  path,
  uploadBytes: 0,
  downloadBytes,
});
const frame = (timestamp: number, apps: AppTraffic[], sessionId = 'one'): Frame => ({
  timestamp,
  apps,
  sessionId,
  sequence: timestamp,
  connections: [],
  droppedEvents: 0,
  parseErrors: 0,
  unattributedBytes: 0,
  lossStatsAvailable: true,
  lostBuffers: 0,
});

describe('rate accounting', () => {
  it('uses elapsed time rather than assuming every poll takes one second', () => {
    const result = rates(frame(3_000, [app('42:1', 5_000)]), frame(1_000, [app('42:1', 1_000)]));
    expect(result.get('42:1')?.download).toBe(2_000);
  });
  it('does not show lifetime counters as a rate after reconnecting or restarting', () => {
    expect(rates(frame(3_000, [app('42:1', 99_000)]), null).get('42:1')?.download).toBe(0);
    expect(
      rates(frame(3_000, [app('42:1', 99_000)], 'new'), frame(1_000, [app('42:1', 1_000)])).get('42:1')?.download,
    ).toBe(0);
  });
  it('includes the first transfer of a process born between two snapshots', () => {
    const result = rates(frame(2_000, [app('new-process', 1_200)]), frame(1_000, []));
    expect(result.get('new-process')?.download).toBe(1_200);
  });
  it('merges executable paths case-insensitively while preserving process identities', () => {
    const groups = groupApps([app('42:1', 100), app('43:1', 200, 'c:\\browser.exe')], new Map());
    expect(groups).toHaveLength(1);
    expect(groups[0].downloadBytes).toBe(300);
    expect(groups[0].members).toEqual(['42:1', '43:1']);
  });
  it('quotes CSV fields and neutralizes spreadsheet formulas in application names', () => {
    const csv = applicationsCsv([{ ...app('1', 100), name: '=SUM(1,2)', path: 'C:\\a"b.exe' }]);
    expect(csv).toContain('"\'=SUM(1,2)"');
    expect(csv).toContain('"C:\\a""b.exe"');
    expect(csv).toContain('download_bytes');
  });
});
