import { describe, expect, it } from 'vitest';
import { CriblApi } from '../shared/api.ts';
import { driveRun } from '../shared/app/driver.ts';
import { createRun } from '../shared/run/runs.ts';
import { KvStore, RunStore } from '../shared/store.ts';
import { MANAGED_RATES, STREAM_CHECK_MS, STREAM_RECOVER_MS, capacityOf, ingestOf, fitText, fmtRate, pressured, streamFit, streamGroupsOf, trackStreamPressure, type GroupLoad, type GroupSize } from '../shared/stream/streamLoad.ts';
import type { Run, RunConfig } from '../shared/types.ts';
import { FakeCribl } from './fakeCribl.ts';
import { config } from './helpers.ts';

const size = (over: Partial<GroupSize> = {}): GroupSize => {
  const workers = [{ processes: 3, arm: true }, { processes: 3, arm: true }];
  return { id: 'default', managed: true, workers: 2, processes: 6, arm: true, capacity: capacityOf(workers), ...over };
};
const idle: GroupLoad = { inRate: 0, outRate: 0, outputs: [] };

describe('Stream Replay: size and fit', () => {
  it('sizes a group from its Worker Processes with Cribl\'s rule of thumb', () => {
    // 2 ARM Workers × 3 processes × 480 GB/day = 2.88 TB/day, about 33 MB/s in+out.
    expect(Math.round(capacityOf([{ processes: 3, arm: true }, { processes: 3, arm: true }]) / 1e6)).toBe(33);
    expect(Math.round(capacityOf([{ processes: 4, arm: false }]) / 1e6)).toBe(9);
    expect(fmtRate(33.3e6)).toBe('33 MB/s (2.9 TB a day)');
  });

  it('says a small replay fits, a big one is tight, and a huge one makes Stream the bottleneck', () => {
    const s = size();
    // 1 GB over an hour to one Destination: tiny.
    expect(streamFit(s, idle, 1e9, 3600, 1, 4).fit).toBe('fits');
    // ~13 MB/s × 2 on top of ~3 MB/s busy: about 85% of 33 MB/s.
    const tight = streamFit(s, { ...idle, inRate: 1.5e6, outRate: 1.5e6 }, 13e6 * 3600, 3600, 1, 4);
    expect(tight.fit).toBe('tight');
    expect(tight.suggested).toBe(3);
    const over = streamFit(s, idle, 40e6 * 3600, 3600, 1, 8);
    expect(over.fit).toBe('over');
    expect(over.suggested).toBeGreaterThanOrEqual(1);
    expect(over.suggested).toBeLessThan(8);
    expect(fitText('default', s, over, 8)).toMatch(/^At 8 at a time this replay needs about \d+% of what default handles/);
    expect(fitText('default', s, over, 8)).toMatch(/at a time keeps it under 70%/);
  });

  it('sizes a Cribl-managed group by its ingest size and names the size that would fit', () => {
    // estimatedIngestRate is GB of ingest a day: 1024 is the 12 MB/s size, 15360 the 180 MB/s one.
    expect(Math.round(ingestOf(1024) / 1e6)).toBe(12);
    expect(Math.round(ingestOf(15360) / 1e6)).toBe(178);
    expect(MANAGED_RATES).toHaveLength(9);
    const m = size({ estimatedIngestRate: 1024, ingestLimit: ingestOf(1024) });
    // 2 MB/s live ingest + 1 GB/hour: well inside 12 MB/s; Destinations don't count against ingest.
    const small = streamFit(m, { ...idle, inRate: 2e6, outRate: 9e6 }, 1e9, 3600, 3, 4);
    expect(small).toMatchObject({ fit: 'fits', basis: 'ingest' });
    expect(Math.round(small.replay)).toBe(277_778);
    // 7 MB/s of replay on 2 MB/s live is about 76% of 12 MB/s: tight; 24 MB/s is 38%, so that size fits.
    const big = streamFit(m, { ...idle, inRate: 2e6 }, 7e6 * 3600, 3600, 1, 4);
    expect(big.fit).toBe('tight');
    expect(big.nextRate).toBe(2048);
    expect(fitText('default', m, big, 4)).toMatch(/of ingest, \d+% of what default handles.*The 24 MB\/s \(2\.0 TB a day\) size would fit\./);
    expect(streamFit(m, idle, 2000e6 * 3600, 3600, 1, 4).nextRate).toBeUndefined();
  });

  it('cannot judge without a size, Workers or an estimate', () => {
    expect(streamFit(undefined, idle, 1e9, 60, 1, 2).fit).toBe('unknown');
    expect(fitText('default', size({ capacity: 0, workers: 0 }), streamFit(size({ capacity: 0 }), idle, 1e9, 60, 1, 2), 2)).toMatch(/no connected Workers/);
    expect(fitText('default', size(), streamFit(size(), idle, undefined, undefined, 1, 2), 2)).toMatch(/Run Test query/);
  });

  it('finds the groups a run sends to, with the Destinations it routes to', () => {
    expect(streamGroupsOf(config({ delivery: 'direct', send: { group: 'default', tee: false, routing: { mode: 'route', outputs: ['siem'], cleanup: 'remove' } } }))).toEqual([{ group: 'default', outputs: ['siem'], http: true }]);
    // Stream Replay: the Collector's group and Destination; no Cribl HTTP Source involved.
    expect(streamGroupsOf(config({ delivery: 'collect', collect: { group: 'replay', source: { kind: 'saved', id: 'x' }, output: 'siem' } }))).toEqual([{ group: 'replay', outputs: ['siem'], http: false }]);
    expect(streamGroupsOf(config({ delivery: 'direct', send: { group: '__url__', url: 'https://x', tee: false } }))).toEqual([]);
    expect(streamGroupsOf(config({ delivery: 'search' }))).toEqual([]);
  });

  it('watches the routed Destinations, or every one not already unhealthy before the run', () => {
    const load: GroupLoad = { ...idle, outputs: [{ id: 'siem', type: 'splunk', health: 1, backpressure: 2, blocked: 0 }, { id: 'old', type: 'cribl_lake', health: 2, backpressure: 0, blocked: 0 }], source: 0 };
    expect(pressured(load, ['siem']).names).toEqual(['siem']);
    expect(pressured(load, ['other']).names).toEqual([]);
    expect(pressured(load, [], ['old']).names).toEqual(['siem']);
    expect(pressured({ ...load, outputs: [], source: 1 }, []).source).toBe(true);
  });
});

describe('Stream Replay: reading Cribl', () => {
  it('reads a managed group\'s size and its load', async () => {
    const cribl = new FakeCribl();
    const api = new CriblApi((u, i) => cribl.fetch(u, i), '/api/v1');
    const s = await api.groupSize('default');
    expect(s).toMatchObject({ managed: true, workers: 2, processes: 6, arm: true, estimatedIngestRate: 1024 });
    expect(Math.round(s!.ingestLimit! / 1e6)).toBe(12);
    cribl.streamLoad.default.pressure = ['siem'];
    const l = await api.streamGroupLoad('default', 300);
    expect(Math.round(l.inRate)).toBe(5_000_000);
    expect(l.outputs.find((o) => o.id === 'siem')).toMatchObject({ health: 1, backpressure: 3 });
    expect(l.source).toBe(0);
  });
});

describe('Stream Replay: the engine slows down while Stream backs up', () => {
  function setup(cfg: Partial<RunConfig> = {}) {
    const cribl = new FakeCribl();
    const f = (u: string, i?: RequestInit) => cribl.fetch(u, i);
    const api = new CriblApi(f, '/api/v1');
    const store = new RunStore(new KvStore(f, '/api/v1'));
    let clock = 1_700_000_000_000;
    const now = () => clock;
    const run = createRun(config({ delivery: 'direct', send: { group: 'default', tee: false }, concurrency: 4, latest: 1_000 + 12 * 86_400, ...cfg }), 'browser', 'r1', clock);
    const drive = () => driveRun('r1', { api, store, engine: 'browser', now });
    const until = async (pred: (r: Run) => boolean, stepMs = 30_000, max = 400) => {
      let r: Run | undefined;
      for (let i = 0; i < max; i++) {
        r = await drive();
        if (r && pred(r)) return r;
        clock += stepMs;
      }
      throw new Error(`condition not met; last status ${r?.status}`);
    };
    return { cribl, api, store, run, until };
  }

  it('lowers parallel searches one at a time, then raises them again when Stream catches up', async () => {
    const t = setup();
    t.cribl.streamLoad.default.pressure = ['devnull'];
    t.cribl.planner = () => ({ polls: 40, final: 'completed', count: 5 });
    await t.store.saveRun(t.run);
    const low = await t.until((r) => (r.stream?.limit ?? 9) <= 2);
    expect(low.log.some((l) => /Stream is backing up \(Destination devnull in default\)/.test(l.message))).toBe(true);
    expect(low.stream?.reason).toMatch(/devnull/);
    t.cribl.streamLoad.default.pressure = [];
    const back = await t.until((r) => r.stream?.limit === undefined || r.status !== 'running');
    expect(back.log.some((l) => /Stream (caught up|is keeping up)/.test(l.message))).toBe(true);
    const done = await t.until((r) => r.status !== 'running');
    expect(done.status).toBe('completed');
  });

  it('carries on unchanged, and says so once, when the metrics can\'t be read', async () => {
    const t = setup();
    t.cribl.metricsStatus = 403;
    t.cribl.planner = () => ({ polls: 2, final: 'completed', count: 5 });
    await t.store.saveRun(t.run);
    const done = await t.until((r) => r.status !== 'running', 5_000);
    expect(done.status).toBe('completed');
    expect(done.stream?.unreadable).toBeTruthy();
    expect(done.stream?.limit).toBeUndefined();
    expect(done.log.filter((l) => /can't read Worker Group default's metrics/.test(l.message))).toHaveLength(1);
  });

  it('is off when the run turns it off, and for runs that do not send to Stream', async () => {
    const r = createRun(config({ delivery: 'direct', send: { group: 'default', tee: false }, streamPressure: false }), 'browser', 'r', 0);
    const api = { streamGroupLoad: async () => { throw new Error('not called'); } };
    expect(await trackStreamPressure(r, 0, api, 0)).toEqual([]);
    const s = createRun(config(), 'browser', 's', 0);
    expect(await trackStreamPressure(s, 0, api, 0)).toEqual([]);
    expect(s.stream).toBeUndefined();
  });

  it('checks at most every two minutes and waits before raising', async () => {
    const r = createRun(config({ delivery: 'direct', send: { group: 'default', tee: false }, concurrency: 4 }), 'browser', 'r', 0);
    let busy = true;
    let reads = 0;
    const api = { streamGroupLoad: async (): Promise<GroupLoad> => { reads++; return { inRate: 0, outRate: 0, outputs: [{ id: 'siem', type: 'splunk', health: 1, backpressure: busy ? 1 : 0, blocked: 0 }] }; } };
    await trackStreamPressure(r, 0, api, 4);
    expect(r.stream?.limit).toBe(3);
    await trackStreamPressure(r, STREAM_CHECK_MS - 1, api, 3);
    expect(reads).toBe(1);
    busy = false;
    await trackStreamPressure(r, STREAM_CHECK_MS, api, 3);
    expect(r.stream?.limit).toBe(3);
    await trackStreamPressure(r, STREAM_RECOVER_MS, api, 3);
    expect(r.stream?.limit).toBeUndefined();
  });
});
