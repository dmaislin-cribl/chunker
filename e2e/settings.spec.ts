// Settings: the setup file import review and the alert flood guard.
import { expect, test } from './fixtures';

test('a setup file is reviewed before anything is saved', async ({ page }) => {
  await page.goto('/settings#setup-file');
  const panel = page.locator('#setup-file');
  await panel.getByRole('button', { name: 'Import' }).click();
  await page.getByRole('textbox', { name: 'Setup JSON' }).fill(JSON.stringify({ kind: 'chunker-setup', v: 1, templates: [], schedules: [], library: [], settings: { maxConcurrency: 4 } }));
  await page.getByRole('button', { name: 'Review', exact: true }).click();
  await expect(page.getByText(/Also replace this workspace's Settings/)).toBeVisible();
  // Nothing ticked and nothing else in the file: Import stays off.
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Import', exact: true })).toBeDisabled();
});

test('the alert flood guard has its own setting', async ({ page }) => {
  await page.goto('/settings#alert-flood');
  await expect(page.locator('#alert-flood')).toBeVisible();
  await expect(page.locator('#alert-flood').getByRole('textbox').or(page.locator('#alert-flood').getByRole('spinbutton')).first()).toBeVisible();
});
