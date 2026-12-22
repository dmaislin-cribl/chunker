// Batched status (1.3.58). A run set to 24 at a time ran about 4 at once on a live Leader: each running
// search cost one or two status calls of the server-side engine's 25 a minute. Now one job-list call
// (filtered by id) checks them all, and each chunk keeps Cribl's own run time.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequest } from '../backend/engine.ts';
import { CriblApi } from '../shared/api.ts';
import { createRun } from '../shared/run/runs.ts';
import { KvStore, RunStore } from '../shared/store.ts';
import { FakeCribl } from './fakeCribl.ts';
import { config } from './helpers.ts';

const ctx = { appId: 'chunker', invocationId: 'inv-1' };
async function tick() {
  const p = onRequest(new Request('https://leader.test/endpoints/engine', { method: 'POST', body: JSON.stringify({ scheduleId: 'engine-tick', scheduledFor: new Date().toISOString() }) }), ctx);
  for (let i = 0; i < 20; i++) await vi.advanceTimersByTimeAsync(10_000);
  return (await p).json();
}

describe('batched job status', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('reads many jobs in one call, with cancels and Cribl run time', async () => {
    const cribl = new FakeCribl();
    cribl.planner = () => ({ polls: 0, final: 'completed', count: 5, ranMs: 7000 });
    const api = new CriblApi(cribl.fetch, '/api/v1');
    const a = await api.createJob('dataset="x"', 0, 60);
    const b = await api.createJob('dataset="x"', 60, 120);
    cribl.cancelInSearch(b);
    const st = await api.jobStates([a, b, 'gone']);
    expect(st.get(a)).toEqual({ status: 'completed', ranMs: 7000 });
    expect(st.get(b)?.status).toBe('canceled');
    expect(st.has('gone')).toBe(false);
    expect(cribl.listPolls).toBe(1);
  });

  it('a 24-at-a-time server-side run finishes about twice as many chunks per minute', async () => {
    const cribl = new FakeCribl();
    cribl.planner = () => ({ polls: 0, final: 'completed', count: 3700, ranMs: 6000 });
    vi.stubGlobal('fetch', cribl.fetch);
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 11, 6, 12, 3));
    const store = new RunStore(new KvStore(cribl.fetch, '/api/v1'));
    // Search sharing (1.3.90) reads Search history once per check (one call); tests/sharing.test.ts
    // counts it. This test measures status batching alone.
    await store.saveSettings({ ...(await store.settings()), sharingMode: 'off' });
    // Started from New run, which records Cribl's limit (1.3.74).
    await store.saveRun({ ...createRun(config({ earliest: 0, latest: 720 * 120, chunkSeconds: 120, concurrency: 24, delivery: 'search', tuneConcurrency: false } as never), 'backend', 'r1', Date.now()), searchCap: { at: Date.now(), limit: 1000, setBy: 'test' } });
    for (let t = 0; t < 6; t++) {
      const r = await tick();
      expect(r.calls).toBeLessThanOrEqual(25);
      vi.setSystemTime(Date.now() + 60_000);
    }
    const run = (await store.getRun('r1'))!;
    const done = run.chunks.filter((c) => c.status === 'completed');
    // 1.3.57 finished 11 in these 6 ticks (the live run showed the same: 11 done, 4 running). From
    // 1.3.59 the first busy tick also reads the workspace's call limit (one call; unknown here, so 25).
    expect(done.length).toBeGreaterThanOrEqual(18);
    expect(cribl.statusPolls).toBe(0);
    expect(done.every((c) => c.criblMs === 6000)).toBe(true);
  });
});
