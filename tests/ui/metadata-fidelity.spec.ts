import { test, expect } from '@playwright/test';
import type { Dashboard } from '../../src/lib/types';
import { withCollector } from './fixtures';

test('friendly application descriptions retain the original executable in details', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'View Atlas Browser details', exact: true }).click();
  const popup = page.getByRole('dialog');
  await expect(popup.getByRole('heading', { name: 'Atlas Browser', exact: true })).toBeVisible();
  await expect(popup).toContainText('atlas.exe');
  await expect(popup).toContainText('C:\\Apps\\atlas.exe');
});

test('searching a friendly name retains the executable-based export identity', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  await page.getByLabel('Search traffic', { exact: true }).fill('Atlas Browser');
  await expect(page.getByRole('button', { name: 'Filter by Atlas Browser', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Filter by Atlas Browser', exact: true }).click();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const request = await page.evaluate(() =>
    (window as unknown as { __requests: Record<string, unknown>[] }).__requests.findLast(
      (request) => request.command === 'export_history',
    ),
  );
  expect(request).toMatchObject({ filters: { app: 'c:\\apps\\atlas.exe', query: 'Atlas Browser' } });
});

test('late DNS resolution updates a shared host without assigning it to one app', async ({ page }) => {
  await withCollector(page);
  await page.addInitScript(() => {
    const root = window as unknown as {
      __namesReady: boolean;
      __TAURI_INTERNALS__: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
    };
    root.__namesReady = false;
    const invoke = root.__TAURI_INTERNALS__.invoke;
    root.__TAURI_INTERNALS__.invoke = async (command, args) => {
      const result = await invoke(command, args);
      if (command !== 'get_dashboard') return result;
      const dashboard = result as Dashboard;
      const shared = dashboard.flows[0].remoteIp;
      return {
        ...dashboard,
        flows: dashboard.flows.map((flow, i) =>
          i < 2
            ? { ...flow, remoteIp: shared, hostname: i === 1 && root.__namesReady ? 'shared.example.test' : null }
            : flow,
        ),
      };
    };
  });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'View 198.51.100.1 details', exact: true })).toBeVisible();
  await page.evaluate(() => {
    (window as unknown as { __namesReady: boolean }).__namesReady = true;
  });
  const host = page.getByRole('button', { name: 'View shared.example.test details', exact: true });
  await expect(host).toBeVisible();
  await expect(host.locator('.app-icon')).toHaveCount(0);
  await expect(host.getByLabel('2 applications use this host', { exact: true })).toBeVisible();
  await host.click();
  await expect(page.getByRole('dialog')).toContainText('Atlas Browser');
  await expect(page.getByRole('dialog')).toContainText('Nimbus Player');
  await expect(page.getByRole('dialog')).toContainText('198.51.100.1');
});

test('observed DNS aliases remain searchable and explain shared-IP names in details', async ({ page }) => {
  await withCollector(page);
  await page.addInitScript(() => {
    const root = window as unknown as {
      __TAURI_INTERNALS__: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
    };
    const invoke = root.__TAURI_INTERNALS__.invoke;
    root.__TAURI_INTERNALS__.invoke = async (command, args) => {
      const result = await invoke(command, args);
      if (command !== 'get_dashboard') return result;
      const dashboard = result as Dashboard;
      return {
        ...dashboard,
        flows: dashboard.flows.map((flow, i) =>
          i === 0
            ? { ...flow, hostname: null, hostnames: ['one.example.test', 'two.example.test'], hostnameSource: 'dns' }
            : flow,
        ),
      };
    };
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  await page.getByLabel('Search traffic', { exact: true }).fill('TWO.EXAMPLE.TEST');
  await page.getByRole('button', { name: 'View 198.51.100.1 details', exact: true }).click();
  const popup = page.getByRole('dialog');
  await expect(popup).toContainText('one.example.test');
  await expect(popup).toContainText('two.example.test');
  await expect(popup).toContainText('Windows DNS answers');
  await expect(popup).toContainText('198.51.100.1');
  await expect(page.getByLabel('Selected traffic total', { exact: true })).toHaveText('47.6 MB');
});

test('connections can be searched by the friendly application description', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  await page.getByLabel('Search traffic', { exact: true }).fill('Atlas Browser');
  await page.getByRole('button', { name: 'Connections', exact: true }).click();
  await expect(page.getByRole('cell', { name: 'Atlas Browser', exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: '100', exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: '198.51.100.1:443', exact: true })).toBeVisible();
});
