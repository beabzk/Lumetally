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

test('application menu opens a themed dropdown and navigates', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Application menu', exact: true }).click();
  const menu = page.getByRole('menu', { name: 'Application menu' });
  await expect(menu.getByRole('menuitem')).toHaveCount(3);
  await expect(menu.getByRole('menuitem').nth(0)).toHaveText('Stop monitoring');
  await expect(menu.getByRole('menuitem', { name: 'Settings', exact: true })).toHaveText('SettingsCtrl+,');
  await expect(menu.getByRole('menuitem', { name: 'About Lumetally', exact: true })).toHaveText('About LumetallyF1');
  await expect(menu.getByRole('separator')).toHaveCount(1);
  expect((await menuRequests(page)).length).toBe(0);
  await menu.getByRole('menuitem', { name: 'Settings', exact: true }).click();
  await expect(menu).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Application menu', exact: true }).click();
  await page.getByRole('menuitem', { name: 'About Lumetally', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText(pkg.version);
});

test('app-styled dropdowns support keyboard navigation, light dismiss and positioning', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  const trigger = page.getByLabel('Time range', { exact: true });
  await trigger.focus();
  await page.keyboard.press('ArrowDown');
  const menu = page.getByRole('menu', { name: 'Time range' });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitemradio', { name: '5 Minutes', exact: true })).toHaveAttribute(
    'data-active',
    'true',
  );
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitemradio', { name: '24 Hours', exact: true })).toHaveAttribute(
    'data-active',
    'true',
  );
  await page.keyboard.press('Enter');
  await expect(menu).toHaveCount(0);
  await expect(trigger).toHaveAttribute('data-value', 'day');
  await expect(trigger).toBeFocused();
  const bounds = await page.evaluate(() => ({
    trigger: document.querySelector('.time-range')!.getBoundingClientRect().toJSON(),
    value: document.querySelector('.time-range')!.getAttribute('data-value'),
  }));
  expect(bounds.value).toBe('day');

  await trigger.click();
  const openMenu = page.getByRole('menu', { name: 'Time range' });
  await expect(openMenu).toBeVisible();
  const geometry = await page.evaluate(() => ({
    trigger: document.querySelector('.time-range')!.getBoundingClientRect().toJSON(),
    menu: document.querySelector('.dropdown-menu')!.getBoundingClientRect().toJSON(),
    background: getComputedStyle(document.querySelector('.dropdown-menu')!).backgroundColor,
  }));
  expect(geometry.menu.top).toBeGreaterThanOrEqual(geometry.trigger.bottom);
  expect(geometry.menu.right).toBeLessThanOrEqual(1440);
  expect(geometry.background).not.toBe('rgba(0, 0, 0, 0)');
  await page.mouse.click(600, 300);
  await expect(openMenu).toHaveCount(0);

  await trigger.click();
  await expect(page.getByRole('menu', { name: 'Time range' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu', { name: 'Time range' })).toHaveCount(0);
  await expect(trigger).toBeFocused();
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

test('application details More menu uses a themed dropdown', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'View Atlas Browser details', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'More', exact: true }).click();
  const menu = page.getByRole('menu', { name: 'More' });
  await expect(menu.getByRole('menuitem')).toHaveText(['Filter this app', 'Copy executable path']);
  await menu.getByRole('menuitem', { name: 'Filter this app', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Filter by Atlas Browser', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await menuRequests(page)).length).toBe(0);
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
