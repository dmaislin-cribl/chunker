// 1.3.151: the app's theme in React (body.dark, set by host-theme.ts from Cribl's CRIBL_APP_LAYOUT). Moved
// here from viz/vizTheme.ts, which re-exports it, so plain components can follow it without the charts' CSS.
import { useEffect, useState } from 'react';

export const isDark = () => typeof document !== 'undefined' && document.body.classList.contains('dark');

/** Follows the app's theme. */
export function useDark(): boolean {
  const [dark, setDark] = useState(isDark);
  useEffect(() => {
    const mo = new MutationObserver(() => setDark(isDark()));
    mo.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    return () => mo.disconnect();
  }, []);
  return dark;
}
