// 1.3.152 review fixes in the run engine: a stalled tagged export resumes, a 503 on create is throttling
// only where a relaunch can't duplicate, resume counting waits for an uncanceled search, count searches
// that never end are dropped, a halved trial window is judged by its halves, and Stop cancels side searches.
import { describe, expect, it } from 'vitest';
import { ApiError } from '../shared/api.ts';
import { createRun } from '../shared/run/runs.ts';
import { pollChunks, launchChunks } from '../shared/engine/chunks.ts';
import { countResumes } from '../shared/engine/resume.ts';
import { runArrival, ARRIVAL_JOB_GRACE_MS } from '../shared/engine/arrival.ts';
import { COUNT_JOB_MAX_MS, COUNT_POLL_GIVE_UP_MS, countJobStatus } from '../shared/engine/countJobs.ts';
import { stepTrial, trialAllows } from '../shared/engine/trial.ts';
import { skipChunks, stopRun } from '../shared/engine/stop.ts';
import { deliverAll } from '../shared/engine/delivery.ts';
import { CREATE_RETRY_MS, type EngineDeps } from '../shared/engine/core.ts';
import type { Run, RunConfig } from '../shared/types.ts';
import { config } from './helpers.ts';

const T = 1_700_000_000_000;

function mk(over: Partial<RunConfig> = {}): Run {
  const run = createRun(config(over), 'backend', 'r1', T);
  run.status = 'running';
  return run;
}

function deps(api: Record<string, unknown>, clock = { t: T }): EngineDeps & { clock: { t: number }; canceled: string[] } {
  const canceled: string[] = [];
  return {
    api: { cancelJob: async (id: string) => { canceled.push(id); return true; }, ...api } as never,
    now: () => clock.t,
    engine: 'backend',
    clock,
    canceled,
  };
}

const exportCfg = (tag: boolean, keyField?: string): Partial<RunConfig> => ({
  delivery: 'export',
  export: { kind: 'lake', datasetId: 'out', lakeId: 'default', tag, ...(keyField ? { keyField } : {}) },
});

describe('stalled tagged exports resume', () => {
  it('a tagged export without an event ID field keeps what it wrote when it stalls', async () => {
    const run = mk({ ...exportCfg(true), stallMinutes: 5 });
    const c = run.chunks[0]!;
    Object.assign(c, { status: 'running', jobId: 'j1', attempts: 1, tries: 1, cacheTag: 'try1', startedAt: T - 3_600_000, progress: { at: T - 3_600_000, value: 5, out: 5, changedAt: T - 3_600_000 } });
    const d = deps({ jobState: async () => ({ status: 'running' }), jobProgress: async () => ({ value: 5, out: 5 }) });
    await pollChunks(run, d);
    expect(d.canceled).toContain('j1');
    expect(c.status).toBe('pending');
    expect(c.skipTags).toEqual(['try1']);
    expect(c.keptTags).toEqual(['try1']);
    expect(c.resume).toEqual({});
  });
});

describe('a 503 on create', () => {
  it('is throttling for a tagged export (relaunching cannot duplicate)', async () => {
    const run = mk(exportCfg(true));
    const d = deps({ createJob: async () => { throw new ApiError(503, 'busy'); } });
    await launchChunks(run, d);
    const c = run.chunks[0]!;
    expect(c.status).toBe('pending');
    expect(c.jobStatus).toBe('throttled');
    expect(c.attempts).toBe(0);
  });

  it('is not relaunched for an untagged export: the search may have started', async () => {
    const run = mk(exportCfg(false));
    let creates = 0;
    const d = deps({ createJob: async () => { creates++; throw new ApiError(503, 'busy'); } });
    await launchChunks(run, d);
    await launchChunks(run, d);
    const c = run.chunks[0]!;
    expect(c.status).toBe('failed');
    expect(c.error).toMatch(/may have started anyway/);
    expect(creates).toBe(1); // nothing else launched in that pass
    expect(run.chunks.filter((x) => x.status === 'pending').length).toBe(run.chunks.length - 1);
  });
});

describe('resume counting waits for a search whose cancel failed', () => {
  it('counts only once the old search has ended', async () => {
    const run = mk(exportCfg(true, 'eventID'));
    const c = run.chunks[0]!;
    Object.assign(c, { status: 'pending', attempts: 1, lastJobId: 'old', skipTags: ['try1'], keptTags: ['try1'], resume: {} });
    run.pendingCancels = ['old'];
    run.pendingCancelSince = { old: T };
    let oldStatus = 'running';
    const created: string[] = [];
    const d = deps({
      jobStatus: async (id: string) => (id === 'old' ? oldStatus : 'running'),
      createJob: async (q: string) => { created.push(q); return 'count1'; },
    });
    await countResumes(run, d);
    expect(created).toEqual([]);
    expect(c.resume?.waitJob).toBe('old');
    expect(run.log.some((l) => /cancel hasn't gone through/.test(l.message))).toBe(true);
    // Twice in a row: still waiting, one log line.
    d.clock.t += 20_000;
    await countResumes(run, d);
    expect(created).toEqual([]);
    expect(run.log.filter((l) => /cancel hasn't gone through/.test(l.message)).length).toBe(1);
    oldStatus = 'canceled';
    d.clock.t += 20_000;
    await countResumes(run, d);
    expect(created.length).toBe(1);
    expect(c.resume?.waitJob).toBeUndefined();
    expect(c.resume?.jobId).toBe('count1');
  });

  it('a split half waits for the search of the chunk it came from', async () => {
    const run = mk(exportCfg(true, 'eventID'));
    const p = run.chunks[0]!;
    Object.assign(p, { status: 'split', lastJobId: 'old' });
    run.chunks.splice(1, 0, { ...p, id: `${p.id}a`, status: 'pending', attempts: 0, splitFrom: p.id, skipTags: ['try1'], resume: {}, lastJobId: undefined });
    run.pendingCancels = ['old'];
    const created: string[] = [];
    const d = deps({ jobStatus: async () => 'running', createJob: async (q: string) => { created.push(q); return 'count1'; } });
    await countResumes(run, d);
    expect(created).toEqual([]);
  });
});

describe('count searches that never end', () => {
  it('drops a count search whose status keeps failing, after COUNT_POLL_GIVE_UP_MS', async () => {
    const run = mk();
    const k: { jobId?: string; error?: string } = { jobId: 'c1' };
    const d = deps({ jobStatus: async () => { throw new ApiError(500, 'boom'); } });
    expect(await countJobStatus(run, d, k)).toBeUndefined();
    expect(k.jobId).toBe('c1');
    d.clock.t += COUNT_POLL_GIVE_UP_MS;
    expect(await countJobStatus(run, d, k)).toBeUndefined();
    expect(k.jobId).toBeUndefined();
    expect(k.error).toMatch(/Could not check the count search/);
    expect(d.canceled).toEqual(['c1']);
  });

  it('a good read resets the error clock', async () => {
    const run = mk();
    const k: { jobId?: string; errorSince?: number } = { jobId: 'c1' };
    let fail = true;
    const d = deps({ jobStatus: async () => { if (fail) throw new ApiError(500, 'boom'); return 'running'; } });
    await countJobStatus(run, d, k);
    d.clock.t += COUNT_POLL_GIVE_UP_MS - 1000;
    fail = false;
    expect(await countJobStatus(run, d, k)).toBe('running');
    expect(k.errorSince).toBeUndefined();
  });

  it('cancels a count search still running after COUNT_JOB_MAX_MS (a failed cancel is retried later)', async () => {
    const run = mk();
    const k: { jobId?: string; error?: string } = { jobId: 'c1' };
    const d = deps({ jobStatus: async () => 'running', cancelJob: async () => false });
    expect(await countJobStatus(run, d, k)).toBe('running');
    d.clock.t += COUNT_JOB_MAX_MS;
    expect(await countJobStatus(run, d, k)).toBeUndefined();
    expect(k.jobId).toBeUndefined();
    expect(k.error).toMatch(/still running after 30 minutes/);
    expect(run.pendingCancels).toEqual(['c1']);
  });

  it('the Lake arrival check finishes after its give-up time even with a count in flight', async () => {
    const run = mk();
    run.status = 'completed';
    run.arrivalCheck = {
      state: 'running', dueAt: T - 3_600_000, waitSeconds: 300, sentAt: T - 3_600_000, startedAt: T - 3_000_000, giveUpAt: T - ARRIVAL_JOB_GRACE_MS - 1,
      targets: [{ key: 'send', group: 'g', outputId: 'chunker_lake_x', dataset: 'x', marker: 'm', expected: 10, jobId: 'a1' }],
    };
    const d = deps({ jobStatus: async () => 'running' });
    await runArrival(run, d);
    expect(d.canceled).toEqual(['a1']);
    expect(run.arrivalCheck.state).not.toBe('running');
    expect(run.arrivalCheck.targets[0]!.jobId).toBeUndefined();
  });

  it('a Lake destination whose dataset create keeps failing fails its batches after CREATE_RETRY_MS', async () => {
    const run = mk({
      delivery: 'lake',
      lake: {
        lakeId: 'default', datasetId: 'SearchChunker2_Cache_r1', retentionDays: 7, exportClause: 'export to lake {dataset}', deleteAfterSend: true, autoSend: true,
        destinations: [{ id: 'd1', kind: 'lake', export: { kind: 'lake', datasetId: 'out', lakeId: 'default', tag: true, create: { retentionDays: 7 } } }],
      },
    } as never);
    for (const c of run.chunks) Object.assign(c, { status: 'completed', cacheTag: `t_${c.id}`, eventCount: 5 });
    run.cache = { verify: 'completed', send: 'pending' } as unknown as Run['cache'];
    const d = deps({ listDatasets: async () => [], createLakeDataset: async () => { throw new ApiError(503, 'busy'); }, createJob: async () => 'x' });
    await deliverAll(run, d);
    expect(run.cache!.deliveries!.every((b) => b.status === 'pending')).toBe(true);
    expect(run.log.some((l) => /Trying again for up to 15 minutes/.test(l.message))).toBe(true);
    d.clock.t += CREATE_RETRY_MS + 1;
    await deliverAll(run, d);
    expect(run.cache!.deliveries!.every((b) => b.status === 'failed')).toBe(true);
    expect(run.cache!.deliveries![0]!.error).toMatch(/after trying for 15 minutes/);
  });
});

describe('a halved trial window', () => {
  const collect = { kind: 'collect' } as never;
  function trialRun(): Run {
    const run = mk({ delivery: 'collect', collect } as never);
    const p = run.chunks[0]!;
    Object.assign(p, { status: 'split' });
    run.chunks.splice(1, 0,
      { ...p, id: `${p.id}a`, status: 'pending', attempts: 0, splitFrom: p.id },
      { ...p, id: `${p.id}b`, status: 'pending', attempts: 0, splitFrom: p.id });
    run.trial = { state: 'sending', chunkId: p.id, earliest: p.earliest, latest: p.latest };
    return run;
  }

  it('lets the halves launch, and no other chunk', () => {
    const run = trialRun();
    const id = run.chunks[0]!.id;
    expect(trialAllows(run, `${id}a`)).toBe(true);
    expect(trialAllows(run, `${id}b`)).toBe(true);
    expect(trialAllows(run, run.chunks[3]!.id)).toBe(false);
  });

  it('waits for both halves, then judges the trial from them', async () => {
    const run = trialRun();
    const id = run.chunks[0]!.id;
    const d = deps({});
    await stepTrial(run, d);
    expect(run.trial!.state).toBe('sending');
    Object.assign(run.chunks[1]!, { status: 'completed', sentCount: 4 });
    await stepTrial(run, d);
    expect(run.trial!.state).toBe('sending');
    expect(run.status).toBe('running');
    Object.assign(run.chunks[2]!, { status: 'completed', sentCount: 6 });
    await stepTrial(run, d);
    expect(run.trial!.verdict).toBe('sent');
    expect(run.trial!.sent).toBe(10);
    expect(run.status).toBe('paused');
    expect(trialAllows(run, `${id}a`)).toBe(false); // paused for the user
  });

  it('fails the trial when a half failed', async () => {
    const run = trialRun();
    Object.assign(run.chunks[1]!, { status: 'completed', sentCount: 4 });
    Object.assign(run.chunks[2]!, { status: 'failed', error: 'boom' });
    await stepTrial(run, deps({}));
    expect(run.trial!.verdict).toBe('failed');
    expect(run.trial!.why).toMatch(/one of the 2 parts/);
  });
});

describe('Stop cancels side searches', () => {
  it('stopRun cancels resume, late, trial, restore, arrival and probe searches', async () => {
    const run = mk(exportCfg(true, 'eventID'));
    const [a, b] = run.chunks;
    a!.resume = { jobId: 'rc1' };
    b!.resume = { needKey: true, keyJobId: 'rk1' };
    b!.late = { jobId: 'lt1' };
    run.trial = { state: 'checking', chunkId: a!.id, earliest: 0, latest: 1, jobId: 'tr1' };
    run.restore = { state: 'waiting', since: T, checks: 0, countJob: 'rs1', statusJobs: { main: 'rs2' } } as never;
    run.arrivalCheck = { state: 'running', dueAt: T, waitSeconds: 300, sentAt: T, targets: [{ key: 'send', group: 'g', outputId: 'o', marker: 'm', jobId: 'ar1' }] };
    run.dataProbe = { at: T, before: 1, jobId: 'dp1' };
    const d = deps({ cancelJob: async (id: string) => { d.canceled.push(id); return id !== 'ar1'; } });
    await stopRun(run, d, T, 'Stopped.');
    expect(new Set(d.canceled)).toEqual(new Set(['rc1', 'rk1', 'lt1', 'tr1', 'rs1', 'rs2', 'ar1', 'dp1']));
    expect(run.pendingCancels).toEqual(['ar1']);
    expect(a!.resume?.jobId).toBeUndefined();
    expect(run.trial.jobId).toBeUndefined();
    expect(run.dataProbe.jobId).toBeUndefined();
    // Twice: nothing is canceled again.
    d.canceled.length = 0;
    await stopRun(run, d, T, 'Stopped.');
    expect(d.canceled).toEqual([]);
  });

  it('skipChunks cancels the skipped chunk\'s resume count and count check only', async () => {
    const run = mk(exportCfg(true, 'eventID'));
    const [a, b] = run.chunks;
    Object.assign(a!, { status: 'pending', resume: { jobId: 'rc1' }, check: { jobId: 'ck1' } });
    b!.resume = { jobId: 'rc2' };
    const d = deps({});
    await skipChunks(run, d, T, [a!.id], 'ana');
    expect(d.canceled.sort()).toEqual(['ck1', 'rc1']);
    expect(b!.resume?.jobId).toBe('rc2');
    expect(a!.status).toBe('canceled');
  });
});
