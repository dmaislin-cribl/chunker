// 1.3.90: search sharing. Slow down or pause between chunks for searches outside the app, ask first
// (applied after the countdown unless someone says Not now), go back up after a quiet spell, fair
// share between the app's own runs, and a per-run opt-out.
import { describe, expect, it } from 'vitest';
import { CriblApi, toJobInfo } from '../shared/api.ts';
import { driveRun } from '../shared/app/driver.ts';
import { applyCommand } from '../shared/engine.ts';
import { createRun } from '../shared/run/runs.ts';
import { answer, countOthers, decide, DECLINE_MS, DEFAULT_SHARING, fairShare, SharingPeers, sharingLimit, sharingSettings, sharingText, wanted, type OtherSearches, type SharingSettings } from '../shared/plan/sharing.ts';
import { KvStore, RunStore } from '../shared/store.ts';
import { DEFAULT_SETTINGS, type Run } from '../shared/types.ts';
import { FakeCribl } from './fakeCribl.ts';
import { config } from './helpers.ts';

const S = (over: Partial<SharingSettings> = {}): SharingSettings => ({ ...DEFAULT_SHARING, ...over });
const O = (outside: number, queued = 0, users: string[] = []): OtherSearches => ({ at: 0, outside, queued, users });
const MIN = 60_000;

describe('sharing: pure', () => {
  it('ships the same defaults in Settings', () => {
    expect(sharingSettings(DEFAULT_SETTINGS)).toEqual(DEFAULT_SHARING);
    expect(sharingSettings({})).toEqual(DEFAULT_SHARING);
    expect(sharingSettings({ sharingMode: 'nope', sharingAskSeconds: 1, sharingBusyAt: 0 })).toMatchObject({ mode: 'ask', askSeconds: 10, busyAt: 1 });
  });

  it('counts only unfinished, recent searches from outside the app', () => {
    const now = 10 * 3600_000;
    const jobs = [
      { id: 'a', status: 'running', user: 'chunker', appId: 'chunker' },
      { id: 'b', status: 'running', user: 'ana', appId: 'chunker' }, // a browser-engine run of the app
      { id: 'c', status: 'running', user: 'u1', displayUsername: 'Ana', timeCreated: now - 60_000 },
      { id: 'd', status: 'queued', user: 'u2', timeCreated: now - 60_000 },
      { id: 'e', status: 'completed', user: 'u3' },
      { id: 'f', status: 'running', user: 'u4', timeCreated: now - 7 * 3600_000 }, // stale
    ].map((j) => toJobInfo(j));
    expect(countOthers(jobs, ['chunker'], new Set(), now)).toEqual({ at: now, outside: 2, queued: 1, users: ['Ana', 'u2'] });
  });

  it('slows to half when others search, pauses when one waits in the queue, and leaves one-at-a-time runs alone', () => {
    expect(wanted(O(0), 4, S())).toMatchObject({ state: 'normal' });
    expect(wanted(O(1, 0, ['Ana']), 4, S())).toMatchObject({ state: 'lowered', limit: 2 });
    expect(wanted(O(1), 4, S()).why).toMatch(/1 other search is running/);
    expect(wanted(O(1), 1, S())).toMatchObject({ state: 'normal' });
    expect(wanted(O(2, 1), 1, S())).toMatchObject({ state: 'paused' });
    expect(wanted(O(1), 4, S({ busyAt: 3 }))).toMatchObject({ state: 'normal' });
  });

  it('ask: asks, applies after the countdown, and goes back up only after a quiet spell', () => {
    const s = S({ askSeconds: 30, quietMinutes: 5 });
    let d = decide(undefined, O(2), 4, s, 0);
    expect(d.sharing.state).toBe('normal');
    expect(d.sharing.ask).toMatchObject({ state: 'lowered', limit: 2, deadline: 30_000 });
    expect(d.log?.message).toMatch(/asks: .*applies in 30 seconds unless someone chooses Not now/);
    expect(sharingText(d.sharing)).toBe('Asking to make room for other searches');
    d = decide(d.sharing, O(2), 4, s, 20_000);
    expect(d.sharing.state).toBe('normal');
    d = decide(d.sharing, O(2), 4, s, 31_000);
    expect(d.sharing).toMatchObject({ state: 'lowered', limit: 2 });
    expect(d.sharing.ask).toBeUndefined();
    expect(sharingLimit(d.sharing)).toBe(2);
    // Quiet for less than 5 minutes: stays slowed.
    d = decide(d.sharing, O(0), 4, s, 2 * MIN);
    d = decide(d.sharing, O(0), 4, s, 6 * MIN);
    expect(d.sharing.state).toBe('lowered');
    d = decide(d.sharing, O(0), 4, s, 7.1 * MIN);
    expect(d.sharing.state).toBe('normal');
    expect(d.log?.message).toMatch(/quietened for 5 minutes, so back to 4 at a time/);
    expect(sharingLimit(d.sharing)).toBe(Infinity);
  });

  it('a busy moment in the quiet spell starts the spell again', () => {
    const s = S({ mode: 'auto' });
    let d = decide(undefined, O(1, 1), 4, s, 0);
    expect(d.sharing.state).toBe('paused');
    expect(sharingLimit(d.sharing)).toBe(0);
    d = decide(d.sharing, O(0), 4, s, 1 * MIN);
    d = decide(d.sharing, O(1, 1), 4, s, 4 * MIN);
    d = decide(d.sharing, O(0), 4, s, 5 * MIN);
    d = decide(d.sharing, O(0), 4, s, 9 * MIN);
    expect(d.sharing.state).toBe('paused');
    d = decide(d.sharing, O(0), 4, s, 10.1 * MIN);
    expect(d.sharing.state).toBe('normal');
  });

  it('auto applies at once; advise only suggests', () => {
    expect(decide(undefined, O(1), 4, S({ mode: 'auto' }), 0).sharing).toMatchObject({ state: 'lowered', limit: 2 });
    const a = decide(undefined, O(1), 4, S({ mode: 'advise' }), 0);
    expect(a.sharing.state).toBe('normal');
    expect(a.sharing.advice).toMatchObject({ state: 'lowered', limit: 2 });
    expect(a.log?.message).toMatch(/suggests/);
    // Said once, not every check.
    expect(decide(a.sharing, O(1), 4, S({ mode: 'advise' }), MIN).log).toBeUndefined();
  });

  it('Apply now, Not now and Keep full speed', () => {
    const asked = decide(undefined, O(1), 4, S(), 0).sharing;
    expect(answer(asked, 'apply', 1000)!.sharing).toMatchObject({ state: 'lowered', limit: 2 });
    const no = answer(asked, 'decline', 1000)!.sharing;
    expect(no).toMatchObject({ state: 'normal', declinedUntil: 1000 + DECLINE_MS });
    expect(no.ask).toBeUndefined();
    // Declined: no new ask for an hour (it says what it would do instead), then it may ask again.
    const later = decide(no, O(1), 4, S(), 40 * MIN).sharing;
    expect(later.ask).toBeUndefined();
    expect(later.advice).toMatchObject({ state: 'lowered' });
    expect(decide(later, O(1), 4, S(), 61 * MIN).sharing.ask).toBeDefined();
    const paused = decide(undefined, O(1, 1), 4, S({ mode: 'auto' }), 0).sharing;
    const full = answer(paused, 'full', 5)!;
    expect(full.sharing.state).toBe('normal');
    expect(full.log?.message).toMatch(/keeping full speed for an hour/);
  });

  it('fair share splits what Cribl allows between the runs searching', () => {
    expect(fairShare(6, 0)).toBe(6);
    expect(fairShare(6, 1)).toBe(3);
    expect(fairShare(6, 2)).toBe(2);
    expect(fairShare(2, 5)).toBe(1);
    expect(sharingLimit({ state: 'normal', since: 0, share: 3 })).toBe(3);
    expect(sharingLimit({ state: 'lowered', since: 0, limit: 2, share: 3 })).toBe(2);
  });

  it('one Search history read serves every run of the engine for two minutes', async () => {
    let reads = 0;
    let now = 0;
    const p = new SharingPeers(async () => { reads++; return [toJobInfo({ id: 'x', status: 'running', user: 'u' })]; }, ['chunker'], () => now);
    expect((await p.otherSearches())?.outside).toBe(1);
    now = 60_000;
    await p.otherSearches();
    expect(reads).toBe(1);
    now = 121_000;
    await p.otherSearches();
    expect(reads).toBe(2);
    p.seen('a', true);
    p.seen('b', true);
    p.seen('c', false);
    expect(p.peers('a')).toBe(1);
    p.seen('a', true, ['a']);
    expect(p.peers('a')).toBe(0);
  });
});

function setup(over: Partial<SharingSettings> = {}, cfg: Record<string, unknown> = {}) {
  const cribl = new FakeCribl();
  const f = (u: string, i?: RequestInit) => cribl.fetch(u, i);
  const api = new CriblApi(f, '/api/v1');
  const store = new RunStore(new KvStore(f, '/api/v1'));
  let clock = 1_700_000_000_000;
  cribl.planner = () => ({ polls: 3, final: 'completed', count: 10 });
  const run = createRun(config({ latest: 1_000 + 12 * 3600, chunkSeconds: 3600, chunkLabel: '1 hour', concurrency: 4, ...cfg }), 'backend', 'r1', clock);
  const sharing = S(over);
  let peers = 0;
  const drive = () => driveRun('r1', { api, store, engine: 'backend', now: () => clock, sharing, peers: () => peers });
  const until = async (pred: (r: Run) => boolean, max = 400) => {
    let r: Run | undefined;
    for (let i = 0; i < max; i++) {
      r = await drive();
      if (r && pred(r)) return r;
      clock += 10_000;
    }
    throw new Error(`not met; last ${r?.status} ${JSON.stringify(r?.sharing)}`);
  };
  const inFlight = (r: Run) => r.chunks.filter((c) => c.status === 'running' || c.status === 'launching').length;
  return { cribl, store, run, until, drive, inFlight, setPeers: (n: number) => { peers = n; }, now: () => clock, tick: (ms: number) => { clock += ms; } };
}

describe('sharing: engine', () => {
  it('a colleague\'s search slows the run after the countdown, and the run goes back up once it ends', async () => {
    const t = setup({}, { latest: 1_000 + 96 * 3600 });
    await t.store.saveRun(t.run);
    await t.until((r) => t.inFlight(r) === 4);
    t.cribl.otherJobs = [{ id: 'dash', status: 'running', user: 'u1', displayUsername: 'Ana' }];
    t.tick(2 * MIN);
    const asked = await t.until((r) => !!r.sharing?.ask);
    expect(asked.sharing?.ask).toMatchObject({ state: 'lowered', limit: 2 });
    expect(asked.log.some((l) => /Search sharing asks: 1 other search is running \(Ana\)/.test(l.message))).toBe(true);
    const slowed = await t.until((r) => r.sharing?.state === 'lowered');
    expect(slowed.status).toBe('running');
    // Running chunks finish; no more than 2 run at once from then on.
    const two = await t.until((r) => t.inFlight(r) <= 2);
    expect(two.sharing?.state).toBe('lowered');
    for (let i = 0; i < 30; i++) {
      const r = (await t.drive())!;
      expect(t.inFlight(r)).toBeLessThanOrEqual(2);
      t.tick(10_000);
    }
    t.cribl.otherJobs = [];
    const back = await t.until((r) => r.sharing?.state === 'normal' || r.status !== 'running', 600);
    expect(back.status).toBe('running');
    expect(back.log.some((l) => /quietened for 5 minutes, so back to 4 at a time/.test(l.message))).toBe(true);
  });

  it('a search waiting in Cribl\'s queue pauses new chunks without the user\'s Pause', async () => {
    const t = setup({ mode: 'auto' });
    await t.store.saveRun(t.run);
    await t.until((r) => t.inFlight(r) > 0);
    t.cribl.otherJobs = [{ id: 'sched', status: 'queued', user: 'u2' }];
    t.tick(2 * MIN);
    const paused = await t.until((r) => r.sharing?.state === 'paused');
    expect(paused.status).toBe('running');
    const idle = await t.until((r) => t.inFlight(r) === 0);
    const pending = idle.chunks.filter((c) => c.status === 'pending').length;
    for (let i = 0; i < 20; i++) { await t.drive(); t.tick(10_000); }
    const still = (await t.store.getRun('r1'))!;
    expect(still.chunks.filter((c) => c.status === 'pending').length).toBe(pending);
    // Keep full speed: starts again at once, whatever is queued.
    const after = await applyCommand(still, { id: 'c1', runId: 'r1', type: 'sharing', at: t.now(), by: 'Ana', sharing: 'full' }, { api: new CriblApi(t.cribl.fetch, '/api/v1'), now: t.now, engine: 'backend' });
    expect(after.sharing?.state).toBe('normal');
    await t.store.saveRun(after);
    await t.until((r) => t.inFlight(r) > 0);
  });

  it('a run set to not adjust, Stream Replay and mode off are left alone', async () => {
    for (const [over, cfg] of [[{ mode: 'auto' }, { noSharing: true }], [{ mode: 'off' }, {}]] as const) {
      const t = setup(over, cfg);
      t.cribl.otherJobs = [{ id: 'sched', status: 'queued', user: 'u2' }];
      await t.store.saveRun(t.run);
      const r = await t.until((x) => t.inFlight(x) === 4);
      expect(r.sharing).toBeUndefined();
    }
  });

  it('fair share: with another run of the app searching, each starts half of what Cribl allows', async () => {
    const t = setup({ mode: 'auto' });
    t.setPeers(1);
    await t.store.saveRun({ ...t.run, searchCap: { at: t.now(), limit: 4, setBy: 'test' } });
    const r = await t.until((x) => t.inFlight(x) === 2);
    expect(r.sharing).toMatchObject({ peers: 1, share: 2 });
    for (let i = 0; i < 10; i++) { const x = (await t.drive())!; expect(t.inFlight(x)).toBeLessThanOrEqual(2); t.tick(10_000); }
    expect(r.log.some((l) => /1 other run of this app is searching too, so this run starts at most 2 of the 4/.test(l.message))).toBe(true);
  });
});
