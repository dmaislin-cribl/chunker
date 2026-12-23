// 1.3.147: a run's Search jobs: what may still be running (Force stop) and what it created (Delete runs).
import { describe, expect, it } from 'vitest';
import { createdJobIds, runningJobIds } from '../shared/run/runJobs.ts';
import type { Run } from '../shared/types.ts';

const run = {
  chunks: [
    { status: 'running', jobId: 'j1', lastJobId: 'j0' },
    { status: 'completed', jobId: 'j2' },
    { status: 'launching', jobId: 'j3' },
    { status: 'pending' },
  ],
  pendingCancels: ['p1', 'j1'],
  cache: { verifyJobId: 'v1', send: 'running', sendJobId: 's1', deliveries: [{ status: 'running', jobId: 'd1' }, { status: 'completed', jobId: 'd2' }] },
} as unknown as Run;

describe('run job ids', () => {
  it('running: live chunks, failed cancels, the cache count and a running send or delivery, once each', () => {
    expect(runningJobIds(run)).toEqual(['j1', 'j3', 'p1', 'v1', 's1', 'd1']);
    expect(runningJobIds({ ...run, cache: { ...run.cache!, send: 'completed' } } as Run)).not.toContain('s1');
  });
  it('created: every chunk attempt kept and the Lake verify and send jobs', () => {
    expect(createdJobIds(run)).toEqual(['j1', 'j0', 'j2', 'j3', 'v1', 's1']);
  });
});
