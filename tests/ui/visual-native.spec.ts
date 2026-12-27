import { test, expect } from '@playwright/test';
import { withCollector } from './fixtures';
import { chooseOption } from './helpers';

test('forced colors mode uses system colors for surfaces and selections', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await withCollector(page);
  await page.goto('/');
  const colors = await page.evaluate(() => {
    const system = (color: string) => {
      const probe = document.createElement('div');
      probe.style.forcedColorAdjust = 'none';
      probe.style.color = color;
      document.body.appendChild(probe);
      const value = getComputedStyle(probe).color;
      probe.remove();
      return value;
    };
    return {
      body: getComputedStyle(document.body).backgroundColor,
      activeTab: getComputedStyle(document.querySelector('.main-tabs > button.active')!).backgroundColor,
      activeTabText: getComputedStyle(document.querySelector('.main-tabs > button.active')!).color,
      download: getComputedStyle(document.querySelector('.download-fill')!).backgroundColor,
      upload: getComputedStyle(document.querySelector('.upload-fill')!).backgroundColor,
      timeline: getComputedStyle(document.querySelector('.timeline .plot-area > svg')!).backgroundColor,
      captureIcon: getComputedStyle(document.querySelector('.capture-control > svg')!).color,
      canvas: system('Canvas'),
      canvasText: system('CanvasText'),
      highlight: system('Highlight'),
      highlightText: system('HighlightText'),
      grayText: system('GrayText'),
    };
  });
  expect(colors.body).toBe(colors.canvas);
  expect(colors.activeTab).toBe(colors.highlight);
  expect(colors.activeTabText).toBe(colors.highlightText);
  expect(colors.download).toBe(colors.highlight);
  expect(colors.upload).toBe(colors.grayText);
  expect(colors.timeline).toBe(colors.canvas);
  expect(colors.captureIcon).toBe(colors.canvasText);
});

test('themed tooltips replace native title tooltips on hover and restore them', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  const pause = page.getByRole('button', { name: 'Pause live view', exact: true });
  await expect(pause).toHaveAttribute('title', 'Pause display');
  await pause.hover();
  const tooltip = page.locator('.app-tooltip');
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toHaveText('Pause display');
  await expect(pause).not.toHaveAttribute('title');
  const bounds = await page.evaluate(() => ({
    tooltip: document.querySelector('.app-tooltip')!.getBoundingClientRect().toJSON(),
    trigger: document.querySelector('.icon-button.round')!.getBoundingClientRect().toJSON(),
  }));
  expect(bounds.tooltip.top).toBeGreaterThanOrEqual(bounds.trigger.bottom);
  expect(bounds.tooltip.right).toBeLessThanOrEqual(1440);
  await page.mouse.move(720, 500);
  await expect(tooltip).toBeHidden();
  await expect(pause).toHaveAttribute('title', 'Pause display');
});

test('interface scale persists and applies through the native zoom command', async ({ page }) => {
  await withCollector(page);
  await page.goto('/');
  await expect(page.locator('html')).not.toHaveClass(/mica/);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const scale = page.getByLabel('Interface scale', { exact: true });
  await expect(scale).toHaveAttribute('data-value', 'auto');
  await expect(scale).toHaveText('Match Windows (100%)');
  await chooseOption(page, 'Interface scale', '1.15');
  await expect(scale).toHaveAttribute('data-value', '1.15');
  await expect
    .poll(() =>
      page.evaluate(() =>
        (
          window as unknown as { __desktopRequests: { command: string; args: Record<string, unknown> }[] }
        ).__desktopRequests
          .filter((request) => request.command === 'set_ui_scale')
          .map((request) => request.args.scale),
      ),
    )
    .toEqual([1, 1.15]);
  await page.reload();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByLabel('Interface scale', { exact: true })).toHaveAttribute('data-value', '1.15');
});

test('automatic interface scale follows the Windows text-size factor', async ({ page }) => {
  await withCollector(page);
  await page.addInitScript(() => {
    (window as unknown as { __systemTextScale: number }).__systemTextScale = 1.25;
  });
  await page.goto('/');
  const scaleRequests = () =>
    page.evaluate(() =>
      (
        window as unknown as { __desktopRequests: { command: string; args: Record<string, unknown> }[] }
      ).__desktopRequests
        .filter((request) => request.command === 'set_ui_scale')
        .map((request) => request.args.scale),
    );
  await expect.poll(scaleRequests).toEqual([1.25]);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const scale = page.getByLabel('Interface scale', { exact: true });
  await expect(scale).toHaveAttribute('data-value', 'auto');
  await expect(scale).toHaveText('Match Windows (125%)');
  await chooseOption(page, 'Interface scale', '1.15');
  await expect.poll(scaleRequests).toEqual([1.25, 1.15]);
  await chooseOption(page, 'Interface scale', 'auto');
  await expect.poll(scaleRequests).toEqual([1.25, 1.15, 1.25]);
});
