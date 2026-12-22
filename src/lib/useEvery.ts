// 1.3.134: timers for components on the app's own clock (src/lib/popout.ts): they pause while neither the
// app nor a pop-out shows and keep pace behind a hidden tab when a pop-out is open. No API imports, so
// pure helpers in the same files stay testable in Node. Re-exported from hooks.tsx.
import { useEffect, useRef, useState } from 'react';
import { appInterval, appVisible } from './popout';

/**
 * 1.3.134: calls `fn` every `ms` while `on`, only while the app (or one of its pop-outs) is showing, on
 * the same timers as usePolled (src/lib/popout.ts). For pages that keep their own load and state.
 * `now` also calls it once at once (and again when `fn` changes).
 */
export function useEvery(fn: () => unknown, ms: number, on = true, now = false) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (now) void ref.current();
  }, [fn, now]);
  useEffect(() => {
    if (!on) return;
    return appInterval(() => {
      if (appVisible()) void ref.current();
    }, ms);
  }, [ms, on]);
}

/**
 * 1.3.134: the current time, ticking every `ms` while `on` (and the app or a pop-out shows), on the same
 * timers as useEvery. For countdowns and "running for 12 s" text.
 */
export function useNow(ms = 1000, on = true): number {
  const [now, setNow] = useState(() => Date.now());
  useEvery(() => setNow(Date.now()), ms, on);
  return now;
}
