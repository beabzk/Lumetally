import { expect, type Page } from '@playwright/test';

export interface MenuRequest {
  token: string;
  items: { id?: string; label?: string; type?: string; enabled?: boolean; checked?: boolean; name?: string }[];
  x: number;
  y: number;
}

export async function chooseNextMenu(page: Page, choice: string) {
  await page.evaluate((value) => {
    (window as unknown as { __menuChoice: string | null }).__menuChoice = value;
  }, choice);
}

export async function lastMenuRequest(page: Page) {
  return page.evaluate(() => (window as unknown as { __menuRequests: MenuRequest[] }).__menuRequests.at(-1) ?? null);
}

export async function menuRequests(page: Page) {
  return page.evaluate(() => (window as unknown as { __menuRequests: MenuRequest[] }).__menuRequests);
}

export async function chooseOption(page: Page, label: string, value: string) {
  await page.getByLabel(label, { exact: true }).click();
  await page.locator(`.dropdown-menu [data-value="${value}"]`).click();
}

export async function expectValue(page: Page, label: string, value: string) {
  await expect(page.getByLabel(label, { exact: true })).toHaveAttribute('data-value', value);
}

export async function stubClipboard(page: Page) {
  await page.addInitScript(() => {
    const root = window as unknown as { __clipboard: string[] };
    root.__clipboard = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          root.__clipboard.push(text);
        },
      },
    });
  });
}

export async function clipboardText(page: Page) {
  return page.evaluate(() => (window as unknown as { __clipboard: string[] }).__clipboard);
}
