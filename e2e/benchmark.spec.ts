// 1.3.137: New benchmark's Searches step lists every search with its KQL, never mv-expands by default,
// gives record searches a shorter window by themselves, and lets you reorder, remove and add searches.
import { expect, test } from './fixtures';

test('Searches step: KQL shown, no mv-expand, record searches on a short window, manage the list', async ({ page }) => {
  await page.goto('/benchmarks/new');
  await page.getByLabel('Datasets to compare').first().click();
  for (const id of ['cloudtrail_archive', 'cloudtrail_lh']) await page.getByRole('option', { name: new RegExp(id) }).first().click();
  await page.keyboard.press('Escape');
  await page.getByText('24h', { exact: true }).first().click();
  await page.getByRole('button', { name: 'Check the datasets' }).click();
  await expect(page.locator('[data-bench-look]')).toContainText('Records', { timeout: 15_000 });
  await page.getByRole('button', { name: /^Next/ }).first().click();

  await expect(page.getByRole('radio', { name: /as arrays, no mv-expand/ })).toBeChecked();
  const searches = page.locator('[data-bench-searches]');
  await expect(searches.locator('[data-bench-queries]').first()).toBeVisible();
  expect(await searches.locator('pre').allInnerTexts()).not.toContainEqual(expect.stringContaining('mv-expand'));
  const records = page.locator('[data-bench-picked="records"]');
  await expect(records).toContainText('array_length');
  await expect(records.getByLabel('Reads')).toContainText('Last hour');
  await expect(page.locator('[data-bench-picked="count"]').getByLabel('Reads')).toContainText('The whole window');

  // Reorder, remove, add back.
  const order = async () => page.locator('[data-bench-picked]').evaluateAll((els) => els.map((e) => e.getAttribute('data-bench-picked')));
  const before = await order();
  await page.getByRole('button', { name: `Move Count the events up` }).click();
  expect((await order()).indexOf('count')).toBe(before.indexOf('count') - 1);
  await page.getByRole('button', { name: 'Remove Count the events' }).click();
  await expect(page.locator('[data-bench-picked="count"]')).toHaveCount(0);
  await page.locator('[data-bench-add]').locator('.bench-add-row', { hasText: 'Count the events' }).getByRole('button', { name: 'Add' }).click();
  expect((await order()).at(-1)).toBe('count');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440);
});
