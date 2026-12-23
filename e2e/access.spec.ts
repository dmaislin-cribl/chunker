// 1.3.148: the access check a wizard runs when it opens (src/components/AccessCheck.tsx).
import { expect, test } from './fixtures';

test('New run is quiet when every area answers', async ({ page }) => {
  await page.goto('/runs/new');
  await expect(page.getByRole('heading', { name: /^Step 1 of 3/ })).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page.locator('[data-access-check]')).toHaveCount(0);
});

test('a refused grant is named with what it stops, on New run and New benchmark', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('chunker-preview-refuse', '^/(notification-targets|products/stream/groups)$'));
  await page.goto('/runs/new');
  const card = page.locator('[data-access-check]');
  await expect(card).toBeVisible();
  await expect(card.locator('[data-access-problem="targets"]')).toContainText('Notification targets: refused (HTTP 403)');
  await expect(card.locator('[data-access-problem="stream"]')).toContainText("Sends to Stream and Stream Replay won't work.");
  await expect(card.locator('[data-access-problem="datasets"]')).toHaveCount(0);
  await card.getByRole('button', { name: 'Check again' }).click();
  await expect(card.locator('[data-access-problem]')).toHaveCount(2);
  // A benchmark doesn't use Stream or notification targets: nothing to say there.
  await page.goto('/benchmarks/new');
  await expect(page.getByRole('heading', { name: /^Step 1 of 4/ })).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page.locator('[data-access-check]')).toHaveCount(0);
});

test('a refused Lakehouse read shows on New benchmark', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('chunker-preview-refuse', '^/m/default_search/search/local_search/engines$'));
  await page.goto('/benchmarks/new');
  await expect(page.locator('[data-access-problem="lakehouse"]')).toContainText("Copies into Lakehouse datasets won't work.");
});
