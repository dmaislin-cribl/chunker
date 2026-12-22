// 1.3.142: the Arcade's kit games take their own shape at the largest size the window allows, list their
// controls, and pop out into a window of their own.
import { expect, test } from './fixtures';

const GAMES: Array<[string, RegExp]> = [['chunkman', /Chunkman/], ['chunkeroids', /Chunkeroids/], ['chunkaga', /Chunkaga/], ['bricks', /Chunk Breaker/], ['chunkalicious', /Chunkalicious/]];

test('each game fills the window in its own shape and lists its controls', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/arcade');
  for (const [id, name] of GAMES) {
    await page.getByRole('radio', { name }).check({ force: true });
    const root = page.locator(`[data-arcade-kit="${id}"] .cg-root`);
    await expect(root).toBeVisible();
    await root.evaluate((el) => el.scrollIntoView({ block: 'start' }));
    const box = (await root.boundingBox())!;
    expect(box.height, id).toBeLessThanOrEqual(900);
    expect(box.height, id).toBeGreaterThan(600);
    expect(box.width, id).toBeGreaterThan(850);
    const controls = page.locator('[data-arcade-controls]');
    await expect(controls.locator('[data-arcade-control]').first()).toBeVisible();
    if (id === 'chunkeroids') await expect(controls).toContainText('Fire');
    await expect(controls).toContainText(/Space|Enter/);
  }
});

test('a game pops out into its own window and comes back', async ({ page }, info) => {
  test.skip(info.project.name !== 'dark', 'one theme is enough for the window');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/arcade');
  await page.getByRole('radio', { name: /Chunkeroids/ }).check({ force: true });
  const [win] = await Promise.all([page.waitForEvent('popup'), page.locator('[data-cg-pop="out"]').click()]);
  await expect(win.locator('.cg-root')).toBeVisible();
  await expect(win.locator('[data-arcade-controls]')).toContainText('Fire');
  await expect(page.getByText('Chunkeroids is in its own window')).toBeVisible();
  await win.locator('[data-cg-pop="back"]').click();
  await expect(page.locator('[data-arcade-kit="chunkeroids"] .cg-root')).toBeVisible();
});
