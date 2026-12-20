// One way to move between steps (1.3.115), used by New run, the Tour and step modals: the step's own
// header lands just below whatever is pinned at the top, focus goes to it (or to the first thing to
// fix), and a live region says where you are. Measured in preview before this: Next looked dead on
// 8 of 10 goals (its reason was under the pinned header), and focus fell to the page body.

/** Height of everything pinned at the top of the window right now (preview banner, New run's header). */
export function pinnedOffset(doc: Document = document): number {
  let bottom = 0;
  for (const el of doc.querySelectorAll<HTMLElement>('.preview-banner-sticky, .newrun-pin, [data-pinned-top]')) {
    // Sticky headers stack (New run's sits under the preview banner), so count any that start in the top third.
    const r = el.getBoundingClientRect();
    if (r.height > 0 && r.top < (doc.defaultView?.innerHeight ?? 900) / 3) bottom = Math.max(bottom, r.bottom);
  }
  return Math.round(bottom);
}

/** What a screen reader hears after a step change. */
export function stepAnnouncement(index: number, count: number, title: string, toFix = 0): string {
  return `Step ${index + 1} of ${count}: ${title}.${toFix ? ` ${toFix} ${toFix === 1 ? 'thing' : 'things'} to fix on this step.` : ''}`;
}

/** The bottom bar's "where am I" line. */
export function stepPosition(index: number, count: number, title: string, toFix = 0): string {
  return `Step ${index + 1} of ${count} · ${title}${toFix ? ` · ${toFix} to fix` : ''}`;
}

/** The scroll position that puts `el`'s top `gap` px below the pinned header. */
export function scrollTopFor(elTop: number, scrollY: number, pinned: number, gap = 8): number {
  return Math.max(0, Math.round(scrollY + elTop - pinned - gap));
}

/** Brings `el` to just below the pinned header (instant), whether it is above or below the window. */
export function revealAtTop(el: Element | null | undefined, gap = 8): void {
  if (!el) return;
  const top = el.getBoundingClientRect().top;
  window.scrollTo({ top: scrollTopFor(top, window.scrollY, pinnedOffset(), gap), behavior: 'auto' });
}

/** Scrolls only when `el` isn't already fully on screen below the pinned header. */
export function revealIfHidden(el: Element | null | undefined, gap = 8): void {
  if (!el) return;
  const r = el.getBoundingClientRect();
  const pinned = pinnedOffset();
  if (r.top >= pinned + gap - 1 && r.top < window.innerHeight - 80) return;
  revealAtTop(el, gap);
}

/** Focus without the browser scrolling again (we already placed it). */
export function focusQuietly(el: Element | null | undefined): void {
  if (el instanceof HTMLElement) {
    if (!el.hasAttribute('tabindex') && !/^(A|BUTTON|INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) el.setAttribute('tabindex', '-1');
    el.focus({ preventScroll: true });
  }
}

/** The first field marked invalid inside `container`, else its first "to fix" block. */
export function firstProblem(container: Element | null | undefined): HTMLElement | undefined {
  if (!container) return undefined;
  const field = container.querySelector<HTMLElement>('[aria-invalid="true"]');
  return field ?? container.querySelector<HTMLElement>('[data-step-problems]') ?? undefined;
}

/** Writes `text` to the app's polite live region (App renders `#step-live`). Same text twice still speaks. */
export function announce(text: string, doc: Document = document): void {
  const el = doc.getElementById('step-live');
  if (!el) return;
  el.textContent = '';
  requestAnimationFrame(() => { el.textContent = text; });
}

/** Pages are the first two path segments: tabs inside a page (/runs/x/flow, /cleanup/lake) keep the scroll. */
export function pageKey(pathname: string): string {
  return pathname.split('/').filter(Boolean).slice(0, 2).join('/');
}

/**
 * In a modal (it scrolls itself, not the window): after a state change renders, scroll the
 * `[data-step-problems]` block (or `[data-step-review]`) into view and focus it, and say it.
 */
export function showInModal(selector = '[data-step-problems]', say?: string): void {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const el = document.querySelector<HTMLElement>(`[role="dialog"] ${selector}`) ?? document.querySelector<HTMLElement>(selector);
    if (!el) return;
    el.scrollIntoView({ block: 'nearest' });
    focusQuietly(el);
    if (say) announce(say);
  }));
}
