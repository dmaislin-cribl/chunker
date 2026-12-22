// 1.3.80: where a paused or stopped run picks up. Pause lets running searches finish, so Resume
// carries on at the next chunk; Stop cuts searches off, and Retry then picks up exactly (tagged
// exports), re-runs cleanly (Lake cache) or asks first (deliveries that could duplicate).
import { describe, expect, it } from 'vitest';
import { applyCommand } from '../shared/engine.ts';
import type { EngineDeps } from '../shared/engine/core.ts';
import { clockText, nextStartAt, pausesNote, pickUpPoint, stopPickUp, stoppedChunks } from '../shared/plan/pickUp.ts';
import { createRun } from '../shared/run/runs.ts';
import type { Command, Run, RunConfig } from '../shared/types.ts';
import { validateRun } from '../shared/run/validate.ts';
import { config } from './helpers.ts';

const T0 = 1_700_000_000_000;
let clock = T0;
const canceled: string[] = [];
const deps = { now: () => clock, api: { cancelJob: async (id: string) => { canceled.push(id); return true; } } } as unknown as EngineDeps;
let n = 0;
const cmd = (type: Command['type'], extra: Partial<Command> = {}): Command => ({ id: `c${n++}`, runId: 'r1', type, at: clock, by: 'me', ...extra });

/** A running run: chunk 0 done, chunk 1 running (job j1, attempt tag t1), the rest waiting. */
function midRun(cfg: Partial<RunConfig>): Run {
  const run = createRun(config(cfg), 'backend', 'r1', T0 - 60_000);
  run.status = 'running';
  run.activatedAt = T0 - 60_000;
  const [a, b] = run.chunks;
  Object.assign(a, { status: 'completed', attempts: 1, eventCount: 120 });
  Object.assign(b, { status: 'running', attempts: 1, jobId: 'j1', cacheTag: 't1', startedAt: T0 - 5_000 });
  return run;
}

describe('pick up after Stop (1.3.80)', () => {
  it('a tagged export keeps the stopped attempt\'s tag, so Retry counts what it wrote and writes only the rest', async () => {
    const run = midRun({ delivery: 'export', export: { kind: 'lake', datasetId: 'ds', lakeId: 'default', tag: true, keyField: 'eventID' } });
    expect(stopPickUp(run)).toBe('exact');
    const stopped = await applyCommand(run, cmd('stop'), deps);
    const c = stopped.chunks[1];
    expect(canceled).toContain('j1');
    expect(c).toMatchObject({ status: 'canceled', skipTags: ['t1'], keptTags: ['t1'] });
    expect(c.stoppedMidway).toBe(clock);
    expect(c.cacheTag).toBeUndefined();
    expect(stoppedChunks(stopped).map((x) => x.id)).toEqual([c.id]);
    clock += 60_000;
    const retried = await applyCommand(stopped, cmd('retry'), deps);
    const r = retried.chunks[1];
    expect(r.status).toBe('pending');
    expect(r.resume).toEqual({}); // counts what t1 wrote before the next attempt
    expect(r.stoppedMidway).toBeUndefined();
    expect(retried.chunks[0].status).toBe('completed');
  });

  it('Direct to Stream: Retry can leave the cut-off chunk stopped, so nothing arrives twice', async () => {
    const run = midRun({ delivery: 'direct' });
    expect(stopPickUp(run)).toBe('duplicates');
    const stopped = await applyCommand(run, cmd('stop'), deps);
    const id = stopped.chunks[1].id;
    clock += 60_000;
    const skipped = await applyCommand(stopped, cmd('retry', { skipStopped: true }), deps);
    expect(skipped.chunks.find((c) => c.id === id)?.status).toBe('canceled');
    expect(skipped.chunks.filter((c) => c.id !== id && c.status !== 'completed').every((c) => c.status === 'pending')).toBe(true);
    expect(skipped.log.some((l) => /Left 1 chunk that Stop cut off part-way as stopped/.test(l.message))).toBe(true);
    const again = await applyCommand(stopped, cmd('retry'), deps);
    expect(again.chunks.find((c) => c.id === id)?.status).toBe('pending');
  });

  it('a Lake cache run re-runs cleanly (only the newest attempt counts), and skipStopped changes nothing', async () => {
    const run = midRun({ delivery: 'lake' });
    expect(stopPickUp(run)).toBe('clean');
    const stopped = await applyCommand(run, cmd('stop'), deps);
    clock += 60_000;
    const retried = await applyCommand(stopped, cmd('retry', { skipStopped: true }), deps);
    expect(retried.chunks[1].status).toBe('pending');
  });
});

describe('pick up after Pause (1.3.80)', () => {
  it('Resume records the chunk it picks up at; Validation says nothing ran twice', async () => {
    const run = midRun({ delivery: 'lake' });
    const paused = await applyCommand(run, cmd('pause'), deps);
    expect(paused.pauses).toEqual([{ at: clock }]);
    // the running chunk finishes while paused (Pause never cuts a search off)
    Object.assign(paused.chunks[1], { status: 'completed', eventCount: 80 });
    delete paused.chunks[1].jobId;
    const at = pickUpPoint(paused);
    expect(at).toMatchObject({ done: 2, events: 200, running: 0 });
    expect(at.next?.id).toBe(paused.chunks[2].id);
    clock += 120_000;
    const resumed = await applyCommand(paused, cmd('resume'), deps);
    expect(resumed.pauses?.[0]).toMatchObject({ resumedAt: clock, nextChunk: paused.chunks[2].id, doneBefore: 2 });
    expect(resumed.log.at(-1)?.message).toMatch(/picking up at .*nothing runs twice/);
    expect(pausesNote(resumed)).toMatch(/Paused and resumed once; each Resume carried on at the next waiting chunk/);
    expect(validateRun(resumed).find((c) => c.id === 'coverage')?.detail).toMatch(/nothing was searched twice or skipped/);
  });
});

describe('stopwatch (1.3.80)', () => {
  it('counts down the engine\'s own pause after a chunk, and hides when nothing waits', () => {
    const run = midRun({ delivery: 'export', export: { kind: 'lake', datasetId: 'ds', lakeId: 'default', tag: true }, pauseSeconds: 10, waitForEach: true });
    run.chunks[1].status = 'completed';
    run.lastFinishedAt = T0;
    expect(nextStartAt(run, T0 + 3_000)).toBe(T0 + 10_000);
    expect(nextStartAt(run, T0 + 10_000)).toBeUndefined();
    expect(nextStartAt({ ...run, status: 'paused' }, T0 + 3_000)).toBeUndefined();
    run.chunks[2].status = 'running';
    expect(nextStartAt(run, T0 + 3_000)).toBeUndefined();
    expect(clockText(7_000)).toBe('0:07');
    expect(clockText(6_100)).toBe('0:07');
    expect(clockText(65_000)).toBe('1:05');
  });
});

describe('dataset lists (1.3.80)', () => {
  it('leave out cribl_internal_logs, cribl_lookups and cache datasets', async () => {
    const { listedDataset } = await import('../shared/ids.ts');
    expect(['cribl_internal_logs', 'cribl_lookups', 'SearchChunker2_Cache_r1', 'cribl_metrics', 'cloudtrail'].filter(listedDataset)).toEqual(['cribl_metrics', 'cloudtrail']);
  });
});

describe('a dataset a run is sending to can\'t be deleted (1.3.80)', () => {
  it('lists every dataset a run writes to, and refuses the delete with the run named', async () => {
    const { datasetsWrittenBy, deletability, WRITING_STATUSES } = await import('../shared/sources/datasets.ts');
    expect(datasetsWrittenBy({ export: { kind: 'lake', datasetId: 'a', lakeId: 'default', tag: false } })).toEqual(['a']);
    expect(datasetsWrittenBy({ lake: { datasetId: 'cache', destinations: [{ id: 'd1', kind: 'lake', export: { kind: 'lake', datasetId: 'b', lakeId: 'default' } }, { id: 'd2', kind: 'search', export: { kind: 'search', datasetId: 'c', lakeId: 'default' } }] } } as never)).toEqual(['cache', 'b', 'c']);
    expect([...WRITING_STATUSES].sort()).toEqual(['paused', 'running', 'waiting_to_send']);
    const d = deletability({ id: 'b', type: 'cribl_lake' } as never, { lakeDatasetIds: new Set(['b']), inUseBy: { runId: 'r9', name: 'Nightly' } });
    expect(d).toMatchObject({ ok: false, inUse: { runId: 'r9', name: 'Nightly' }, reason: expect.stringMatching(/in use: run "Nightly" is sending to it/) });
  });
});

describe('old Search Splitter datasets (1.3.81)', () => {
  it('a search_splitter_ Generic HTTP API dataset can be deleted (definition only); other HTTP datasets still can\'t', async () => {
    const { deletability } = await import('../shared/sources/datasets.ts');
    expect(deletability({ id: 'search_splitter_splunk_job', type: 'api_http', provider: 'search_splitter_splunk' } as never, {})).toMatchObject({ ok: true, via: 'search', definitionOnly: true });
    expect(deletability({ id: 'my_api', type: 'api_http' } as never, {}).ok).toBe(false);
    expect(deletability({ id: 'search_splitter_x', type: 's3' } as never, {}).ok).toBe(false);
  });
});

describe('stop or skip chosen chunks (1.3.82)', () => {
  it('skips a waiting chunk and stops a running one; the rest of the run carries on', async () => {
    const run = midRun({ delivery: 'export', export: { kind: 'lake', datasetId: 'ds', lakeId: 'default', tag: true, keyField: 'eventID' } });
    const waiting = run.chunks[2].id;
    const out = await applyCommand(run, cmd('skipChunks', { chunkIds: [run.chunks[1].id, waiting] }), deps);
    expect(out.status).toBe('running');
    expect(canceled).toContain('j1');
    expect(out.chunks[1]).toMatchObject({ status: 'canceled', skipTags: ['t1'], lastJobId: 'j1' });
    expect(out.chunks[1].jobId).toBeUndefined();
    expect(out.chunks[2]).toMatchObject({ status: 'canceled', error: expect.stringMatching(/^Skipped by me/) });
    expect(out.chunks.slice(3).every((c) => c.status === 'pending')).toBe(true);
    expect(out.log.at(-1)?.message).toMatch(/Stopped 1 running and skipped 1 waiting chunks/);
    const retried = await applyCommand(out, cmd('retry'), deps);
    expect(retried.chunks[2].status).toBe('pending');
    expect(retried.chunks[2].skipped).toBeUndefined();
  });
});
