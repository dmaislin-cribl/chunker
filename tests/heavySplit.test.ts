// 1.3.100: a window too heavy for Cribl Search is halved instead of retried at the same size. A Search
// worker out of memory (live 2026-12-19, whole CloudTrail files in 12-hour chunks) halves it at once;
// timeouts and dropped searches after two. Retry, Retry failed and Re-run halve such chunks too.
import { describe, expect, it } from 'vitest';
import { CriblApi } from '../shared/api.ts';
import { driveRun } from '../shared/driver.ts';
import { applyCommand } from '../shared/engine.ts';
import { isHeavyFailure, isOutOfMemory, noteHeavy } from '../shared/engine/core.ts';
import { leafChunks } from '../shared/chunking.ts';
import { rerunAdvice } from '../shared/validate.ts';
import { createRun } from '../shared/runs.ts';
import { KvStore, RunStore } from '../shared/store.ts';
import type { Chunk, Run, RunConfig } from '../shared/types.ts';
import { FakeCribl } from './fakeCribl.ts';
import { config } from './helpers.ts';

const DAY = 86_400;
// The shape of the job error Cribl returned live: the worker's V8 heap dump.
const OOM = 'Error running search: <--- Last few GCs ---> [41:0x6f2c000] 512345 ms: Mark-Compact 2034.1 (2081.6) -> 2030.4 (2082.1) MB, 1640.2 / 0.0 ms allocation failure';

function setup(cfg: Partial<RunConfig> = {}) {
  const cribl = new FakeCribl();
  cribl.datasets.set('target_ds', { id: 'target_ds', rows: new Map() });
  const f = (u: string, i?: RequestInit) => cribl.fetch(u, i);
  const api = new CriblApi(f, '/api/v1');
  const store = new RunStore(new KvStore(f, '/api/v1'));
  let clock = 1_700_000_000_000;
  const now = () => clock;
  const run = createRun(config({ earliest: 0, latest: DAY, chunkSeconds: DAY, chunkLabel: '1 day', minChunkSeconds: 3600, concurrency: 1, retries: 2, ...cfg }), 'backend', 'r1', clock);
  const drive = () => driveRun('r1', { api, store, engine: 'backend', now });
  const until = async (pred: (r: Run) => boolean, max = 400) => {
    let r: Run | undefined;
    for (let i = 0; i < max; i++) {
      r = await drive();
      if (r && pred(r)) return r;
      clock += 5_000;
    }
    throw new Error(`condition not met; last status ${r?.status}`);
  };
  return { cribl, store, run, until, now };
}

/** Fails any search wider than `maxSeconds` with `reason`; narrower ones complete. */
function failWide(t: ReturnType<typeof setup>, maxSeconds: number, reason: string) {
  const widths: number[] = [];
  t.cribl.planner = (j) => {
    const w = (j.latest ?? 0) - (j.earliest ?? 0);
    widths.push(w);
    return w > maxSeconds ? { final: 'failed', reason } : { final: 'completed', count: 10 };
  };
  return widths;
}

describe('heavy windows are halved', () => {
  it('recognises the out-of-memory dump, and counts it as two heavy failures', () => {
    expect(isOutOfMemory(OOM)).toBe(true);
    expect(isOutOfMemory('JavaScript heap out of memory')).toBe(true);
    expect(isOutOfMemory('Error running search: Unable to connect to host')).toBe(false);
    expect(isHeavyFailure(OOM)).toBe(true);
    const c: Chunk = { id: 'c1', earliest: 0, latest: 10, status: 'pending', attempts: 1 };
    noteHeavy(c, OOM);
    expect(c).toMatchObject({ heavy: 2, heavyOom: true });
    const d: Chunk = { id: 'c2', earliest: 0, latest: 10, status: 'pending', attempts: 1 };
    noteHeavy(d, 'Timed out after 30 minutes.');
    noteHeavy(d, 'a syntax error');
    expect(d.heavy).toBe(1);
  });

  it('a Search run halves a window on its first out-of-memory failure, down to what fits', async () => {
    const t = setup({ delivery: 'search' });
    const widths = failWide(t, 6 * 3600, OOM);
    await t.store.saveRun(t.run);
    const done = await t.until((r) => r.status !== 'running');
    expect(done.status).toBe('completed');
    // 24 h fails, both 12 h halves fail, the four 6 h quarters complete. No window ran twice at one size.
    expect(widths.filter((w) => w > 6 * 3600)).toEqual([DAY, DAY / 2, DAY / 2]);
    expect(leafChunks(done.chunks).map((c) => c.id)).toEqual(['c1aa', 'c1ab', 'c1ba', 'c1bb']);
    expect(leafChunks(done.chunks).every((c) => c.status === 'completed')).toBe(true);
    expect(done.log.some((l) => /ran a Cribl Search worker out of memory, so it was split in half by time before its next attempt \(c1a and c1b\)/.test(l.message))).toBe(true);
  });

  it('a timeout or dropped search needs two before the window is halved', async () => {
    const t = setup({ delivery: 'search' });
    const widths = failWide(t, 12 * 3600, 'Error running search: Unable to connect to host');
    await t.store.saveRun(t.run);
    const done = await t.until((r) => r.status !== 'running');
    expect(done.status).toBe('completed');
    expect(widths.slice(0, 2)).toEqual([DAY, DAY]);
    expect(done.log.some((l) => /Timed out or dropped by Cribl Search 2 times, so it was split in half/.test(l.message))).toBe(true);
  });

  it('stops halving at the smallest chunk size, and the chunk fails as before', async () => {
    const t = setup({ delivery: 'search', minChunkSeconds: DAY / 2 });
    failWide(t, 0, OOM);
    await t.store.saveRun(t.run);
    const done = await t.until((r) => r.status !== 'running');
    // 24 h halves once into 12 h; 12 h halves would be under the minimum, so those fail after their retries.
    expect(leafChunks(done.chunks).map((c) => [c.id, c.status])).toEqual([['c1a', 'failed'], ['c1b', 'failed']]);
  });

  it('Retry failed halves an export chunk that ran out of memory instead of running it at its size again', async () => {
    // An untagged export can't be retried on its own (it may have written part of the window).
    const t = setup({ delivery: 'export', export: { kind: 'lake', datasetId: 'target_ds', lakeId: 'default', tag: false } });
    const widths = failWide(t, 12 * 3600, OOM);
    await t.store.saveRun(t.run);
    const failed = await t.until((r) => r.status !== 'running');
    expect(failed.chunks[0]).toMatchObject({ status: 'failed', heavy: 2, heavyOom: true });
    expect(rerunAdvice(failed, ['c1']).text).toMatch(/c1 failed for being too heavy for Cribl Search, so it runs as two halves by time/);
    const next = await applyCommand(failed, { id: 'k1', runId: 'r1', type: 'retryFailed', at: t.now() }, { now: t.now, engine: 'backend' } as never);
    expect(next.chunks.map((c) => [c.id, c.status])).toEqual([['c1', 'split'], ['c1a', 'pending'], ['c1b', 'pending']]);
    expect(next.log.some((l) => /split in half by time for this retry \(c1a and c1b\)/.test(l.message))).toBe(true);
    await t.store.saveRun(next);
    const done = await t.until((r) => r.status !== 'running');
    expect(leafChunks(done.chunks).every((c) => c.status === 'completed')).toBe(true);
    expect(widths.filter((w) => w === DAY)).toHaveLength(1);
  });

  it('Re-run keeps a finished chunk at its size', async () => {
    const t = setup({ delivery: 'search' });
    failWide(t, DAY, OOM);
    await t.store.saveRun(t.run);
    const done = await t.until((r) => r.status !== 'running');
    done.chunks[0].heavy = 2; // an earlier heavy attempt, then it completed
    const next = await applyCommand(done, { id: 'k2', runId: 'r1', type: 'rerunChunks', chunkIds: ['c1'], at: t.now() }, { now: t.now, engine: 'backend' } as never);
    expect(next.chunks.map((c) => c.id)).toEqual(['c1']);
  });
});
