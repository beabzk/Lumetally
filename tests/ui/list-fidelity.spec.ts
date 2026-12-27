import { test, expect, type Page } from '@playwright/test';
import type { Dashboard } from '../../src/lib/types';
import { formatBytes } from '../../src/lib/traffic';
import { withCollector } from './fixtures';

const count = 220;
const hostBytes = (i: number) => 1_000_000 - i * 1000 + 100;
async function withManyHosts(page: Page) {
  await withCollector(page);
  await page.addInitScript(
    ({ count }) => {
      const root = window as unknown as {
        __denseCount: number;
        __TAURI_INTERNALS__: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
      };
      root.__denseCount = count;
      const invoke = root.__TAURI_INTERNALS__.invoke;
      root.__TAURI_INTERNALS__.invoke = async (command, args) => {
        const result = await invoke(command, args);
        if (command !== 'get_dashboard') return result;
        const dashboard = result as Dashboard;
        const uploadBytes = root.__denseCount * 100;
        const downloadBytes =
          root.__denseCount * 1_000_000 - (((root.__denseCount - 1) * root.__denseCount) / 2) * 1000;
        const app = { ...dashboard.applications[0], uploadBytes, downloadBytes };
        const flows = Array.from({ length: root.__denseCount }, (_, i) => ({
          ...dashboard.flows[0],
          id: `dense:${i}`,
          app,
          remoteIp: `203.0.113.${i + 1}`,
          hostname: `host-${i}.example.test`,
          downloadBytes: 1_000_000 - i * 1000,
          uploadBytes: 100,
        }));
        const history = [{ timestamp: dashboard.windowStart + 10_000, durationMs: 1000, uploadBytes, downloadBytes }];
        return {
          ...dashboard,
          applications: [app],
          flows,
          history,
          selectedHistory: history,
          frame: { ...dashboard.frame!, apps: [app], flows },
        };
      };
    },
    { count },
  );
}

test('large host lists fit whole rows and summarize all hidden traffic', async ({ page }) => {
  await withManyHosts(page);
  await page.goto('/');
  const hosts = page.getByRole('region', { name: 'Hosts', exact: true });
  const more = hosts.getByRole('button', { name: /^Show \d+ more Hosts$/ });
  await expect(more).toBeVisible();
  const visible = hosts.getByRole('button', { name: /^View host-\d+\.example\.test details$/ });
  const shown = await visible.count();
  const hidden = Number((await more.getAttribute('aria-label'))!.match(/\d+/)![0]);
  expect(shown + hidden).toBe(count);
  expect(shown).toBeLessThan(count);
  const hiddenBytes = Array.from({ length: count - shown }, (_, i) => hostBytes(i + shown)).reduce(
    (sum, bytes) => sum + bytes,
    0,
  );
  await expect(more.locator('.row-total')).toHaveText(formatBytes(hiddenBytes));
  const bounds = await hosts.evaluate((element) => ({
    rows: [...element.querySelectorAll('.usage-row')].map((row) => row.getBoundingClientRect().toJSON()),
    bottom: element.getBoundingClientRect().bottom,
  }));
  for (const row of bounds.rows) expect(row.bottom).toBeLessThanOrEqual(bounds.bottom + 0.5);
  const total = Array.from({ length: count }, (_, i) => hostBytes(i)).reduce((sum, bytes) => sum + bytes, 0);
  await expect(page.getByLabel('Selected traffic total', { exact: true })).toHaveText(formatBytes(total));
});

test('keyboard expansion reaches the last host and collapse preserves toggle focus', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await withManyHosts(page);
  await page.goto('/');
  const hosts = page.getByRole('region', { name: 'Hosts', exact: true });
  const more = hosts.getByRole('button', { name: /^Show \d+ more Hosts$/ });
  await more.focus();
  await more.press('Enter');
  const less = hosts.getByRole('button', { name: 'Show fewer Hosts', exact: true });
  await expect(less).toHaveAttribute('aria-expanded', 'true');
  const last = hosts.getByRole('button', { name: 'View host-219.example.test details', exact: true });
  await last.scrollIntoViewIfNeeded();
  await last.click();
  await expect(page.getByRole('dialog')).toContainText('host-219.example.test');
  await page.keyboard.press('Escape');
  await less.focus();
  await less.press('Enter');
  await expect(more).toBeFocused();
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await expect(hosts.getByRole('button', { name: 'View host-219.example.test details', exact: true })).toHaveCount(0);
});

test('resizing a collapsed list does not discard the focused host', async ({ page }) => {
  await withManyHosts(page);
  await page.goto('/');
  const host = page.getByRole('button', { name: 'View host-20.example.test details', exact: true });
  await host.focus();
  await page.setViewportSize({ width: 900, height: 600 });
  await expect(host).toBeFocused();
  await expect(page.getByRole('button', { name: 'Show fewer Hosts', exact: true })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
});

test('expanded lists retain usable context menu filtering for offscreen rows', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await withManyHosts(page);
  await page.goto('/');
  const hosts = page.getByRole('region', { name: 'Hosts', exact: true });
  await hosts.getByRole('button', { name: /^Show \d+ more Hosts$/ }).click();
  const last = hosts.getByRole('button', { name: 'View host-219.example.test details', exact: true });
  await last.scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    (window as unknown as { __menuChoice: string | null }).__menuChoice = 'filter';
  });
  await last.click({ button: 'right' });
  const menu = await page.evaluate(() =>
    (
      window as unknown as {
        __menuRequests: { items: { id?: string; label?: string; type?: string }[] }[];
      }
    ).__menuRequests.at(-1),
  );
  expect(menu?.items[0]).toMatchObject({ id: 'filter', label: 'Filter by host-219.example.test' });
  await expect(page.getByLabel('Selected traffic total', { exact: true })).toHaveText(formatBytes(hostBytes(219)));
});
