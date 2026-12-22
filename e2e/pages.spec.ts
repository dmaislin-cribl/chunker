// Every page opens and draws without a page error, in light and dark, and never scrolls sideways.
import { expect, test } from './fixtures';

const PAGES = [
  '/welcome', '/runs/new', '/arcade', '/cleanup/stream', '/cleanup/cache', '/stream', '/explore', '/jobs', '/schedules', '/copies',
  '/benchmarks', '/benchmarks/new', '/benchmarks/library', '/templates', '/archive', '/viz', '/settings', '/health', '/logs', '/docs',
  '/runs/preview_flow_run', '/runs/preview_replay_live', '/runs/preview_flow_run/validation', '/runs/compare?ids=preview_flow_run,preview_trial_run',
];

for (const path of PAGES) {
  test(`opens ${path}`, async ({ page }) => {
    await page.goto(path);
    await expect(page.locator('.content').first()).toBeVisible();
    await expect(page.locator('nav').first()).toBeVisible();
    await page.waitForTimeout(500); // let late effects run, so their errors are caught
    const [wide, view] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    expect(wide, 'page width').toBeLessThanOrEqual(view);
  });
}
