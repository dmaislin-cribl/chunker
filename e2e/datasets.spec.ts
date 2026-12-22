// 1.3.136: every dataset picker is DatasetPicker; read pickers list Dataset views with the datasets.
import { expect, test } from './fixtures';

test('New benchmark lists Dataset views and takes one as the baseline', async ({ page }) => {
  await page.goto('/benchmarks/new');
  await page.getByLabel('Datasets to compare').first().click();
  await expect(page.getByRole('option', { name: /cloudtrail_expanded/ })).toContainText('Dataset view');
  await page.getByRole('option', { name: /cloudtrail_expanded/ }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-bench-picks]')).toContainText('Dataset view');
  await expect(page.locator('[data-bench-picks]')).toContainText('Baseline');
});

test("New run's Datasets picker lists Dataset views", async ({ page }) => {
  await page.goto('/runs/new');
  await page.getByLabel('Datasets').first().click();
  await expect(page.getByRole('option', { name: /cloudtrail_expanded/ })).toContainText('Dataset view');
});
