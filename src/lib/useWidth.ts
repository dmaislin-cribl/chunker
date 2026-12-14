// The width of an element, kept up to date as the window or panel resizes (ResizeObserver).
import { useCallback, useState } from 'react';

/** Returns [ref callback, width in px]. Width is undefined until the element has been measured. */
export function useWidth<T extends HTMLElement>(): [(el: T | null) => void, number | undefined] {
  const [width, setWidth] = useState<number>();
  const ref = useCallback((el: T | null) => {
    if (!el || typeof ResizeObserver === 'undefined') return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.observe(el);
    // React 19 calls the cleanup a ref callback returns.
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}
