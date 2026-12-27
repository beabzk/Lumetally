import { test, expect } from '@playwright/test';
import { withCollector } from './fixtures';
import { chooseOption, expectValue } from './helpers';

test('pending and superseded filter queries never display or restore an old timeline', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Graph view', exact: true }).click();
  const path = page.locator('.large .download-area');
  await expect(path).toHaveAttribute('d', /M/);
  await page.evaluate(() => {
    const root = window as unknown as {
      __releaseFilter?: () => void;
      __TAURI_INTERNALS__: { invoke: (command: string, args: Record<string, unknown>) => Promise<unknown> };
    };
    const original = root.__TAURI_INTERNALS__.invoke;
    root.__TAURI_INTERNALS__.invoke = async (command, args) => {
      const data = await original(command, args);
      if (command === 'get_dashboard' && (args.filters as { app?: string })?.app?.includes('atlas')) {
        return new Promise((resolve) => {
          root.__releaseFilter = () => resolve(data);
        });
      }
      return data;
    };
  });
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  await page.getByRole('button', { name: 'Filter by Atlas Browser', exact: true }).click();
  await expect(path).toHaveAttribute('d', '');
  await expect(page.getByLabel('Selected traffic total')).toHaveText('…');
  await expect
    .poll(() => page.evaluate(() => typeof (window as unknown as { __releaseFilter?: () => void }).__releaseFilter))
    .toBe('function');
  await page.getByRole('button', { name: 'Filter by Nimbus Player', exact: true }).click();
  await expect(page.getByLabel('Selected traffic total')).toHaveText('12.1 MB');
  const nimbus = await path.getAttribute('d');
  await page.evaluate(() => {
    (window as unknown as { __releaseFilter: () => void }).__releaseFilter();
  });
  await expect(path).toHaveAttribute('d', nimbus!);
  await expect(page.getByLabel('Selected traffic total')).toHaveText('12.1 MB');
});

test('filtering still refreshes scoped history while the moving display is paused', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Graph view', exact: true }).click();
  const path = page.locator('.large .download-area');
  await expect(path).toHaveAttribute('d', /M/);
  await page.getByRole('button', { name: 'Pause live view', exact: true }).click();
  const before = await path.getAttribute('d');
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  await page.getByRole('button', { name: 'Filter by Atlas Browser', exact: true }).click();
  await expect(path).not.toHaveAttribute('d', before!);
  await expect(path).toHaveAttribute('d', /M/);
  await expect(page.getByRole('button', { name: 'Resume live view', exact: true })).toBeVisible();
  await expect(page.getByLabel('Selected traffic total')).toHaveText('47.6 MB');
});

test('filter pane replaces Apps and closing it restores unfiltered usage', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  const pane = page.getByRole('region', { name: 'Traffic filters', exact: true });
  await expect(pane).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Apps', exact: true })).toHaveCount(0);
  await expectValue(page, 'Filter dimension', 'apps');
  await expectValue(page, 'Network scope', 'all');
  await expectValue(page, 'Traffic direction', 'both');
  await pane.getByRole('button', { name: 'Filter by Atlas Browser', exact: true }).click();
  await expect(page.getByRole('button', { name: 'View music.example.test details', exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Selected traffic total')).toHaveText('47.6 MB');
  await chooseOption(page, 'Traffic direction', 'incoming');
  await expect(page.getByLabel('Selected upload total')).toHaveText('0 B');
  await pane.getByRole('button', { name: 'Close filters', exact: true }).click();
  await expect(pane).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'View Nimbus Player details', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Apps', exact: true })).toBeVisible();
});

test('publisher dimension filters by measured executable metadata', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  await chooseOption(page, 'Filter dimension', 'publishers');
  await page.getByRole('button', { name: 'Filter by Example Software', exact: true }).click();
  await expect(page.getByRole('button', { name: 'View music.example.test details', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'View blob.storage.example.test details', exact: true })).toHaveCount(
    0,
  );
});

test('CSV export uses the displayed selection, app predicate and traffic direction', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  await page.getByRole('button', { name: 'Filter by Atlas Browser', exact: true }).click();
  await chooseOption(page, 'Traffic direction', 'incoming');
  await page.getByLabel('Selection start').focus();
  await page.getByLabel('Selection start').press('ArrowRight');
  await expect(page.getByLabel('Selected download total')).toHaveText('47 MB');
  await expect(page.getByLabel('Selected upload total')).toHaveText('0 B');
  const displayed = await page.evaluate(() => {
    const requests = (window as unknown as { __requests: Record<string, unknown>[] }).__requests;
    return requests.at(-1)!;
  });
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const exported = await page.evaluate(() => {
    return (window as unknown as { __requests: Record<string, unknown>[] }).__requests.findLast(
      (request) => request.command === 'export_history',
    );
  });
  expect(exported).toMatchObject({
    range: 'five',
    since: displayed.since,
    until: displayed.until,
    endTime: displayed.endTime,
    filters: { app: 'c:\\apps\\atlas.exe', direction: 'incoming', network: 'all' },
  });
  await expect(page.locator('.notice')).toHaveCount(0);
});
