// 1.3.152: the axe check every UI test shares. Capra-owned colour pairs are allowed (see CAPRA_PAIRS);
// anything else is returned as a finding.
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';

/** Capra-owned colour pairs (foreground on background, as axe reports them) and why each is allowed. */
export const CAPRA_PAIRS: Record<string, string> = {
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

export interface Found { rule: string; target: string; pair?: string; html: string }

/** Runs axe's WCAG 2.1 A and AA rules on the page (or only inside `include`) and returns what isn't allowed. */
export async function axeFindings(page: Page, include?: string): Promise<Found[]> {
  let b = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']);
  if (include) b = b.include(include);
  const r = await b.analyze();
  const found: Found[] = [];
  for (const v of r.violations) {
    for (const n of v.nodes) {
      const d = n.any[0]?.data as { fgColor?: string; bgColor?: string } | undefined;
      const pair = v.id === 'color-contrast' && d?.fgColor && d.bgColor ? `${d.fgColor} on ${d.bgColor}` : undefined;
      if (pair && CAPRA_PAIRS[pair]) continue;
      found.push({ rule: v.id, target: n.target.join(' '), pair, html: n.html.slice(0, 160) });
    }
  }
  return found;
}
