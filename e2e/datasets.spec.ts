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

// 1.3.141: select Lakehouse datasets and a view on Datasets, then rank their fields to accelerate.
test('Datasets: fields to accelerate, best first, for a Lakehouse dataset and a view over it', async ({ page }) => {
  await page.goto('/explore');
  const grid = page.getByRole('grid').first();
  for (const id of ['cloudtrail_lh', 'cloudtrail_lh_denied', 'dns_logs']) {
    await grid.getByRole('row', { name: new RegExp(`${id}\\b`) }).first().getByRole('checkbox').click({ force: true });
  }
  await page.locator('[data-accelerate-bulk]').click();
  await expect(page).toHaveURL(/\/explore\/accelerate\?ids=cloudtrail_lh%2Ccloudtrail_lh_denied$/);
  const lh = page.locator('[data-accelerate-scan="cloudtrail_lh"]');
  await expect(lh.locator('[data-accelerate-recommended]')).toContainText('sourceIPAddress', { timeout: 20_000 });
  await expect(lh).toContainText('Accelerated today but earning little: eventVersion');
  const rows = lh.getByRole('grid').getByRole('row');
  await expect(rows.nth(1)).toContainText('Best');
  await expect(lh.getByRole('row', { name: /^— _time/ })).toContainText('Cribl refuses it');
  const view = page.locator('[data-accelerate-scan="cloudtrail_lh_denied"]');
  await expect(view).toContainText('Accelerate on cloudtrail_lh', { timeout: 20_000 });
  await lh.getByRole('button', { name: 'Measure exactly…' }).click();
  await page.getByRole('button', { name: 'Measure', exact: true }).click();
  await expect(lh).toContainText('top fields measured exactly', { timeout: 20_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440);
});

test('a Lakehouse dataset page opens Fields to accelerate', async ({ page }) => {
  await page.goto('/explore/cloudtrail_lh');
  await page.getByRole('button', { name: 'Fields to accelerate' }).click();
  await expect(page).toHaveURL(/\/explore\/accelerate\?ids=cloudtrail_lh$/);
  await expect(page.locator('[data-accelerate-scan="cloudtrail_lh"]')).toBeVisible();
});

// 1.3.141: Accelerate these… lists the change, and changes the dataset only on the press.
test('Accelerate these: one confirmation, then the dataset changes and the ranking follows', async ({ page }) => {
  await page.goto('/explore/accelerate?ids=cloudtrail_lh');
  const lh = page.locator('[data-accelerate-scan="cloudtrail_lh"]');
  await expect(lh.locator('[data-accelerate-recommended]')).toContainText('sourceIPAddress', { timeout: 20_000 });
  await lh.locator('[data-accelerate-open]').click();
  const dialog = page.locator('[data-accelerate-apply]');
  await expect(dialog.locator('[data-accelerate-add]')).toContainText('sourceIPAddress');
  await expect(dialog.locator('[data-accelerate-plan]')).toContainText('Accelerate on cloudtrail_lh: ');
  await dialog.locator('[data-accelerate-remove]').getByText('eventVersion').click();
  await expect(dialog.locator('[data-accelerate-plan]')).toContainText('Stop accelerating on cloudtrail_lh: eventVersion.');
  await page.getByRole('button', { name: 'Change cloudtrail_lh' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(lh.locator('[data-accelerate-recommended]')).toContainText('sourceIPAddress (already)');
  await expect(lh).not.toContainText('earning little: eventVersion');
});
