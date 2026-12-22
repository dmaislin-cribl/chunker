// 1.3.117: the visualization library's pure parts: which style each panel draws, the layouts the 2D
// styles draw (calendar, metro trains, Sankey, conveyor bins), the screen-reader sentence and the prefs.
import { describe, expect, it } from 'vitest';
import { FakeCribl } from '../shared/fakeCribl';
import { DEMO_DEFAULTS, demoConfig, simulatedRun, simWall } from '../shared/app/flowModel';
import { vizScene, type VizChunk } from '../shared/run/runViz';
import { KvStore, RunStore } from '../shared/store';
import {
  binCounts, calendarColLabel, withPending, calendarLayout, clip, lookAt, lookColor, particlesFor, riders, sankeyLayout, shade, skeletonFlow, styleFor, tallyAt,
  VIZ_COLORS, VIZ_PANELS, VIZ_STYLES, vizSummary,
} from '../shared/app/vizStyles';

const H = 3600;
const T0 = Date.UTC(2026, 0, 1);
const chunk = (i: number, o: Partial<VizChunk> = {}): VizChunk => ({ id: `c${i}`, earliest: 1_767_225_600 + i * H, latest: 1_767_225_600 + (i + 1) * H, status: 'completed', start: T0 - 60_000, end: T0 - 1000, attempts: 1, split: false, heavy: false, ...o });

describe('styleFor', () => {
  it('uses the saved style when the panel offers it, else the default', () => {
    expect(styleFor(undefined, 'newrun')).toBe('classic');
    expect(styleFor({ vizStyle: { newrun: 'metro' } }, 'newrun')).toBe('metro');
    expect(styleFor({ vizStyle: { flowtab: 'classic' } }, 'flowtab')).toBe('metro');
    expect(styleFor({ vizStyle: { system: 'river' } }, 'system')).toBe('metro');
    expect(styleFor({ vizStyle: { welcome: 'nonsense' } }, 'welcome')).toBe('classic');
  });
  it('every panel default is one of its styles, and every style has a label and blurb', () => {
    for (const p of Object.values(VIZ_PANELS)) expect(p.styles).toContain(p.default);
    for (const s of Object.values(VIZ_STYLES)) expect(s.label.length && s.blurb.length).toBeTruthy();
    expect(VIZ_PANELS.flowtab.styles).toContain('river');
    expect(VIZ_PANELS.flowtab.default).not.toBe('river');
  });
});

describe('prefs', () => {
  it('saves the choice per user and panel in the KV store and reads it back', async () => {
    const cribl = new FakeCribl();
    const store = new RunStore(new KvStore(cribl.fetch, '/api/v1'));
    const p = await store.userPrefs('ann');
    await store.saveUserPrefs('ann', { ...p, vizStyle: { ...p.vizStyle, run: 'sankey' } });
    const q = await store.userPrefs('ann');
    await store.saveUserPrefs('ann', { ...q, vizStyle: { ...q.vizStyle, flowtab: 'river' } });
    const fresh = new RunStore(new KvStore(cribl.fetch, '/api/v1'));
    const back = await fresh.userPrefs('ann');
    expect(back.vizStyle).toEqual({ run: 'sankey', flowtab: 'river' });
    expect(styleFor(back, 'run')).toBe('sankey');
    expect(styleFor(await fresh.userPrefs('bob'), 'run')).toBe('classic');
  });
});

describe('calendarLayout', () => {
  it('puts a day of hourly chunks in one row of 24 cells and shades by events', () => {
    const cs = Array.from({ length: 24 }, (_, i) => chunk(i, { events: i * 10 }));
    const L = calendarLayout(cs, T0);
    expect(L.rowSeconds).toBe(86_400);
    expect(L.cols).toBe(24);
    expect(L.rows).toBe(1);
    expect(L.cells).toHaveLength(24);
    expect(L.peak).toBe(230);
    expect(shade(230, L.peak)).toBe(1);
    expect(shade(0, L.peak)).toBe(0);
    expect(shade(10, L.peak)).toBeGreaterThan(0.3);
  });
  it('a week of hours is 7 rows; shared cells show the worst state', () => {
    const cs = Array.from({ length: 168 }, (_, i) => chunk(i, i === 30 ? { status: 'failed' } : {}));
    const L = calendarLayout(cs, T0);
    expect(L.rows).toBe(7);
    expect(L.cells.find((c) => c.row === 1 && c.col === 6)?.look).toBe('failed');
    const tight = calendarLayout(cs, T0, 50);
    expect(tight.rows * tight.cols).toBeLessThanOrEqual(50);
    expect(tight.cells.some((c) => c.ids.length > 1 && c.look === 'failed')).toBe(true);
  });
  it('is empty with no chunks', () => {
    expect(calendarLayout([], T0).cells).toEqual([]);
  });
  it('labels columns by minute, hour or day', () => {
    expect(calendarColLabel(2, 300, 3600)).toBe(':10');
    expect(calendarColLabel(6, 3600, 86_400)).toBe('06:00');
    expect(calendarColLabel(3, 86_400, 7 * 86_400)).toBe('day 4');
    expect(calendarColLabel(1, 21_600, 7 * 86_400)).toBe('');
    expect(calendarColLabel(4, 21_600, 7 * 86_400)).toBe('day 2');
  });
});

describe('riders, tally and the summary', () => {
  const cs: VizChunk[] = [
    chunk(0, { start: T0, end: T0 + 60_000, events: 100 }),
    chunk(1, { start: T0, end: T0 + 60_000, events: 50 }),
    chunk(2, { status: 'running', start: T0 + 60_000, end: undefined, lane: 1, attempts: 2 }),
    chunk(3, { status: 'running', start: T0 + 90_000, end: undefined, lane: 0 }),
    chunk(4, { status: 'pending', start: undefined, end: undefined }),
    chunk(5, { status: 'failed', start: T0, end: T0 + 1000 }),
  ];
  const t = T0 + 120_000;
  it('places running chunks on their lanes by how long they ran against a typical chunk', () => {
    const r = riders(cs, t);
    expect(r.map((x) => x.id)).toEqual(['c3', 'c2']);
    expect(r[0]!.at).toBeCloseTo(0.5, 1);
    expect(r[1]!.at).toBe(0.95);
    expect(r[1]!.retry).toBe(true);
    expect(lookAt(cs[2]!, t)).toBe('retry');
  });
  it('counts states and events done, and says so in one sentence', () => {
    expect(tallyAt(cs, t)).toMatchObject({ done: 2, running: 2, waiting: 1, failed: 1, retried: 1, events: 150 });
    expect(vizSummary(cs, t, 'Lake dataset a', ['Splunk', 'S3'])).toBe('6 chunks from Lake dataset a to Splunk, S3, 2 done, 2 running, 1 waiting, 1 failed, 1 retried, 150 events done so far.');
    expect(vizSummary([], t, 'x', [])).toContain('to the destination');
  });
});

describe('sankeyLayout', () => {
  it('lays columns by distance from the source, bands as wide as their events', () => {
    const flow = {
      nodes: [{ name: 'src', kind: 'source' }, { name: 'Cribl Search', kind: 'search' }, { name: 'A', kind: 'destination' }, { name: 'B', kind: 'destination' }],
      links: [{ source: 'src', target: 'Cribl Search', value: 300 }, { source: 'Cribl Search', target: 'A', value: 200 }, { source: 'Cribl Search', target: 'B', value: 100 }],
    };
    const L = sankeyLayout(flow, skeletonFlow('src', 'Cribl Search', []), { width: 900, height: 300 });
    expect(L.empty).toBe(false);
    expect(L.cols).toBe(3);
    const n = Object.fromEntries(L.nodes.map((x) => [x.name, x]));
    expect(n.src!.col).toBe(0);
    expect(n.A!.col).toBe(2);
    expect(n.src!.value).toBe(300);
    const a = L.links.find((l) => l.target === 'A')!;
    const b = L.links.find((l) => l.target === 'B')!;
    expect(a.width / b.width).toBeCloseTo(2, 5);
    for (const x of L.nodes) { expect(x.y).toBeGreaterThanOrEqual(0); expect(x.y + x.h).toBeLessThanOrEqual(300.01); }
  });
  it('draws the skeleton path as hairlines before any events', () => {
    const L = sankeyLayout({ nodes: [], links: [] }, skeletonFlow('src', 'Cribl Search', ['A', 'B']));
    expect(L.empty).toBe(true);
    expect(L.links).toHaveLength(3);
    expect(L.nodes.map((x) => x.name)).toEqual(['src', 'Cribl Search', 'A', 'B']);
  });
  it('shows destinations no events reached yet as hairlines from the last stop', () => {
    const flow = {
      nodes: [{ name: 'src', kind: 'source' }, { name: 'Cribl Search', kind: 'search' }, { name: 'Lake cache c', kind: 'cache' }],
      links: [{ source: 'src', target: 'Cribl Search', value: 300 }, { source: 'Cribl Search', target: 'Lake cache c', value: 300 }],
    };
    const f = withPending(flow, ['Splunk', 'S3']);
    expect(f.links.slice(2)).toEqual([{ source: 'Lake cache c', target: 'Splunk', value: 0 }, { source: 'Lake cache c', target: 'S3', value: 0 }]);
    const L = sankeyLayout(f, skeletonFlow('src', 'Cribl Search', []), { width: 900, height: 300 });
    expect(L.links.filter((l) => l.hair).map((l) => l.target)).toEqual(['Splunk', 'S3']);
    expect(Math.max(...L.nodes.map((n) => n.h))).toBeLessThanOrEqual(300 * 0.6);
    expect(withPending({ nodes: [], links: [] }, ['A']).links).toEqual([]);
  });
  it('particles grow with events, at most 6', () => {
    expect(particlesFor(0)).toBe(0);
    expect(particlesFor(5)).toBe(1);
    expect(particlesFor(1e12)).toBe(6);
  });
});

describe('bins, labels and colours', () => {
  it('splits events across destinations without losing any', () => {
    expect(binCounts(10, [1, 1, 1])).toEqual([4, 3, 3]);
    expect(binCounts(0, [1, 2])).toEqual([0, 0]);
    expect(binCounts(7, [])).toEqual([]);
  });
  it('clips long labels', () => {
    expect(clip('short')).toBe('short');
    expect(clip('a'.repeat(40), 10)).toHaveLength(10);
  });
  it('uses the validated palette in both modes, grey for waiting', () => {
    for (const mode of ['light', 'dark'] as const) {
      const p = VIZ_COLORS[mode];
      expect(new Set([p.done, p.running, p.failed, p.retry]).size).toBe(4);
      expect(lookColor('waiting', p)).toBe(p.neutral);
      expect(lookColor('canceled', p)).toBe(p.neutral);
      for (const c of [p.done, p.running, p.failed, p.retry, p.neutral, ...p.series]) expect(c).toMatch(/^#[0-9a-f]{6}$/);
    }
    expect(VIZ_COLORS.light.series).toEqual(['#257de0', '#f47230', '#00b894', '#f2a600']);
    expect(VIZ_COLORS.dark.series).toEqual(['#338ced', '#e76624', '#00a888', '#d28e05']);
  });
});

describe('a simulated run as a scene', () => {
  it('moves from all waiting to all done, with trains while it runs', () => {
    const cfg = demoConfig({ ...DEMO_DEFAULTS, days: 7, chunkSeconds: 21_600, concurrency: 4 });
    const at = (t: number) => vizScene(simulatedRun(cfg, t), simWall(t));
    const s0 = at(0);
    expect(s0.chunks).toHaveLength(28);
    expect(tallyAt(s0.chunks, simWall(0)).waiting).toBe(28);
    const mid = at(0.35);
    const n = tallyAt(mid.chunks, simWall(0.35));
    expect(n.done).toBeGreaterThan(0);
    expect(n.running).toBeGreaterThan(0);
    expect(n.running).toBeLessThanOrEqual(4);
    expect(riders(mid.chunks, simWall(0.35)).length).toBe(n.running);
    const end = at(1);
    expect(tallyAt(end.chunks, simWall(1)).done).toBe(28);
    expect(calendarLayout(end.chunks, simWall(1)).cells.every((c) => c.look === 'done')).toBe(true);
  });
});
