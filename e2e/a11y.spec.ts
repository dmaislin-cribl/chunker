// 1.3.147: every page, in both themes, passes axe's WCAG 2.1 A and AA rules. The only exceptions are the
// colour pairs below, which come from Capra's own tokens (its primary Button, bold Pills, links on tinted
// rows, placeholders); they are Capra's to fix, so they are listed here with the reason instead of patched
// with hand-picked colours. A pair matches on its colours alone (both are Capra token values). Anything else
// fails, including a new contrast pair.
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './fixtures';

const PAGES = [
  '/welcome', '/', '/runs/new', '/runs/preview_flow_run', '/runs/preview_replay_live',
  '/runs/compare?ids=preview_flow_run,preview_trial_run', '/arcade', '/cleanup/stream', '/cleanup/cache', '/stream',
  '/explore', '/jobs', '/schedules', '/copies', '/benchmarks', '/benchmarks/new', '/benchmarks/library',
  '/benchmarks/sample', '/templates', '/archive', '/viz', '/settings', '/health', '/logs', '/docs', '/no-such-page',
];

/** Capra-owned colour pairs (foreground on background, as axe reports them) and why each is allowed. */
const CAPRA_PAIRS: Record<string, string> = {
  '#ffffff on #0190ff': 'Capra primary Button and bold info Pill: white on the brand blue (3.26:1)',
  '#ffffff on #30a46c': 'Capra bold success Pill: white on green (3.15:1)',
  '#0072de on #e6f4fe': 'Capra Link / selected row text on the info tint (4.19:1)',
  '#0072de on #f0f0f3': 'Capra link colour on the page or a hovered Table row; Help links are underlined too (4.13:1)',
  '#0072de on #f4faff': 'Capra Link on the selected Table row (4.47:1)',
  '#0072de on #f9f9fb': 'Capra TabNav selected label on its subtle background (4.47:1)',
  '#ad6200 on #fefbe9': 'Capra muted warning Pill (4.46:1)',
  '#80838d on #ffffff': 'Capra SelectField placeholder, light (3.78:1)',
  '#777b84 on #18191b': 'Capra SelectField placeholder, dark (4.14:1)',
  '#73767a on #18191b': 'Capra foreground.subtle at body-xs, dark (3.85:1)',
};

interface Found { rule: string; target: string; pair?: string; html: string }

for (const path of PAGES) {
  test(`accessibility: ${path}`, async ({ page }) => {
    await page.goto(path);
    await expect(page.locator('.content').first()).toBeVisible();
    // Let the preview's loads and the first animation frame settle.
    await page.waitForTimeout(800);
    const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    const found: Found[] = [];
    for (const v of r.violations) {
      for (const n of v.nodes) {
        const d = n.any[0]?.data as { fgColor?: string; bgColor?: string } | undefined;
        const pair = v.id === 'color-contrast' && d?.fgColor && d.bgColor ? `${d.fgColor} on ${d.bgColor}` : undefined;
        if (pair && CAPRA_PAIRS[pair]) continue;
        found.push({ rule: v.id, target: n.target.join(' '), pair, html: n.html.slice(0, 160) });
      }
    }
    expect(found, `axe violations on ${path}`).toEqual([]);
  });
}
