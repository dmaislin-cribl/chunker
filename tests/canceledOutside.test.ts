// A run's search canceled in Cribl Search (or a Collector job canceled in Stream), not by the app's
// Stop: the run stops as a whole, cancels its other searches and ends canceled, with no failed chunk
// and no failure alert. Cribl reports such a search as `completed` with completionInfo "User canceled
// execution" (seen live 2026-12-15), which the app must not count as a finished chunk.
import { describe, expect, it } from 'vitest';
import { CriblApi, isCanceledInfo } from '../shared/api.ts';
import { driveRun } from '../shared/app/driver.ts';
import { ALERT_SEARCH_PREFIX } from '../shared/ids.ts';
import { createRun } from '../shared/run/runs.ts';
import { KvStore, RunStore } from '../shared/store.ts';
import type { RunConfig } from '../shared/types.ts';
import { FakeCribl } from './fakeCribl.ts';
import { config } from './helpers.ts';

const email = { id: 'system_email', type: 'smtp' as const, to: 'ops@example.com' };

function setup(cfg: Partial<RunConfig>) {
  const cribl = new FakeCribl();
  cribl.planner = () => ({ polls: 50, final: 'completed', count: 5 });
  const api = new CriblApi(cribl.fetch, '/api/v1');
  const store = new RunStore(new KvStore(cribl.fetch, '/api/v1'));
  let clock = 1_700_000_000_000;
  const drive = async () => {
    const r = await driveRun('r1', { api, store, engine: 'backend', now: () => clock });
    clock += 60_000;
    return r!;
  };
  return { cribl, api, store, drive, run: createRun(config(cfg), 'backend', 'r1', clock) };
}

describe('a search canceled in Cribl Search', () => {
  it('reads Cribl\'s completed-but-canceled job as canceled', async () => {
    expect(isCanceledInfo('User canceled execution')).toBe(true);
    expect(isCanceledInfo('Search queue limit reached')).toBe(true);
    expect(isCanceledInfo('Exceeded the maximum results')).toBe(false);
    const t = setup({});
    const id = await t.api.createJob('dataset="x"', 0, 10);
    t.cribl.cancelInSearch(id);
    expect(t.cribl.jobs.get(id)?.status).toBe('completed');
    expect((await t.api.jobState(id)).status).toBe('canceled');
  });

  it('stops the whole run: other searches canceled, nothing failed, no failure alert', async () => {
    const t = setup({ latest: 1_000 + 6 * 86_400, concurrency: 2, alert: { events: ['failure', 'success'], notify: [email] } });
    await t.store.saveRun(t.run);
    await t.drive(); // launches two chunks
    const running = (await t.store.getRun('r1'))!.chunks.filter((c) => c.status === 'running');
    expect(running).toHaveLength(2);
    t.cribl.cancelInSearch(running[0].jobId!);
    for (let i = 0; i < 3; i++) await t.drive();
    const r = (await t.store.getRun('r1'))!;
    expect(r.status).toBe('canceled');
    expect(r.chunks.some((c) => c.status === 'failed')).toBe(false);
    expect(r.chunks.every((c) => c.status === 'canceled')).toBe(true);
    expect(r.chunks.find((c) => c.id === running[0].id)?.error).toMatch(/Canceled in Cribl Search \(User canceled execution\)/);
    // The other running search was canceled by the app, and no more were started.
    expect(t.cribl.jobs.get(running[1].jobId!)?.canceled).toBe(true);
    expect(t.cribl.jobs.size).toBe(2);
    expect(r.log.some((l) => /was canceled in Cribl Search, so the run stopped too instead of failing/.test(l.message))).toBe(true);
    expect(r.stoppedOutside).toMatchObject({ jobId: running[0].jobId, what: 'search' });
    // Canceled runs don't send the failure alert.
    expect([...t.cribl.saved.keys()].filter((k) => k.startsWith(ALERT_SEARCH_PREFIX))).toEqual([]);
    expect(r.log.some((l) => l.level === 'error')).toBe(false);
  });

  it('Retry runs what didn\'t finish and clears the notice', async () => {
    const t = setup({ concurrency: 1 });
    await t.store.saveRun(t.run);
    await t.drive();
    const first = (await t.store.getRun('r1'))!.chunks.find((c) => c.status === 'running')!;
    t.cribl.cancelInSearch(first.jobId!);
    await t.drive();
    const stopped = (await t.store.getRun('r1'))!;
    expect(stopped.status).toBe('canceled');
    await t.store.queueCommand({ id: 'retry1', runId: 'r1', type: 'retry', at: Date.now() + 1e12, by: 'ops' });
    t.cribl.planner = () => ({ polls: 0, final: 'completed', count: 5 });
    await t.drive();
    const r = (await t.store.getRun('r1'))!;
    expect(r.status).toBe('running');
    expect(r.stoppedOutside).toBeUndefined();
  });

  it('a full search queue is still throttling, not a stop', async () => {
    const t = setup({ concurrency: 1 });
    await t.store.saveRun(t.run);
    t.cribl.planner = (_j, n) => (n === 0 ? { polls: 0, final: 'canceled', reason: 'Search queue limit reached' } : { polls: 0, final: 'completed', count: 5 });
    for (let i = 0; i < 6; i++) await t.drive();
    const r = (await t.store.getRun('r1'))!;
    expect(r.status).not.toBe('canceled');
    expect(r.stoppedOutside).toBeUndefined();
  });

  it('the app\'s own Stop still reads as a Stop', async () => {
    const t = setup({});
    await t.store.saveRun(t.run);
    await t.drive();
    await t.store.queueCommand({ id: 's1', runId: 'r1', type: 'stop', at: 1_700_000_000_000, by: 'ops' });
    await t.drive();
    const r = (await t.store.getRun('r1'))!;
    expect(r.status).toBe('canceled');
    expect(r.stoppedOutside).toBeUndefined();
    expect(r.log.some((l) => /^Stopped by ops\./.test(l.message))).toBe(true);
  });
});
