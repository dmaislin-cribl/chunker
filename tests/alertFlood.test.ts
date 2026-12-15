// A run the app store won't save must not flood its alert targets, and Stop (or Delete) must still
// stop it. Before 1.3.55 every engine tick started again from the last saved copy, so each tick sent
// another progress digest (a new saved search, a new email) and a Stop never stuck.
import { describe, expect, it } from 'vitest';
import { CriblApi } from '../shared/api.ts';
import { driveRun, SAVE_FAIL_LIMIT } from '../shared/driver.ts';
import { ALERT_SEARCH_PREFIX } from '../shared/ids.ts';
import { ALERT_LIMIT_DEFAULT } from '../shared/notify.ts';
const MAX_ALERTS_PER_HOUR = ALERT_LIMIT_DEFAULT.count;
import { createRun } from '../shared/runs.ts';
import { KvStore, RunStore, SAVE_ERROR_PREFIX } from '../shared/store.ts';
import type { RunConfig } from '../shared/types.ts';
import { FakeCribl } from './fakeCribl.ts';
import { config } from './helpers.ts';

type Fetch = (u: string, i?: RequestInit) => Promise<Response>;
const email = { id: 'system_email', type: 'smtp' as const, to: 'ops@example.com' };
const res = (status: number) => new Response(JSON.stringify({ message: `HTTP ${status}` }), { status });

function setup(cfg: Partial<RunConfig>) {
  const cribl = new FakeCribl();
  let wrap: (next: Fetch) => Fetch = (next) => next;
  const f: Fetch = (u, i) => wrap((uu, ii) => cribl.fetch(uu, ii))(u, i);
  const api = new CriblApi(f, '/api/v1');
  const store = new RunStore(new KvStore(f, '/api/v1'));
  let clock = 1_700_000_000_000;
  const now = () => clock;
  const run = createRun(config(cfg), 'backend', 'r1', clock);
  const drive = () => driveRun('r1', { api, store, engine: 'backend', now }).catch((e: unknown) => e as Error);
  const kvGet = (k: string) => { const v = cribl.kv.get(k); return v === undefined ? undefined : JSON.parse(v); };
  const alertSearches = () => [...cribl.saved.keys()].filter((k) => k.startsWith(ALERT_SEARCH_PREFIX));
  const isDocPut = (u: string, i?: RequestInit) => i?.method === 'PUT' && decodeURIComponent(u).includes('runs/doc/r1');
  return { cribl, store, run, drive, kvGet, alertSearches, isDocPut, advance: (ms: number) => (clock += ms), setWrap: (w: (next: Fetch) => Fetch) => (wrap = w) };
}

// Hourly chunks over a day, a digest after every finished job, an email target.
const flooding: Partial<RunConfig> = { earliest: 0, latest: 86_400, chunkSeconds: 3_600, concurrency: 2, alert: { events: ['progress', 'success', 'failure'], notify: [email], progressEveryJobs: 1 } };

describe('alerts when the app store refuses the run', () => {
  it('sends each digest at most once, however many ticks repeat it', async () => {
    const t = setup(flooding);
    await t.store.saveRun(t.run);
    // Let a few chunks finish so a digest is due, then make every save of the run fail.
    for (let i = 0; i < 3; i++) {
      await t.drive();
      t.advance(60_000);
    }
    const before = t.alertSearches().length;
    t.setWrap((next) => async (u, i) => (t.isDocPut(u, i) ? res(500) : next(u, i)));
    for (let i = 0; i < 120; i++) {
      await t.drive();
      t.advance(60_000); // two hours of one-minute ticks
    }
    const sent = t.alertSearches().length - before;
    expect(sent).toBeLessThanOrEqual(1);
    // The ledger has one entry per alert, and the failures are on record.
    const ledger = [...t.cribl.kv.keys()].filter((k) => k.startsWith('alertsent/r1/'));
    expect(ledger.length).toBe(t.alertSearches().length);
    expect(t.kvGet(`${SAVE_ERROR_PREFIX}r1`)).toMatchObject({ message: expect.stringMatching(/Could not save/) });
  });

  it('stops driving a run it keeps failing to save, so no more searches or alerts go out', async () => {
    const t = setup(flooding);
    await t.store.saveRun(t.run);
    await t.drive();
    t.setWrap((next) => async (u, i) => (t.isDocPut(u, i) ? res(500) : next(u, i)));
    for (let i = 0; i < SAVE_FAIL_LIMIT + 2; i++) {
      await t.drive();
      t.advance(60_000);
    }
    expect(t.kvGet(`${SAVE_ERROR_PREFIX}r1`)).toMatchObject({ halted: true });
    expect(t.cribl.kv.has('active/backend/r1')).toBe(false);
    expect(await t.store.activeRunIds('backend')).toEqual([]);
  });

  it('a Stop wins even when the run can\'t be saved: with a short log when that fits, else the engine lets go', async () => {
    // The full run is too big for the store, a shortened log isn't.
    const t = setup(flooding);
    await t.store.saveRun(t.run);
    await t.drive();
    const big = (await t.store.getRun('r1'))!;
    for (let i = 0; i < 200; i++) big.log.push({ at: i, level: 'info', message: 'x'.repeat(200) });
    await t.store.kv.put('runs/doc/r1', big);
    t.setWrap((next) => async (u, i) => (t.isDocPut(u, i) && String(i?.body ?? '').length > 30_000 ? res(413) : next(u, i)));
    await t.store.queueCommand({ id: 'stop1', runId: 'r1', type: 'stop', at: 1_700_000_000_000, by: 'ops' });
    await t.drive();
    const r = await t.store.getRun('r1');
    expect(r?.status).toBe('canceled');
    expect(r?.log.at(-1)?.message).toMatch(/saved it with only the last 40 log lines/);
    expect([...t.cribl.kv.keys()].some((k) => k.startsWith('cmd/r1/'))).toBe(false);

    // Nothing at all can be saved: the Stop still ends the engine's work on it.
    const u = setup(flooding);
    await u.store.saveRun(u.run);
    await u.drive();
    u.setWrap((next) => async (url, i) => (u.isDocPut(url, i) ? res(500) : next(url, i)));
    await u.store.queueCommand({ id: 'stop2', runId: 'r1', type: 'stop', at: 1_700_000_000_000, by: 'ops' });
    const before = u.alertSearches().length;
    for (let i = 0; i < 5; i++) {
      await u.drive();
      u.advance(60_000);
    }
    expect(u.cribl.kv.has('active/backend/r1')).toBe(false);
    expect(u.kvGet(`${SAVE_ERROR_PREFIX}r1`)).toMatchObject({ halted: true });
    expect(u.alertSearches().length - before).toBeLessThanOrEqual(1);
  });

  it('caps a run\'s alerts per hour, and sends nothing when the ledger can\'t be written', async () => {
    const t = setup(flooding);
    const at = 1_700_000_000_000;
    for (let i = 0; i < MAX_ALERTS_PER_HOUR; i++) expect(await t.store.claimAlert('r1', `progress:${i}`, at + i, MAX_ALERTS_PER_HOUR)).toBe('new');
    expect(await t.store.claimAlert('r1', 'progress:5', at + 100, MAX_ALERTS_PER_HOUR)).toBe('seen');
    expect(await t.store.claimAlert('r1', 'progress:99', at + 100, MAX_ALERTS_PER_HOUR)).toBe('cap');
    expect(await t.store.claimAlert('r1', 'progress:99', at + 3_700_000, MAX_ALERTS_PER_HOUR)).toBe('new');

    const u = setup(flooding);
    await u.store.saveRun(u.run);
    u.setWrap((next) => async (url, i) => (i?.method === 'PUT' && decodeURIComponent(url).includes('alertsent/') ? res(500) : next(url, i)));
    for (let i = 0; i < 10; i++) {
      await u.drive();
      u.advance(60_000);
    }
    expect(u.alertSearches()).toEqual([]);
    const r = await u.store.getRun('r1');
    expect(r?.log.some((l) => /recording the alert before sending it, so it was not sent/.test(l.message))).toBe(true);
  });
});
