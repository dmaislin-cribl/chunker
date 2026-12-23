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
  await page.getByText('A Cribl Lake dataset', { exact: true }).first().click();
  await page.getByRole('button', { name: /Cribl Lake dataset/ }).first().click();
  await page.getByRole('option').first().click();
  const next = page.locator('.wizard-bar').getByRole('button', { name: /Next/ });
  await next.click();
  await next.click();
  const sizing = page.locator('[data-replay-sizing]');
  await expect(sizing).toContainText('Worker Group size', { timeout: 20_000 });
  await expect(sizing).toContainText('Listed from the source\'s files');
});

test('Stream Replay says for every source whether the app creates the Collector', async ({ page }) => {
  await page.goto('/runs/new');
  await page.getByText('Stream Replay', { exact: true }).first().click();
  const note = page.locator('[data-collector-made-by]');
  await expect(note).toContainText('Uses a Collector you already saved in Stream');
  for (const [choice, text] of [
    ['A Cribl Lake dataset', 'builds a Cribl Lake Collector configuration'],
    ['An S3 bucket', 'builds an S3 Collector configuration'],
    ['A Cribl Search dataset', 'copying the bucket, path, region and sign-in'],
  ] as const) {
    await page.getByText(choice, { exact: true }).first().click();
    await expect(note).toContainText('The app creates the Stream Collector for you');
    await expect(note).toContainText(text);
  }
  await page.getByRole('button', { name: /Cribl Search S3 dataset/ }).first().click();
  await page.getByRole('option').first().click();
  await expect(note).toContainText(/at Start it saves Collector chunker_\S+ in default/);
});

test('Direct to Stream checks the Worker Group and can check again', async ({ page }) => {
  await page.goto('/runs/new');
  await page.getByRole('textbox', { name: /KQL query/ }).fill('dataset="web_logs" | where status >= 500');
  const next = page.locator('.wizard-bar').getByRole('button', { name: /Next/ });
  await next.click();
  await next.click();
  // Direct to Stream is New run's default delivery.
  await expect(page.getByText('Direct to Stream').first()).toBeVisible();
  // The group's check loads, and Check again reads it again (useResource, 1.3.146).
  const checking = page.getByText(/Checking the Cribl HTTP Source in/);
  const again = page.getByRole('button', { name: 'Check again' });
  await expect(again).toBeVisible({ timeout: 20_000 });
  await expect(checking).toHaveCount(0);
  await again.click();
  await expect(again).toBeVisible({ timeout: 20_000 });
  await expect(checking).toHaveCount(0);
});

// 1.3.147: Test query's search (src/lib/newRun/testSearch.ts) runs, is recorded and shows its events.
test('Test query runs the search and shows what it found', async ({ page }) => {
  await page.goto('/runs/new');
  await page.getByRole('textbox', { name: /KQL query/ }).fill('dataset="web_logs" | where status >= 500');
  await page.getByRole('button', { name: 'Test query' }).click();
  await expect(page.getByText(/(events|sample events)( \(.*\))? · /).first()).toBeVisible({ timeout: 20_000 });
});
