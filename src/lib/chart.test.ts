import { expect, it } from 'vitest';
import { chartGeometry, smoothPath } from './chart';
import type { HistoryPoint } from './types';

const points: HistoryPoint[] = [
  { timestamp: 1000, durationMs: 2000, downloadBytes: 4000, uploadBytes: 3000 },
  { timestamp: 2000, durationMs: 1000, downloadBytes: 1000, uploadBytes: 500 },
  { timestamp: 3000, durationMs: 1000, downloadBytes: 3000, uploadBytes: 1500 },
];

it('plots recorded bytes rather than replacing them with average rates', () => {
  const geometry = chartGeometry(points, 1000, 4000, 300, 100, 1000);
  expect(geometry.values[0].down).toBe(4000);
  expect(geometry.values[0].up).toBe(3000);
  expect(geometry.maximum).toBe(5000);
});

it('renders independent smooth areas with a shared baseline, not stacked heights', () => {
  const geometry = chartGeometry(points, 1000, 4000, 300, 100, 1000);
  expect(geometry.down).toContain('C');
  expect(geometry.up).toContain('C');
  expect(geometry.down).toMatch(/L300,100 L0,100 Z$/);
  expect(geometry.up).toMatch(/L300,100 L0,100 Z$/);
  expect(geometry.up).toMatch(/^M0,40\b/);
});

it('keeps interpolation inside each pair of sample heights and never below the baseline', () => {
  const curve = smoothPath([
    { x: 0, y: 100 },
    { x: 10, y: 0 },
    { x: 20, y: 99 },
    { x: 30, y: 0 },
    { x: 40, y: 100 },
  ]);
  const numbers = curve.match(/-?\d+(?:\.\d+)?/g)!.map(Number);
  for (let i = 1; i < numbers.length; i += 2) expect(numbers[i]).toBeGreaterThanOrEqual(0);
  for (let i = 1; i < numbers.length; i += 2) expect(numbers[i]).toBeLessThanOrEqual(100);
});

it('includes a partial edge bucket and represents long uncaptured gaps as zero', () => {
  const edge = chartGeometry(points, 1500, 1900, 300, 100, 1000);
  expect(edge.values).toHaveLength(1);
  expect(edge.values[0].down).toBe(4000);
  expect(edge.down).not.toBe('');
  const sparse = chartGeometry([points[0], { ...points[2], timestamp: 9000 }], 1000, 10_000, 900, 100, 1000);
  expect(sparse.down).toContain('100');
  expect(sparse.down).toContain('C');
});

it('handles empty data and a manual visible maximum without invalid SVG coordinates', () => {
  const empty = chartGeometry([], 0, 1000, 300, 100, 1000);
  expect(empty.down).toBe('');
  expect(empty.up).toBe('');
  const manual = chartGeometry(points, 1000, 4000, 300, 100, 1000, 2000);
  expect(manual.maximum).toBe(2000);
  expect(manual.down).not.toMatch(/NaN|Infinity|,-/);
});

it('aggregates the five-minute overview into five-second display buckets without changing recorded bytes', () => {
  const recorded: HistoryPoint[] = Array.from({ length: 300 }, (_, i) => ({
    timestamp: i * 1000,
    durationMs: 1000,
    downloadBytes: [10, 50, 120].includes(i) ? 6_000_000 : 0,
    uploadBytes: i % 11 === 0 ? 100 : 0,
  }));
  const before = structuredClone(recorded);
  const overview = chartGeometry(recorded, 0, 300_000, 1600, 52, 1000, undefined, true);
  expect(overview.values).toHaveLength(60);
  expect(overview).toMatchObject({ bucketMs: 5000 });
  expect(overview.values.reduce((sum, point) => sum + point.down, 0)).toBe(18_000_000);
  expect(overview.values.reduce((sum, point) => sum + point.up, 0)).toBe(
    recorded.reduce((sum, point) => sum + point.uploadBytes, 0),
  );
  expect(recorded).toEqual(before);
  expect(chartGeometry(recorded, 0, 300_000, 1600, 360, 1000).values).toHaveLength(300);
});

it('does not invent a zero when a sample duration covers a two-second timestamp gap', () => {
  const recorded = [
    { timestamp: 1000, durationMs: 1000, downloadBytes: 1000, uploadBytes: 0 },
    { timestamp: 3000, durationMs: 2000, downloadBytes: 2000, uploadBytes: 0 },
  ];
  const geometry = chartGeometry(recorded, 1000, 4000, 300, 100, 1000);
  expect(geometry.down).not.toContain('100,100');
  expect(geometry.values.map((point) => point.down)).toEqual([1000, 2000]);
});

it('keeps genuinely unobserved intervals as separate areas rather than invented zero samples', () => {
  const recorded = [
    { timestamp: 1000, durationMs: 1000, downloadBytes: 1000, uploadBytes: 0 },
    { timestamp: 9000, durationMs: 1000, downloadBytes: 2000, uploadBytes: 0 },
  ];
  const geometry = chartGeometry(recorded, 1000, 10_000, 900, 100, 1000);
  expect(geometry.down.match(/M/g)).toHaveLength(2);
  expect(geometry.values).toHaveLength(2);
  expect(geometry.down).not.toContain('700,100');
});

it('uses broader overview buckets for long ranges without reducing the detailed resolution', () => {
  const recorded = Array.from({ length: 168 }, (_, i) => ({
    timestamp: i * 3_600_000,
    durationMs: 3_600_000,
    downloadBytes: 1000,
    uploadBytes: 100,
  }));
  const overview = chartGeometry(recorded, 0, 604_800_000, 1600, 52, 3_600_000, undefined, true);
  expect(overview).toMatchObject({ bucketMs: 10_800_000 });
  expect(overview.values).toHaveLength(56);
  expect(overview.values.reduce((sum, point) => sum + point.down, 0)).toBe(168_000);
  expect(chartGeometry(recorded, 0, 604_800_000, 1600, 360, 3_600_000).values).toHaveLength(168);
});

it('allows second-boundary rounding for otherwise continuous samples', () => {
  const recorded = [
    { timestamp: 1000, durationMs: 1014, downloadBytes: 1000, uploadBytes: 0 },
    { timestamp: 3000, durationMs: 1014, downloadBytes: 1000, uploadBytes: 0 },
  ];
  expect(chartGeometry(recorded, 1000, 4000, 300, 100, 1000).down).not.toContain('100,100');
});
