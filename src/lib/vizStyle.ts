// The visualization style per panel (1.3.116), remembered per user in the app's KV store
// (prefs/<user>.vizStyle), never in browser storage. Every panel of a kind follows one choice, and a
// change anywhere (the panel's Style menu or the Visualizations page) reaches the others at once.
import { useCallback, useEffect, useState } from 'react';
import { styleFor, VIZ_PANELS, type VizPanelId, type VizStyleId } from '../../shared/app/vizStyles';
import { savePref } from './collapse';
import { currentUserKey } from './env';
import { store } from './clients';
import { quiet } from '../../shared/app/bestEffort';

const EVENT = 'chunker-viz-style';

export function useVizStyle(panel: VizPanelId): [VizStyleId, (s: VizStyleId) => void] {
  const [style, setStyleState] = useState<VizStyleId>(VIZ_PANELS[panel].default);
  useEffect(() => {
    let live = true;
    void currentUserKey().then((u) => store.userPrefs(u)).then((p) => { if (live) setStyleState(styleFor(p, panel)); }).catch(quiet('vizStyle'));
    const on = (e: Event) => { const d = (e as CustomEvent<{ panel: string; style: VizStyleId }>).detail; if (d.panel === panel) setStyleState(d.style); };
    window.addEventListener(EVENT, on);
    return () => { live = false; window.removeEventListener(EVENT, on); };
  }, [panel]);
  const setStyle = useCallback((s: VizStyleId) => {
    if (!VIZ_PANELS[panel].styles.includes(s)) return;
    setStyleState(s);
    window.dispatchEvent(new CustomEvent(EVENT, { detail: { panel, style: s } }));
    void savePref((p) => ({ ...p, vizStyle: { ...p.vizStyle, [panel]: s } })).catch(quiet('vizStyle'));
  }, [panel]);
  return [style, setStyle];
}
