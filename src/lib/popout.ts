import { useCallback, useEffect, useRef, useState } from 'react';

// Pop-out windows (1.3.23): a panel rendered with createPortal into a popup window this page opens,
// so the user can keep it on screen while they use other tabs or apps. The app runs in a sandboxed
// iframe, so the always-on-top Document Picture-in-Picture window is not offered (it needs a
// top-level page); a normal popup is. The popup is about:blank from this page, so it shares this
// page's origin and React tree: the panel keeps updating from the same state, and its fetches still
// go through this page. Styles and the theme (body.dark from host-theme.ts) are copied over.

// 1.3.124: everything a pop-out shows is driven from this page: its polls (usePolled), clocks and
// animation frames. When the user moves this tab to the back (the point of popping out) the browser
// pauses or throttles this page (hidden: polls skipped, timers at most once a second and, after five
// minutes, once a minute; requestAnimationFrame stops), so the pop-out froze. Open pop-outs are kept
// here: the app counts as visible while one is, and timers run on a visible pop-out's window.
const openWindows = new Set<Window>();

const shown = (w: Window) => {
  try {
    return !w.closed && w.document.visibilityState === 'visible';
  } catch {
    return false;
  }
};

/** Counts a pop-out window as part of the app (usePopout does this; exported for tests). */
export function trackPopout(w: Window): void {
  openWindows.add(w);
}
export function untrackPopout(w: Window): void {
  openWindows.delete(w);
}

/** Is anything of the app on screen: this page, or a pop-out it opened? */
export function appVisible(): boolean {
  return document.visibilityState === 'visible' || [...openWindows].some(shown);
}

/** The window whose timers run at full speed: this page when it shows, else a visible pop-out. */
export function timerWindow(): Window {
  if (document.visibilityState === 'visible') return window;
  return [...openWindows].find(shown) ?? window;
}

/** setInterval that keeps its pace while this page is hidden behind an open pop-out. Returns a stop function. */
export function appInterval(fn: () => void, ms: number): () => void {
  let stopped = false;
  let w: Window = window;
  let id: number | undefined;
  const next = () => {
    if (stopped) return;
    w = timerWindow();
    id = w.setTimeout(() => {
      if (stopped) return;
      fn();
      next();
    }, ms);
  };
  next();
  return () => {
    stopped = true;
    try {
      if (id !== undefined) w.clearTimeout(id);
    } catch {
      /* the pop-out has closed */
    }
  };
}

export interface PopoutState {
  /** Where to portal the panel while it is out. */
  container?: HTMLElement;
  /** Opening was refused (popups blocked by the browser or Cribl). */
  blocked: boolean;
  open: () => void;
  /** Brings the panel back into the app and closes the window. */
  close: () => void;
  /** Brings the window to the front. */
  focus: () => void;
}

function copyStyles(from: Document, to: Document) {
  for (const n of Array.from(from.querySelectorAll('link[rel="stylesheet"], style'))) {
    const c = n.cloneNode(true) as HTMLElement;
    if (c instanceof HTMLLinkElement) c.href = (n as HTMLLinkElement).href; // absolute: about:blank has no base of its own
    to.head.appendChild(c);
  }
}

function mirrorAttributes(from: Element, to: Element) {
  for (const a of Array.from(to.attributes)) if (!from.hasAttribute(a.name)) to.removeAttribute(a.name);
  for (const a of Array.from(from.attributes)) to.setAttribute(a.name, a.value);
}

export function usePopout(name: string, title: string, size = { width: 1240, height: 620 }): PopoutState {
  const [win, setWin] = useState<Window | undefined>();
  const [container, setContainer] = useState<HTMLElement | undefined>();
  const [blocked, setBlocked] = useState(false);
  const winRef = useRef<Window | undefined>(undefined);

  const close = useCallback(() => {
    const w = winRef.current;
    winRef.current = undefined;
    if (w) untrackPopout(w);
    setWin(undefined);
    setContainer(undefined);
    if (w && !w.closed) w.close();
  }, []);

  const open = useCallback(() => {
    if (winRef.current && !winRef.current.closed) {
      winRef.current.focus();
      return;
    }
    let w: Window | null = null;
    try {
      w = window.open('', name, `popup=yes,width=${size.width},height=${size.height}`);
    } catch {
      w = null;
    }
    let doc: Document | undefined;
    try {
      doc = w?.document; // throws if the popup did not keep this page's origin
    } catch {
      doc = undefined;
    }
    if (!w || !doc) {
      w?.close();
      setBlocked(true);
      return;
    }
    setBlocked(false);
    doc.title = title;
    doc.head.replaceChildren();
    doc.body.replaceChildren();
    const meta = doc.createElement('meta');
    meta.setAttribute('charset', 'utf-8');
    doc.head.appendChild(meta);
    copyStyles(document, doc);
    mirrorAttributes(document.documentElement, doc.documentElement);
    mirrorAttributes(document.body, doc.body);
    doc.body.classList.add('popout-body');
    const root = doc.createElement('div');
    root.className = 'popout-root';
    doc.body.appendChild(root);
    winRef.current = w;
    trackPopout(w);
    setWin(w);
    setContainer(root);
  }, [name, title, size.width, size.height]);

  // While it is out: follow theme changes, notice when the user closes the window, keep the title.
  useEffect(() => {
    if (!win) return;
    const doc = win.document;
    const obs = new MutationObserver(() => {
      mirrorAttributes(document.documentElement, doc.documentElement);
      mirrorAttributes(document.body, doc.body);
      doc.body.classList.add('popout-body');
    });
    obs.observe(document.documentElement, { attributes: true });
    obs.observe(document.body, { attributes: true });
    const timer = setInterval(() => {
      if (win.closed) close();
    }, 500);
    const onHide = () => setTimeout(() => win.closed && close(), 0);
    win.addEventListener('pagehide', onHide);
    return () => {
      obs.disconnect();
      clearInterval(timer);
      win.removeEventListener('pagehide', onHide);
    };
  }, [win, close]);

  useEffect(() => {
    const w = winRef.current;
    if (w && !w.closed) w.document.title = title;
  }, [win, title]);

  // Leaving the page (or the app) brings it back: the window has nothing to show without it.
  useEffect(() => {
    const onUnload = () => winRef.current?.close();
    window.addEventListener('pagehide', onUnload);
    return () => {
      window.removeEventListener('pagehide', onUnload);
      winRef.current?.close();
    };
  }, []);

  const focus = useCallback(() => winRef.current?.focus(), []);
  return { container, blocked, open, close, focus };
}
