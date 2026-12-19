// 1.3.102: running chunks show events so far where their jobs keep the events (live: results grow while
// an export with tee=true runs; eventsOut stays 0 until it ends).
import { describe, expect, it } from 'vitest';
import { LIVE_COUNT_MAX, liveCountApplies, liveCountJobs } from '../shared/liveCounts.ts';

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
});
