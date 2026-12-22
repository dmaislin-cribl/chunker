// Runs list, compare and the run controls' confirmations.
import { expect, openRuns, test } from './fixtures';

test('Runs shows who started each run', async ({ page }) => {
  await openRuns(page);
  await expect(page.getByRole('columnheader', { name: 'Started by' })).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'Firewall week to Lake' }).getByText('alice')).toBeVisible();
});

test('Compare puts two runs side by side', async ({ page }) => {
  await page.goto('/runs/compare?ids=preview_flow_run,preview_trial_run');
  await expect(page.getByText(/was fastest|took the same time/)).toBeVisible();
  await expect(page.getByRole('grid', { name: 'Runs compared' })).toBeVisible();
  await page.getByRole('checkbox', { name: 'Only settings that differ' }).check();
  await expect(page.getByRole('row').filter({ hasText: 'Delivery' })).toBeVisible();
});

test("Stop on a colleague's run says whose it is, and Cancel changes nothing", async ({ page }) => {
  await page.goto('/runs/preview_replay_live');
  await page.getByRole('button', { name: 'Stop run' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText("Someone else's run")).toBeVisible();
  await expect(dialog.getByText(/alice started this run, not you/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Stop requested.')).toHaveCount(0);
});

test('a finished run lists its Stream cleanup tasks and approves them only when asked', async ({ page }) => {
  await page.goto('/runs/preview_cleanup_ask');
  const card = page.locator('[data-cleanup-approval]');
  await expect(card).toContainText('need your approval');
  await expect(card).toContainText('Put default\'s size back');
  await card.getByRole('button', { name: 'Approve all (2)' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
  await expect(card).not.toContainText('need your approval', { timeout: 90_000 });
});
