// 1.3.83: All time and where the data starts (shared/sources/dataExtent.ts, shared/engine/dataStart.ts).
import { describe, expect, it } from 'vitest';
import { allTimeBlocked, allTimeRange, extentMethod, findExtent, findingText, hourKeySeconds, lakeExtentQuery, parseLakeExtent, trimStart } from '../shared/sources/dataExtent.ts';
import { firstStage, probeDue, probeable, skipBeforeData } from '../shared/engine/dataStart.ts';
import type { EngineDeps } from '../shared/engine/core.ts';
import { createRun } from '../shared/run/runs.ts';
import { CriblApi, type SearchDataset } from '../shared/api.ts';
import { config } from './helpers.ts';

const H = 3600;

describe('finding where the data starts', () => {
  it('reads Lake object hours as UTC', () => {
    expect(hourKeySeconds(2026121711)).toBe(Date.UTC(2026, 11, 17, 11) / 1000);
    expect(hourKeySeconds(2026131711)).toBeUndefined();
    expect(parseLakeExtent({ objects: 96, first: 2026121711, last: 2026121810 })).toEqual({ method: 'lake', first: 1797505200, last: Date.UTC(2026, 11, 18, 11) / 1000 });
    expect(parseLakeExtent({ objects: 0 })).toMatchObject({ empty: true });
    expect(lakeExtentQuery(['fw'])).toMatch(/^\.show objects\(["']fw["']\) \| where success != false \| extend k=.* \| summarize objects=count\(\), first=min\(k\), last=max\(k\)$/);
  });

  it('offers All time only where the start can be found without reading the data', () => {
    expect(extentMethod({ type: 'cribl_search', minEventTime: 1 })).toBe('lakehouse');
    expect(extentMethod({ type: 'cribl_search' })).toBe('search');
    expect(extentMethod({ type: 'cribl_lake' })).toBe('lake');
    expect(extentMethod({ type: 's3' })).toBe('bucket');
    expect(extentMethod({ type: 'api_http' })).toBeUndefined();
    expect(allTimeBlocked([{ id: 'fw', type: 'cribl_lake' }])).toBeUndefined();
    expect(allTimeBlocked([{ id: 'splunk', type: 'api_http' }])).toMatch(/splunk isn't one/);
  });

  it('uses the Lakehouse statistics with no search, and lists Lake objects for the rest', async () => {
    const asked: string[] = [];
    const api = { runAndWait: async (q: string) => { asked.push(q); return { rows: [{ objects: 10, first: 2026110100, last: 2026121800 }] }; } };
    const sets = [
      { id: 'lh', type: 'cribl_search', minEventTime: Date.UTC(2026, 11, 1) , maxEventTime: Date.UTC(2026, 11, 18), totalEventCount: 5 },
      { id: 'fw', type: 'cribl_lake' },
    ] as SearchDataset[];
    const x = await findExtent(api as never, sets);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatch(/^\.show objects\(["']fw["']\)/);
    expect(x?.first).toBe(Date.UTC(2026, 10, 1) / 1000);
    // a Lakehouse dataset without statistics needs a full search: not done unless allowed
    expect(await findExtent(api as never, [{ id: 'x', type: 'cribl_search' } as SearchDataset])).toBeUndefined();
  });

  it('Stop (or another range picked) ends the find: the search is cancelled in Cribl and nothing comes back (1.3.96)', async () => {
    const api = new CriblApi((async () => new Response('{}')) as never, '/api/v1');
    const cancelled: string[] = [];
    let polls = 0;
    Object.assign(api, {
      createJob: async () => 'job1',
      jobState: async () => { polls++; return { status: 'running' }; },
      cancelJob: async (id: string) => { cancelled.push(id); return true; },
      results: async () => { throw new Error('results must not be read'); },
    });
    const ctl = new AbortController();
    const find = findExtent(api, [{ id: 'fw', type: 'cribl_lake' } as SearchDataset], { signal: ctl.signal });
    await new Promise((r) => setTimeout(r, 30));
    ctl.abort();
    await expect(find).rejects.toMatchObject({ name: 'AbortError' });
    expect(cancelled).toEqual(['job1']);
    expect(polls).toBeLessThanOrEqual(1);
    // aborted before it starts: no search at all
    let created = 0;
    Object.assign(api, { createJob: async () => { created++; return 'job2'; } });
    await expect(findExtent(api, [{ id: 'fw', type: 'cribl_lake' } as SearchDataset], { signal: ctl.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(created).toBe(0);
  });

  it('All time starts at the first event\'s hour; a range far before the data is trimmed', () => {
    const x = { method: 'lake' as const, first: 1_000 * H + 1200, last: 2_000 * H };
    expect(allTimeRange(x, 2_000 * H)).toEqual({ earliest: 1_000 * H, latest: 2_000 * H });
    expect(trimStart(x, 0, 2_000 * H)).toBe(1_000 * H);
    expect(trimStart(x, 999 * H, 2_000 * H)).toBeUndefined(); // an hour early: fine
    expect(trimStart({ method: 'lake', empty: true }, 0, 1)).toBeUndefined();
  });
});

describe('saying how the first event is found (1.3.87)', () => {
  it('names each method for the datasets picked', () => {
    expect(findingText([{ type: 'cribl_lake' }])).toMatch(/^listing the Lake objects .*no events are read/);
    expect(findingText([{ type: 'cribl_search', minEventTime: 1 }, { type: 's3' }])).toMatch(/bucket.*; reading the Lakehouse dataset's own statistics$/);
  });
});

describe('the engine skips chunks before the data (1.3.83)', () => {
  const T0 = 1_800_000_000_000;
  const mk = (extra: object = {}) => {
    const run = createRun(config({ query: 'dataset="fw" | where x>1', earliest: 0, latest: 10 * H, chunkSeconds: H, order: 'newest', delivery: 'search', ...extra }), 'backend', 'r1', T0);
    run.status = 'running';
    return run;
  };

  it('reads only the dataset stage of the query, and only for data Cribl stores', () => {
    expect(firstStage('dataset="a|b" x=1 | where y')).toBe('dataset="a|b" x=1');
    expect(probeable(config({ query: 'dataset="fw"' }))).toBe(true);
    expect(probeable(config({ query: 'dataset="fw"', delivery: 'collect' }))).toBe(false);
  });

  it('marks chunks before a known first event as done with no data', async () => {
    const run = mk({ dataFirst: 6 * H + 300 });
    await skipBeforeData(run, { now: () => T0, api: {} } as unknown as EngineDeps);
    const skipped = run.chunks.filter((c) => c.noDataBefore !== undefined);
    expect(skipped).toHaveLength(6);
    expect(skipped.every((c) => c.status === 'completed' && c.eventCount === 0 && c.latest <= 6 * H)).toBe(true);
    expect(run.log.at(-1)?.message).toMatch(/Marked 6 chunks before the data's first event/);
  });

  it('after 3 empty newest chunks, one probe; nothing older means the rest are done', async () => {
    const run = mk();
    const newest = [...run.chunks].sort((a, b) => b.earliest - a.earliest);
    for (const c of newest.slice(0, 3)) Object.assign(c, { status: 'completed', eventCount: 0, attempts: 1 });
    expect(probeDue(run)).toBe(7 * H);
    const asked: Array<[string, number | string, number | string]> = [];
    let polls = 0;
    // 1.3.152: one pass starts the probe, later passes read it once each (never a blocking wait).
    const deps = { now: () => T0, api: {
      createJob: async (q: string, e: number, l: number) => { asked.push([q, e, l]); return 'probe1'; },
      jobStatus: async () => (++polls < 2 ? 'running' : 'completed'),
      results: async () => ({ rows: [] }),
    } } as unknown as EngineDeps;
    await skipBeforeData(run, deps);
    expect(asked).toEqual([['dataset="fw" | limit 1', 0, 7 * H]]);
    expect(run.dataProbe).toMatchObject({ jobId: 'probe1' });
    await skipBeforeData(run, deps);
    expect(run.dataProbe?.found).toBeUndefined();
    await skipBeforeData(run, deps);
    expect(asked).toHaveLength(1);
    expect(run.chunks.filter((c) => c.noDataBefore === 7 * H)).toHaveLength(7);
    expect(run.dataProbe).toMatchObject({ before: 7 * H, found: false });
    // once per run
    expect(probeDue(run)).toBeUndefined();
  });

  it('older data found: the run carries on searching', async () => {
    const run = mk();
    const newest = [...run.chunks].sort((a, b) => b.earliest - a.earliest);
    for (const c of newest.slice(0, 3)) Object.assign(c, { status: 'completed', eventCount: 0, attempts: 1 });
    const deps = { now: () => T0, api: { createJob: async () => 'probe1', jobStatus: async () => 'completed', results: async () => ({ rows: [{ _time: 1 }] }) } } as unknown as EngineDeps;
    await skipBeforeData(run, deps);
    await skipBeforeData(run, deps);
    expect(run.dataProbe).toMatchObject({ found: true });
    expect(run.chunks.some((c) => c.noDataBefore !== undefined)).toBe(false);
    expect(run.chunks.filter((c) => c.status === 'pending')).toHaveLength(7);
  });

  it('no probe while a newer chunk is still running, or when a recent chunk had events', () => {
    const run = mk();
    const newest = [...run.chunks].sort((a, b) => b.earliest - a.earliest);
    for (const c of newest.slice(0, 4)) Object.assign(c, { status: 'completed', eventCount: 0, attempts: 1 });
    newest[0]!.status = 'running';
    expect(probeDue(run)).toBeUndefined();
    newest[0]!.status = 'completed';
    newest[2]!.eventCount = 5;
    expect(probeDue(run)).toBeUndefined();
    expect(probeDue({ ...run, config: { ...run.config, order: 'oldest' } })).toBeUndefined();
  });
});
