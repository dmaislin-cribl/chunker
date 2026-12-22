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

// 1.3.137: select datasets on Datasets, Summarize, and the summary lists them with the listing's figures.
test('Datasets: select several and summarize them', async ({ page }) => {
  await page.goto('/explore');
  const grid = page.getByRole('grid').first();
  for (const id of ['cloudtrail_archive', 'dns_logs', 'app_events']) {
    await grid.getByRole('row', { name: new RegExp(id) }).getByRole('checkbox').click({ force: true });
  }
  await page.getByRole('button', { name: 'Summarize', exact: true }).click();
  await expect(page).toHaveURL(/\/explore\/summary\?ids=/);
  const table = page.locator('[data-dataset-summary]');
  await expect(table).toContainText('Files listed in');
  for (const id of ['cloudtrail_archive', 'dns_logs', 'app_events']) await expect(table.getByRole('link', { name: id })).toBeVisible();
  await expect(table).toContainText('Lakehouse stats');
  await expect(table).toContainText('Lake paths');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440);
});
