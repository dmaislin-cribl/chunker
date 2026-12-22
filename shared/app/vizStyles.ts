// The visualization library (1.3.116): every panel that shows a run's flow can draw it in one of several
// styles, chosen per user and panel (prefs.vizStyle) on the Visualizations page or from the panel's own
// Style menu. This file holds what is pure: the catalog, which styles each panel offers, and the layouts
// the 2D styles draw (calendar cells, metro trains, conveyor riders), all from the same VizChunk list.
import type { VizChunk, VizState } from '../run/runViz.js';
import { stateAt } from '../run/runViz.js';
import { numText } from '../text.js';

export type VizStyleId = 'classic' | 'metro' | 'sankey' | 'calendar' | 'conveyor' | 'river';
export type VizPanelId = 'newrun' | 'run' | 'flowtab' | 'welcome' | 'system';

export const VIZ_STYLES: Record<VizStyleId, { label: string; blurb: string }> = {
  classic: { label: 'Steps', blurb: 'The step boxes: pick the data, plan the chunks, run, validate, deliver, notify.' },
  metro: { label: 'Metro map', blurb: 'Stations from source to destinations; each running chunk is a train on its own track.' },
  sankey: { label: 'Particle Sankey', blurb: 'Bands as wide as the events that took each path, with particles moving while data flows.' },
  calendar: { label: 'Chunk calendar', blurb: 'The whole time range as one cell per chunk, coloured by its state and shaded by its events.' },
  conveyor: { label: 'Conveyor', blurb: 'Chunk rides a belt from the queue to the destination bins, one rider per parallel search.' },
  river: { label: '3D River', blurb: 'The time range as a river of blocks in 3D, with particles rising into Search.' },
};

export const VIZ_PANELS: Record<VizPanelId, { label: string; where: string; styles: VizStyleId[]; default: VizStyleId }> = {
  newrun: { label: 'New run preview', where: 'New run, under the step', styles: ['classic', 'metro', 'sankey', 'calendar', 'conveyor', 'river'], default: 'classic' },
  run: { label: 'Run page diagram', where: 'A run\'s page, How the data is moving', styles: ['classic', 'metro', 'sankey', 'calendar', 'conveyor', 'river'], default: 'classic' },
  flowtab: { label: 'Flow tab picture', where: 'A run\'s Flow tab, at the top', styles: ['metro', 'sankey', 'calendar', 'conveyor', 'river'], default: 'metro' },
  welcome: { label: 'Welcome example', where: 'Welcome, the example run', styles: ['classic', 'metro', 'sankey', 'calendar', 'conveyor'], default: 'classic' },
  system: { label: 'All runs', where: 'Runs, All runs at a glance', styles: ['metro', 'sankey', 'classic'], default: 'metro' },
};

/** The style a panel draws: the user's choice when the panel offers it, else the panel's default. */
export function styleFor(prefs: { vizStyle?: Record<string, string> } | undefined, panel: VizPanelId): VizStyleId {
  const want = prefs?.vizStyle?.[panel];
  return VIZ_PANELS[panel].styles.includes(want as VizStyleId) ? (want as VizStyleId) : VIZ_PANELS[panel].default;
}

/** What a chunk looks like in every style: its state now, with a retry as its own look. */
export type CellLook = VizState | 'retry';
export function lookAt(c: VizChunk, t: number): CellLook {
  const s = stateAt(c, t);
  return s === 'running' && c.attempts > 1 ? 'retry' : s;
}

// ------------------------------------------------------------------ calendar

export interface CalendarCell { row: number; col: number; look: CellLook; events: number; ids: string[]; earliest: number; latest: number }
export interface CalendarLayout {
  /** Seconds one row covers and one column covers. */
  rowSeconds: number;
  colSeconds: number;
  origin: number;
  rows: number;
  cols: number;
  cells: CalendarCell[];
  /** Highest events in one cell (for shading). */
  peak: number;
}

const ROW_LEVELS = [3600, 86_400, 7 * 86_400, 28 * 86_400, 364 * 86_400];
/** Worst first: a cell with any failed chunk shows failed, then running, retry, waiting, canceled, done. */
const RANK: Record<CellLook, number> = { failed: 0, running: 1, retry: 2, waiting: 3, canceled: 4, done: 5 };

/**
 * The time range as rows of cells: an hour of minutes, a day of hours, a week of days… whichever keeps
 * at least 6 columns, and at most `maxCells` cells (smaller chunks share a cell then, showing the worst).
 */
export function calendarLayout(chunks: VizChunk[], t: number, maxCells = 2400): CalendarLayout {
  if (!chunks.length) return { rowSeconds: 86_400, colSeconds: 3600, origin: 0, rows: 0, cols: 0, cells: [], peak: 0 };
  const widths = chunks.map((c) => Math.max(1, c.latest - c.earliest)).sort((a, b) => a - b);
  let col = widths[Math.floor(widths.length / 2)]!;
  const e0 = Math.min(...chunks.map((c) => c.earliest));
  const e1 = Math.max(...chunks.map((c) => c.latest));
  for (let guard = 0; guard < 40; guard++) {
    const rowSeconds = ROW_LEVELS.find((p) => p / col >= 6) ?? Math.ceil((e1 - e0) / 6 / col) * col * 6;
    const cols = Math.max(1, Math.round(rowSeconds / col));
    const origin = Math.floor(e0 / rowSeconds) * rowSeconds;
    const rows = Math.max(1, Math.ceil((e1 - origin) / rowSeconds));
    if (rows * cols <= maxCells) {
      const byKey = new Map<string, CalendarCell>();
      for (const c of chunks) {
        const off = c.earliest - origin;
        const row = Math.floor(off / rowSeconds);
        const cc = Math.min(cols - 1, Math.floor((off % rowSeconds) / (rowSeconds / cols)));
        const k = `${row}:${cc}`;
        const look = lookAt(c, t);
        const ev = look === 'done' ? c.events ?? 0 : 0;
        const have = byKey.get(k);
        if (!have) byKey.set(k, { row, col: cc, look, events: ev, ids: [c.id], earliest: c.earliest, latest: c.latest });
        else {
          if (RANK[look] < RANK[have.look]) have.look = look;
          have.events += ev;
          have.ids.push(c.id);
          have.earliest = Math.min(have.earliest, c.earliest);
          have.latest = Math.max(have.latest, c.latest);
        }
      }
      const cells = [...byKey.values()];
      return { rowSeconds, colSeconds: rowSeconds / cols, origin, rows, cols, cells, peak: Math.max(0, ...cells.map((c) => c.events)) };
    }
    col *= 2;
  }
  return { rowSeconds: 86_400, colSeconds: 3600, origin: e0, rows: 0, cols: 0, cells: [], peak: 0 };
}

/** 0..1 shade for a done cell: log scale, so one huge chunk doesn't wash the rest out. */
export function shade(events: number, peak: number): number {
  if (!peak || events <= 0) return 0;
  return Math.log1p(events) / Math.log1p(peak);
}

// ------------------------------------------------------------------ metro and conveyor

export interface Rider {
  id: string;
  /** Parallel search lane, 0-based. */
  lane: number;
  /** 0..1 along its track (an estimate from how long finished chunks took). */
  at: number;
  retry: boolean;
  events?: number;
}

/** Typical run time of a finished chunk (ms), for placing the running ones along their track. */
export function typicalMs(chunks: VizChunk[]): number {
  const d = chunks.filter((c) => c.start !== undefined && c.end !== undefined).map((c) => c.end! - c.start!).sort((a, b) => a - b);
  return d.length ? Math.max(1000, d[Math.floor(d.length / 2)]!) : 60_000;
}

/** The chunks running at t, each on its lane, placed along the track by how long it has run. */
export function riders(chunks: VizChunk[], t: number): Rider[] {
  const typ = typicalMs(chunks);
  return chunks
    .filter((c) => stateAt(c, t) === 'running' && c.start !== undefined)
    .map((c) => ({ id: c.id, lane: c.lane ?? 0, at: Math.min(0.95, Math.max(0.03, (t - c.start!) / typ)), retry: c.attempts > 1, events: c.events }))
    .sort((a, b) => a.lane - b.lane);
}

export interface Tally { waiting: number; running: number; done: number; failed: number; canceled: number; retried: number; events: number }
export function tallyAt(chunks: VizChunk[], t: number): Tally {
  const n: Tally = { waiting: 0, running: 0, done: 0, failed: 0, canceled: 0, retried: 0, events: 0 };
  for (const c of chunks) {
    const s = stateAt(c, t);
    n[s]++;
    if (c.attempts > 1 && s !== 'waiting') n.retried++;
    if (s === 'done') n.events += c.events ?? 0;
  }
  return n;
}

/** The sentence a screen reader gets for any style. */
export function vizSummary(chunks: VizChunk[], t: number, source: string, destinations: string[]): string {
  const n = tallyAt(chunks, t);
  const parts = [`${chunks.length} chunks from ${source} to ${destinations.join(', ') || 'the destination'}`, `${n.done} done`, `${n.running} running`, `${n.waiting} waiting`];
  if (n.failed) parts.push(`${n.failed} failed`);
  if (n.retried) parts.push(`${n.retried} retried`);
  parts.push(`${numText(n.events)} events done so far`);
  return `${parts.join(', ')}.`;
}

/** Splits `total` events across destinations' shares for the bins; any rounding lands on the first. */
export function binCounts(total: number, shares: number[]): number[] {
  const sum = shares.reduce((a, b) => a + b, 0) || 1;
  const out = shares.map((s) => Math.floor((total * s) / sum));
  if (out.length) out[0]! += total - out.reduce((a, b) => a + b, 0);
  return out;
}

// ------------------------------------------------------------------ colours

/**
 * The colours every 2D style draws with. Capra's categorical palette fails the dataviz validator, so
 * these are the validator's reference slots, checked in this order for light and dark
 * (validate_palette.js, all checks pass): done, running, failed, retry. Waiting and canceled are grey.
 * Failed also carries a cross and retry an outline, so colour is never the only cue.
 */
export interface VizPalette { done: string; running: string; failed: string; retry: string; neutral: string; series: string[] }
export const VIZ_COLORS: Record<'light' | 'dark', VizPalette> = {
  light: { done: '#00b894', running: '#257de0', failed: '#d64545', retry: '#f2a600', neutral: '#9aa0a6', series: ['#257de0', '#f47230', '#00b894', '#f2a600'] },
  dark: { done: '#00a888', running: '#338ced', failed: '#e05555', retry: '#d28e05', neutral: '#6b7178', series: ['#338ced', '#e76624', '#00a888', '#d28e05'] },
};
export function lookColor(look: CellLook, p: VizPalette): string {
  if (look === 'done') return p.done;
  if (look === 'running') return p.running;
  if (look === 'failed') return p.failed;
  if (look === 'retry') return p.retry;
  return p.neutral;
}
export const LOOK_LABEL: Record<CellLook, string> = { done: 'Done', running: 'Running', failed: 'Failed', retry: 'Retrying', waiting: 'Waiting', canceled: 'Canceled' };

// ------------------------------------------------------------------ sankey

export interface SankeyNodeIn { name: string; kind: string }
export interface SankeyLinkIn { source: string; target: string; value: number }
export interface SankeyNode { name: string; kind: string; col: number; x: number; y: number; h: number; value: number }
export interface SankeyLink { source: string; target: string; value: number; width: number; path: string; center: string; kind: string; hair: boolean }
export interface SankeyLayout { nodes: SankeyNode[]; links: SankeyLink[]; cols: number; empty: boolean }

/**
 * Columns by distance from the source, nodes stacked by events, bands as wide as their events. With no
 * events yet (a run that hasn't found any) it lays out `skeleton` instead, as hairlines.
 */
export function sankeyLayout(
  flow: { nodes: SankeyNodeIn[]; links: SankeyLinkIn[] },
  skeleton: { nodes: SankeyNodeIn[]; links: SankeyLinkIn[] },
  o: { width: number; height: number; nodeW?: number; gap?: number; pad?: number; fill?: number } = { width: 960, height: 280 },
): SankeyLayout {
  const empty = !flow.links.length;
  const f = empty ? skeleton : flow;
  const nodeW = o.nodeW ?? 12;
  const gap = o.gap ?? 18;
  const pad = o.pad ?? 8;
  const col = new Map<string, number>();
  const srcs = f.nodes.filter((n) => !f.links.some((l) => l.target === n.name));
  for (const s of srcs) col.set(s.name, 0);
  for (let pass = 0; pass < f.nodes.length; pass++) {
    for (const l of f.links) {
      const c = (col.get(l.source) ?? 0) + 1;
      if ((col.get(l.target) ?? -1) < c) col.set(l.target, c);
    }
  }
  const cols = Math.max(1, ...[...col.values()].map((c) => c + 1));
  const val = (n: string) => Math.max(
    f.links.filter((l) => l.target === n).reduce((s, l) => s + l.value, 0),
    f.links.filter((l) => l.source === n).reduce((s, l) => s + l.value, 0),
  );
  const byCol: SankeyNodeIn[][] = Array.from({ length: cols }, () => []);
  for (const n of f.nodes) byCol[col.get(n.name) ?? 0]!.push(n);
  const unit = empty ? 1 : 0;
  const colSum = byCol.map((ns) => ns.reduce((s, n) => s + (empty ? unit : val(n.name)), 0));
  const fill = o.fill ?? 0.6;
  const k = Math.min(...byCol.map((ns, i) => ((o.height - 2 * pad) * fill - gap * Math.max(0, ns.length - 1)) / Math.max(1e-9, colSum[i]!)).filter((x) => Number.isFinite(x) && x > 0));
  const xs = (c: number) => (cols === 1 ? o.width / 2 - nodeW / 2 : pad + (c * (o.width - 2 * pad - nodeW)) / (cols - 1));
  const nodes = new Map<string, SankeyNode>();
  byCol.forEach((ns, c) => {
    const hs = ns.map((n) => Math.max(empty ? 24 : 8, (empty ? unit : val(n.name)) * k * (empty ? 0.5 : 1)));
    const total = hs.reduce((a, b) => a + b, 0) + gap * Math.max(0, ns.length - 1);
    let y = (o.height - total) / 2;
    ns.forEach((n, i) => {
      nodes.set(n.name, { name: n.name, kind: n.kind, col: c, x: xs(c), y, h: hs[i]!, value: empty ? 0 : val(n.name) });
      y += hs[i]! + gap;
    });
  });
  const outY = new Map<string, number>();
  const inY = new Map<string, number>();
  const links: SankeyLink[] = [];
  const ordered = [...f.links].sort((a, b) => (nodes.get(a.target)?.y ?? 0) - (nodes.get(b.target)?.y ?? 0));
  for (const l of ordered) {
    const s = nodes.get(l.source);
    const t = nodes.get(l.target);
    if (!s || !t) continue;
    const outs = f.links.filter((x) => x.source === l.source).length;
    const ins = f.links.filter((x) => x.target === l.target).length;
    const hair = empty || l.value <= 0;
    const w = hair ? 1.5 : Math.max(1, l.value * k);
    const sy = empty ? s.y + ((outY.get(s.name) ?? 0) + 0.5) * (s.h / outs) : hair ? s.y + s.h / 2 : s.y + (outY.get(s.name) ?? 0) + w / 2;
    const ty = empty ? t.y + ((inY.get(t.name) ?? 0) + 0.5) * (t.h / ins) : hair ? t.y + t.h / 2 : t.y + (inY.get(t.name) ?? 0) + w / 2;
    if (!hair || empty) {
      outY.set(s.name, (outY.get(s.name) ?? 0) + (empty ? 1 : w));
      inY.set(t.name, (inY.get(t.name) ?? 0) + (empty ? 1 : w));
    }
    const x0 = s.x + nodeW;
    const x1 = t.x;
    const xm = (x0 + x1) / 2;
    const r = (n: number) => Math.round(n * 10) / 10;
    const path = `M${r(x0)},${r(sy - w / 2)}C${r(xm)},${r(sy - w / 2)} ${r(xm)},${r(ty - w / 2)} ${r(x1)},${r(ty - w / 2)}L${r(x1)},${r(ty + w / 2)}C${r(xm)},${r(ty + w / 2)} ${r(xm)},${r(sy + w / 2)} ${r(x0)},${r(sy + w / 2)}Z`;
    const center = `M${r(x0)},${r(sy)}C${r(xm)},${r(sy)} ${r(xm)},${r(ty)} ${r(x1)},${r(ty)}`;
    links.push({ source: l.source, target: l.target, value: empty ? 0 : l.value, width: w, path, center, kind: t.kind, hair });
  }
  return { nodes: [...nodes.values()], links, cols, empty };
}

/**
 * The run's recorded flow plus a zero-event link to every destination it doesn't reach yet (from the
 * last stop before the destinations), so the whole path shows while the first events are on their way.
 */
export function withPending(flow: { nodes: SankeyNodeIn[]; links: SankeyLinkIn[] }, destinations: string[]): { nodes: SankeyNodeIn[]; links: SankeyLinkIn[] } {
  if (!flow.links.length) return flow;
  const have = new Set(flow.nodes.map((n) => n.name));
  const missing = destinations.filter((d) => !have.has(d));
  if (!missing.length) return flow;
  const ends = flow.nodes.filter((n) => !flow.links.some((l) => l.source === n.name) && n.kind !== 'dropped');
  const from = ends.find((n) => n.kind === 'cache' || n.kind === 'stream' || n.kind === 'search') ?? flow.nodes.find((n) => n.kind === 'search');
  if (!from) return flow;
  return {
    nodes: [...flow.nodes, ...missing.map((d) => ({ name: d, kind: 'destination' }))],
    links: [...flow.links, ...missing.map((d) => ({ source: from.name, target: d, value: 0 }))],
  };
}

/** The path a run takes with no events counted yet: source → hub → each destination. */
export function skeletonFlow(source: string, hub: string, destinations: string[]): { nodes: SankeyNodeIn[]; links: SankeyLinkIn[] } {
  const dests = destinations.length ? destinations : ['Destination'];
  return {
    nodes: [{ name: source, kind: 'source' }, { name: hub, kind: 'search' }, ...dests.filter((d) => d !== hub && d !== source).map((d) => ({ name: d, kind: 'destination' }))],
    links: [{ source, target: hub, value: 0 }, ...dests.filter((d) => d !== hub && d !== source).map((d) => ({ source: hub, target: d, value: 0 }))],
  };
}

/** How many particles a band carries: more for more events, at most 6. */
export const particlesFor = (value: number) => (value > 0 ? Math.min(6, 1 + Math.floor(Math.log10(value + 1))) : 0);

/** A label cut to `max` characters with an ellipsis; the full text goes in the tooltip. */
export const clip = (s: string, max = 26) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/**
 * Header text for calendar columns: minutes in an hour row, hours in a day row, days otherwise.
 */
export function calendarColLabel(i: number, colSeconds: number, rowSeconds: number): string {
  const off = i * colSeconds;
  if (i > 0 && rowSeconds > 86_400 && Math.floor(off / 86_400) === Math.floor(((i - 1) * colSeconds) / 86_400)) return '';
  if (rowSeconds <= 3600) return `:${String(Math.floor(off / 60)).padStart(2, '0')}`;
  if (rowSeconds <= 86_400) return `${String(Math.floor(off / 3600)).padStart(2, '0')}:00`;
  return `day ${Math.floor(off / 86_400) + 1}`;
}
