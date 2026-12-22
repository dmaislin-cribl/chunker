import { describe, expect, it } from 'vitest';
import { CriblApi } from '../shared/api.ts';
import { driveRun } from '../shared/app/driver.ts';
import { createRun } from '../shared/run/runs.ts';
import { KvStore, RunStore, needsEngine } from '../shared/store.ts';
import { JOB_LIMIT_DEFAULTS, SCALE_READY_MS, jobLimitsOf, mbpsOf, processesFor, restoreOwed, restorePlan, saturationOf, saturationText, sizeOptions, slotsOf, workersReady } from '../shared/stream/groupScale.ts';
import type { CollectConfig, Run } from '../shared/types.ts';
import { FakeCribl } from './fakeCribl.ts';
import { config } from './helpers.ts';

const H = 3600;
const T0 = 1_800_000_000;

describe('groupScale: slots and saturation', () => {
  it('reads the job limits with Cribl defaults for what is unset', () => {
    expect(jobLimitsOf(undefined)).toEqual(JOB_LIMIT_DEFAULTS);
    // Live (demo): concurrentJobLimit and concurrentTaskLimit are set, maxTaskPerc is not.
    expect(jobLimitsOf({ concurrentJobLimit: 10, concurrentTaskLimit: 2 })).toEqual({ taskLimit: 2, maxTaskPerc: 0.5, jobLimit: 10 });
    expect(jobLimitsOf({ concurrentTaskLimit: 4, maxTaskPerc: 0.25, concurrentJobLimit: 3 })).toEqual({ taskLimit: 4, maxTaskPerc: 0.25, jobLimit: 3 });
    expect(jobLimitsOf({ maxTaskPerc: 5, concurrentTaskLimit: 0 })).toEqual(JOB_LIMIT_DEFAULTS);
  });
  it('counts slots: processes × tasks, one job at most half, two jobs fill the group', () => {
    // demo at 1024: 2 Workers × 3 processes.
    expect(slotsOf(6)).toEqual({ slots: 12, perJob: 6, jobsToFill: 2 });
    expect(slotsOf(186, { taskLimit: 2, maxTaskPerc: 0.1, jobLimit: 5 })).toEqual({ slots: 372, perJob: 37, jobsToFill: 5 });
    expect(slotsOf(0).slots).toBe(0);
  });
  it('says whether the run can fill the slots, and how busy they are', () => {
    const one = saturationOf(6, JOB_LIMIT_DEFAULTS, 1, 6, 6);
    expect(one).toMatchObject({ canFill: false, share: 0.5 });
    expect(saturationText('default', 6, one)).toBe('default has 6 Worker Processes, so 12 Collector tasks can run at once; one Collector run may use up to 6. 6 are running now (50%). 1 at a time uses at most 6; 2 at a time fills them.');
    expect(saturationOf(6, JOB_LIMIT_DEFAULTS, 3).canFill).toBe(true);
    expect(saturationText('g', 0, saturationOf(0, JOB_LIMIT_DEFAULTS, 2))).toMatch(/no connected Workers/);
  });
  it('lists every managed size with its processes, slots and a best-case time', () => {
    expect(processesFor(512)).toBe(3);
    expect(processesFor(2048)).toBe(9);
    expect(processesFor(15360)).toBe(186);
    expect([512, 1024, 2048, 10240, 15360].map(mbpsOf)).toEqual([6, 12, 24, 120, 180]);
    const opts = sizeOptions(1024, JOB_LIMIT_DEFAULTS, 12e9, 1e6);
    expect(opts).toHaveLength(10);
    expect(opts.find((o) => o.current)).toMatchObject({ rate: 1024, processes: 6, slots: 12, seconds: 1000 });
    expect(opts.find((o) => o.rate === 2048)).toMatchObject({ slots: 18, jobsToFill: 2 });
    expect(sizeOptions(1024, JOB_LIMIT_DEFAULTS)[0].seconds).toBeUndefined();
  });
  it('waits for healthy Workers on the config version with enough processes', () => {
    const w = (status: string, version = 'abc1234') => ({ status, processes: 3, version });
    expect(workersReady([w('healthy'), w('healthy')], 9, 6, 'abc1234').ready).toBe(false);
    expect(workersReady([w('healthy'), w('healthy'), w('starting')], 9, 6, 'abc1234')).toMatchObject({ ready: false, processes: 6 });
    expect(workersReady([w('healthy'), w('healthy'), w('healthy', 'old0000')], 9, 6, 'abc1234').ready).toBe(false);
    expect(workersReady([w('healthy'), w('healthy'), w('healthy')], 9, 6, 'abc1234')).toMatchObject({ ready: true, healthy: 3, processes: 9 });
    // Size not in the table: more processes than before.
    expect(workersReady([w('healthy'), w('healthy'), w('healthy')], 0, 6).ready).toBe(true);
  });
  it('restores only over its own size', () => {
    const s = { group: 'g', from: 1024, to: 2048, state: 'ready' as const, applied: true };
    expect(restorePlan(s, 2048)).toBe('restore');
    expect(restorePlan(s, 1024)).toBe('done');
    expect(restorePlan(s, 4096)).toBe('changed');
    expect(restoreOwed(s)).toBe(true);
    expect(restoreOwed({ ...s, state: 'restored', applied: false })).toBe(false);
    expect(restoreOwed({ ...s, applied: false })).toBe(false);
  });
});

function setup(collect: CollectConfig, concurrency = 1) {
  const cribl = new FakeCribl();
  const f = (u: string, i?: RequestInit) => cribl.fetch(u, i);
  const api = new CriblApi(f, '/api/v1');
  const store = new RunStore(new KvStore(f, '/api/v1'));
  let clock = 1_900_000_000_000;
  cribl.planner = () => ({ polls: 1, final: 'completed', count: 0 });
  const run = createRun(config({ delivery: 'collect', query: '', collect, concurrency, earliest: T0, latest: T0 + 3 * H, chunkSeconds: H, chunkLabel: '1 hour', order: 'oldest' }), 'browser', 'r1', clock);
  const step = () => driveRun('r1', { api, store, engine: 'browser', now: () => clock });
  const until = async (pred: (r: Run) => boolean, max = 120, tick = 20_000) => {
    let r: Run | undefined;
    for (let i = 0; i < max; i++) {
      r = (await step()) ?? undefined;
      if (r && pred(r)) return r;
      clock += tick;
    }
    throw new Error(`condition not met; last ${r?.status} ${JSON.stringify(r?.scale)}`);
  };
  return { cribl, store, run, until, now: () => clock, tick: (ms: number) => (clock += ms) };
}

const SAVED: CollectConfig = { group: 'default', source: { kind: 'saved', id: 'Windows' } };
const jobsOf = (c: FakeCribl) => c.stream.get('default')!.collectRuns.size;

describe('groupScale: the engine', () => {
  it('scales up, waits for the Workers before the first chunk, fills the slots, then puts the size back', async () => {
    const t = setup({ ...SAVED, scale: { to: 2048, fill: true } });
    await t.store.saveRun(t.run);
    const waiting = await t.until((r) => r.scale?.state === 'waiting');
    expect(t.cribl.groupPatches).toEqual([{ group: 'default', rate: 2048, at: expect.any(Number) }]);
    expect(waiting.scale).toMatchObject({ from: 1024, to: 2048, before: 6, target: 9, applied: true });
    expect(jobsOf(t.cribl)).toBe(0);
    const ready = await t.until((r) => r.scale?.state === 'ready');
    // 9 processes × 2 = 18 slots, 9 per job: 2 Collector runs at a time.
    expect(ready.config.concurrency).toBe(2);
    expect(ready.scale).toMatchObject({ processes: 9, workers: 3, concurrencyFrom: 1 });
    expect(ready.log.some((l) => /is ready at 24 MB\/s/.test(l.message))).toBe(true);
    const done = await t.until((r) => r.status === 'completed' && r.scale?.state === 'restored');
    expect(t.cribl.groupPatches.map((p) => p.rate)).toEqual([2048, 1024]);
    expect(t.cribl.groupRates.default).toBe(1024);
    expect(needsEngine(done)).toBe(false);
    expect(done.log.some((l) => /Put Worker Group default back to 12 MB\/s/.test(l.message))).toBe(true);
  });

  it('puts the size back when the run is stopped while it waits', async () => {
    const t = setup({ ...SAVED, scale: { to: 2048 } });
    t.cribl.scaleDelayReads = 1000;
    await t.store.saveRun(t.run);
    const w = await t.until((r) => r.scale?.state === 'waiting');
    expect(needsEngine(w)).toBe(true);
    await t.store.queueCommand({ id: 'k1', runId: 'r1', type: 'stop', at: t.now() });
    const done = await t.until((r) => r.status === 'canceled' && r.scale?.state === 'restored');
    expect(t.cribl.groupRates.default).toBe(1024);
    expect(jobsOf(t.cribl)).toBe(0);
    expect(needsEngine(done)).toBe(false);
  });

  it('starts anyway after the wait limit, and Start now skips the wait', async () => {
    const t = setup({ ...SAVED, scale: { to: 2048 } });
    t.cribl.scaleDelayReads = 100_000;
    await t.store.saveRun(t.run);
    await t.until((r) => r.scale?.state === 'waiting');
    const r = await t.until((x) => x.scale?.state === 'ready', 200, 60_000);
    expect(r.scale?.timedOut).toBe(true);
    expect(r.log.some((l) => new RegExp(`not all ready after ${SCALE_READY_MS / 60_000} minutes`).test(l.message))).toBe(true);

    const u = setup({ ...SAVED, scale: { to: 2048 } });
    u.cribl.scaleDelayReads = 100_000;
    await u.store.saveRun(u.run);
    await u.until((x) => x.scale?.state === 'waiting');
    await u.store.queueCommand({ id: 'k2', runId: 'r1', type: 'scaleSkip', at: u.now() });
    const s = await u.until((x) => x.scale?.state === 'ready');
    expect(s.scale?.timedOut).toBeUndefined();
    await u.until((x) => x.status === 'completed' && x.scale?.state === 'restored');
  });

  it("never puts a size back over someone else's change", async () => {
    const t = setup({ ...SAVED, scale: { to: 2048 } });
    await t.store.saveRun(t.run);
    await t.until((r) => r.scale?.state === 'ready');
    t.cribl.groupRates.default = 4096;
    const done = await t.until((r) => r.status === 'completed' && r.scale?.state === 'kept');
    expect(t.cribl.groupPatches.map((p) => p.rate)).toEqual([2048]);
    expect(t.cribl.groupRates.default).toBe(4096);
    expect(done.scale?.note).toMatch(/Someone changed default's size/);
    expect(needsEngine(done)).toBe(false);
  });

  it('skips a group that is not Cribl-managed, or already big enough', async () => {
    const t = setup({ ...SAVED, scale: { to: 1024 } });
    await t.store.saveRun(t.run);
    const r = await t.until((x) => x.status === 'completed');
    expect(r.scale).toMatchObject({ state: 'skipped' });
    expect(t.cribl.groupPatches).toEqual([]);
  });

  it('puts the size back at the safety deadline while the run still runs, and Put size back works', async () => {
    const t = setup({ ...SAVED, scale: { to: 2048, maxHours: 1 } });
    t.cribl.planner = () => ({ polls: 10_000, final: 'completed', count: 0 });
    t.cribl.collectPlanner = () => ({ polls: 10_000, final: 'finished', events: 1, bytes: 1 });
    await t.store.saveRun(t.run);
    await t.until((r) => r.scale?.state === 'ready');
    const r = await t.until((x) => x.scale?.state === 'restored', 400, 60_000);
    expect(r.status).toBe('running');
    expect(r.log.some((l) => /safety deadline passed/.test(l.message))).toBe(true);
    expect(t.cribl.groupRates.default).toBe(1024);
  });

  it('a failed resize retries once, then the run goes on at its size', async () => {
    const t = setup({ ...SAVED, scale: { to: 2048 } });
    t.cribl.streamFail.push({ match: /^PATCH \/products\/stream\/groups\/default$/, status: 500, times: 2 });
    await t.store.saveRun(t.run);
    const r = await t.until((x) => x.status === 'completed');
    expect(r.scale).toMatchObject({ state: 'failed', applied: false });
    expect(t.cribl.groupRates.default).toBe(1024);
    expect(r.log.some((l) => /The run goes on at 12 MB\/s/.test(l.message))).toBe(true);
  });
});

describe('groupScale: a resize that errored but went through', () => {
  it('still owes the restore', async () => {
    const t = setup({ ...SAVED, scale: { to: 2048 } });
    // The PATCH lands, but the answer is lost.
    const orig = t.cribl.fetch.bind(t.cribl);
    let once = true;
    t.cribl.fetch = async (u: string, i?: RequestInit) => {
      const r = await orig(u, i);
      if (once && i?.method === 'PATCH' && /\/products\/stream\/groups\/default$/.test(u)) {
        once = false;
        return new Response('{"message":"gateway timeout"}', { status: 504 });
      }
      return r;
    };
    await t.store.saveRun(t.run);
    const done = await t.until((r) => r.status === 'completed' && r.scale?.state === 'restored');
    expect(done.scale?.applied).toBe(false);
    expect(t.cribl.groupRates.default).toBe(1024);
  });
});
