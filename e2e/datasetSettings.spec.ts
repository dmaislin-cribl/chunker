// 1.3.153 Dataset settings: edit → review → save, Put back, Duplicate as v1 (the copy is in the Benchmarks
// picker), and the JSON editor for a type with no form. Preview mode: the made-up Cribl only.
import { expect, test } from './fixtures';
import { axeFindings } from './axe';

test('Settings: edit, review the change, save, then put it back', async ({ page }) => {
  await page.goto('/explore/cloudtrail_v1_archive/settings');
  const form = page.locator('[data-config-form]');
  await expect(form.locator('[data-config-section="location"]')).toBeVisible();
  await expect(page.locator('[data-dataset-settings]')).toContainText('Search v1');
  const description = form.getByLabel('Description');
  await expect(description).toHaveValue('CloudTrail on Search v1 (made up)');
  await description.fill('CloudTrail on v1, edited');
  await page.locator('[data-config-actions]').getByRole('button', { name: 'Review changes' }).click();
  const review = page.locator('[data-config-review]');
  await expect(review.locator('[data-config-changes]')).toContainText('Description: CloudTrail on Search v1 (made up) → CloudTrail on v1, edited');
  await page.getByRole('button', { name: 'Save cloudtrail_v1_archive' }).click();
  await expect(review).toBeHidden();
  await expect(description).toHaveValue('CloudTrail on v1, edited');
  const kept = page.locator('[data-config-history] [data-config-kept]');
  await expect(kept).toHaveCount(1);
  await expect(kept.first()).toContainText('Description');

  await kept.first().getByRole('button', { name: /^Put back/ }).click();
  await expect(page.locator('[data-config-changes]')).toContainText('Description: CloudTrail on v1, edited → CloudTrail on Search v1 (made up)');
  await page.getByRole('button', { name: 'Put back', exact: true }).click();
  await expect(page.locator('[data-config-review]')).toBeHidden();
  await expect(description).toHaveValue('CloudTrail on Search v1 (made up)');
  await expect(page.locator('[data-config-history] [data-config-kept]')).toHaveCount(2);
});

test('Settings: a v1 CloudTrail dataset is offered the large-record ruleset', async ({ page }) => {
  await page.goto('/explore/cloudtrail_v1_archive/settings');
  const advice = page.locator('[data-ruleset-advice]');
  await expect(advice).toContainText('512,000');
  await advice.getByRole('button', { name: 'Use the large-record copy' }).click();
  await expect(page.locator('[data-rulesets]')).toContainText('chunker_search_aws_large');
  await page.locator('[data-config-actions]').getByRole('button', { name: 'Review changes' }).click();
  await expect(page.locator('[data-config-writes]')).toContainText('Creates Event Breaker ruleset chunker_search_aws_large');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('[data-config-review]')).toBeHidden();
});

test('Duplicate as v1 from a v2 dataset, and the copy is in the Benchmarks picker', async ({ page }) => {
  await page.goto('/explore/cloudtrail_v2/settings');
  await expect(page.locator('[data-dataset-settings]')).toContainText('Search v2');
  await page.getByRole('button', { name: 'Duplicate as v1 to test it' }).click();
  const dup = page.locator('[data-duplicate-dataset]');
  await expect(dup.getByLabel('New dataset ID')).toHaveValue('cloudtrail_v2_v1');
  await expect(dup.locator('[data-rulesets]')).toContainText('chunker_search_aws_large');
  await expect(dup.locator('[data-config-section="location"]')).toContainText('More paths');
  await page.waitForTimeout(800); // the modal's fade-in
  expect(await axeFindings(page, '[role=dialog]'), 'axe in Duplicate').toEqual([]);
  await page.getByRole('button', { name: 'Review the copy' }).click();
  const review = page.locator('[data-config-review]');
  await expect(review.locator('[data-config-intro]')).toContainText('No data is copied');
  await expect(review.locator('[data-config-writes]')).toContainText('chunker_search_aws_large');
  await page.waitForTimeout(800);
  expect(await axeFindings(page, '[role=dialog]'), 'axe in the review').toEqual([]);
  await page.getByRole('button', { name: 'Create cloudtrail_v2_v1' }).click();
  await expect(page).toHaveURL(/\/explore\/cloudtrail_v2_v1\/settings$/);
  await expect(page.locator('[data-dataset-settings]')).toContainText('Search v1');

  await page.goto('/benchmarks/new');
  await page.getByLabel('Datasets to compare').first().click();
  await expect(page.getByRole('option', { name: /cloudtrail_v2_v1/ })).toBeVisible();
});

test('Datasets: each row opens Settings and Duplicate as…', async ({ page }) => {
  await page.goto('/explore');
  // Pressed as soon as the row shows, while the in-use and Lake lists still arrive (a row menu closed then in 1.3.153).
  await page.getByRole('button', { name: 'Settings for vpc_flows' }).click();
  await expect(page).toHaveURL(/\/explore\/vpc_flows\/settings$/);
  await expect(page.locator('[data-config-form]')).toBeVisible();
  await page.goto('/explore');
  await page.getByRole('button', { name: 'Duplicate as… vpc_flows' }).click();
  await expect(page.getByRole('dialog')).toContainText('Duplicate vpc_flows');
  await page.waitForTimeout(2500);
  await expect(page.getByRole('dialog')).toContainText('Duplicate vpc_flows');
});

test('Settings: a type with no form is edited as JSON', async ({ page }) => {
  await page.goto('/explore/chunker_splunk_oneshot/settings');
  const json = page.locator('[data-config-json]');
  await expect(json).toContainText('has no form here');
  const box = json.getByLabel('Settings (JSON)');
  const text = await box.inputValue();
  const cfg = JSON.parse(text) as Record<string, unknown>;
  await box.fill(JSON.stringify({ ...cfg, description: 'Edited as JSON' }, null, 2));
  await page.locator('[data-config-actions]').getByRole('button', { name: 'Review changes' }).click();
  await expect(page.locator('[data-config-changes]')).toContainText('→ Edited as JSON');
  await page.getByRole('button', { name: 'Save chunker_splunk_oneshot' }).click();
  await expect(page.locator('[data-config-review]')).toBeHidden();
  await box.fill('{ not json');
  await expect(json).toContainText('Not valid JSON');
  await expect(page.locator('[data-config-actions]').getByRole('button', { name: 'Review changes' })).toBeDisabled();
});

test('Settings, Expert: switch a dataset to v1 in place, with the warning and the review', async ({ page }) => {
  await page.goto('/explore/cloudtrail_v2/settings');
  await page.getByRole('radiogroup', { name: 'Dataset settings: Easy or Expert' }).getByRole('radio', { name: 'Expert' }).click();
  await page.locator('[data-config-version]').getByRole('button', { name: 'Search v2 Search version' }).click();
  await page.getByRole('option', { name: 'Search v1' }).click();
  await expect(page.locator('[data-dataset-settings]')).toContainText('Switched to Search v1 here, not saved yet');
  await expect(page.locator('[data-rulesets]')).toContainText('chunker_search_aws_large');
  await page.locator('[data-config-actions]').getByRole('button', { name: 'Review changes' }).click();
  await expect(page.locator('[data-config-changes]')).toContainText('Search version: v2 → v1');
  await page.getByRole('button', { name: 'Save cloudtrail_v2' }).click();
  await expect(page.locator('[data-config-review]')).toBeHidden();
  await expect(page.locator('[data-config-history] [data-config-kept]').first()).toContainText('Version switch');
});
