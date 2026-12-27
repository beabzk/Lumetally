import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { withCollector } from './fixtures';
import { chooseOption, expectValue } from './helpers';
import pkg from '../../package.json' with { type: 'json' };

test('starts with the compact four-column monitor and honest offline state', async ({ page }) => {
  await page.goto('/');
  for (const name of ['Apps', 'Hosts', 'Traffic Type', 'Countries'])
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  await expectValue(page, 'Time range', 'five');
  await expect(page.locator('.usage-row')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Start monitoring', exact: true }).first()).toBeDisabled();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('graph uses smooth palette gradients, byte labels and a working manual scale', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Graph view', exact: true }).click();
  const graph = page.getByRole('img', { name: 'Traffic graph', exact: true });
  await expect(graph.locator('.download-area')).toHaveAttribute('d', /C/);
  await expect(graph.locator('.upload-area')).toHaveAttribute('d', /C/);
  await expect(graph.locator('.download-area')).toHaveAttribute('fill', /url\(#.+-down\)/);
  await expect(graph.locator('.upload-area')).toHaveAttribute('fill', /url\(#.+-up\)/);
  await expect(page.getByLabel('Graph maximum', { exact: true })).not.toContainText('/s');
  await page.getByRole('button', { name: 'Graph scale', exact: true }).focus();
  await page.getByRole('button', { name: 'Graph scale', exact: true }).press('Enter');
  await expect(page.getByLabel('Auto-Scale', { exact: true })).toBeChecked();
  await page.getByLabel('Auto-Scale', { exact: true }).uncheck();
  await chooseOption(page, 'Scale unit', 'MB');
  await page.getByLabel('Manual graph maximum', { exact: true }).fill('1');
  await expect(page.getByLabel('Graph maximum', { exact: true })).toHaveText('1 MB');
  await page.getByLabel('Auto-Scale', { exact: true }).check();
  await expect(page.getByLabel('Graph maximum', { exact: true })).not.toHaveText('1 MB');
  const tickInset = await page.evaluate(() => {
    return (
      document.querySelector('.large .time-ticks span')!.getBoundingClientRect().left -
      document.querySelector('.large .plot-area')!.getBoundingClientRect().left
    );
  });
  expect(tickInset).toBeGreaterThan(10);
});

test('overview masks selection and returning both handles to the ends restores the moving window', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  await page.getByLabel('Selection start').focus();
  await page.getByLabel('Selection start').press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Reset time selection' })).toBeVisible();
  await expect(page.locator('.overview-mask').first()).toHaveAttribute('width', /[1-9]/);
  await page.getByLabel('Selection start').press('Home');
  await expect(page.getByRole('button', { name: 'Reset time selection' })).toHaveCount(0);
});

test('tabbing through the overview does not create a time selection', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  await page.getByLabel('Selection start').focus();
  await page.getByLabel('Selection start').press('Tab');
  await expect(page.getByRole('button', { name: 'Reset time selection' })).toHaveCount(0);
});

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

test('single-click application and host rows open anchored details without filtering', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'View Atlas Browser details', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('Example Software');
  await expect(page.getByRole('tab', { name: 'Info', exact: true })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('tab', { name: 'Hosts', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('198.51.100.1');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'View Nimbus Player details', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'View media-01.example.test details', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('IP:');
  await expect(page.getByRole('dialog')).toContainText('198.51.100.1');
  await expect(page.getByRole('dialog')).toContainText('Atlas Browser');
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

test('switches graph, selects a time interval, exports and changes retention', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Graph view', exact: true }).click();
  await expect(page.getByRole('img', { name: 'Traffic graph' })).toBeVisible();
  await page.getByLabel('Selection start').focus();
  await page.getByLabel('Selection start').press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Reset time selection' })).toBeVisible();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(page.locator('.notice')).toHaveCount(0);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await chooseOption(page, 'History retention', '30');
  await expectValue(page, 'History retention', '30');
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

test('filtering and calendar controls remain reachable at minimum desktop width', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await withCollector(page);
  await page.goto('/');
  await expect(page.locator('.capture-control > span')).toBeVisible();
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  for (const label of ['Filter dimension', 'Network scope', 'Traffic direction', 'Search traffic'])
    await expect(page.getByLabel(label, { exact: true })).toBeVisible();
  expect(
    await page
      .locator('.direction-select .menu-select-label')
      .evaluate((element) => element.scrollWidth > element.clientWidth + 1),
  ).toBe(false);
  await expect(page.getByRole('button', { name: 'Pause live view', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Export', exact: true })).toBeVisible();
  await chooseOption(page, 'Time range', 'calendarDay');
  const picker = page.getByRole('dialog', { name: 'Day', exact: true });
  await picker.getByLabel('Range date').fill('2026-11-09');
  await picker.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Previous period', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit calendar interval', exact: true })).toBeVisible();
  const blocked = await page.evaluate(() => {
    return [
      ...document.querySelectorAll<HTMLElement>(
        '.toolbar button,.toolbar select,.filter-controls button,.filter-controls select',
      ),
    ]
      .filter((element) => {
        const box = element.getBoundingClientRect();
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return box.width === 0 || box.left < 0 || box.right > innerWidth || !element.contains(hit);
      })
      .map((element) => element.getAttribute('aria-label') ?? element.textContent);
  });
  expect(blocked).toEqual([]);
  const listBounds = await page.evaluate(() => {
    const bottom = document.querySelector('main')!.getBoundingClientRect().bottom;
    return [...document.querySelectorAll('.column-list')].map((list) => ({
      bottom: list.getBoundingClientRect().bottom,
      limit: bottom,
    }));
  });
  for (const bounds of listBounds) expect(bounds.bottom).toBeLessThanOrEqual(bounds.limit);
  await page.screenshot({ path: 'test-results/minimum-width-filter-calendar.png' });
});

test('reference layout fits desktop and remains usable at minimum window width', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1029 });
  await withCollector(page);
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'View Atlas Browser details', exact: true })).toBeVisible();
  await page.screenshot({ path: 'test-results/traffic-monitor.png' });
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(1029);
  await page.setViewportSize({ width: 900, height: 600 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(900);
  await expect(page.getByLabel('Time range')).toBeVisible();
});

test('measured Asphalt colors and density are used at 96-DPI CSS scale', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  const actual = await page.evaluate(() => ({
    header: getComputedStyle(document.querySelector('.app-header')!).backgroundColor,
    toolbar: getComputedStyle(document.querySelector('.toolbar')!).backgroundColor,
    headerHeight: document.querySelector('.app-header')!.getBoundingClientRect().height,
    toolbarHeight: document.querySelector('.toolbar')!.getBoundingClientRect().height,
    rowHeight: document.querySelector('.usage-row')!.getBoundingClientRect().height,
    font: getComputedStyle(document.body).fontFamily,
    down: getComputedStyle(document.querySelector('.download-fill')!).backgroundColor,
    up: getComputedStyle(document.querySelector('.upload-fill')!).backgroundColor,
    brandSize: getComputedStyle(document.querySelector('.app-menu-title')!).fontSize,
    monitorTab: document.querySelector('.main-tabs button')!.getBoundingClientRect().toJSON(),
  }));
  expect(actual.header).toBe('rgb(51, 51, 51)');
  expect(actual.toolbar).toBe('rgb(38, 38, 38)');
  expect(actual.headerHeight).toBeCloseTo(84, 0);
  expect(actual.toolbarHeight).toBeCloseTo(50.4, 0);
  expect(actual.rowHeight).toBeCloseTo(26.4, 0);
  expect(actual.font).toContain('Segoe UI Variable');
  expect(actual.down).toBe('rgb(30, 182, 119)');
  expect(actual.up).toBe('rgb(145, 117, 192)');
  expect(actual.brandSize).toBe('14px');
  expect(actual.monitorTab.width).toBeCloseTo(88, 0);
  expect(actual.monitorTab.y).toBeCloseTo(29.5, 0);
});

test('the timeline ends at its controls without a bottom diagnostic strip or reserved gap', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  await expect(page.locator('.statusbar')).toHaveCount(0);
  await expect(page.getByText('Collector online', { exact: true })).toHaveCount(0);
  await expect(page.getByText(/^Last sample /)).toHaveCount(0);
  for (const viewport of [
    { width: 1440, height: 1000 },
    { width: 900, height: 600 },
  ]) {
    await page.setViewportSize(viewport);
    await expect(page.getByLabel('Selected traffic total')).toBeVisible();
    await expect(page.getByLabel('Selection start')).toBeVisible();
    await expect(page.getByLabel('Selection end')).toBeVisible();
    const bounds = await page.evaluate(() => ({
      footer: document.querySelector('.traffic-dock')!.getBoundingClientRect().toJSON(),
      summary: document.querySelector('.network-summary')!.getBoundingClientRect().toJSON(),
      handles: document.querySelector('.selection-track')!.getBoundingClientRect().toJSON(),
      height: innerHeight,
    }));
    expect(bounds.footer.bottom).toBeCloseTo(bounds.height, 0);
    expect(bounds.summary.height).toBeCloseTo(84.8, 0);
    expect(bounds.footer.bottom - bounds.handles.bottom).toBeGreaterThanOrEqual(4);
    expect(bounds.footer.bottom - bounds.handles.bottom).toBeLessThanOrEqual(8);
  }
});

test('all pages omit the bottom diagnostic strip', async ({ page }) => {
  await page.goto('/');
  for (const name of ['Traffic Monitor', 'Connections', 'Usage History', 'Settings']) {
    await page.getByRole('button', { name, exact: true }).click();
    await expect(page.locator('.statusbar')).toHaveCount(0);
    await expect(page.getByText('Collector offline', { exact: true })).toHaveCount(0);
    await expect(page.getByText('No live samples', { exact: true })).toHaveCount(0);
  }
  await expect(page.getByRole('heading', { name: 'Capture diagnostics', exact: true })).toBeVisible();
});

test('About identifies the updated release without a status strip', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'About Lumetally', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText(pkg.version);
});

test.describe('matching Windows reference scale', () => {
  test.use({ viewport: { width: 1536, height: 816 }, deviceScaleFactor: 1.25 });
  test('captures monitoring, filters, graph and popups at 125 percent', async ({ page }) => {
    await withCollector(page);
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'View Atlas Browser details', exact: true })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const measurements = await page.evaluate(() => {
      const bounds = (selector: string) => {
        const element = document.querySelector(selector)!;
        const box = element.getBoundingClientRect();
        return {
          x: box.x,
          y: box.y,
          width: box.width,
          height: box.height,
          background: getComputedStyle(element).backgroundColor,
        };
      };
      return {
        deviceScaleFactor: devicePixelRatio,
        viewport: { width: innerWidth, height: innerHeight },
        header: bounds('.app-header'),
        toolbar: bounds('.toolbar'),
        row: bounds('.usage-row'),
        summary: bounds('.network-summary'),
        overview: bounds('.traffic-chart.timeline'),
        main: bounds('main'),
      };
    });
    expect(measurements.deviceScaleFactor).toBe(1.25);
    expect(measurements.header.height * 1.25).toBeCloseTo(105, 0);
    expect(measurements.toolbar.height * 1.25).toBeCloseTo(63, 0);
    expect(measurements.row.height * 1.25).toBeCloseTo(33, 0);
    await page.screenshot({ path: 'test-results/reference-125/usage.png' });
    await writeFile('test-results/reference-125/measurements.json', JSON.stringify(measurements, null, 2));
    await page.getByRole('button', { name: 'View Atlas Browser details', exact: true }).click();
    await page.screenshot({ path: 'test-results/reference-125/application-popup.png' });
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Filter', exact: true }).click();
    await page.screenshot({ path: 'test-results/reference-125/filter-pane.png' });
    await page.getByRole('button', { name: 'Close filters', exact: true }).click();
    await page.getByRole('button', { name: 'Graph view', exact: true }).click();
    await expect(page.locator('.large .download-area')).toHaveAttribute('d', /M/);
    await page.screenshot({ path: 'test-results/reference-125/graph.png' });
    await page.getByRole('button', { name: 'Graph scale', exact: true }).click();
    await page.screenshot({ path: 'test-results/reference-125/graph-scale-popup.png' });
    await page.getByRole('button', { name: 'Graph scale', exact: true }).click();
    await chooseOption(page, 'Time range', 'custom');
    await page.screenshot({ path: 'test-results/reference-125/calendar-popup.png' });
  });
});
