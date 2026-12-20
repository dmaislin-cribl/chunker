// Colours for the 1.3.112 visualizations. Series colours come from Capra's chart themes
// (@capra/theme/visualizations); status colours (done, running, failed, waiting) from Capra's status
// tokens, read off hidden swatches (viz.css) because canvas renderers can't read CSS variables.
import { getChartTheme, getEchartsTheme } from '@capra/theme/visualizations';
import { useEffect, useState } from 'react';
import './viz.css';

export const isDark = () => typeof document !== 'undefined' && document.body.classList.contains('dark');

/** Follows the app's theme (body.dark, set from the Cribl host theme). */
export function useDark(): boolean {
  const [dark, setDark] = useState(isDark);
  useEffect(() => {
    const mo = new MutationObserver(() => setDark(isDark()));
    mo.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    return () => mo.disconnect();
  }, []);
  return dark;
}

/** The user asked their system for less motion: animations become a still picture. */
export function useReducedMotion(): boolean {
  const q = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : undefined;
  const [reduce, setReduce] = useState(!!q?.matches);
  useEffect(() => {
    if (!q) return;
    const on = () => setReduce(q.matches);
    q.addEventListener('change', on);
    return () => q.removeEventListener('change', on);
  }, [q]);
  return reduce;
}

/** "#0ccc" (Capra writes some colours with alpha) → "#00cccc", for renderers that want 6 digits. */
export function hex6(c: string): string {
  const m = /^#([0-9a-f]{3,4})$/i.exec(c);
  if (m) return `#${m[1].slice(0, 3).split('').map((x) => x + x).join('')}`;
  return c.length === 9 && c.startsWith('#') ? c.slice(0, 7) : c;
}

export interface VizColors {
  done: string;
  running: string;
  failed: string;
  warning: string;
  waiting: string;
  info: string;
  text: string;
  subtle: string;
  surface: string;
  line: string;
  /** Categorical series colours, fixed order (Capra categorical.criblColor). */
  series: string[];
  /** Single-hue sequential ramp, light to dark (Capra sequentialSingleHue.criblTeal). */
  ramp: string[];
  dark: boolean;
}

const KEYS = ['done', 'running', 'failed', 'warning', 'waiting', 'info', 'text', 'subtle', 'surface', 'line'] as const;

function rgbToHex(rgb: string): string {
  const m = rgb.match(/\d+(\.\d+)?/g);
  if (!m || m.length < 3) return rgb;
  return `#${m.slice(0, 3).map((x) => Math.round(Number(x)).toString(16).padStart(2, '0')).join('')}`;
}

function read(dark: boolean): VizColors {
  const host = document.createElement('div');
  host.className = 'viz-swatches';
  host.setAttribute('aria-hidden', 'true');
  for (const k of KEYS) {
    const s = document.createElement('span');
    s.className = `viz-sw-${k}`;
    host.appendChild(s);
  }
  document.body.appendChild(host);
  const out: Record<string, string> = {};
  KEYS.forEach((k, i) => (out[k] = rgbToHex(getComputedStyle(host.children[i]!).color)));
  host.remove();
  const mode = dark ? 'dark' : 'light';
  return {
    ...(out as Record<(typeof KEYS)[number], string>),
    series: getChartTheme({ palette: 'categorical.criblColor', mode }).palette.map(hex6),
    ramp: getChartTheme({ palette: 'sequentialSingleHue.criblTeal', mode }).palette.map(hex6),
    dark,
  };
}

export function useVizColors(): VizColors {
  const dark = useDark();
  const [c, setC] = useState(() => read(dark));
  useEffect(() => setC(read(dark)), [dark]);
  return c;
}

/** The ECharts theme object for the current mode (registered by EChart.tsx). */
export function echartsTheme(dark: boolean, palette: 'categorical.criblColor' | 'sequentialSingleHue.criblTeal' = 'categorical.criblColor') {
  const t = getEchartsTheme({ palette, mode: dark ? 'dark' : 'light' }) as unknown as Record<string, unknown>;
  const color = Array.isArray(t.color) ? (t.color as string[]).map(hex6) : t.color;
  // The chart sits on the app's panel, so let the panel show through.
  return { ...t, color, backgroundColor: 'transparent' };
}
