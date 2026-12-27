import { test, expect } from '@playwright/test';
import type { Dashboard } from '../../src/lib/types';
import { withCollector } from './fixtures';
import { chooseOption } from './helpers';

test('scope labels keep All totals and expose LAN, WAN and unclassified contributions', async ({ page }) => {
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
      const app = { ...dashboard.applications[0], uploadBytes: 100, downloadBytes: 1400 };
      const flows = [
        {
          ...dashboard.flows[0],
          app,
          remoteIp: '1.1.1.1',
          hostname: null,
          local: false,
          uploadBytes: 100,
          downloadBytes: 800,
        },
        {
          ...dashboard.flows[0],
          id: 'self',
          app,
          remoteIp: '127.0.0.1',
          hostname: 'localhost',
          local: true,
          uploadBytes: 0,
          downloadBytes: 300,
        },
        {
          ...dashboard.flows[0],
          id: 'lan',
          app,
          remoteIp: '192.168.1.1',
          hostname: null,
          local: true,
          uploadBytes: 0,
          downloadBytes: 100,
        },
        {
          ...dashboard.flows[0],
          id: 'unknown',
          app,
          remoteIp: 'Unclassified traffic',
          hostname: null,
          local: false,
          uploadBytes: 0,
          downloadBytes: 200,
        },
      ];
      return { ...dashboard, applications: [app], flows, frame: { ...dashboard.frame!, apps: [app], flows } };
    };
  });
  await page.goto('/');
  await expect(page.getByLabel('Selected traffic total', { exact: true })).toHaveText('1.5 KB');
  await expect(page.locator('.scope-label')).toHaveText('All traffic');
  await expect(page.getByLabel('Selected LAN total', { exact: true })).toHaveText('400 B');
  await expect(page.getByLabel('Selected WAN total', { exact: true })).toHaveText('900 B');
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  const scope = page.getByLabel('Network scope', { exact: true });
  await expect(scope).toHaveAttribute('aria-description', /same computer/);
  await chooseOption(page, 'Network scope', 'wan');
  await expect(page.locator('.scope-label')).toHaveText('WAN traffic');
  await expect(page.getByLabel('Selected traffic total', { exact: true })).toHaveText('900 B');
  await chooseOption(page, 'Network scope', 'lan');
  await expect(page.locator('.scope-label')).toHaveText('LAN traffic');
  await expect(page.getByLabel('Selected traffic total', { exact: true })).toHaveText('400 B');
  await chooseOption(page, 'Network scope', 'all');
  await expect(page.getByLabel('Selected traffic total', { exact: true })).toHaveText('1.5 KB');
});

test('Settings explains same-computer traffic and the limits of DNS and WAN comparisons', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const diagnostics = page.getByRole('heading', { name: 'Capture diagnostics', exact: true }).locator('..');
  await expect(diagnostics).toContainText('same computer');
  await expect(diagnostics).toContainText('gateway');
  await expect(diagnostics).toContainText('Windows DNS answers');
  await expect(diagnostics).toContainText('PTR');
  await expect(page.locator('.statusbar,.notice')).toHaveCount(0);
});
