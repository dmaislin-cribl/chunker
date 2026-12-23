// 1.3.152 Stream safety fixes: shared scale-ups, kept Collectors, app-id guard on Collector saves, cleanups with
// nothing to commit, commits that check for new undeployed changes, resumed commits that check their files,
// reused Routes marked Keep, and Destinations that Sources or saved Collectors still send to.
import { describe, expect, it } from 'vitest';
import { CriblApi } from '../shared/api.ts';
import { driveRun } from '../shared/app/driver.ts';
import { restoreScale, stepScale } from '../shared/engine/scale.ts';
import { cleanupStreamRouting, outputUsed } from '../shared/engine/stream.ts';
import type { EngineDeps } from '../shared/engine/core.ts';
import { createRun } from '../shared/run/runs.ts';
import { KvStore, RunStore } from '../shared/store.ts';
import { commitAndDeploy, reviewCommit } from '../shared/stream/streamCommit.ts';
import { commitOwn, recordKey } from '../shared/stream/streamObjects.ts';
import type { Run, ScaleHold, StreamSetup } from '../shared/types.ts';
import { FakeCribl } from './fakeCribl.ts';
import { config } from './helpers.ts';

const DIR = 'groups/default/local/cribl';

function holds() {
  const m = new Map<string, ScaleHold>();
  return { m, api: { get: async (g: string) => m.get(g), put: async (h: ScaleHold) => void m.set(h.group, structuredClone(h)), delete: async (g: string) => void m.delete(g) } };
}

describe('1.3.152: overlapping scale-ups share one record', () => {
  const mk = (clock: number, id: string, to: number) => createRun(config({ delivery: 'collect', query: '', collect: { group: 'default', source: { kind: 'saved', id: 'Windows' }, output: 'devnull', scale: { to, fill: false } } }), 'backend', id, clock);

  function env() {
    const cribl = new FakeCribl();
    const api = new CriblApi((u, i) => cribl.fetch(u, i), '/api/v1');
    const h = holds();
    let clock = 1_700_000_000_000;
    const deps = { api, now: () => clock, scaleHolds: h.api, lock: async () => async () => undefined } as unknown as EngineDeps;
    return { cribl, h, deps, tick: (ms: number) => (clock += ms), at: () => clock };
  }

  it('A 1024→2048, B →4096: A ends and hands over; B ends and puts back 1024', async () => {
    const { cribl, h, deps, tick, at } = env();
    const a = mk(at(), 'ra', 2048);
    const b = mk(at(), 'rb', 4096);
    await stepScale(a, deps);
    expect(a.scale).toMatchObject({ from: 1024, to: 2048, applied: true });
    tick(1000);
    await stepScale(b, deps);
    expect(b.scale).toMatchObject({ from: 1024, to: 4096, applied: true, joined: true });
    expect(cribl.groupRates.default).toBe(4096);
    expect(Object.keys(h.m.get('default')!.holders).sort()).toEqual(['ra', 'rb']);
    a.status = 'completed';
    await restoreScale(a, deps);
    expect(a.scale).toMatchObject({ state: 'kept', applied: false, handedTo: ['rb'] });
    expect(cribl.groupRates.default).toBe(4096);
    b.status = 'completed';
    await restoreScale(b, deps);
    expect(b.scale).toMatchObject({ state: 'restored' });
    expect(cribl.groupRates.default).toBe(1024);
    expect(h.m.has('default')).toBe(false);
  });

  it('B needs no more than A set: it joins without a resize, and A ending first does not shrink it under B', async () => {
    const { cribl, deps, tick, at } = env();
    const a = mk(at(), 'ra', 2048);
    const b = mk(at(), 'rb', 2048);
    await stepScale(a, deps);
    tick(1000);
    const resizesBefore = JSON.stringify(cribl.groupRates);
    await stepScale(b, deps);
    expect(b.scale).toMatchObject({ joined: true, applied: true, from: 1024, state: 'waiting' });
    expect(JSON.stringify(cribl.groupRates)).toBe(resizesBefore);
    a.status = 'completed';
    await restoreScale(a, deps);
    expect(cribl.groupRates.default).toBe(2048);
    b.status = 'failed';
    await restoreScale(b, deps);
    expect(cribl.groupRates.default).toBe(1024);
  });

  it('a resize that errors but went through still owes the size back', async () => {
    const { cribl, deps, at } = env();
    const a = mk(at(), 'ra', 2048);
    const real = cribl.fetch.bind(cribl);
    let fail = true;
    cribl.fetch = async (u: string, i?: RequestInit) => {
      const r = await real(u, i);
      if (fail && i?.method === 'PATCH' && /products\/stream\/groups\/default/.test(u)) { fail = false; return new Response('gateway', { status: 502 }); }
      return r;
    };
    await stepScale(a, deps);
    expect(cribl.groupRates.default).toBe(2048);
    expect(a.scale).toMatchObject({ applied: true, state: 'waiting' });
  });
});

describe('1.3.152: Collectors', () => {
  it('saveCollector refuses ids that are not the app\'s', async () => {
    const cribl = new FakeCribl();
    const api = new CriblApi((u, i) => cribl.fetch(u, i), '/api/v1');
    await expect(api.saveCollector('default', { id: 'Windows', type: 'collection' }, true)).rejects.toThrow(/only changes its own/);
  });

  it('a kept Collector under the engine\'s id is never changed by a Stream Replay run', async () => {
    const cribl = new FakeCribl();
    const f = (u: string, i?: RequestInit) => cribl.fetch(u, i);
    const api = new CriblApi(f, '/api/v1');
    const kv = new KvStore(f, '/api/v1');
    const store = new RunStore(kv);
    let clock = 1_700_000_000_000;
    const g = cribl.stream.get('default')!;
    // Made with Create Collector before 1.3.152 gave such names a c_ prefix.
    const kept = { id: 'chunker_lake_windows_xml', type: 'collection', description: 'Made in Chunker.', collector: { type: 's3', conf: { bucket: "'acme'", path: '/logs/' } }, input: { type: 'collection' } };
    g.savedJobs.set(kept.id, structuredClone(kept));
    await kv.put(recordKey('default', 'collector', kept.id), { group: 'default', kind: 'collector', id: kept.id, firstSeen: clock, keep: true });
    const run = createRun(config({ delivery: 'collect', query: '', collect: { group: 'default', source: { kind: 'lake', dataset: 'windows_xml' }, output: 'devnull' } }), 'backend', 'r1', clock);
    await store.saveRun(run);
    let r: Run = run;
    for (let i = 0; i < 4; i++) { r = (await driveRun('r1', { api, store, engine: 'backend', now: () => clock }))!; clock += 60_000; }
    expect(JSON.stringify(g.savedJobs.get(kept.id))).toBe(JSON.stringify(kept));
    expect(r.collect?.hold).toMatch(/is kept/);
    expect(g.pending.size).toBe(0);
  });

  function collectEnv() {
    const cribl = new FakeCribl();
    let diffEdit = false;
    let commitDuringWrite = false;
    const f = async (u: string, i?: RequestInit) => {
      if (diffEdit && /version\/diff/.test(u)) return new Response(JSON.stringify({ count: 1, items: [{ diffJson: [{ oldName: 'x', newName: 'x', blocks: [{ header: '@@', lines: [{ type: 'insert', content: '+  someone: else' }] }] }] }] }), { status: 200, headers: { 'content-type': 'application/json' } });
      const r = await cribl.fetch(u, i);
      if (commitDuringWrite && (i?.method === 'POST' || i?.method === 'PATCH') && /lib\/jobs/.test(u)) {
        commitDuringWrite = false;
        cribl.stream.get('default')!.pending.add(`${DIR}/outputs.yml`);
        cribl.userCommitAndDeploy('default', [`${DIR}/outputs.yml`], 'someone', false);
      }
      return r;
    };
    const api = new CriblApi(f, '/api/v1');
    const store = new RunStore(new KvStore(f, '/api/v1'));
    let clock = 1_700_000_000_000;
    const run = createRun(config({ delivery: 'collect', query: '', collect: { group: 'default', source: { kind: 'lake', dataset: 'web' }, output: 'devnull' } }), 'backend', 'r1', clock);
    return { cribl, api, store, run, setEdit: () => (diffEdit = true), setCommit: () => (commitDuringWrite = true), drive: async () => { const r = await driveRun('r1', { api, store, engine: 'backend', now: () => clock }); clock += 60_000; return r!; } };
  }

  it('someone\'s commit while the app writes holds the deploy (nothing of theirs goes live)', async () => {
    const e = collectEnv();
    await e.store.saveRun(e.run);
    e.setCommit();
    const r = await e.drive();
    expect(r.collect?.holdFor).toBe('deploy');
    expect(r.collect?.commit).toBeUndefined();
    expect(e.cribl.stream.get('default')!.deploys.filter((d) => d.method !== 'user')).toHaveLength(0);
  });

  it('a resumed commit holds when the file changed since the app wrote it', async () => {
    const e = collectEnv();
    // The first pass writes the Collector, then the commit fails once.
    const g = e.cribl.stream.get('default')!;
    await e.store.saveRun(e.run);
    const real = e.cribl.fetch.bind(e.cribl);
    let once = true;
    e.cribl.fetch = async (u: string, i?: RequestInit) => {
      if (once && /version\/commit/.test(u)) { once = false; return new Response('busy', { status: 503 }); }
      return real(u, i);
    };
    let r = await e.drive();
    expect(r.collect?.saved).toBe(true);
    expect(r.collect?.wroteDiffs).toBeDefined();
    expect(g.pending.has(`${DIR}/jobs.yml`)).toBe(true);
    e.setEdit();
    r = await e.drive();
    expect(r.collect?.hold).toMatch(/changed since the app wrote/);
    expect(r.collect?.commit).toBeUndefined();
  });
});

describe('1.3.152: routing cleanup', () => {
  function env() {
    const cribl = new FakeCribl();
    const api = new CriblApi((u, i) => cribl.fetch(u, i), '/api/v1');
    const clock = 1_700_000_000_000;
    const run = createRun(config({ delivery: 'search' }), 'backend', 'r1', clock);
    run.status = 'completed';
    run.finishedAt = clock;
    return { cribl, api, run, deps: (more: Partial<EngineDeps> = {}) => ({ api, now: () => clock, engine: 'backend', ...more }) as EngineDeps };
  }
  const setup = (over: Partial<StreamSetup> = {}): StreamSetup => ({ key: 'send', group: 'default', routeId: 'chunker_r1_send', outputs: ['devnull'], state: 'ready', cleanup: 'pending', written: true, ...over }) as StreamSetup;

  it('a Route already gone, with nothing uncommitted: nothing to commit, no watch', async () => {
    const e = env();
    e.run.streamSetup = [setup()];
    await cleanupStreamRouting(e.run, e.deps());
    const s = e.run.streamSetup[0]!;
    expect(s.cleanup).toBe('completed');
    expect(s.cleanupUncommitted).toBeUndefined();
    expect(s.cleanupWatchUntil).toBeUndefined();
    expect(e.run.log.at(-1)?.message).toMatch(/nothing to clean up or commit/);
  });

  it('a reused reusable Route marked Keep on the Stream map stays', async () => {
    const e = env();
    const s = setup({ routeId: 'chunker_shared_abc', shared: true, reused: true, cleanupMode: 'remove' });
    e.run.streamSetup = [s];
    e.cribl.stream.get('default')!.routes.routes.unshift({ id: 'chunker_shared_abc', name: 'x', filter: 'true', output: 'devnull', final: true } as never);
    await cleanupStreamRouting(e.run, e.deps({ routeInUse: async () => [], objectRecord: async () => ({ keep: true }) }));
    expect(s.cleanup).toBe('skipped');
    expect(e.cribl.stream.get('default')!.routes.routes.some((r) => r.id === 'chunker_shared_abc')).toBe(true);
    expect(e.run.log.at(-1)?.message).toMatch(/marked Keep/);
  });

  it('outputUsed sees QuickConnect Sources and saved Collectors', () => {
    const table = { id: 'default', routes: [] } as never;
    expect(outputUsed('chunker_lake_web', table, [], undefined, { inputs: [{ id: 'in_x', connections: [{ output: 'chunker_lake_web' }] }] })).toBe(true);
    expect(outputUsed('chunker_lake_web', table, [], undefined, { jobs: [{ id: 'j', input: { output: 'chunker_lake_web' } }] })).toBe(true);
    expect(outputUsed('chunker_lake_web', table, [], undefined, { inputs: [{ id: 'in_x' }], jobs: [{ id: 'j', input: {} }] })).toBe(false);
  });
});

describe('1.3.152: commits recheck undeployed changes', () => {
  it('commitAndDeploy refuses when someone committed since the review', async () => {
    const cribl = new FakeCribl();
    const api = new CriblApi((u, i) => cribl.fetch(u, i), '/api/v1');
    const g = cribl.stream.get('default')!;
    g.pending.add(`${DIR}/pipelines/route.yml`);
    const run = createRun(config({ delivery: 'search' }), 'backend', 'r1', 1);
    const s = { key: 'send', group: 'default', routeId: 'chunker_r1_send', outputs: ['devnull'], state: 'pending', cleanup: 'pending', commitFiles: [`${DIR}/pipelines/route.yml`] } as unknown as StreamSetup;
    const review = await reviewCommit(api, run, s, 'setup');
    expect(review.blocked).toBeUndefined();
    g.pending.add(`${DIR}/outputs.yml`);
    cribl.userCommitAndDeploy('default', [`${DIR}/outputs.yml`], 'someone', false);
    await expect(commitAndDeploy(api, review, { message: 'm', alsoUndeployed: false })).rejects.toThrow(/committed in Worker Group default since you reviewed/);
  });

  it('commitOwn commits but does not deploy when someone committed after the guard', async () => {
    const cribl = new FakeCribl();
    const api = new CriblApi((u, i) => cribl.fetch(u, i), '/api/v1');
    const g = cribl.stream.get('default')!;
    g.pending.add(`${DIR}/outputs.yml`);
    cribl.userCommitAndDeploy('default', [`${DIR}/outputs.yml`], 'someone', false);
    g.pending.add(`${DIR}/jobs.yml`);
    const r = await commitOwn(api, 'default', ['collector'], [], 'Chunker: test', true);
    expect(r.commit).toBeDefined();
    expect(r.deployed).toBe(false);
    expect(r.undeployedOthers).toEqual([`${DIR}/outputs.yml`]);
  });
});
