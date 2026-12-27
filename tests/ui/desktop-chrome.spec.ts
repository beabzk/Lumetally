import { test, expect } from '@playwright/test';
import { withCollector } from './fixtures';
import { chooseOption } from './helpers';

test('the integrated title bar controls the native window without changing header density', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Minimize window', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Maximize window', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Close to tray', exact: true })).toBeVisible();
  await expect(page.getByLabel('Drag window', { exact: true })).toBeVisible();
  expect(await page.locator('.app-header').evaluate((element) => element.getBoundingClientRect().height)).toBe(84);
  const headerOffset = await page.evaluate(() => {
    const tab = document.querySelector('.main-tabs > button')!.getBoundingClientRect();
    const info = document.querySelector('.header-info')!.getBoundingClientRect();
    return Math.abs(tab.top + tab.height / 2 - (info.top + info.height / 2));
  });
  expect(headerOffset).toBeLessThanOrEqual(1);
  await page.getByRole('button', { name: 'Minimize window', exact: true }).click();
  await page.getByRole('button', { name: 'Maximize window', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Restore window', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Restore window', exact: true }).click();
  await page.getByRole('button', { name: 'Close to tray', exact: true }).click();
  const commands = await page.evaluate(() =>
    (window as unknown as { __desktopRequests: { command: string }[] }).__desktopRequests.map(
      (request) => request.command,
    ),
  );
  expect(
    commands.filter((command) =>
      ['plugin:window|minimize', 'plugin:window|toggle_maximize', 'plugin:window|close'].includes(command),
    ),
  ).toEqual([
    'plugin:window|minimize',
    'plugin:window|toggle_maximize',
    'plugin:window|toggle_maximize',
    'plugin:window|close',
  ]);
});

test('window controls stay reachable at the minimum size and do not turn navigation into dragging', async ({
  page,
}) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await withCollector(page);
  await page.goto('/');
  for (const name of ['Minimize window', 'Maximize window', 'Close to tray']) {
    const control = page.getByRole('button', { name, exact: true });
    await expect(control).toBeVisible();
    expect(
      await control.evaluate((element) => {
        const box = element.getBoundingClientRect();
        return element.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
      }),
    ).toBe(true);
    await expect(control).not.toHaveAttribute('data-tauri-drag-region');
  }
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
  const commands = await page.evaluate(
    () => (window as unknown as { __desktopRequests: { command: string }[] }).__desktopRequests,
  );
  expect(commands.some((request) => request.command === 'plugin:window|start_dragging')).toBe(false);
});

test('monitor controls are scoped to traffic pages and leave no dead actions', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  await expect(page.locator('.toolbar')).toHaveCount(1);
  await page.getByRole('button', { name: 'Connections', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Connections', exact: true })).toBeVisible();
  await expect(page.locator('.toolbar')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Filter', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Pause live view', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Export', exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Time range', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
  await expect(page.locator('.toolbar')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Filter', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Pause live view', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Traffic Monitor', exact: true }).click();
  await expect(page.locator('.toolbar')).toHaveCount(1);
});

test('stopping capture never inserts a message banner into the dashboard', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Stop monitoring', exact: true }).first().click();
  await expect(page.getByRole('button', { name: 'Start monitoring', exact: true }).first()).toBeEnabled();
  await expect(page.locator('.notice')).toHaveCount(0);
  await expect(page.getByText('Monitoring stopped. Recorded history is available.', { exact: true })).toHaveCount(0);
});

test('starting capture stays disabled until the native lifecycle reports a ready collector', async ({ page }) => {
  await withCollector(page);
  await page.addInitScript(() => {
    const root = window as unknown as { __connected: boolean; __captureStatus: string };
    root.__connected = false;
    root.__captureStatus = 'stopped';
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Start monitoring', exact: true }).first().click();
  await expect(page.getByLabel('Start monitoring', { exact: true }).first()).toBeDisabled();
  await expect(page.getByText('Starting…', { exact: true }).first()).toBeVisible();
  await expect(page.locator('.notice')).toHaveCount(0);
  await page.evaluate(() => {
    const root = window as unknown as { __connected: boolean; __captureStatus: string };
    root.__connected = true;
    root.__captureStatus = 'running';
  });
  await expect(page.getByRole('button', { name: 'Stop monitoring', exact: true }).first()).toBeEnabled();
});

test('a canceled CSV save stays silent without losing the current selection', async ({ page }) => {
  await withCollector(page);
  await page.addInitScript(() => {
    (window as unknown as { __exportResult: string | null }).__exportResult = null;
  });
  await page.goto('/');
  await page.getByLabel('Selection start').press('ArrowRight');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Reset time selection', exact: true })).toBeVisible();
  await expect(page.locator('.notice')).toHaveCount(0);
});

test('tray capture changes update a paused display without changing the selected traffic', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Graph view', exact: true }).click();
  await page.getByLabel('Selection start').press('ArrowRight');
  await page.getByRole('button', { name: 'Pause live view', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Resume live view', exact: true })).toBeVisible();
  const graph = await page.locator('.large .download-area').getAttribute('d');
  await page.evaluate(() => {
    const root = window as unknown as { __emit: (event: string, payload: unknown) => void; __captureRevision: number };
    root.__emit('lumetally://capture', {
      connected: false,
      captureStatus: 'stopped',
      captureRevision: root.__captureRevision + 1,
    });
  });
  await expect(page.getByRole('button', { name: 'Start monitoring', exact: true }).first()).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Resume live view', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reset time selection', exact: true })).toBeVisible();
  await expect(page.locator('.large .download-area')).toHaveAttribute('d', graph!);
});

test('the tray Settings action navigates without starting a window drag', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  await page.evaluate(() =>
    (window as unknown as { __emit: (event: string, payload: unknown) => void }).__emit(
      'lumetally://navigate',
      'settings',
    ),
  );
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
});

test('history query recovery clears the native error suppression before another outage', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  await expect(page.getByLabel('Selected traffic total')).not.toHaveText('—');
  await page.evaluate(() => {
    const root = window as unknown as {
      __queryUnavailable: boolean;
      __desktopRequests: { command: string; args: Record<string, unknown> }[];
      __TAURI_INTERNALS__: { invoke: (command: string, args: Record<string, unknown>) => Promise<unknown> };
    };
    root.__desktopRequests = [];
    root.__queryUnavailable = true;
    const original = root.__TAURI_INTERNALS__.invoke;
    root.__TAURI_INTERNALS__.invoke = async (command, args) => {
      if (command === 'get_dashboard' && root.__queryUnavailable) throw new Error('History reader unavailable');
      return original(command, args);
    };
  });
  await chooseOption(page, 'Time range', 'three');
  await expect(page.getByText('Unable to load traffic.', { exact: true }).first()).toBeVisible();
  const notices = () =>
    page.evaluate(() =>
      (
        window as unknown as {
          __desktopRequests: { command: string; args: Record<string, unknown> }[];
        }
      ).__desktopRequests
        .filter((request) => request.command === 'report_desktop_error' && request.args.scope === 'history-query')
        .map((request) => request.args.message),
    );
  await expect.poll(notices).toContain('History query: Error: History reader unavailable');
  expect(await notices()).not.toContain(null);
  await page.evaluate(() => {
    (window as unknown as { __queryUnavailable: boolean }).__queryUnavailable = false;
  });
  await expect(page.getByText('Unable to load traffic.', { exact: true })).toHaveCount(0);
  await expect.poll(notices).toContain(null);
  await page.evaluate(() => {
    (window as unknown as { __queryUnavailable: boolean }).__queryUnavailable = true;
  });
  await expect(page.getByText('Unable to load traffic.', { exact: true }).first()).toBeVisible();
  const messages = await notices();
  expect(messages.slice(messages.lastIndexOf(null) + 1)).toContain('History query: Error: History reader unavailable');
});

test('the dedicated notification page renders a branded popup and dismisses only its notice', async ({ page }) => {
  await withCollector(page, 'notification');
  await page.addInitScript(() => {
    (window as unknown as { __notification: unknown }).__notification = {
      id: 7,
      title: 'Usage report exported.',
      body: 'lumetally-five.csv',
      tone: 'success',
      actionLabel: 'Open folder',
    };
  });
  await page.goto('/notification.html');
  await expect(page.getByRole('status')).toContainText('Usage report exported.');
  await expect(page.getByText('Lumetally', { exact: true })).toBeVisible();
  await expect(page.getByText('lumetally-five.csv', { exact: true })).toBeVisible();
  await expect(page.getByRole('navigation')).toHaveCount(0);
  await page.getByRole('button', { name: 'Open folder', exact: true }).click();
  await page.getByRole('button', { name: 'Dismiss notification', exact: true }).click();
  await expect(page.getByRole('status')).toHaveCount(0);
  const actions = await page.evaluate(() =>
    (
      window as unknown as { __desktopRequests: { command: string; args: Record<string, unknown> }[] }
    ).__desktopRequests.filter((request) => ['notification_action', 'dismiss_notification'].includes(request.command)),
  );
  expect(actions).toEqual([
    { command: 'notification_action', args: { id: 7 } },
    { command: 'dismiss_notification', args: { id: 7 } },
  ]);
});

test('notification updates do not allow an old ready response to replace a newer event', async ({ page }) => {
  await withCollector(page, 'notification');
  await page.addInitScript(() => {
    const root = window as unknown as {
      __notification: unknown;
      __releaseNotice?: () => void;
      __TAURI_INTERNALS__: { invoke: (command: string, args: Record<string, unknown>) => Promise<unknown> };
    };
    root.__notification = { id: 1, title: 'Older notice', body: 'Old', tone: 'info', actionLabel: null };
    const original = root.__TAURI_INTERNALS__.invoke;
    root.__TAURI_INTERNALS__.invoke = async (command, args) => {
      const result = await original(command, args);
      if (command === 'notification_ready')
        return new Promise((resolve) => {
          root.__releaseNotice = () => resolve(result);
        });
      return result;
    };
  });
  await page.goto('/notification.html');
  await expect
    .poll(() => page.evaluate(() => typeof (window as unknown as { __releaseNotice?: () => void }).__releaseNotice))
    .toBe('function');
  await page.evaluate(() =>
    (window as unknown as { __emit: (event: string, payload: unknown) => void }).__emit('lumetally://notification', {
      id: 2,
      title: 'Monitoring started.',
      body: 'Real capture is ready.',
      tone: 'success',
      actionLabel: null,
    }),
  );
  await expect(page.getByRole('status')).toContainText('Monitoring started.');
  await page.evaluate(() => (window as unknown as { __releaseNotice: () => void }).__releaseNotice());
  await expect(page.getByRole('status')).toContainText('Monitoring started.');
  await expect(page.getByText('Older notice', { exact: true })).toHaveCount(0);
});

test('notification errors are announced outside the main application and can be dismissed with Escape', async ({
  page,
}) => {
  await withCollector(page, 'notification');
  await page.goto('/notification.html');
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as unknown as { __desktopRequests: { command: string }[] }).__desktopRequests.some(
          (request) => request.command === 'notification_ready',
        ),
      ),
    )
    .toBe(true);
  await page.evaluate(() =>
    (window as unknown as { __emit: (event: string, payload: unknown) => void }).__emit('lumetally://notification', {
      id: 9,
      title: 'Unable to export usage.',
      body: 'The destination is read-only.',
      tone: 'error',
      actionLabel: null,
    }),
  );
  await expect(page.getByRole('alert')).toContainText('The destination is read-only.');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('alert')).toHaveCount(0);
});
