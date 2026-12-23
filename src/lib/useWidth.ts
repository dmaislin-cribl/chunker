// The width of an element, kept up to date as the window or panel resizes (ResizeObserver).
import { useCallback, useState } from 'react';

// 1.3.152: the state update waits for the next frame. Setting it inside the observer re-laid the page out in
// the same frame, which the browser reports as "ResizeObserver loop completed with undelivered notifications".
function observe(el: Element, read: (entry?: ResizeObserverEntry) => void): () => void {
  let frame = 0;
  const ro = new ResizeObserver(([e]) => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => read(e)); });
  ro.observe(el);
  return () => { cancelAnimationFrame(frame); ro.disconnect(); };
}

/** Returns [ref callback, width in px]. Width is undefined until the element has been measured. */
export { observe as observeSize };

export function useWidth<T extends HTMLElement>(): [(el: T | null) => void, number | undefined] {
  const [width, setWidth] = useState<number>();
  const ref = useCallback((el: T | null) => {
    if (!el || typeof ResizeObserver === 'undefined') return;
    setWidth(el.clientWidth);
    // React 19 calls the cleanup a ref callback returns.
    return observe(el, (e) => setWidth(Math.round(e?.contentRect.width ?? el.clientWidth)));
  }, []);
  return [ref, width];
}

/** Returns [ref callback, height in px] (border box), kept up to date like useWidth. */
export function useHeight<T extends HTMLElement>(): [(el: T | null) => void, number | undefined] {
  const [height, setHeight] = useState<number>();
  const ref = useCallback((el: T | null) => {
    if (!el || typeof ResizeObserver === 'undefined') return;
    setHeight(Math.round(el.getBoundingClientRect().height));
    return observe(el, () => setHeight(Math.round(el.getBoundingClientRect().height)));
  }, []);
  return [ref, height];
}
