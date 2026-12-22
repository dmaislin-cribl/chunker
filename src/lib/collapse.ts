import { useCallback, useEffect, useRef, useState } from 'react';
import { currentUserKey } from './env';
import { store } from './clients';
import type { UserPrefs } from '../../shared/store';

import { parseSize, type PanelSize } from './panelSize';
import { quiet } from '../../shared/app/bestEffort';
export * from './panelSize';

export async function savePref(change: (p: UserPrefs) => UserPrefs): Promise<void> {
  const u = await currentUserKey();
  // Never save over prefs that couldn't be read: a failed read leaves them as they are.
  const p = await store.userPrefs(u);
  await store.saveUserPrefs(u, change(p));
}

/**
 * A panel the user can minimize, restore and resize (the flow diagram), remembered per user and
 * place in the app's KV store (prefs/<user>.collapsed / .sizes: a preset name or a slider width in pixels); never in browser storage.
 */
export function usePanelView(key: string, defaultSize: PanelSize = 'medium', defaultCollapsed = false) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const [size, setSizeState] = useState<PanelSize>(defaultSize);
  useEffect(() => {
    let live = true;
    void currentUserKey()
      .then((u) => store.userPrefs(u))
      .then((p) => {
        if (!live) return;
        const c = p.collapsed?.[key];
        if (typeof c === 'boolean') setCollapsed(c);
        const s = parseSize(p.sizes?.[key]);
        if (s !== undefined) setSizeState(s);
      })
      .catch(quiet('collapse'));
    return () => {
      live = false;
    };
  }, [key]);
  // 1.3.108: the save runs outside the state updater, which React may call twice (StrictMode).
  const collapsedNow = useRef(collapsed);
  collapsedNow.current = collapsed;
  const toggle = useCallback(() => {
    const next = !collapsedNow.current;
    collapsedNow.current = next;
    setCollapsed(next);
    void savePref((p) => ({ ...p, collapsed: { ...p.collapsed, [key]: next } })).catch(quiet('collapse'));
  }, [key]);
  // The slider calls this on every step it moves, so the KV save waits until it stops.
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(saveTimer.current), []);
  const setSize = useCallback((s: PanelSize) => {
    setSizeState(s);
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      void savePref((p) => ({ ...p, sizes: { ...p.sizes, [key]: String(s) } })).catch(quiet('collapse'));
    }, 500);
  }, [key]);
  return { collapsed, toggle, size, setSize };
}
