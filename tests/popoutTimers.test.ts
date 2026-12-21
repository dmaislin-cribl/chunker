// 1.3.124: a pop-out keeps going while the app's tab is hidden behind it. Its polls, clocks and frames
// run from the app's page, which the browser throttles (or pauses) once hidden, so the app counts as
// visible while a pop-out shows, and its timers run on the pop-out's window.
import { afterEach, describe, expect, it, vi } from 'vitest';

type Vis = 'visible' | 'hidden';
function fakeWindow(vis: Vis) {
  const timers: Array<() => void> = [];
  const w = {
    closed: false,
    document: { visibilityState: vis, title: '', head: { replaceChildren() {}, appendChild() {} }, body: { replaceChildren() {}, appendChild() {}, classList: { add() {} }, attributes: [], hasAttribute: () => false, setAttribute() {}, removeAttribute() {} }, documentElement: { attributes: [], hasAttribute: () => false, setAttribute() {}, removeAttribute() {} }, createElement: () => ({ setAttribute() {}, className: '' }) },
    setTimeout: (f: () => void) => { timers.push(f); return timers.length; },
    clearTimeout: () => {},
    timers,
    focus() {}, close() { w.closed = true; },
  };
  return w;
}

afterEach(() => vi.unstubAllGlobals());

describe('pop-out timers', () => {
  it('runs on the app\'s own timers while its tab shows, and on a visible pop-out\'s once it is hidden', async () => {
    const page = fakeWindow('visible');
    vi.stubGlobal('window', page);
    vi.stubGlobal('document', page.document);
    const { appInterval, appVisible, timerWindow } = await import('../src/lib/popout.ts');
    expect(appVisible()).toBe(true);
    expect(timerWindow()).toBe(page);
    let n = 0;
    const stop = appInterval(() => n++, 1000);
    expect(page.timers).toHaveLength(1);
    page.timers.shift()!();
    expect(n).toBe(1);
    stop();
    page.timers.shift()?.();
    expect(n).toBe(1);
    // The tab goes to the back with no pop-out: nothing of the app shows.
    page.document.visibilityState = 'hidden';
    expect(appVisible()).toBe(false);
  });
  it('keeps polling at the pop-out\'s pace while the app tab is behind it, and stops counting it once closed', async () => {
    const page = fakeWindow('hidden');
    const pop = fakeWindow('visible');
    vi.stubGlobal('window', page);
    vi.stubGlobal('document', page.document);
    const { appInterval, appVisible, timerWindow, trackPopout, untrackPopout } = await import('../src/lib/popout.ts');
    trackPopout(pop as never);
    expect(appVisible()).toBe(true);
    expect(timerWindow()).toBe(pop);
    let n = 0;
    const stop = appInterval(() => n++, 2500);
    expect(pop.timers).toHaveLength(1);
    expect(page.timers).toHaveLength(0);
    pop.timers.shift()!();
    expect(n).toBe(1);
    // The pop-out goes to the back too: the next tick uses the page again, and nothing shows.
    pop.document.visibilityState = 'hidden';
    pop.timers.shift()?.();
    expect(appVisible()).toBe(false);
    // Closed: no longer counted, even when its document still says visible.
    pop.document.visibilityState = 'visible';
    pop.closed = true;
    expect(appVisible()).toBe(false);
    untrackPopout(pop as never);
    expect(timerWindow()).toBe(page);
    stop();
  });
});
