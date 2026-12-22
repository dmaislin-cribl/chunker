import { describe, expect, it } from 'vitest';
import { CriblApi } from '../shared/api.ts';
import { buildCollector, collectStatus, collectText, collectorId, readCollectStats, runBody, sameCollector, workersSettled } from '../shared/stream/collect.ts';
import { driveRun } from '../shared/app/driver.ts';
import { createRun } from '../shared/run/runs.ts';
import { KvStore, RunStore, summarize } from '../shared/store.ts';
import { waitingReason } from '../shared/app/health.ts';
import type { CollectConfig, Run } from '../shared/types.ts';
import { FakeCribl } from './fakeCribl.ts';
import { config } from './helpers.ts';

const DIR = 'groups/default/local/cribl';

function setup(collect: CollectConfig, over: Parameters<typeof config>[0] = {}) {
  const cribl = new FakeCribl();
  const f = (u: string, i?: RequestInit) => cribl.fetch(u, i);
  const api = new CriblApi(f, '/api/v1');
  const store = new RunStore(new KvStore(f, '/api/v1'));
  let clock = 1_700_000_000_000;
  const now = () => clock;
  const run = createRun(config({ delivery: 'collect', query: '', collect, concurrency: 2, ...over }), 'browser', 'r1', clock);
  const drive = () => driveRun('r1', { api, store, engine: 'browser', now });
  const until = async (pred: (r: Run) => boolean, max = 60) => {
    let r: Run | undefined;
    for (let i = 0; i < max; i++) {
      r = await drive();
      if (r && pred(r)) return r;
      clock += 20_000;
    }
    throw new Error(`condition not met; last status ${r?.status}: ${r?.log.at(-1)?.message}`);
  };
  const g = cribl.stream.get('default')!;
  return { cribl, g, api, store, run, until, tick: (ms: number) => (clock += ms) };
}

const finished = (r: Run) => r.status !== 'running';

describe('Stream Replay: Collectors', () => {
  it('names the app\'s Collectors and builds them without credentials', () => {
    expect(collectorId({ kind: 'saved', id: 'Windows' })).toBe('Windows');
    expect(collectorId({ kind: 'lake', dataset: 'Windows XML' })).toBe('chunker_lake_windows_xml');
    expect(collectorId({ kind: 's3', bucket: 'my-archive', path: '/fw/' })).toBe('chunker_s3_my_archive_fw');
    const s3 = buildCollector({ kind: 's3', bucket: "o'neil", path: '/fw/${_time:%Y}/', region: 'us-east-1', assumeRoleArn: 'arn:aws:iam::123:role/replay' }, 'd');
    expect(s3.collector).toMatchObject({ type: 's3', conf: { bucket: "'o\\'neil'", awsAuthenticationMethod: 'auto', enableAssumeRole: true, assumeRoleArn: 'arn:aws:iam::123:role/replay', region: 'us-east-1' } });
    expect(JSON.stringify(s3)).not.toMatch(/secret|accessKey/i);
    const lake = buildCollector({ kind: 'lake', dataset: 'windows_xml' }, 'd');
    expect(lake.collector).toEqual({ type: 'cribl_lake', conf: { storageLocationId: 'cribl_lake', dataset: 'windows_xml' }, destructive: false });
    expect(sameCollector({ collector: { type: 'cribl_lake', conf: { storageLocationId: 'cribl_lake', dataset: 'windows_xml', extra: 1 } } }, lake)).toBe(true);
    expect(sameCollector({ collector: { type: 'cribl_lake', conf: { dataset: 'other' } } }, lake)).toBe(false);
    expect(collectText({ group: 'default', source: { kind: 'lake', dataset: 'w' }, output: 'siem' })).toBe('Lake dataset w through Stream group default, to Destination siem');
  });

  it('runs each chunk over its own window, straight to a Destination when one is named', () => {
    const job = { id: 'Windows', type: 'collection', history: [1], savedState: {}, input: { type: 'collection', sendToRoutes: true }, run: { logLevel: 'info' } };
    const b = runBody(job, { output: 'siem' }, 100, 200);
    expect(b).toMatchObject({ id: 'Windows', input: { sendToRoutes: false, output: 'siem', pipeline: 'passthru' }, run: { logLevel: 'info', mode: 'run', timeRangeType: 'absolute', earliest: 100, latest: 200 } });
    expect(b.history).toBeUndefined();
    expect(runBody(job, {}, 1, 2).input).toEqual({ type: 'collection', sendToRoutes: true });
  });

  it('reads Stream\'s job states and stats', () => {
    expect(collectStatus({ state: 'finished', tasks: { failed: 0 } })).toBe('completed');
    expect(collectStatus({ state: 'finished', tasks: { failed: 1 } })).toBe('failed');
    expect(collectStatus({ state: 'cancelled' })).toBe('canceled');
    expect(collectStatus({ state: 'pending' })).toBe('running');
    expect(readCollectStats({ tasks: { finished: 1 }, collectedEvents: 7, collectedBytes: 70, state: { running: 5 } })).toEqual({ events: 7, bytes: 70 });
    expect(readCollectStats({ tasks: { finished: 1 }, discoveryComplete: 1 })).toEqual({});
  });
});

describe('Stream Replay: the engine', () => {
  it('runs a saved Collector chunk by chunk through the group\'s Routes, changing nothing in Stream', async () => {
    const t = setup({ group: 'default', source: { kind: 'saved', id: 'Windows' } });
    await t.store.saveRun(t.run);
    const r = await t.until(finished);
    expect(r.status).toBe('completed');
    expect(r.collect).toMatchObject({ state: 'ready', jobId: 'Windows' });
    expect(r.chunks.map((c) => c.eventCount)).toEqual([100, 100, 100]);
    expect(r.chunks.every((c) => c.sentCount === 100 && c.bytesRead === 50_000)).toBe(true);
    const runs = [...t.g.collectRuns.values()];
    expect(runs.map((x) => [x.body.run.earliest, x.body.run.latest])).toEqual(r.chunks.map((c) => [c.earliest, c.latest]));
    expect(runs.every((x) => x.body.input.sendToRoutes === true && x.body.run.mode === 'run')).toBe(true);
    expect(t.g.commits).toHaveLength(0);
    expect(t.g.deploys).toHaveLength(0);
    expect(t.cribl.calls.some((c) => /search\/jobs/.test(c))).toBe(false);
  });

  it('a saved Collector with the app\'s own ruleset (1.3.118): saves only the ruleset, commits only breakers.yml, the run\'s copy names it, the saved Collector is untouched', async () => {
    const CT = { arrayField: 'Records', timeField: 'eventTime' };
    const t = setup({ group: 'default', source: { kind: 'saved', id: 'Windows', newRuleset: CT, breakerRulesets: ['AWS Ruleset'] } });
    const before = JSON.stringify(t.g.savedJobs.get('Windows'));
    t.g.pending.add(`${DIR}/outputs.yml`);
    await t.store.saveRun(t.run);
    const r = await t.until(finished);
    expect(r.status).toBe('completed');
    expect(JSON.stringify(t.g.savedJobs.get('Windows'))).toBe(before);
    expect(t.cribl.breakerRulesets.some((x) => typeof x !== 'string' && x.id === 'chunker_json_array_records_eventtime')).toBe(true);
    expect(t.g.commits).toHaveLength(1);
    expect(t.g.commits[0].files).toEqual([`${DIR}/breakers.yml`]);
    expect(t.g.deploys.map((d) => d.version)).toEqual([t.g.commits[0].commit]);
    expect(t.g.pending.has(`${DIR}/outputs.yml`)).toBe(true);
    const runs = [...t.g.collectRuns.values()];
    expect(runs.length).toBe(r.chunks.length);
    expect(runs.every((x) => JSON.stringify(x.body.input.breakerRulesets) === JSON.stringify(['chunker_json_array_records_eventtime', 'AWS Ruleset']))).toBe(true);
  });

  it('runBody: a saved Collector\'s run carries the run\'s rulesets only when it has some (1.3.118)', () => {
    const job = { id: 'ct', type: 'collection', input: { type: 'collection', breakerRulesets: ['Stream default'] }, collector: { type: 's3', conf: {} } };
    const plain = runBody(job, { source: { kind: 'saved', id: 'ct' } }, 0, 60, 'run');
    expect((plain.input as any).breakerRulesets).toEqual(['Stream default']);
    const picked = runBody(job, { source: { kind: 'saved', id: 'ct', breakerRulesets: ['AWS Ruleset'] } }, 0, 60, 'run');
    expect((picked.input as any).breakerRulesets).toEqual(['AWS Ruleset']);
    expect(job.input.breakerRulesets).toEqual(['Stream default']);
  });

  it('saves a Lake Collector, commits only it, deploys, waits for the group, then sends to the Destination', async () => {
    const t = setup({ group: 'default', source: { kind: 'lake', dataset: 'windows_xml' }, output: 'devnull' });
    t.g.pending.add(`${DIR}/outputs.yml`); // someone else's uncommitted edit elsewhere: left alone
    t.g.deployLag = 2;
    await t.store.saveRun(t.run);
    const r = await t.until(finished);
    expect(r.status).toBe('completed');
    expect(t.g.savedJobs.get('chunker_lake_windows_xml')?.collector).toMatchObject({ type: 'cribl_lake', conf: { dataset: 'windows_xml' } });
    expect(t.g.commits).toHaveLength(1);
    expect(t.g.commits[0].files).toEqual([`${DIR}/jobs.yml`]);
    expect(t.g.deploys.map((d) => d.version)).toEqual([t.g.commits[0].commit]);
    expect(t.g.pending.has(`${DIR}/outputs.yml`)).toBe(true);
    expect([...t.g.collectRuns.values()].every((x) => x.body.input.output === 'devnull' && x.body.input.sendToRoutes === false)).toBe(true);
    expect(r.log.some((l) => /Committed .*jobs\.yml and deployed Worker Group default/.test(l.message))).toBe(true);
    expect(r.log.some((l) => /is running Collector chunker_lake_windows_xml/.test(l.message))).toBe(true);

    // A second run for the same dataset reuses the Collector: nothing to write, commit or deploy.
    const again = createRun(config({ delivery: 'collect', query: '', collect: { group: 'default', source: { kind: 'lake', dataset: 'windows_xml' } } }), 'browser', 'r2', 1_700_000_000_000);
    await t.store.saveRun(again);
    for (let i = 0; i < 20; i++) await driveRun('r2', { api: t.api, store: t.store, engine: 'browser', now: () => 1_800_000_000_000 + i * 20_000 });
    expect((await t.store.getRun('r2'))?.status).toBe('completed');
    expect(t.g.commits).toHaveLength(1);
  });

  it('holds, instead of deploying, while someone else\'s committed changes would go live with it, and carries on once they are deployed', async () => {
    const t = setup({ group: 'default', source: { kind: 'lake', dataset: 'windows_xml' } });
    t.g.pending.add(`${DIR}/outputs.yml`);
    const theirs = t.cribl.userCommitAndDeploy('default', [`${DIR}/outputs.yml`], 'theirs', false);
    await t.store.saveRun(t.run);
    const held = await t.until((r) => !!r.collect?.hold);
    expect(held.status).toBe('running');
    expect(held.collect?.hold).toMatch(/committed but not deployed \(.*outputs\.yml\).*Deploy or revert them in Stream and the run carries on by itself/);
    expect(held.log.some((l) => /^On hold: /.test(l.message))).toBe(true);
    expect(summarize(held).streamHold).toEqual([{ group: 'default', awaiting: 'deploy' }]);
    expect(waitingReason(held, 0)).toMatch(/^On hold: Worker Group default has changes committed but not deployed/);
    for (let i = 0; i < 5; i++) { await t.until(() => true); t.tick(30_000); }
    expect(t.g.savedJobs.has('chunker_lake_windows_xml')).toBe(false);
    expect(t.g.deploys).toHaveLength(0);
    t.cribl.userDeploy('default', String(theirs));
    const r = await t.until((x) => x.collect?.state === 'ready');
    expect(r.collect?.hold).toBeUndefined();
    expect(r.log.some((l) => /No longer on hold/.test(l.message))).toBe(true);
    expect(t.g.savedJobs.has('chunker_lake_windows_xml')).toBe(true);
  });

  it('waits for the Workers to settle after its own deploy before the first chunk (1.3.110, live on demo)', async () => {
    const t = setup({ group: 'default', source: { kind: 'lake', dataset: 'windows_xml' }, output: 'devnull' });
    t.cribl.streamWorkers.default = [{ processes: 3, arm: true, status: 'unhealthy' }, { processes: 3, arm: true }];
    await t.store.saveRun(t.run);
    const waiting = await t.until((r) => !!r.collect?.settleWhy);
    expect(waiting.collect?.state).toBe('pending');
    expect(waitingReason(waiting, 0)).toMatch(/^Waiting for Worker Group default to settle after the app's deploy: 1 of 2 Workers are not healthy/);
    expect(waiting.log.some((l) => /Waiting for Worker Group default to settle after the deploy: 1 of 2 Workers are not healthy \(unhealthy\)/.test(l.message))).toBe(true);
    for (let i = 0; i < 3; i++) await t.until(() => true);
    expect(t.g.collectRuns.size).toBe(0);
    t.cribl.streamWorkers.default = [{ processes: 3, arm: true }, { processes: 3, arm: true }];
    const ready = await t.until((r) => r.collect?.state === 'ready');
    expect(ready.log.some((l) => /every Worker is healthy on the new version/.test(l.message))).toBe(true);
    const deployedAt = ready.collect!.deployedAt!;
    const at = ready.log.find((l) => /every Worker is healthy/.test(l.message))!.at;
    expect(at - deployedAt).toBeGreaterThanOrEqual(30_000);
  });

  it('starts anyway, with a warning, when the Workers have not settled after 3 minutes', async () => {
    const t = setup({ group: 'default', source: { kind: 'lake', dataset: 'windows_xml' }, output: 'devnull' });
    t.cribl.streamWorkers.default = [{ processes: 3, arm: true, status: 'unhealthy' }];
    await t.store.saveRun(t.run);
    const r = await t.until((x) => x.collect?.state === 'ready', 40);
    expect(r.log.some((l) => l.level === 'warn' && /but after 3 minutes 1 of 1 Workers are not healthy.*Starting anyway/.test(l.message))).toBe(true);
  });

  it('workersSettled: healthy and on the deployed commit, every one', () => {
    expect(workersSettled([{ id: 'a', status: 'healthy', version: 'abc1234' }], 'abc1234def')).toEqual({ ok: true });
    expect(workersSettled([{ id: 'a', status: 'healthy', version: '0000000' }, { id: 'b', status: 'healthy', version: 'abc1234' }], 'abc1234').why).toBe('1 of 2 Workers still run an older version');
    expect(workersSettled([], 'abc').why).toBe('no Worker is connected');
  });

  it('is not held by Cribl\'s own shipped files left uncommitted after an upgrade (1.3.110, live on demo)', async () => {
    const t = setup({ group: 'default', source: { kind: 's3', bucket: 'trail', path: '/AWSLogs/', newRuleset: { arrayField: 'Records', timeField: 'eventTime' } }, output: 'devnull' });
    for (const f of ['breakers.yml', 'jobs.yml', 'limits.yml']) t.g.pending.add(`groups/default/default/cribl/${f}`);
    await t.store.saveRun(t.run);
    const r = await t.until((x) => x.collect?.state === 'ready' || !!x.collect?.hold);
    expect(r.collect?.hold).toBeUndefined();
    expect(t.g.commits).toHaveLength(1);
    expect(t.g.commits[0].files.every((f: string) => f.startsWith(`${DIR}/`))).toBe(true);
    for (const f of ['breakers.yml', 'jobs.yml', 'limits.yml']) expect(t.g.pending.has(`groups/default/default/cribl/${f}`)).toBe(true);
  });

  it('holds while someone has uncommitted Collector changes; refuses when the Destination is missing', async () => {
    const a = setup({ group: 'default', source: { kind: 'lake', dataset: 'w' } });
    a.g.pending.add(`${DIR}/jobs.yml`);
    await a.store.saveRun(a.run);
    const held = await a.until((r) => !!r.collect?.hold);
    expect(held.collect?.hold).toMatch(/someone else's uncommitted changes in .*jobs\.yml.*Cribl commits whole files/);
    expect(a.g.savedJobs.has('chunker_lake_w')).toBe(false);
    a.cribl.userCommitAndDeploy('default', [`${DIR}/jobs.yml`], 'theirs', true);
    expect((await a.until((r) => r.collect?.state === 'ready')).collect?.hold).toBeUndefined();
    const b = setup({ group: 'default', source: { kind: 'saved', id: 'Windows' }, output: 'nope' });
    await b.store.saveRun(b.run);
    expect((await b.until(finished)).collect?.error).toBe('Worker Group default has no Destination nope.');
    const c = setup({ group: 'default', source: { kind: 'saved', id: 'Missing' } });
    await c.store.saveRun(c.run);
    expect((await c.until(finished)).collect?.error).toBe('Worker Group default has no saved Collector Missing.');
  });

  it('waits when Stream\'s job limit is full, and does not re-run a chunk whose tasks failed', async () => {
    const t = setup({ group: 'default', source: { kind: 'saved', id: 'Windows' } }, { retries: 2 });
    t.cribl.collectThrottleNext = 1;
    // Chunk 2's tasks fail after sending 3 events (not re-run: it would send them twice); chunk 3
    // fails once having sent nothing, so it is re-run.
    let third = 0;
    t.cribl.collectPlanner = (b) => b.run.earliest === t.run.chunks[1].earliest ? { polls: 1, final: 'failed', events: 3, bytes: 9 }
      : b.run.earliest === t.run.chunks[2].earliest && third++ === 0 ? { polls: 1, final: 'failed', events: 0, bytes: 0 }
      : { polls: 1, final: 'finished', events: 5, bytes: 9 };
    await t.store.saveRun(t.run);
    const r = await t.until(finished);
    expect(r.status).toBe('completed_with_errors');
    const bad = r.chunks[1];
    expect(bad.status).toBe('failed');
    expect(bad.error).toMatch(/The Collector job failed in Worker Group default\. 1 of 2 tasks failed\. S3 bucket 'fake' error: 403 message: UnknownError\. AWS denied reading the bucket/);
    expect(bad.error).toMatch(/may already have sent some events/);
    expect(bad.attempts).toBe(1);
    expect(r.chunks[2]).toMatchObject({ status: 'completed', attempts: 2, eventCount: 5 });
    expect(r.chunks.filter((c) => c.status === 'completed')).toHaveLength(2);
    expect(r.log.some((l) => /throttl|limit/i.test(l.message))).toBe(true);
  });

  it('Stop cancels the Collector jobs in Stream', async () => {
    const t = setup({ group: 'default', source: { kind: 'saved', id: 'Windows' } });
    t.cribl.collectPlanner = () => ({ polls: 50, final: 'finished', events: 1, bytes: 1 });
    await t.store.saveRun(t.run);
    await t.until((r) => r.chunks.filter((c) => c.status === 'running').length === 2);
    await t.store.queueCommand({ id: 'k1', runId: 'r1', type: 'stop', at: 1_700_000_100_000 });
    const r = await t.until(finished);
    expect(r.status).toBe('canceled');
    expect([...t.g.collectRuns.values()].filter((x) => x.state === 'cancelled')).toHaveLength(2);
  });

  it('a Collector job canceled in Stream stops the run instead of failing the chunk', async () => {
    const t = setup({ group: 'default', source: { kind: 'saved', id: 'Windows' } });
    t.cribl.collectPlanner = () => ({ polls: 50, final: 'finished', events: 1, bytes: 1 });
    await t.store.saveRun(t.run);
    await t.until((r) => r.chunks.filter((c) => c.status === 'running').length === 2);
    const jobs = [...t.g.collectRuns.values()];
    jobs[0].state = 'cancelled'; // someone pressed Cancel on the job in Stream's Job Inspector
    const r = await t.until(finished);
    expect(r.status).toBe('canceled');
    expect(r.chunks.some((c) => c.status === 'failed')).toBe(false);
    expect(r.stoppedOutside).toMatchObject({ what: 'Collector job', jobId: jobs[0].id });
    expect(r.log.some((l) => /was canceled in Cribl Stream \(Worker Group default\)/.test(l.message))).toBe(true);
    expect(jobs[1].state).toBe('cancelled');
  });
});
