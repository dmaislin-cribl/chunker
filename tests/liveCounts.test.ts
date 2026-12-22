// 1.3.102: running chunks show events so far where their jobs keep the events (live: results grow while
// an export with tee=true runs; sendMetrics.eventsOut stays 0 until it ends). 1.3.105: without tee,
// totalMetrics.eventsOut, which grows while the job runs.
import { describe, expect, it } from 'vitest';
import { LIVE_COUNT_MAX, liveCountApplies, liveCountJobs, liveCountSource } from '../shared/run/liveCounts.ts';
import { CriblApi } from '../shared/api.ts';

describe('live event counts', () => {
  it('applies where the job keeps its events', () => {
    expect(liveCountApplies({ delivery: 'search' })).toBe(true);
    expect(liveCountApplies({ delivery: 'export', export: { tee: true } as never })).toBe(true);
    expect(liveCountApplies({ delivery: 'export', export: { tee: false } as never })).toBe(false);
    expect(liveCountApplies({ delivery: 'lake', lake: { tee: true } as never })).toBe(true);
    expect(liveCountApplies({ delivery: 'direct', send: { tee: false } as never })).toBe(false);
    expect(liveCountApplies({ delivery: 'collect' })).toBe(false);
  });
  it('reads only running chunks with a job, at most a few', () => {
    const chunks = [{ status: 'running', jobId: 'a' }, { status: 'pending' }, { status: 'completed', jobId: 'b' }, { status: 'running' }] as never[];
    expect(liveCountJobs(chunks)).toEqual(['a']);
    expect(liveCountJobs(Array.from({ length: 20 }, (_, i) => ({ status: 'running', jobId: `j${i}` })) as never[])).toHaveLength(LIVE_COUNT_MAX);
  });
  // 1.3.105: without tee the job's results hold only the export's status rows, so metrics are read.
  it('reads exports and sends without tee from the job metrics', () => {
    expect(liveCountSource({ delivery: 'export', export: { tee: false } as never })).toBe('metrics');
    expect(liveCountSource({ delivery: 'lake', lake: { tee: false } as never })).toBe('metrics');
    expect(liveCountSource({ delivery: 'direct', send: {} as never })).toBe('metrics');
    expect(liveCountSource({ delivery: 'export', export: { tee: true } as never })).toBe('results');
    expect(liveCountSource({ delivery: 'search' })).toBe('results');
    expect(liveCountSource({ delivery: 'collect' })).toBe('collect');
  });
  it('takes totalMetrics.eventsOut, not sendMetrics (0 while running, live)', async () => {
    // Shape seen live 2026-12-19 for a running Lake export.
    const body = { items: [{ metrics: { totalMetrics: { eventsIn: 554, eventsOut: 271, bytesIn: 3048733 }, sendMetrics: { eventsOut: 0, droppedEvents: 0 } } }] };
    const api = new CriblApi((async () => new Response(JSON.stringify(body))) as never, 'https://x/api/v1');
    expect(await api.jobEventsOut('j1')).toBe(271);
    const none = new CriblApi((async () => new Response(JSON.stringify({ items: [{ metrics: {} }] }))) as never, 'https://x/api/v1');
    expect(await none.jobEventsOut('j1')).toBeUndefined();
  });
});
