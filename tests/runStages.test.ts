import { describe, expect, it } from 'vitest';
import { modelFromRun } from '../shared/app/flowModel.ts';
import { createRun } from '../shared/run/runs.ts';
import { handledForYou, runStatusLine } from '../shared/run/runStages.ts';
import { runOutlook } from '../shared/run/runOutlook.ts';
import type { Run, RunConfig } from '../shared/types.ts';
import { config } from './helpers.ts';

const opts = { fmtRow: (s: number) => `t${s}`, rangeLabel: 'range' };
const T0 = 1_700_000_000_000;
const lake = { lakeId: 'default', datasetId: 'cache_r1', retentionDays: 7, exportClause: 'export to lake {dataset}', deleteAfterSend: true, autoSend: false };
const route = { group: 'default', tee: false, routing: { mode: 'route' as const, outputs: ['siem'], cleanup: 'remove' as const } };

const run = (over: Partial<RunConfig>) => createRun(config(over), 'backend', 'r1', T0);
const ids = (r: Run) => modelFromRun(r, opts).stages.map((s) => s.id);
const stage = (r: Run, id: string) => modelFromRun(r, opts).stages.find((s) => s.id === id)!;
const finish = (r: Run) => { for (const c of r.chunks) Object.assign(c, { status: 'completed', attempts: 1, eventCount: 10, completedAt: T0 }); r.startedAt = T0; return r; };

describe('the stages a run really goes through', () => {
  it('a search-only run without validation is just the search; Verify counts adds Validate', () => {
    expect(ids(run({}))).toEqual(['search']);
    expect(modelFromRun(run({}), opts).boxes).toEqual(['data', 'plan', 'run', 'deliver', 'notify']);
    expect(ids(run({ verifyCounts: true }))).toEqual(['search', 'check']);
    expect(modelFromRun(run({ verifyCounts: true }), opts).boxes).toContain('check');
  });

  it('without validation, a chunk at the row limit warns on the search stage and in NEEDS YOU', () => {
    const r = finish(run({}));
    r.status = 'completed';
    r.finishedAt = T0;
    r.chunks[0].maybeTruncated = true;
    expect(stage(r, 'search')).toMatchObject({ state: 'warning' });
    expect(stage(r, 'search').detail).toMatch(/row limit/);
    const o = runOutlook(r, T0);
    expect(o.needsYou).toMatchObject({ title: 'Check the counts' });
    expect(o.now).toMatch(/with something to check/);
  });

  it('a routed direct run adds the Route, delivery and its cleanup; an alert adds Notify', () => {
    expect(ids(run({ delivery: 'direct', send: route, alert: { events: ['failure'], notify: [{ id: 'ops', type: 'slack' }] } })))
      .toEqual(['route', 'search', 'deliver', 'notify', 'cleanup']);
    // A kept Route has no cleanup stage.
    expect(ids(run({ delivery: 'direct', send: { ...route, routing: { ...route.routing, cleanup: 'keep' } } }))).not.toContain('cleanup');
  });

  it('a Lake cache run waits for Deliver unless it sends by itself, and deletes the cache after', () => {
    expect(ids(run({ delivery: 'lake', lake, send: { group: 'default', tee: false } }))).toEqual(['search', 'check', 'hold', 'deliver', 'cleanup']);
    expect(ids(run({ delivery: 'lake', lake: { ...lake, autoSend: true, deleteAfterSend: false }, send: { group: 'default', tee: false } }))).toEqual(['search', 'check', 'deliver']);
    const held = finish(run({ delivery: 'lake', lake, send: { group: 'default', tee: false } }));
    held.status = 'waiting_to_send';
    held.cache = { create: 'completed', verify: 'completed', send: 'pending', cleanup: 'pending', verifyCount: 30 } as Run['cache'];
    expect(stage(held, 'hold')).toMatchObject({ state: 'waiting', needsPerson: true });
  });

  it('a DDAA restore comes first, a late recount after, and approval when there was one', () => {
    const r = run({ delivery: 'direct', send: { group: 'default', tee: false }, lateRecountMinutes: 60, splunk: { mode: 'oneshot', spl: 'index=fw', restore: { indexes: ['fw'], via: 'app', requestedAt: T0 } } as never });
    r.approval = { at: T0, by: 'dana', reasons: ['Reads about 2 TB'] };
    expect(ids(r)).toEqual(['restore', 'approval', 'search', 'deliver', 'late']);
    r.restore = { state: 'waiting', since: T0, checks: 3 } as Run['restore'];
    expect(stage(r, 'restore')).toMatchObject({ state: 'waiting' });
    expect(stage(r, 'restore').detail).toMatch(/checked 3 times/);
  });

  it('a Route that went missing is an error, and NEEDS YOU says so', () => {
    const r = run({ delivery: 'direct', send: route });
    r.status = 'paused';
    r.streamSetup = [{ key: 'send', group: 'default', marker: 'm', routeId: 'rt', outputs: ['siem'], state: 'pending', cleanup: 'pending', broken: 'Route rt is gone from Stream.' }];
    expect(stage(r, 'route').state).toBe('error');
    const o = runOutlook(r, T0);
    expect(o.needsYou).toMatchObject({ tone: 'danger', title: 'Stream needs fixing' });
    expect(o.needsYou!.text).toMatch(/nothing was lost/);
  });
});

describe('NOW, NEXT and what it handled by itself', () => {
  it('a healthy running run says it is healthy, what comes next, and that nothing needs anyone', () => {
    const r = run({ delivery: 'direct', send: { group: 'default', tee: false }, alert: { events: ['failure'], notify: [{ id: 'ops', type: 'slack' }] } });
    r.startedAt = T0;
    r.chunks[0].status = 'completed';
    r.chunks[1].status = 'running';
    const stages = modelFromRun(r, opts).stages;
    const s = runStatusLine(r, stages, T0, 30 * 60_000);
    expect(s.needsYou).toBeUndefined();
    expect(s.healthy).toBe(true);
    expect(s.now).toMatch(/^Search the chunks: .*Healthy: no chunk has failed\. About 30 minutes left\.$/);
    expect(s.next).toMatch(/Nothing needs you before it finishes\. When it finishes, it tells ops\.$/);
  });

  it('NEXT names the stage that needs a person', () => {
    const r = run({ delivery: 'lake', lake, send: { group: 'default', tee: false } });
    r.startedAt = T0;
    r.chunks[0].status = 'running';
    const s = runStatusLine(r, modelFromRun(r, opts).stages, T0);
    expect(s.next).toMatch(/It needs you once more, when it holds the checked cache and waits for you to choose Deliver\./);
  });

  it('a finished run with nothing wrong has no NEEDS YOU and no NEXT', () => {
    const r = finish(run({}));
    r.status = 'completed';
    r.finishedAt = T0;
    const o = runOutlook(r, T0);
    expect(o.needsYou).toBeUndefined();
    expect(o.next).toBeUndefined();
    expect(o.now).toMatch(/^Finished at .* UTC\. Every stage is done\.$/);
  });

  it('lists retries, splits, restarts and slow-downs it handled', () => {
    const r = finish(run({}));
    r.chunks[0].tries = 2;
    r.chunks[1].stalls = 1;
    r.chunks.push({ ...r.chunks[2], id: 'parent', status: 'split' });
    r.throttle = { limit: 3, at: T0 };
    const kinds = handledForYou(r).map((h) => h.kind);
    expect(kinds).toEqual(['retry', 'split', 'stall', 'throttle']);
    expect(handledForYou(r)[0].text).toBe('1 chunk failed and was retried: 1 finished.');
  });

  it('a preview (simulated run) gets the same stages from its settings', async () => {
    const { simulatedRun } = await import('../shared/app/flowModel.ts');
    const sim = simulatedRun(config({ delivery: 'direct', send: route, lateRecountMinutes: 30 }), 0.5);
    expect(ids(sim)).toEqual(['route', 'search', 'deliver', 'late', 'cleanup']);
    expect(ids(simulatedRun(config({ delivery: 'direct', send: route, verifyCounts: true }), 0.5))).toContain('check');
    // A Lake cache run's Routes come from its Stream destinations.
    const withRoute = simulatedRun(config({ delivery: 'lake', lake: { ...lake, destinations: [{ id: 'd1', kind: 'stream', send: route }] }, send: { group: 'default', tee: false } }), 0.5);
    expect(ids(withRoute)).toEqual(['route', 'search', 'check', 'hold', 'deliver', 'cleanup']);
  });
});
