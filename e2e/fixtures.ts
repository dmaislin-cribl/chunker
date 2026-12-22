// Every UI test runs the app in preview mode, in the project's theme, and fails on any page error.
import { test as base, expect, type Page } from '@playwright/test';

export const test = base.extend<{ errors: string[] }>({
  errors: [async ({ page }, use, info) => {
    const dark = info.project.name === 'dark';
    await page.addInitScript((d) => {
      localStorage.setItem('chunker-preview', '1');
      if (d) document.addEventListener('DOMContentLoaded', () => document.body.classList.add('dark'));
    }, dark);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await use(errors);
    expect(errors, 'page errors').toEqual([]);
  }, { auto: true }],
});
export { expect };

/** The Runs list: `/` opens Welcome on a first visit, so go there through the menu. */
export async function openRuns(page: Page) {
  await page.goto('/welcome');
  await page.locator('nav a[href="/"]').first().click();
  await expect(page.getByRole('grid').first()).toBeVisible();
}
