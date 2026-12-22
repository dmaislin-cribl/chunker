import { describe, expect, it } from 'vitest';
import { CriblApi } from '../shared/api.ts';
import { driveRun } from '../shared/app/driver.ts';
import { createRun } from '../shared/run/runs.ts';
import { KvStore, RunStore, needsEngine } from '../shared/store.ts';
import { trialQuery, trialVerdict, withTrialChunk } from '../shared/stream/trial.ts';
import type { CollectConfig, Run } from '../shared/types.ts';
import { planChunks } from '../shared/run/chunking.ts';
import { FakeCribl } from './fakeCribl.ts';
import { config } from './helpers.ts';

const H = 3600;
const T0 = 1_800_000_000;

describe('trial: the window', () => {
  const chunks = planChunks(T0, T0 + 3 * H, H);
  it('takes the start of the oldest chunk, or the end of the newest', () => {
    const old = withTrialChunk(chunks, 'oldest', 900);
    expect(old.trial).toEqual({ chunkId: 'c1t', earliest: T0, latest: T0 + 900 });
    expect(old.chunks.map((c) => [c.id, c.earliest - T0, c.latest - T0])).toEqual([['c1t', 0, 900], ['c1', 900, H], ['c2', H, 2 * H], ['c3', 2 * H, 3 * H]]);
    const nw = withTrialChunk(chunks, 'newest', 900);
    expect(nw.trial).toEqual({ chunkId: 'c3t', earliest: T0 + 3 * H - 900, latest: T0 + 3 * H });
    expect(nw.chunks.at(-1)).toMatchObject({ id: 'c3t' });
    expect(nw.chunks.find((c) => c.id === 'c3')).toMatchObject({ earliest: T0 + 2 * H, latest: T0 + 3 * H - 900 });
  });
  it('uses the whole first chunk for 0 or a longer window, and has no trial for a one-chunk run', () => {
    expect(withTrialChunk(chunks, 'oldest', 0).trial).toEqual({ chunkId: 'c1', earliest: T0, latest: T0 + H });
    expect(withTrialChunk(chunks, 'oldest', 5 * H).chunks).toHaveLength(3);
    expect(withTrialChunk(planChunks(T0, T0 + H, H), 'oldest', 0).trial).toBeUndefined();
  });
  it('builds one count search and says what it found', () => {
    const lh: CollectConfig = { group: 'g', source: { kind: 'saved', id: 'W' }, land: { kind: 'lakehouse', dataset: 'trail' } };
    expect(trialQuery(lh, 99)).toMatch(/^\(dataset="trail" or dataset="main"\) \| summarize found=countif\(dataset == "trail" and _time < 99\)/);
    expect(trialQuery({ ...lh, land: { kind: 'lake', dataset: 'x' } }, 99)).toBe('dataset="x" | summarize found=countif(_time < 99), readTime=countif(_time >= 99)');
    expect(trialQuery({ ...lh, land: undefined }, 99)).toBeUndefined();
    const v = (counts: object, sent = 100) => trialVerdict({ sent, counts: { found: 0, retimed: 0, readTime: 0, inMain: 0, ...counts } }, 'lakehouse', 'trail', true).verdict;
    expect(v({ found: 100 })).toBe('landed');
    expect(v({ found: 50 })).toBe('partly');
    expect(v({ retimed: 100 })).toBe('retimed');
    expect(v({ readTime: 3, found: 97 })).toBe('readtime');
    expect(v({ inMain: 100 })).toBe('main');
    expect(v({})).toBe('none');
    expect(v({}, 0)).toBe('none');
  });
});

function setup(collect: CollectConfig, rows: (q: string, n: number) => Record<string, unknown>[] | undefined) {
  const cribl = new FakeCribl();
  const f = (u: string, i?: RequestInit) => cribl.fetch(u, i);
  const api = new CriblApi(f, '/api/v1');
  const store = new RunStore(new KvStore(f, '/api/v1'));
  let clock = 1_900_000_000_000;
  let nth = 0;
  cribl.planner = (job) => {
    const r = rows(job.query, nth++);
    return r ? { polls: 1, final: 'completed', rows: r } : { polls: 1, final: 'completed', count: 0 };
  };
  const g = cribl.stream.get('default')!;
  g.outputs.set('CS_Lakehouse_Engine', { id: 'CS_Lakehouse_Engine', type: 'cribl_search_engine' });
  const run = createRun(config({ delivery: 'collect', query: '', collect, concurrency: 3, earliest: T0, latest: T0 + 3 * H, chunkSeconds: H, chunkLabel: '1 hour', order: 'oldest' }), 'browser', 'r1', clock);
  const step = () => driveRun('r1', { api, store, engine: 'browser', now: () => clock });
  const until = async (pred: (r: Run) => boolean, max = 80, tick = 20_000) => {
    let r: Run | undefined;
    for (let i = 0; i < max; i++) {
      r = (await step()) ?? undefined;
      if (r && pred(r)) return r;
      clock += tick;
    }
    throw new Error(`condition not met; last ${r?.status} ${JSON.stringify(r?.trial)}`);
  };
  return { cribl, g, store, run, until, now: () => clock, searches: () => [...cribl.jobs.values()].filter((j) => /summarize found=|limit 5/.test(j.query)) };
}

const LH: CollectConfig = { group: 'default', source: { kind: 'saved', id: 'Windows' }, output: 'CS_Lakehouse_Engine', land: { kind: 'lakehouse', dataset: 'trail', engine: 'E', create: { retentionDays: 30 }, datatype: 'cloudtrail_event' }, trial: { seconds: 900 } };

describe('trial: the engine', () => {
  it('sends only the tried window, checks where it landed, pauses, then Continue sends the rest', async () => {
    const t = setup(LH, (q) => (/summarize found=/.test(q) ? [{ found: 100, retimed: 0, readTime: 0, inMain: 0 }] : /limit 5/.test(q) ? [{ _time: T0 + 1, dataset: 'trail', datatype: 'cloudtrail_event' }] : undefined));
    expect(t.run.trial).toMatchObject({ state: 'sending', chunkId: 'c1t' });
    await t.store.saveRun(t.run);
    const p = await t.until((r) => r.status === 'paused');
    expect(p.pauseWhy).toBe('trial');
    expect(p.trial).toMatchObject({ state: 'paused', verdict: 'landed', sent: 100, counts: { found: 100 } });
    expect(p.trial?.sample).toHaveLength(1);
    expect([...t.g.collectRuns.values()].map((x) => x.body.run.earliest)).toEqual([T0]);
    expect(needsEngine(p)).toBe(false);
    await t.store.queueCommand({ id: 'k1', runId: 'r1', type: 'resume', at: t.now() });
    const done = await t.until((r) => r.status === 'completed');
    expect(done.trial?.state).toBe('done');
    expect(t.g.collectRuns.size).toBe(4);
    expect(done.chunks.filter((c) => c.status === 'completed').map((c) => c.id).sort()).toEqual(['c1', 'c1t', 'c2', 'c3']);
  });

  it('says when Lakehouse re-timed the events, and Check again counts once more while paused', async () => {
    let retimed = 100;
    const t = setup(LH, (q) => (/summarize found=/.test(q) ? [{ found: 100 - retimed, retimed, readTime: 0, inMain: 0 }] : /limit 5/.test(q) ? [] : undefined));
    await t.store.saveRun(t.run);
    const p = await t.until((r) => r.status === 'paused');
    expect(p.trial?.verdict).toBe('retimed');
    expect(p.log.some((l) => /Paused after the tried window: 100 of the events got the time they arrived/.test(l.message))).toBe(true);
    retimed = 0;
    await t.store.queueCommand({ id: 'k1', runId: 'r1', type: 'trialCheck', at: t.now() });
    const again = await t.until((r) => r.trial?.state === 'paused' && r.trial.verdict === 'landed');
    expect(again.status).toBe('paused');
    expect(t.g.collectRuns.size).toBe(1);
  });

  it('counts an existing dataset first, before anything is sent', async () => {
    const counts = [{ found: 40, retimed: 0, readTime: 0, inMain: 2 }, { found: 140, retimed: 0, readTime: 0, inMain: 2 }];
    let n = 0;
    const t = setup({ ...LH, land: { kind: 'lakehouse', dataset: 'old', engine: 'E' } }, (q) => (/summarize found=/.test(q) ? [counts[Math.min(n++, 1)]] : /limit 5/.test(q) ? [] : undefined));
    t.cribl.searchDatasetList.push({ id: 'old', type: 'cribl_search', provider: 'lakehouse', engine: 'E' });
    await t.store.saveRun(t.run);
    // The first pass that launches the tried window already has the baseline (read in an earlier part of it).
    const first = await t.until(() => t.g.collectRuns.size > 0);
    expect(first.trial?.baseline).toEqual(counts[0]);
    expect(t.searches()[0]?.query).toMatch(/summarize found=/);
    const p = await t.until((r) => r.status === 'paused');
    expect(p.trial?.counts).toEqual({ found: 100, retimed: 0, readTime: 0, inMain: 0 });
    expect(p.trial?.verdict).toBe('landed');
  });

  it('waits for Lake to write its files before the first count', async () => {
    const t = setup({ group: 'default', source: { kind: 'saved', id: 'Windows' }, output: 'chunker_lake_x', land: { kind: 'lake', dataset: 'x', create: { retentionDays: 30 } }, trial: {} }, (q) => (/summarize found=/.test(q) ? [{ found: 100, readTime: 0 }] : /limit 5/.test(q) ? [] : undefined));
    await t.store.saveRun(t.run);
    const checking = await t.until((r) => r.trial?.state === 'checking');
    const at = t.now();
    expect(checking.trial!.checkAt! - at).toBe(5 * 60_000);
    expect(t.searches()).toHaveLength(0);
    const p = await t.until((r) => r.status === 'paused');
    expect(t.now() - at).toBeGreaterThanOrEqual(5 * 60_000);
    expect(p.trial).toMatchObject({ verdict: 'landed', chunkId: 'c1' });
  });

  it('a plain Destination: reports what was sent, with no searches', async () => {
    const t = setup({ group: 'default', source: { kind: 'saved', id: 'Windows' }, output: 'devnull', trial: { seconds: 600 } }, () => undefined);
    t.g.outputs.set('devnull', { id: 'devnull', type: 'devnull' });
    await t.store.saveRun(t.run);
    const p = await t.until((r) => r.status === 'paused');
    expect(p.trial).toMatchObject({ verdict: 'sent', sent: 100 });
    expect(t.searches()).toHaveLength(0);
  });
});
