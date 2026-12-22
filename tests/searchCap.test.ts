// 1.3.74: a run never starts more searches at once than Cribl Search allows the app (Usage Groups,
// dynamic concurrency), and the shipped defaults are gentle.
import { describe, expect, it } from 'vitest';
import { CriblApi } from '../shared/api.ts';
import { driveRun } from '../shared/app/driver.ts';
import { SEARCH_CAP_IDLE_MS, searchCapLimit } from '../shared/engine/searchCap.ts';
import { createRun } from '../shared/run/runs.ts';
import { KvStore, RunStore } from '../shared/store.ts';
import { DEFAULT_SETTINGS, type Run } from '../shared/types.ts';
import { FakeCribl } from './fakeCribl.ts';
import { config } from './helpers.ts';

function setup(limit: number | string) {
  const cribl = new FakeCribl();
  cribl.searchLimits = { maxConcurrentSearches: limit, dynamicMaxConcurrentSearches: { enabled: false } };
  cribl.leaderCpus = 8;
  cribl.usageGroups = [{ id: 'system', rules: {} }];
  const f = (u: string, i?: RequestInit) => cribl.fetch(u, i);
  const api = new CriblApi(f, '/api/v1');
  const store = new RunStore(new KvStore(f, '/api/v1'));
  let clock = 1_700_000_000_000;
  const now = () => clock;
  const drive = () => driveRun('r1', { api, store, engine: 'backend', now, memberIds: ['chunker'] });
  return { cribl, store, now, drive, advance: (ms: number) => (clock += ms) };
}

describe('parallel searches held to what Cribl Search allows', () => {
  it('a run set to 5 at a time starts at most 2 when Cribl allows 2', async () => {
    const t = setup(2);
    t.cribl.planner = () => ({ polls: 20, final: 'completed', count: 1 });
    await t.store.saveRun(createRun(config({ concurrency: 5, latest: 1_000 + 10 * 86_400, tuneConcurrency: false, launchGapSeconds: 0 }), 'backend', 'r1', t.now()));
    let r = (await t.drive())!;
    expect(r.searchCap).toMatchObject({ limit: 2 });
    expect(r.log.some((l) => /allows 2 searches at a time now .*at most 2 at once instead of 5/.test(l.message))).toBe(true);
    let most = 0;
    for (let i = 0; i < 20; i++) {
      t.advance(5_000);
      r = (await t.drive())!;
      most = Math.max(most, r.chunks.filter((c) => c.status === 'running' || c.status === 'launching').length);
    }
    expect(most).toBeLessThanOrEqual(2);
  });

  it('New run\'s reading holds even the first launches; it is read again later', async () => {
    const t = setup(4);
    t.cribl.planner = () => ({ polls: 50, final: 'completed', count: 1 });
    const run: Run = { ...createRun(config({ concurrency: 5, latest: 1_000 + 10 * 86_400, tuneConcurrency: false, launchGapSeconds: 0 }), 'backend', 'r1', t.now()), searchCap: { at: t.now(), limit: 1, setBy: 'test' } };
    await t.store.saveRun(run);
    let r = (await t.drive())!;
    expect(r.chunks.filter((c) => c.status === 'running' || c.status === 'launching').length).toBe(1);
    expect(searchCapLimit(r)).toBe(1);
    t.advance(SEARCH_CAP_IDLE_MS + 1);
    r = (await t.drive())!;
    expect(searchCapLimit(r)).toBe(4);
  });

  it('unreadable limits leave the run at its own number', async () => {
    const cribl = new FakeCribl();
    const f = (u: string, i?: RequestInit) => cribl.fetch(u, i);
    const store = new RunStore(new KvStore(f, '/api/v1'));
    cribl.planner = () => ({ polls: 50, final: 'completed', count: 1 });
    await store.saveRun(createRun(config({ concurrency: 3, latest: 1_000 + 10 * 86_400, tuneConcurrency: false, launchGapSeconds: 0 }), 'backend', 'r1', 1_700_000_000_000));
    const r = (await driveRun('r1', { api: new CriblApi(f, '/api/v1'), store, engine: 'backend', now: () => 1_700_000_000_000 }))!;
    expect(searchCapLimit(r)).toBe(Infinity);
    expect(r.chunks.filter((c) => c.status === 'running' || c.status === 'launching').length).toBe(3);
  });

  it('ships gentle defaults: 2 at a time, at most 3, 3 retries, 60 minutes, 50,000 rows, local time, default group', () => {
    expect(DEFAULT_SETTINGS).toMatchObject({ defaultConcurrency: 2, maxConcurrency: 3, retries: 3, jobTimeoutMinutes: 60, defaultRowLimit: 50_000, defaultTimeZone: 'local', sendGroup: 'default' });
  });
});
