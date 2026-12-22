import { useLayoutEffect, useRef, type ReactNode } from 'react';

/** Room kept between the breadcrumbs and the actions, and the header's own padding. */
const HEADER_SPARE_PX = 72;

/**
 * 1.3.135: a page header's actions, wrapping onto a second line instead of pushing the page sideways.
 * The width left beside the breadcrumbs is measured from the app's own `.main` and `.page-crumbs`
 * (never Capra's internals) and kept up to date as the window or the crumbs change.
 */
export default function HeaderActions({ children, tight }: { children: ReactNode; tight?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const main = el?.closest('.main');
    const view = el?.ownerDocument.defaultView;
    if (!el || !main || !view) return;
    const fit = () => {
      const crumbs = main.querySelector('.page-crumbs')?.getBoundingClientRect().width ?? 0;
      el.style.maxInlineSize = `${Math.max(240, main.clientWidth - crumbs - HEADER_SPARE_PX)}px`;
    };
    fit();
    const ro = new view.ResizeObserver(fit);
    ro.observe(main);
    const crumbs = main.querySelector('.page-crumbs');
    if (crumbs) ro.observe(crumbs);
    return () => ro.disconnect();
  }, []);
  return <div ref={ref} className={`${tight ? 'row-tight' : 'row'} header-actions`}>{children}</div>;
}
