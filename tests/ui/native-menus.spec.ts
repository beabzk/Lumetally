import { test, expect, type Page } from '@playwright/test';
import pkg from '../../package.json' with { type: 'json' };
import { withCollector } from './fixtures';
import { chooseOption } from './helpers';

interface MenuRequest {
  token: string;
  items: { id?: string; label?: string; type?: string; enabled?: boolean; name?: string }[];
  x: number;
  y: number;
}

async function chooseNextMenu(page: Page, choice: string) {
  await page.evaluate((value) => {
    (window as unknown as { __menuChoice: string | null }).__menuChoice = value;
  }, choice);
}

async function menuRequests(page: Page) {
  return page.evaluate(() => (window as unknown as { __menuRequests: MenuRequest[] }).__menuRequests);
}

test('application menu opens a native popup and navigates', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  await chooseNextMenu(page, 'settings');
  await page.getByRole('button', { name: 'Application menu', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
  const [request] = await menuRequests(page);
  expect(request.items.map((item) => item.label)).toEqual([
    'Stop monitoring',
    undefined,
    'Settings',
    'About Lumetally',
  ]);
  expect(request.items[0]).toMatchObject({ type: 'item', id: 'capture', enabled: true });
  expect(request.items[1]).toEqual({ type: 'separator' });
  expect(request.items[2]).toMatchObject({ label: 'Settings', accelerator: 'Ctrl+,' });
  expect(request.items[3]).toMatchObject({ label: 'About Lumetally', accelerator: 'F1' });
  expect(request.y).toBeGreaterThan(20);

  await chooseNextMenu(page, 'about');
  await page.getByRole('button', { name: 'Application menu', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText(pkg.version);
});

test('row context menu opens a native popup for filtering and details', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  const atlas = page.getByRole('button', { name: 'View Atlas Browser details', exact: true });
  await chooseNextMenu(page, 'details');
  await atlas.click({ button: 'right' });
  await expect(page.getByRole('dialog')).toContainText('Example Software');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await chooseNextMenu(page, 'filter');
  await atlas.click({ button: 'right' });
  await expect(page.getByRole('button', { name: 'Filter by Atlas Browser', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const [detailsRequest, filterRequest] = await menuRequests(page);
  expect(detailsRequest.items).toEqual([
    { type: 'item', id: 'filter', label: 'Filter by Atlas Browser' },
    { type: 'item', id: 'details', label: 'View details' },
  ]);
  expect(filterRequest.items).toEqual(detailsRequest.items);
});

test('details popups are non-modal, switch rows and dismiss outside or with Escape', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  const atlas = page.getByRole('button', { name: 'View Atlas Browser details', exact: true });
  await atlas.click();
  await expect(page.getByRole('dialog')).toContainText('Example Software');

  await page.getByRole('button', { name: 'View media-01.example.test details', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('IP:');
  await expect(page.getByRole('dialog')).toContainText('198.51.100.1');

  await page.locator('.column-heading h2').first().click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await atlas.dblclick();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('dialog')).toContainText('Example Software');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('application details More menu uses a native popup', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'View Atlas Browser details', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await chooseNextMenu(page, 'filter');
  await dialog.getByRole('button', { name: 'More', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Filter by Atlas Browser', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const request = (await menuRequests(page)).at(-1)!;
  expect(request.items).toEqual([
    { type: 'item', id: 'filter', label: 'Filter this app' },
    { type: 'item', id: 'copy', label: 'Copy executable path', enabled: true },
  ]);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('About ignores backdrop clicks and closes with Escape', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'About Lumetally', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText(pkg.version);
  const box = (await dialog.locator('p').first().boundingBox())!;
  await page.mouse.move(box.x + 4, box.y + 4);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 4, box.y + 4);
  await page.mouse.up();
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('');
  await page.mouse.click(8, 8);
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('graph scale popover light-dismisses and toggles from its trigger', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Graph view', exact: true }).click();
  const trigger = page.getByRole('button', { name: 'Graph scale', exact: true });
  const auto = page.getByLabel('Auto-Scale', { exact: true });
  await trigger.click();
  await expect(auto).toBeVisible();
  const placement = await page.evaluate(() => ({
    trigger: document.querySelector('.graph-scale-trigger')!.getBoundingClientRect().toJSON(),
    popup: document.querySelector('.scale-popup')!.getBoundingClientRect().toJSON(),
  }));
  expect(placement.popup.top).toBeGreaterThanOrEqual(placement.trigger.bottom);

  await page.mouse.click(700, 520);
  await expect(auto).not.toBeVisible();
  await trigger.click();
  await expect(auto).toBeVisible();
  await trigger.click();
  await expect(auto).not.toBeVisible();
  await trigger.click();
  await expect(auto).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(auto).not.toBeVisible();
});

test('calendar popup light-dismisses without changing the range', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  await chooseOption(page, 'Time range', 'calendarDay');
  const picker = page.getByRole('dialog', { name: 'Day', exact: true });
  await expect(picker).toBeVisible();
  await page.mouse.click(700, 70);
  await expect(picker).toHaveCount(0);
  await expect(page.getByLabel('Time range')).toHaveAttribute('data-value', 'five');

  await chooseOption(page, 'Time range', 'calendarDay');
  await expect(picker).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  await expect(page.getByLabel('Time range')).toHaveAttribute('data-value', 'five');
});

test('browser context menus are suppressed and text inputs use a native edit menu', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  const prevented = await page.evaluate(() => {
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 40 });
    document.querySelector('.app-header')!.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(prevented).toBe(true);
  expect(await menuRequests(page)).toHaveLength(0);

  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  await page.getByLabel('Search traffic', { exact: true }).click({ button: 'right' });
  await expect.poll(async () => (await menuRequests(page)).length).toBe(1);
  const [request] = await menuRequests(page);
  expect(request.items.map((item) => item.type)).toEqual([
    'predefined',
    'predefined',
    'predefined',
    'separator',
    'predefined',
  ]);
  expect(request.items.filter((item) => item.type === 'predefined').map((item) => item.name)).toEqual([
    'cut',
    'copy',
    'paste',
    'selectAll',
  ]);
});
