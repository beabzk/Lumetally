import type { HistoryPoint } from './types';

interface Coordinate {
  x: number;
  y: number;
}
export interface ChartValue extends HistoryPoint {
  down: number;
  up: number;
}
const number = (value: number) => String(Math.round(value * 1000) / 1000);

/** Monotone cubic interpolation: every control stays within its sample pair.
 * Smoothing is presentation only; it never changes the recorded byte totals. */
export function smoothPath(points: Coordinate[]): string {
  if (!points.length) return '';
  const slopes = points.slice(1).map((point, i) => (point.y - points[i].y) / (point.x - points[i].x));
  const tangents = points.map((_, i) => {
    if (i === 0) return slopes[0] ?? 0;
    if (i === points.length - 1) return slopes[i - 1];
    const before = slopes[i - 1],
      after = slopes[i];
    if (before * after <= 0) return 0;
    const left = points[i].x - points[i - 1].x,
      right = points[i + 1].x - points[i].x;
    const a = 2 * right + left,
      b = right + 2 * left;
    return (a + b) / (a / before + b / after);
  });
  let path = `M${number(points[0].x)},${number(points[0].y)}`;
  for (let i = 1; i < points.length; i++) {
    const before = points[i - 1],
      point = points[i],
      step = (point.x - before.x) / 3,
      slope = slopes[i - 1];
    const bounded = (tangent: number) =>
      slope >= 0 ? Math.max(0, Math.min(3 * slope, tangent)) : Math.min(0, Math.max(3 * slope, tangent));
    path += ` C${number(before.x + step)},${number(before.y + bounded(tangents[i - 1]) * step)} ${number(point.x - step)},${number(point.y - bounded(tangents[i]) * step)} ${number(point.x)},${number(point.y)}`;
  }
  return path;
}

function niceMaximum(value: number): number {
  const target = Math.max(1000, value * 1.05),
    power = 10 ** Math.floor(Math.log10(target));
  return ([1, 2, 5, 10].find((step) => step * power >= target) ?? 10) * power;
}

export function chartGeometry(
  points: HistoryPoint[],
  start: number,
  end: number,
  width: number,
  height: number,
  bucketMs: number,
  visibleMaximum?: number,
  overview = false,
) {
  const duration = Math.max(1, end - start),
    sourceBucket = Math.max(1000, bucketMs);
  const overviewBuckets = [
    5_000, 10_000, 15_000, 30_000, 60_000, 120_000, 300_000, 600_000, 900_000, 1_800_000, 3_600_000, 7_200_000,
    10_800_000, 21_600_000, 43_200_000, 86_400_000, 172_800_000, 604_800_000, 2_592_000_000,
  ];
  const target = Math.max(sourceBucket, duration / 60);
  const bucket = overview
    ? Math.max(
        sourceBucket,
        overviewBuckets.find((value) => value >= target) ?? Math.ceil(target / 86_400_000) * 86_400_000,
      )
    : sourceBucket;
  let values: ChartValue[] = points
    .filter((point) => point.timestamp <= end && point.timestamp + sourceBucket > start)
    .map((point) => ({
      ...point,
      down: Number.isFinite(point.downloadBytes) ? Math.max(0, point.downloadBytes) : 0,
      up: Number.isFinite(point.uploadBytes) ? Math.max(0, point.uploadBytes) : 0,
    }))
    .sort((a, b) => a.timestamp - b.timestamp);
  if (bucket > sourceBucket) {
    const buckets = new Map<number, ChartValue>();
    for (const point of values) {
      const timestamp = Math.floor(point.timestamp / bucket) * bucket;
      const existing = buckets.get(timestamp);
      if (existing) {
        existing.down += point.down;
        existing.up += point.up;
        existing.durationMs += point.durationMs;
        existing.downloadBytes = existing.down;
        existing.uploadBytes = existing.up;
      } else
        buckets.set(timestamp, {
          timestamp,
          down: point.down,
          up: point.up,
          downloadBytes: point.down,
          uploadBytes: point.up,
          durationMs: point.durationMs,
        });
    }
    values = [...buckets.values()];
  }
  const peak = values.reduce((maximum, point) => Math.max(maximum, point.down, point.up), 0);
  const maximum =
    visibleMaximum !== undefined && Number.isFinite(visibleMaximum) ? Math.max(1, visibleMaximum) : niceMaximum(peak);
  const x = (time: number) => Math.max(0, Math.min(width, ((time - start) / duration) * width));
  const y = (value: number) => Math.max(0, Math.min(height, height - (value / maximum) * height));
  const area = (key: 'down' | 'up') => {
    if (!values.length) return '';
    const segments: ChartValue[][] = [];
    for (const point of values) {
      const segment = segments.at(-1),
        before = segment?.at(-1);
      // Duration covers delayed snapshots; one source bucket allows timestamp
      // rounding. Truly unobserved intervals are gaps, never invented zero data.
      if (
        !segment ||
        (before && point.timestamp - before.timestamp > Math.max(bucket * 1.5, point.durationMs + sourceBucket))
      )
        segments.push([point]);
      else segment.push(point);
    }
    return segments
      .map((segment) => {
        const coordinates: Coordinate[] = [];
        const add = (time: number, value: number) => {
          const point = { x: x(time), y: y(value) };
          if (coordinates.at(-1)?.x === point.x) coordinates[coordinates.length - 1] = point;
          else coordinates.push(point);
        };
        for (const point of segment) add(point.timestamp, point[key]);
        const last = segment.at(-1)!;
        add(Math.min(end, last.timestamp + bucket), last[key]);
        return `${smoothPath(coordinates)} L${number(coordinates.at(-1)!.x)},${number(height)} L${number(coordinates[0].x)},${number(height)} Z`;
      })
      .join(' ');
  };
  return { values, maximum, bucketMs: bucket, down: area('down'), up: area('up') };
}
