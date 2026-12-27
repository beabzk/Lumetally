import { test, expect } from '@playwright/test';
import type { Dashboard } from '../../src/lib/types';
import { withCollector } from './fixtures';
import { chooseNextMenu, clipboardText, lastMenuRequest, stubClipboard } from './helpers';

test('usage columns keep one tab stop and support roving keyboard actions', async ({ page }) => {
  await withCollector(page);
  await stubClipboard(page);
  await page.goto('/');
  const apps = page.getByRole('region', { name: 'Apps', exact: true });
  const atlas = apps.getByRole('button', { name: 'View Atlas Browser details', exact: true });
  const nimbus = apps.getByRole('button', { name: 'View Nimbus Player details', exact: true });
  await expect(atlas).toHaveAttribute('tabindex', '0');
  await expect(nimbus).toHaveAttribute('tabindex', '-1');
  await atlas.focus();
  await page.keyboard.press('ArrowDown');
  await expect(nimbus).toBeFocused();
  await expect(nimbus).toHaveAttribute('tabindex', '0');
  await expect(atlas).toHaveAttribute('tabindex', '-1');

  const rows = apps.locator('.usage-hit:not(.overflow-toggle)');
  const count = await rows.count();
  await page.keyboard.press('End');
  await expect(rows.nth(count - 1)).toBeFocused();
  await page.keyboard.press('Home');
  await expect(atlas).toBeFocused();
  await page.keyboard.press('PageDown');
  await expect(rows.nth(count - 1)).toBeFocused();
  await page.keyboard.press('PageUp');
  await expect(atlas).toBeFocused();

  await page.keyboard.press('Control+c');
  await expect.poll(async () => (await clipboardText(page))[0]).toMatch(/^Atlas Browser\t/);

  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toContainText('Example Software');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await chooseNextMenu(page, 'details');
  await atlas.focus();
  await page.keyboard.press('Shift+F10');
  await expect(page.getByRole('dialog')).toContainText('Example Software');
  const menu = await lastMenuRequest(page);
  expect(menu?.items.map((item) => item.label)).toEqual(['Filter by Atlas Browser', 'View details']);
  await page.keyboard.press('Escape');
});

test('usage column headings sort directly with a persistent indicator', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  const labels = () => page.locator('.usage-column.apps .row-label').allTextContents();
  expect((await labels())[1]).toBe('Nimbus Player');
  await page.getByRole('heading', { name: 'Apps', exact: true }).getByRole('button').click();
  await expect.poll(async () => (await labels())[1]).toBe('Chat Messenger');
  await expect(page.locator('.usage-column.apps .column-sort svg')).toBeVisible();
});

test('filter rows rove with arrows and copy', async ({ page }) => {
  await withCollector(page);
  await stubClipboard(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  const pane = page.getByRole('region', { name: 'Traffic filters', exact: true });
  await expect(page.getByLabel('Search traffic', { exact: true })).toBeFocused();
  const all = pane.getByRole('button', { name: 'All apps', exact: true });
  const atlas = pane.getByRole('button', { name: 'Filter by Atlas Browser', exact: true });
  await all.focus();
  await page.keyboard.press('ArrowDown');
  await expect(atlas).toBeFocused();
  await expect(all).toHaveAttribute('tabindex', '-1');
  await page.keyboard.press('Control+c');
  await expect.poll(async () => (await clipboardText(page))[0]).toMatch(/^Atlas Browser\t/);
  await page.keyboard.press('Enter');
  await expect(atlas).toHaveAttribute('aria-pressed', 'true');
});

test('connections table selects, sorts, copies and exposes cell context menus', async ({ page }) => {
  await withCollector(page);
  await stubClipboard(page);
  await page.addInitScript(() => {
    const root = window as unknown as {
      __TAURI_INTERNALS__: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
    };
    const invoke = root.__TAURI_INTERNALS__.invoke;
    root.__TAURI_INTERNALS__.invoke = async (command, args) => {
      const result = await invoke(command, args);
      if (command !== 'get_dashboard') return result;
      const dashboard = result as Dashboard;
      const base = dashboard.frame!.connections![0];
      return {
        ...dashboard,
        frame: {
          ...dashboard.frame!,
          connections: [
            {
              ...base,
              appId: '102:1',
              protocol: 'UDP',
              localAddress: '192.0.2.11:5353',
              remoteAddress: '198.51.100.3:53',
              state: 'Bound',
            },
            {
              ...base,
              appId: '100:1',
              protocol: 'TCP',
              localAddress: '192.0.2.10:50000',
              remoteAddress: '198.51.100.1:443',
              state: 'Established',
            },
          ],
        },
      };
    };
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Connections', exact: true }).click();
  const rows = page.locator('.connections-table tbody tr');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('Atlas Browser');
  await expect(rows.nth(1)).toContainText('Cloud Sync');

  await page.getByRole('button', { name: 'PID', exact: true }).click();
  await expect(page.locator('.connections-table th[aria-sort="ascending"]')).toContainText('PID');
  await page.getByRole('button', { name: 'PID', exact: true }).click();
  await expect(page.locator('.connections-table th[aria-sort="descending"]')).toContainText('PID');
  await expect(rows.nth(0)).toContainText('Cloud Sync');
  await expect(rows.nth(1)).toContainText('Atlas Browser');

  await rows.nth(0).click();
  await expect(rows.nth(0)).toHaveClass(/selected/);
  await rows.nth(0).focus();
  await page.keyboard.press('ArrowDown');
  await expect(rows.nth(1)).toBeFocused();
  await expect(rows.nth(1)).toHaveClass(/selected/);
  await page.keyboard.press('Control+c');
  await expect.poll(async () => (await clipboardText(page)).at(-1)).toContain('Atlas Browser');

  await chooseNextMenu(page, 'copy-cell');
  await rows.nth(1).getByRole('cell').nth(2).click({ button: 'right' });
  const menu = await lastMenuRequest(page);
  expect(menu?.items.map((item) => item.label)).toEqual(['Copy cell', 'Copy row']);
  await expect.poll(async () => (await clipboardText(page)).at(-1)).toBe('TCP');
});

test('detail tables support roving focus and clipboard copy', async ({ page }) => {
  await withCollector(page);
  await stubClipboard(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'View Atlas Browser details', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('tab', { name: 'Hosts', exact: true }).click();
  const row = dialog.locator('.popup-table-panel tbody tr').first();
  await expect(row).toHaveAttribute('tabindex', '0');
  await row.focus();
  await page.keyboard.press('Control+c');
  await expect.poll(async () => (await clipboardText(page)).at(-1)).toContain('media-01.example.test');

  await chooseNextMenu(page, 'copy-row');
  await row.click({ button: 'right' });
  const menu = await lastMenuRequest(page);
  expect(menu?.items.map((item) => item.label)).toEqual(['Copy row']);
  await expect.poll(async () => (await clipboardText(page)).length).toBeGreaterThanOrEqual(2);
});

test('keyboard shortcuts focus search, navigate, export, pause and preserve filters on Escape', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  await page.keyboard.press('Control+f');
  const pane = page.getByRole('region', { name: 'Traffic filters', exact: true });
  await expect(pane).toBeVisible();
  await expect(page.getByLabel('Search traffic', { exact: true })).toBeFocused();

  await pane.getByRole('button', { name: 'Filter by Atlas Browser', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(pane).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Filter', exact: true })).toHaveClass(/active/);
  await expect(page.getByRole('button', { name: 'View Atlas Browser details', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'View Nimbus Player details', exact: true })).toHaveCount(0);
  await page.keyboard.press('/');
  await expect(pane).toBeVisible();
  await expect(pane.getByRole('button', { name: 'Filter by Atlas Browser', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.keyboard.press('Escape');

  await page.keyboard.press('Control+,');
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
  await page.keyboard.press('Control+f');
  await expect(pane).toHaveCount(0);
  await page.keyboard.press('/');
  await expect(pane).toHaveCount(0);

  await page.keyboard.press('F1');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.getByRole('button', { name: 'Traffic Monitor', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Export', exact: true })).toBeEnabled();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: 'Resume live view', exact: true })).toBeVisible();
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: 'Pause live view', exact: true })).toBeVisible();

  await page.keyboard.press('Control+e');
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as unknown as { __requests: Record<string, unknown>[] }).__requests.some(
          (request) => request.command === 'export_history',
        ),
      ),
    )
    .toBe(true);
});

test('settings persist close-to-tray and expose database path actions', async ({ page }) => {
  await withCollector(page);
  await stubClipboard(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const toggle = page.getByRole('switch', { name: 'Close to tray', exact: true });
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await expect
    .poll(() =>
      page.evaluate(() =>
        (
          window as unknown as { __desktopRequests: { command: string; args: Record<string, unknown> }[] }
        ).__desktopRequests
          .filter((request) => request.command === 'set_close_to_tray')
          .map((request) => request.args.enabled),
      ),
    )
    .toEqual([true]);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect
    .poll(() =>
      page.evaluate(() =>
        (
          window as unknown as { __desktopRequests: { command: string; args: Record<string, unknown> }[] }
        ).__desktopRequests
          .filter((request) => request.command === 'set_close_to_tray')
          .map((request) => request.args.enabled),
      ),
    )
    .toEqual([true, false]);

  await page.getByRole('button', { name: 'Copy path', exact: true }).click();
  await expect.poll(async () => (await clipboardText(page)).at(-1)).toBe('C:\\Test\\traffic.db');
  await expect(page.getByRole('button', { name: 'Copied', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Open folder', exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as unknown as { __desktopRequests: { command: string }[] }).__desktopRequests.some(
          (request) => request.command === 'open_database_folder',
        ),
      ),
    )
    .toBe(true);

  await page.reload();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('switch', { name: 'Close to tray', exact: true })).toHaveAttribute(
    'aria-checked',
    'false',
  );
});
