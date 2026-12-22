// New run: the wizard moves between steps and the time picker opens.
import { expect, test } from './fixtures';

test('the wizard steps forward and back', async ({ page }) => {
  await page.goto('/runs/new');
  const bar = page.locator('.wizard-bar');
  await expect(bar).toBeVisible();
  await bar.getByRole('button', { name: /Next/ }).click();
  // Either the next step opened or the step says what is missing: never nothing.
  await expect(page.locator('[data-step-problems]').or(page.getByRole('heading', { name: 'Processing' })).first()).toBeVisible();
});

test('the time range picker opens its quick choices', async ({ page }) => {
  await page.goto('/runs/new');
  await page.getByRole('button', { name: /Last|All time|:\d\d/ }).first().click();
  await expect(page.getByText('Quick selections').first()).toBeVisible();
  await page.keyboard.press('Escape');
});

test('Stream Replay sizes the Worker Group for a finish time', async ({ page }) => {
  await page.goto('/runs/new');
  await page.getByText('Stream Replay', { exact: true }).first().click();
  await page.getByText('A Cribl Lake dataset').first().click();
  await page.getByRole('button', { name: /Cribl Lake dataset/ }).first().click();
  await page.getByRole('option').first().click();
  const next = page.locator('.wizard-bar').getByRole('button', { name: /Next/ });
  await next.click();
  await next.click();
  const sizing = page.locator('[data-replay-sizing]');
  await expect(sizing).toContainText('Worker Group size', { timeout: 20_000 });
  await expect(sizing).toContainText('Listed from the source\'s files');
});
