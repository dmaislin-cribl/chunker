// 1.3.134 Cleanup approval: the app plans its Stream cleanup as tasks and does none until approved.
import { describe, expect, it } from 'vitest';
import { CriblApi } from '../shared/api.ts';
import { cleanupTasks, openCleanup, plannedCleanup, routingTaskId, scaleTaskId, taskApproved } from '../shared/stream/cleanupPlan.ts';
import { driveRun } from '../shared/app/driver.ts';
import { issueCommand } from '../shared/app/commands.ts';
import { createRun } from '../shared/run/runs.ts';
import { configFiles } from '../shared/stream/streamRouting.ts';
import { KvStore, needsEngine, RunStore } from '../shared/store.ts';
import type { Run, RunConfig, StreamRouting } from '../shared/types.ts';
import { FakeCribl } from './fakeCribl.ts';
import { config } from './helpers.ts';

const routing = (over: Partial<StreamRouting> = {}): StreamRouting => ({ mode: 'route', outputs: ['splunk_hec'], cleanup: 'remove', ...over });

function setup(cfg: Partial<RunConfig>) {
  const cribl = new FakeCribl();
  const f = (u: string, i?: RequestInit) => cribl.fetch(u, i);
  const api = new CriblApi(f, '/api/v1');
  const store = new RunStore(new KvStore(f, '/api/v1'));
  let clock = 1_700_000_000_000;
  const now = () => clock;
  const run = createRun(config(cfg), 'backend', 'r1', clock, 'alice');
  const drive = () => driveRun('r1', { api, store, engine: 'backend', now });
  const user = (group = 'default') => {
    cribl.userCommitAndDeploy(group, configFiles(group, { router: true, input: true }), 'by hand', false);
    const latest = cribl.stream.get(group)!.commits.at(-1)?.commit;
    if (latest && cribl.stream.get(group)!.deployed !== latest) cribl.userDeploy(group, latest);
  };
  const until = async (pred: (r: Run) => boolean) => {
    let r: Run | undefined;
    for (let i = 0; i < 300; i++) {
      r = await drive();
      if (r && pred(r)) return r;
      for (const s of r?.streamSetup ?? []) if (s.awaiting && s.state === 'pending') user(s.group);
      clock += 5_000;
    }
    throw new Error(`condition not met; last status ${r?.status}`);
  };
  const cmd = (r: Run, type: 'approveCleanup' | 'keepCleanup', taskIds?: string[]) => issueCommand({ api, store, user: 'bob', now }, r, type, taskIds ? { taskIds } : {});
  return { cribl, store, run, drive, until, cmd, g: cribl.stream.get('default')!, advance: (ms: number) => (clock += ms) };
}

const direct = (r: StreamRouting, ask: RunConfig['cleanupApproval']): Partial<RunConfig> => ({ delivery: 'direct', send: { group: 'default', tee: false, routing: r }, ...(ask ? { cleanupApproval: ask } : {}) });

describe('cleanup approval', () => {
  it('plans the cleanup for the Start review: Route, size back, the saved Collector', () => {
    expect(plannedCleanup(config(direct(routing(), 'ask')) as RunConfig).map((t) => t.kind)).toEqual(['routing']);
    expect(plannedCleanup(config(direct(routing({ cleanup: 'keep' }), 'ask')) as RunConfig)).toEqual([]);
    const replay = config({ delivery: 'collect', query: '', collect: { group: 'default', source: { kind: 'lake', dataset: 'x' }, output: 'devnull', scale: { to: 2048 } } }) as RunConfig;
    expect(plannedCleanup(replay).map((t) => t.kind)).toEqual(['scale', 'collector']);
  });

  it('asks before removing the Route, and removes it once approved', async () => {
    const t = setup(direct(routing(), 'ask'));
    await t.store.saveRun(t.run);
    const done = await t.until((x) => x.status !== 'running');
    expect(done.status).toBe('completed');
    // Nothing removed: the task waits, and the run goes idle until someone answers.
    expect(t.g.routes.routes.some((r) => r.id === 'chunker_r1_send')).toBe(true);
    expect(done.streamSetup![0].cleanup).toBe('pending');
    expect(openCleanup(done, true).map((x) => x.id)).toEqual([routingTaskId(done.streamSetup![0])]);
    expect(needsEngine(done)).toBe(false);
    expect((await t.store.summaries()).find((s) => s.id === 'r1')!.cleanupAsk).toEqual(['Remove the run\'s Route in default']);
    // bob approves it on the run page.
    const after = (await t.cmd(done, 'approveCleanup'))!;
    expect(after.cleanupDecisions![routingTaskId(done.streamSetup![0])]).toMatchObject({ approved: true, by: 'bob' });
    expect(needsEngine(after)).toBe(true);
    t.advance(5_000);
    const cleaned = (await t.drive())!;
    expect(cleaned.streamSetup![0].cleanup).toBe('completed');
    expect(t.g.routes.routes.some((r) => r.id === 'chunker_r1_send')).toBe(false);
    expect(cleanupTasks(cleaned)[0]!.state).toBe('done');
  });

  it('Keep leaves Stream as it is; approved at Start cleans up by itself', async () => {
    const t = setup(direct(routing(), 'ask'));
    await t.store.saveRun(t.run);
    const done = await t.until((x) => x.status !== 'running');
    const kept = (await t.cmd(done, 'keepCleanup'))!;
    expect(kept.streamSetup![0].cleanup).toBe('skipped');
    expect(cleanupTasks(kept)[0]).toMatchObject({ state: 'kept', decision: { approved: false, by: 'bob' } });
    expect(t.g.routes.routes.some((r) => r.id === 'chunker_r1_send')).toBe(true);
    expect(needsEngine(kept)).toBe(false);

    const s = setup(direct(routing(), 'approved'));
    await s.store.saveRun(s.run);
    const auto = await s.until((x) => x.status !== 'running' && x.streamSetup![0].cleanup === 'completed');
    expect(cleanupTasks(auto)[0]!.state).toBe('done');
    expect(s.g.routes.routes.some((r) => r.id === 'chunker_r1_send')).toBe(false);
  });

  it('older runs (no cleanupApproval) clean up as before', async () => {
    const t = setup(direct(routing(), undefined));
    await t.store.saveRun(t.run);
    const done = await t.until((x) => x.status !== 'running' && x.streamSetup![0].cleanup === 'completed');
    expect(done.cleanupDecisions).toBeUndefined();
    expect(taskApproved(done, 'anything')).toBe(true);
  });

  it('the size put-back waits for approval, but the Start-time safety limit still applies', () => {
    const run = createRun(config({ delivery: 'collect', query: '', collect: { group: 'g', source: { kind: 'lake', dataset: 'x' }, output: 'devnull' }, cleanupApproval: 'ask' }), 'backend', 'r2', 0);
    run.status = 'completed';
    run.scale = { group: 'g', from: 1024, to: 4096, state: 'ready', applied: true };
    expect(cleanupTasks(run).map((x) => x.id)).toEqual([scaleTaskId('g')]);
    expect(needsEngine(run)).toBe(false);
    run.scale.restoreBy = 10;
    expect(needsEngine(run)).toBe(true);
  });
});
