// The tick's call budget follows the workspace's limit (1.3.59). A run set to 30 at a time started 7
// searches in its first minute on a live Leader that allows the app backend 100 calls a minute: the
// engine used only 25 of them. Throughput tuning also climbed one search per 5-minute window.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onRequest, resetCallLimit } from '../backend/engine.ts';
import { CALL_BUDGET_PER_TICK, callBudgetFor } from '../backend/env.ts';
import { CriblApi } from '../shared/api.ts';
import { flowStep, tuneFlow } from '../shared/app/flow.ts';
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

async function setup(limit: number | undefined, callbackLimit?: number) {
  const cribl = new FakeCribl();
  cribl.appCallLimit = limit;
  cribl.callbackLimit = callbackLimit;
  cribl.planner = () => ({ polls: 2, final: 'completed', count: 100, ranMs: 20_000 });
  vi.stubGlobal('fetch', cribl.fetch);
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2026, 11, 6, 12, 3));
  const store = new RunStore(new KvStore(cribl.fetch, '/api/v1'));
  // Started from New run, which records Cribl's limit (1.3.74), so the first tick spends no calls reading it.
  await store.saveRun({ ...createRun(config({ earliest: 0, latest: 60 * 120, chunkSeconds: 60, concurrency: 30, delivery: 'search', tuneConcurrency: false } as never), 'backend', 'r1', Date.now()), searchCap: { at: Date.now(), limit: 1000, setBy: 'test' } });
  return { cribl, store };
}

describe('call budget per tick', () => {
  beforeEach(() => resetCallLimit());
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); resetCallLimit(); });

  it('is 45% of the workspace limit, within bounds', () => {
    expect(callBudgetFor(undefined)).toBe(CALL_BUDGET_PER_TICK);
    expect(callBudgetFor(30)).toBe(25);
    expect(callBudgetFor(50)).toBe(25);
    expect(callBudgetFor(100)).toBe(45);
    expect(callBudgetFor(10)).toBe(5);
    expect(callBudgetFor(1000)).toBe(300);
  });

  it('reads apps.appBackendMaxCallbacksPerInstallation', async () => {
    const cribl = new FakeCribl();
    cribl.appCallLimit = 100;
    expect(await new CriblApi(cribl.fetch, '/api/v1').appCallLimit()).toBe(100);
    cribl.appCallLimit = undefined;
    await expect(new CriblApi(cribl.fetch, '/api/v1').appCallLimit()).rejects.toThrow();
  });

  it('a 30-at-a-time run starts 25 or more in its first minute and all 30 in its second when the workspace allows 100 calls', async () => {
    const { store } = await setup(100, 100);
    const r = await tick();
    expect(r.calls).toBeLessThanOrEqual(45);
    expect(r.calls).toBeGreaterThan(25);
    const started = (await store.getRun('r1'))!.chunks.filter((c) => c.jobId).length;
    expect(started).toBeGreaterThanOrEqual(25); // 1.3.58: 7, as on the live run
    vi.setSystemTime(Date.now() + 60_000);
    await tick();
    const run = (await store.getRun('r1'))!;
    // Every slot was used: 30 or more searches started over the two minutes.
    expect(run.chunks.filter((c) => c.attempts > 0).length).toBeGreaterThanOrEqual(30);
  });

  it('stays at 25 when the limit cannot be read (and started fewer)', async () => {
    const { store } = await setup(undefined);
    const r = await tick();
    expect(r.calls).toBeLessThanOrEqual(25);
    const run = (await store.getRun('r1'))!;
    expect(run.chunks.filter((c) => c.jobId).length).toBeLessThan(30);
  });

  it('falls back to 25 after the callback limiter answers 429', async () => {
    // Says 100, but the limiter really allows 40: the next ticks go back to the safe budget.
    await setup(100, 40);
    await tick();
    vi.setSystemTime(Date.now() + 60_000);
    const r = await tick();
    expect(r.calls).toBeLessThanOrEqual(25);
  });
});

describe('throughput tuning steps', () => {
  it('climbs by about a quarter while it helps, and steps back to the last level that did', () => {
    expect([1, 4, 15, 19, 24].map(flowStep)).toEqual([1, 1, 4, 5, 6]);
    const run = createRun(config({ earliest: 0, latest: 3600 * 10, chunkSeconds: 60, concurrency: 30, tuneConcurrency: true } as never), 'backend', 'r', 0);
    let now = 0;
    let moved = 0;
    // Each finished chunk moves `per` events; we fake finished chunks and their counts.
    const finish = (n: number, per: number) => {
      for (const c of run.chunks.filter((x) => x.status === 'pending').slice(0, n)) {
        c.status = 'completed';
        c.completedAt = now;
        c.eventCount = per;
        moved += per;
      }
    };
    expect(tuneFlow(run, now, true).limit).toBe(15);
    const step = (n: number, per: number) => {
      now += 6 * 60_000;
      finish(n, per);
      return tuneFlow(run, now, true).limit;
    };
    expect(step(15, 100)).toBe(19);
    expect(step(19, 100)).toBe(24);
    // 24 at a time moved no more than 19 did: back to 19, and hold.
    expect(step(19, 100)).toBe(19);
    expect(moved).toBeGreaterThan(0);
  });
});
