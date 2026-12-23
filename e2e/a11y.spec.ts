// 1.3.147: every page, in both themes, passes axe's WCAG 2.1 A and AA rules. The only exceptions are the
// colour pairs in e2e/axe.ts (CAPRA_PAIRS), which come from Capra's own tokens (its primary Button, bold Pills, links on tinted
// rows, placeholders); they are Capra's to fix, so they are listed here with the reason instead of patched
// with hand-picked colours. A pair matches on its colours alone (both are Capra token values). Anything else
// fails, including a new contrast pair.
import { axeFindings } from './axe';
import { expect, test } from './fixtures';

const PAGES = [
  '/welcome', '/', '/runs/new', '/runs/preview_flow_run', '/runs/preview_replay_live',
  '/runs/compare?ids=preview_flow_run,preview_trial_run', '/arcade', '/cleanup/stream', '/cleanup/cache', '/stream',
  '/explore', '/explore/cloudtrail_v2/settings', '/explore/cloudtrail_v1_archive/settings', '/explore/chunker_splunk_oneshot/settings', '/jobs', '/schedules', '/copies', '/benchmarks', '/benchmarks/new', '/benchmarks/library',
  '/benchmarks/sample', '/templates', '/archive', '/viz', '/settings', '/health', '/logs', '/docs', '/no-such-page',
];

for (const path of PAGES) {
  test(`accessibility: ${path}`, async ({ page }) => {
    await page.goto(path);
    await expect(page.locator('.content').first()).toBeVisible();
    // Let the preview's loads and the first animation frame settle.
    await page.waitForTimeout(800);
    expect(await axeFindings(page), `axe violations on ${path}`).toEqual([]);
  });
}
