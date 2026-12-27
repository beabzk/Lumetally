import { test, expect, type Page } from '@playwright/test';
import type { Dashboard, HistoryPoint } from '../../src/lib/types';
import { withCollector } from './fixtures';

async function withBursts(page: Page, sparse = false) {
  await withCollector(page);
  await page.addInitScript(
    ({ sparse }) => {
      const root = window as unknown as {
        __TAURI_INTERNALS__: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
      };
      const invoke = root.__TAURI_INTERNALS__.invoke;
      root.__TAURI_INTERNALS__.invoke = async (command, args = {}) => {
        const result = await invoke(command, args);
        if (command !== 'get_dashboard') return result;
        const dashboard = result as Dashboard;
        // Align the window to the 5-second bucket grid so the bursts sit at known
        // offsets; the overview buckets points by epoch time, not window start.
        const end = Math.floor(Number(args.endTime ?? Date.now()) / 5000) * 5000,
          start = end - 300_000;
        const points: HistoryPoint[] = sparse
          ? [10, 80].map((i) => ({
              timestamp: start + i * 1000,
              durationMs: 1000,
              downloadBytes: 6_000_000,
              uploadBytes: 100,
            }))
          : Array.from({ length: 300 }, (_, i) => ({
              timestamp: start + i * 1000,
              durationMs: 1000,
              downloadBytes: [10, 50, 120].includes(i) ? 6_000_000 : 0,
              uploadBytes: i % 11 === 0 ? 100 : 0,
            }));
        const selectedStart = Number(args.since ?? start),
          selectedEnd = Number(args.until ?? end);
        const selected = points.filter((point) => point.timestamp >= selectedStart && point.timestamp <= selectedEnd);
        const total = (rows: HistoryPoint[]) =>
          rows.reduce(
            (sum, point) => ({
              downloadBytes: sum.downloadBytes + point.downloadBytes,
              uploadBytes: sum.uploadBytes + point.uploadBytes,
            }),
            { downloadBytes: 0, uploadBytes: 0 },
          );
        const app = { ...dashboard.applications[0], ...total(selected) };
        const flow = { ...dashboard.flows[0], app, ...total(selected) };
        const liveApp = { ...app, ...total(points) },
          liveFlow = { ...flow, app: liveApp, ...total(points) };
        return {
          ...dashboard,
          windowStart: start,
          windowEnd: end,
          selectedStart,
          selectedEnd,
          bucketMs: 1000,
          selectedBucketMs: 1000,
          applications: [app],
          flows: [flow],
          history: points,
          selectedHistory: selected,
          frame: { ...dashboard.frame!, timestamp: end, apps: [liveApp], flows: [liveFlow] },
        };
      };
    },
    { sparse },
  );
}

test('the overview uses broader display buckets while the detailed graph keeps raw resolution', async ({ page }) => {
  await withBursts(page);
  await page.goto('/');
  const overview = page.getByRole('img', { name: 'Traffic timeline', exact: true });
  await expect(overview).toHaveAttribute('aria-description', /5 second/);
  const overviewCurves = (await overview.locator('.download-area').getAttribute('d'))!.match(/C/g)!.length;
  expect(overviewCurves).toBeLessThanOrEqual(65);
  await page.getByRole('button', { name: 'Graph view', exact: true }).click();
  const graph = page.getByRole('img', { name: 'Traffic graph', exact: true });
  await expect(graph).toHaveAttribute('aria-description', /1 second/);
  expect((await graph.locator('.download-area').getAttribute('d'))!.match(/C/g)!.length).toBeGreaterThan(200);
});

test('overview tooltips report display-bucket bytes without altering selected usage', async ({ page }) => {
  await withBursts(page);
  await page.goto('/');
  await expect(page.getByLabel('Selected download total', { exact: true })).toHaveText('18 MB');
  await page.getByRole('button', { name: 'Pause live view', exact: true }).click();
  const timeline = page.getByRole('img', { name: 'Traffic timeline', exact: true });
  const bounds = (await timeline.boundingBox())!;
  await page.mouse.move(bounds.x + (bounds.width * 12_500) / 300_000, bounds.y + bounds.height / 2);
  await expect(page.locator('.timeline .graph-tooltip small')).toHaveText('Recorded 5 second bucket bytes');
  await expect(page.locator('.timeline .graph-tooltip .down-text')).toContainText('6 MB');
  await expect(page.getByLabel('Selected download total', { exact: true })).toHaveText('18 MB');
});

test('hovering an unobserved interval does not borrow an unrelated traffic sample', async ({ page }) => {
  await withBursts(page, true);
  await page.goto('/');
  await expect(page.getByLabel('Selected download total', { exact: true })).toHaveText('12 MB');
  await page.getByRole('button', { name: 'Pause live view', exact: true }).click();
  const timeline = page.getByRole('img', { name: 'Traffic timeline', exact: true });
  const bounds = (await timeline.boundingBox())!;
  await page.mouse.move(bounds.x + (bounds.width * 40_000) / 300_000, bounds.y + bounds.height / 2);
  await expect(page.locator('.graph-tooltip')).toHaveCount(0);
});
