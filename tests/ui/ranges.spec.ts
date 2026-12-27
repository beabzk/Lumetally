import { test, expect } from '@playwright/test';
import { withCollector } from './fixtures';
import { chooseOption, expectValue } from './helpers';

test('observed ranges include a real custom calendar without changing the range on cancel', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  await page.getByLabel('Time range', { exact: true }).click();
  const rangeMenu = page.getByRole('menu', { name: 'Time range' });
  await expect(rangeMenu.getByRole('menuitemradio')).toHaveText([
    '5 Minutes',
    '3 Hours',
    '24 Hours',
    'Last 7 Days',
    'Last 30 Days',
    'Day',
    'Week',
    'Month',
    'Unlimited',
    'Custom',
  ]);
  await expect(rangeMenu.getByRole('menuitemradio', { checked: true })).toHaveText('5 Minutes');
  await page.keyboard.press('Escape');
  await expect(rangeMenu).toHaveCount(0);
  await chooseOption(page, 'Time range', 'custom');
  const picker = page.getByRole('dialog', { name: 'Custom interval', exact: true });
  await expect(picker.getByRole('grid', { name: 'Calendar', exact: true })).toBeVisible();
  await picker.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expectValue(page, 'Time range', 'five');
  await chooseOption(page, 'Time range', 'custom');
  await picker.getByLabel('Range start', { exact: true }).fill('2026-11-01T08:30');
  await picker.getByLabel('Range end', { exact: true }).fill('2026-11-04T17:45');
  await picker.getByRole('button', { name: 'Apply', exact: true }).click();
  await expectValue(page, 'Time range', 'custom');
  await expect
    .poll(() =>
      page.evaluate(() => {
        const requests = (window as unknown as { __requests: Record<string, unknown>[] }).__requests;
        const request = requests.findLast((request) => request.range === 'custom');
        return request ? [request.startTime, request.endTime] : null;
      }),
    )
    .toEqual(await page.evaluate(() => [+new Date(2026, 10, 1, 8, 30), +new Date(2026, 10, 4, 17, 45)]));
  await chooseOption(page, 'Time range', 'three');
  await expectValue(page, 'Time range', 'three');
  await expect(page.getByRole('button', { name: 'Edit calendar interval', exact: true })).toHaveCount(0);
});

test('calendar Day uses absolute bounds and previous-period navigation', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  await chooseOption(page, 'Time range', 'calendarDay');
  const picker = page.getByRole('dialog', { name: 'Day', exact: true });
  await picker.getByLabel('Range date', { exact: true }).fill('2026-11-09');
  await picker.getByRole('button', { name: 'Apply', exact: true }).click();
  await page.getByRole('button', { name: 'Previous period', exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const request = (window as unknown as { __requests: Record<string, unknown>[] }).__requests.findLast(
          (request) => request.range === 'calendarDay',
        );
        return request ? [request.startTime, request.endTime] : null;
      }),
    )
    .toEqual(await page.evaluate(() => [+new Date(2026, 10, 8), +new Date(2026, 10, 9) - 1]));
});

test('24-hour ranges label timeline ticks with clock times across the day', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  await chooseOption(page, 'Time range', 'day');
  const ticks = page.locator('.timeline .time-ticks span');
  await expect(ticks.first()).toHaveText(/^\d{2}:\d{2}$/);
  await expect(ticks.last()).toHaveText(/^\d{2}:\d{2}$/);
  expect(new Set(await ticks.allTextContents()).size).toBeGreaterThan(1);
  await page.getByRole('button', { name: 'Usage History', exact: true }).click();
  await expect(ticks.first()).toHaveText(/^\d{2}:\d{2}$/);
  expect(new Set(await ticks.allTextContents()).size).toBeGreaterThan(1);
});

test('a failed calendar query stays truthful and retries without advancing a paused window', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Graph view', exact: true }).click();
  const path = page.locator('.large .download-area');
  await expect(path).toHaveAttribute('d', /M/);
  await page.getByRole('button', { name: 'Pause live view', exact: true }).click();
  await page.evaluate(() => {
    const root = window as unknown as {
      __recoverQuery?: boolean;
      __TAURI_INTERNALS__: { invoke: (command: string, args: Record<string, unknown>) => Promise<unknown> };
    };
    const original = root.__TAURI_INTERNALS__.invoke;
    root.__TAURI_INTERNALS__.invoke = async (command, args) => {
      if (command === 'get_dashboard' && args.range === 'custom' && !root.__recoverQuery)
        throw new Error('History reader temporarily unavailable');
      return original(command, args);
    };
  });
  await chooseOption(page, 'Time range', 'custom');
  const picker = page.getByRole('dialog', { name: 'Custom interval', exact: true });
  await picker.getByLabel('Range start').fill('2026-11-01T08:30');
  await picker.getByLabel('Range end').fill('2026-11-04T17:45');
  await picker.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(page.locator('.large .graph-empty')).toHaveText('Unable to load traffic.');
  await expect(page.locator('.notice')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Resume live view', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stop monitoring', exact: true })).toBeVisible();
  await expect(path).toHaveAttribute('d', '');
  await expect(page.getByLabel('Selected traffic total')).toHaveText('—');
  await expect(page.locator('.large .graph-empty')).toHaveText('Unable to load traffic.');
  await expect(page.locator('.large .time-ticks span').first()).toHaveText('01 Nov');
  await expect(page.locator('.large .time-ticks span').last()).toHaveText('04 Nov');
  await expect(page.getByRole('button', { name: 'Export', exact: true })).toBeDisabled();
  await page.evaluate(() => {
    (window as unknown as { __recoverQuery: boolean }).__recoverQuery = true;
  });
  await expect(path).toHaveAttribute('d', /M/);
  await expect(page.getByLabel('Selected traffic total')).toHaveText('75.4 MB');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.locator('.large .time-ticks span').first()).toHaveText('01 Nov');
  await expect(page.getByRole('button', { name: 'Resume live view', exact: true })).toBeVisible();
});
