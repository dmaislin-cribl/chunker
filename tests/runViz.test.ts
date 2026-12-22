// The Flow tab's data layer (shared/run/runViz.ts, 1.3.112), on the finished showcase run preview seeds.
import { describe, expect, it } from 'vitest';
import { FakeCribl } from '../shared/fakeCribl';
import { newMemory, seedPreview, type Providers } from '../shared/preview';
import { architecture, assignLanes, density, eventFlow, runClock, stateAt, throughput, vizChunks, type VizChunk } from '../shared/run/runViz';
import type { Run } from '../shared/types';

function showcase(): Run {
  const cribl = new FakeCribl();
  seedPreview(cribl, new Map() as Providers, newMemory());
  return JSON.parse(String(cribl.kv.get('runs/doc/preview_flow_run'))) as Run;
}

const chunk = (id: string, start: number, end?: number): VizChunk =>
  ({ id, earliest: 0, latest: 1, status: end ? 'completed' : 'running', start, end, attempts: 1 }) as VizChunk;

describe('run visualizations', () => {
  it('puts the showcase run on 4 lanes, never two searches on one lane at once', () => {
    const run = showcase();
    const cs = vizChunks(run, run.finishedAt!);
    expect(cs).toHaveLength(28);
    expect(Math.max(...cs.map((c) => c.lane!)) + 1).toBe(4);
    for (const a of cs) for (const b of cs) {
      if (a === b || a.lane !== b.lane) continue;
      expect(a.end! <= b.start! || b.end! <= a.start!).toBe(true);
    }
  });

  it('greedy lanes reuse a lane once its search ended', () => {
    const cs = [chunk('a', 0, 10), chunk('b', 5, 20), chunk('c', 10, 30)];
    expect(assignLanes(cs, 100)).toBe(2);
    expect(cs.map((c) => c.lane)).toEqual([0, 1, 0]);
  });

  it('states follow the clock: waiting, running, then the final status', () => {
    const c = chunk('a', 100, 200);
    expect(stateAt(c, 50)).toBe('waiting');
    expect(stateAt(c, 150)).toBe('running');
    expect(stateAt(c, 250)).toBe('done');
  });

  it('clock, throughput and density cover the run and add up', () => {
    const run = showcase();
    const now = run.finishedAt!;
    const cs = vizChunks(run, now);
    const { t0, t1 } = runClock(run, cs, now);
    expect(t0).toBeLessThanOrEqual(Math.min(...cs.map((c) => c.start!)));
    expect(t1).toBeGreaterThanOrEqual(Math.max(...cs.map((c) => c.end!)));
    const tp = throughput(run, cs, 120, now);
    const total = tp.rate.reduce((s, r) => s + r * (tp.stepMs / 1000), 0);
    const found = cs.reduce((s, c) => s + (c.events ?? 0), 0);
    expect(total / found).toBeGreaterThan(0.98);
    expect(total / found).toBeLessThan(1.02);
    const d = density(run, cs, 96);
    expect(d.values).toHaveLength(96);
    // The failed chunk's window has no events counted: some slices are not covered.
    expect(d.values.some((v) => v === null)).toBe(true);
    const counted = d.values.reduce<number>((s, v) => s + (v ?? 0), 0);
    expect(Math.abs(counted - found) / found).toBeLessThan(0.02);
  });

  it('event flow and architecture name the source, Search and the Lake dataset', () => {
    const run = showcase();
    const cs = vizChunks(run, run.finishedAt!);
    const flow = eventFlow(run, cs);
    expect(flow.nodes.map((n) => n.name)).toEqual(['firewall_logs', 'Cribl Search', 'Lake firewall_archive']);
    expect(flow.links[0]!.value).toBe(cs.reduce((s, c) => s + (c.events ?? 0), 0));
    const arch = architecture(run, cs);
    expect(arch.nodes.map((n) => n.kind)).toEqual(['source', 'search', 'dataset']);
    expect(arch.edges.every((e) => !e.active)).toBe(true);
  });
});
