import { describe, expect, it } from 'vitest';
import { CriblApi } from '../shared/api.ts';
import { BenchStore } from '../shared/benchStore.ts';
import {
  answersAgree, availableTests, benchCopies, benchCsv, benchHtml, benchMarkdown, benchQuery, benchTargets, cardinality, checkQuery, copyChunk, copyQuery,
  defaultTests, findRecordArray, gradeChecks, headline, kqlValue, pickFields, reportModel, sampleRecords, schedule, searchCount, specWarnings, speedWords, testRows,
  testWindow, timechartSpan, unrollStage, validateSpec, CSV_HEADER, type Benchmark, type BenchmarkSpec, type BenchExec,
} from '../shared/benchmark.ts';
import { driveRun } from '../shared/driver.ts';
import { driveBenchmarks, copyConfig, rerun, stepBenchmark } from '../shared/engine/benchmark.ts';
import { profileFields } from '../shared/schema.ts';
import { KvStore, RunStore } from '../shared/store.ts';
import { FakeCribl } from './fakeCribl.ts';

const NOW = Date.UTC(2026, 11, 20, 12);
const H = 3600;
const E = Math.floor(NOW / 1000) - 2 * H;
const L = E + H;

const record = (i: number) => ({ eventTime: new Date((E + i) * 1000).toISOString(), eventName: ['GetObject', 'PutObject', 'AssumeRole'][i % 3], eventID: `id-${i}`, awsRegion: i % 2 ? 'us-east-1' : 'eu-west-1', userIdentity: { type: 'AssumedRole' } });
const cloudtrailRows = Array.from({ length: 20 }, (_, n) => ({ _time: E + n * 60, _raw: JSON.stringify({ Records: Array.from({ length: 5 }, (_, i) => record(n * 5 + i)) }) }));

function spec(over: Partial<BenchmarkSpec> = {}): BenchmarkSpec {
  const array = findRecordArray(cloudtrailRows)!;
  const fields = pickFields(profileFields(sampleRecords(cloudtrailRows, array.field)));
  return {
    name: 'CloudTrail hour',
    source: { datasetId: 'CloudTrail_V2', kind: 'Amazon S3', type: 's3', array },
    earliest: E,
    latest: L,
    timeZone: 'utc',
    shapes: ['whole', 'split'],
    dests: ['lake', 'lakehouse'],
    lake: { lakeId: 'default', format: 'json', searchVersion: 'v2' },
    lakehouse: { engineId: 'eng1' },
    retentionDays: 7,
    tests: defaultTests(array, fields),
    fields,
    n: 100,
    repeats: 1,
    timeoutMinutes: 10,
    ...over,
  };
}

function bench(s = spec(), id = 'b1'): Benchmark {
  return { v: 1, id, name: s.name, createdAt: NOW, updatedAt: NOW, phase: 'copy', spec: s, copies: benchCopies(id, s), checks: [], execs: [], env: {}, log: [] };
}

describe('looking at the source', () => {
  it('finds the Records array, its time field and its keys, and profiles the records', () => {
    const a = findRecordArray(cloudtrailRows)!;
    expect(a).toMatchObject({ field: 'Records', perEvent: 5, timeField: 'eventTime' });
    expect(a.keys).toEqual(expect.arrayContaining(['eventTime', 'eventName', 'eventID', 'awsRegion', 'userIdentity']));
    expect(sampleRecords(cloudtrailRows, 'Records')).toHaveLength(100);
    expect(findRecordArray([{ _raw: '{"a":1}' }, { _raw: 'text' }])).toBeUndefined();
    // A parsed top-level field counts too (a datatype that already reads the JSON).
    expect(findRecordArray([{ Records: [{ x: 1 }], _raw: 'x' }])?.field).toBe('Records');
    // An array among many fields (a record's own `resources`) is not a records array.
    const flat = { eventName: 'A', eventID: '1', awsRegion: 'r', eventSource: 's', userIdentity: {}, eventTime: 't', resources: [{ ARN: 'x' }] };
    expect(findRecordArray([{ _raw: JSON.stringify(flat), dataset: 'ct' }, flat])).toBeUndefined();
  });

  it('picks fields by cardinality: group by a low one, a needle from a high one (never _time)', () => {
    const prof = profileFields(sampleRecords(cloudtrailRows, 'Records'));
    const byName = Object.fromEntries(prof.map((p) => [p.name, cardinality(p)]));
    expect(byName.eventName).toBe('low');
    expect(byName.eventID).toBe('high');
    const f = pickFields(prof);
    expect(f.groupBy).toMatch(/eventName|awsRegion/);
    expect(f.needle?.field).toMatch(/eventID|eventTime/);
    expect(f.needle?.field).not.toBe('_time');
    expect(f.filter?.value).toBeTruthy();
    expect(f.project?.length).toBeGreaterThan(0);
  });

  it('prefers string fields, and writes booleans and numbers unquoted', () => {
    const rows = Array.from({ length: 40 }, (_, i) => ({ readOnly: i % 2 === 0, code: i % 3, kind: ['a', 'b', 'c'][i % 3], id: `x${i}` }));
    const f = pickFields(profileFields(rows));
    expect(f.groupBy).toBe('kind');
    expect(f.filter?.field).toBe('kind');
    expect(kqlValue({ value: 'true', type: 'boolean' })).toBe('true');
    expect(kqlValue({ value: '42', type: 'number' })).toBe('42');
    expect(kqlValue({ value: '42' })).toBe('"42"');
    expect(kqlValue({ value: 'yes', type: 'boolean' })).toBe('"yes"');
  });
});

describe('queries', () => {
  const b = bench();
  it('copies whole events as they are, and split ones one record per event with the record keys lifted', () => {
    expect(copyQuery(b.spec.source, 'whole')).toBe('dataset="CloudTrail_V2"');
    const q = copyQuery(b.spec.source, 'split');
    expect(q).toContain('mv-expand _bench_r');
    expect(q).toContain('extend _raw=tostring(_bench_r), ');
    expect(q).toMatch(/project _time, _raw, .*eventName/);
    expect(copyChunk(H)).toBe('5m');
    expect(copyChunk(86_400)).toBe('1h');
    expect(copyChunk(30 * 86_400)).toBe('6h');
  });

  it('asks record questions of whole events by unrolling them, and of split copies directly', () => {
    const t = benchTargets(b);
    expect(t.map((x) => x.key)).toEqual(['source', 'lk_whole', 'lk_split', 'lh_whole', 'lh_split']);
    expect(t.map((x) => x.stored)).toEqual(['whole', 'whole', 'split', 'whole', 'split']);
    const src = benchQuery(b, 'groupBy', 'source');
    expect(src).toBe(`dataset="CloudTrail_V2" | ${unrollStage(b.spec.source.array!, [b.spec.fields.groupBy!])} | summarize Count=count() by ${b.spec.fields.groupBy} | sort by Count desc`);
    expect(benchQuery(b, 'groupBy', 'lh_split')).toBe(`dataset="chunker_bench_b1_lh_split" | summarize Count=count() by ${b.spec.fields.groupBy} | sort by Count desc`);
    expect(benchQuery(b, 'show', 'lk_whole')).toBe('dataset="chunker_bench_b1_lk_whole" | limit 100');
    expect(benchQuery(b, 'records', 'lk_whole')).toContain('mv-expand _bench_r');
    expect(benchQuery(b, 'records', 'lk_split')).toBe('dataset="chunker_bench_b1_lk_split" | summarize Records=count()');
    expect(benchQuery(b, 'needle', 'lk_split')).toMatch(/\| where \w+ == ".+" \| summarize Count=count\(\)$/);
    expect(benchQuery(b, 'timechart', 'lk_split')).toContain('timestats span=1m Count=count() by');
    expect(timechartSpan(86_400)).toBe('30m');
    expect(testWindow('narrow', E, L)).toEqual({ earliest: L - 360, latest: L });
    expect(testWindow('count', E, L)).toEqual({ earliest: E, latest: L });
  });

  it('counts records inside whole events for the verify gate', () => {
    expect(checkQuery({ datasetId: 'x', stored: 'whole' }, b.spec.source.array)).toContain('records=sum(_bench_n)');
    expect(checkQuery({ datasetId: 'x', stored: 'split' })).toBe('dataset="x" | summarize events=count(), first=min(_time), last=max(_time)');
  });

  it('offers record tests only with an array, the custom search only when written', () => {
    const ids = availableTests(undefined, b.spec.fields).map((t) => t.id);
    expect(ids).not.toContain('records');
    expect(ids).not.toContain('custom');
    expect(availableTests(b.spec.source.array, {}, '| limit 1').map((t) => t.id)).toEqual(['show', 'count', 'records', 'newest', 'narrow', 'custom']);
    expect(defaultTests(b.spec.source.array, b.spec.fields)).toHaveLength(13);
  });

  it('validates the spec and warns about Lakehouse time and long windows', () => {
    expect(validateSpec(spec(), NOW / 1000)).toEqual([]);
    expect(validateSpec(spec({ dests: [], tests: [], repeats: 0 }), NOW / 1000)).toEqual(expect.arrayContaining(['Choose Lake, Lakehouse or both.', 'Choose at least one search.', 'Repeats must be from 1 to 10.']));
    expect(validateSpec(spec({ tests: ['custom'], custom: '| export to lake x' }), NOW / 1000).join(' ')).toMatch(/can't write/);
    expect(specWarnings(spec({ earliest: E - 40 * 86_400 }), NOW / 1000).join(' ')).toMatch(/expected time range/);
    expect(searchCount(spec({ repeats: 2 }), 4)).toBe(13 * 5 * 2);
  });
});

describe('schedule and results', () => {
  it('runs every test on every dataset per round, rotating the order of datasets', () => {
    const b = bench(spec({ tests: ['count', 'show'], repeats: 2 }));
    const s = schedule(b);
    expect(s).toHaveLength(2 * 5 * 2);
    expect(s.slice(0, 5).map((e) => e.target)).toEqual(['source', 'lk_whole', 'lk_split', 'lh_whole', 'lh_split']);
    expect(s.slice(10, 15).map((e) => e.target)).toEqual(['lk_whole', 'lk_split', 'lh_whole', 'lh_split', 'source']);
    expect(s.every((e) => e.status === 'pending')).toBe(true);
  });

  it('works out medians, speedups and agreement, and writes the three levels and every export', () => {
    const b = bench(spec({ tests: ['count', 'records', 'groupBy'], repeats: 1 }));
    b.phase = 'done';
    const ms: Record<string, number> = { source: 8000, lk_whole: 4000, lk_split: 2000, lh_whole: 1000, lh_split: 500 };
    const ans = (test: string, target: string) => (test === 'count' ? (target.endsWith('split') ? '100' : '20') : test === 'records' ? '100' : 'GetObject=34, PutObject=33');
    b.execs = schedule(b).map((e): BenchExec => ({ ...e, status: 'done', runMs: ms[e.target], waitMs: 100, totalMs: ms[e.target]! + 100, answer: ans(e.test, e.target), results: 1, bytes: 1000, events: 20 }));
    const rows = testRows(b);
    expect(rows[0]!.cells.find((c) => c.target === 'lh_split')!.speedup).toBe(16);
    expect(rows[0]!.fastest).toBe('lh_split');
    expect(answersAgree(b).every((a) => a.agree)).toBe(true);
    expect(headline(b)).toMatch(/^On the same 3 searches over the same window: Lakehouse \(one event per record\) 16× faster/);
    expect(speedWords(0.5)).toBe('2.0× slower');
    const m = reportModel(b);
    expect(m.heroes[0]).toMatchObject({ label: 'Fastest copy', value: '16× faster' });
    expect(m.executive.join(' ')).toMatch(/Splitting each Records array into one event per record made the record questions 2.0× faster/);
    expect(m.method.join(' ')).toMatch(/Waiting for compute/);
    const md = benchMarkdown(b, m);
    expect(md).toContain('## Executive summary');
    expect(md).toContain('## Test by test');
    expect(md).toContain('## Expert detail');
    const csv = benchCsv(b).trim().split('\n');
    expect(csv[0]).toBe(CSV_HEADER.join(','));
    expect(csv).toHaveLength(1 + 3 * 5);
    expect(csv[1]).toMatch(/^count,Count the events,Source: CloudTrail_V2,CloudTrail_V2,whole,1,done,8000,100,8100/);
    const html = benchHtml(b, m);
    expect(html).toMatch(/^<!doctype html>/);
    expect(html).toContain('@media print');
    expect(html).not.toMatch(/<script/);
    // A wrong answer is flagged; a failed search is never a time.
    b.execs.find((e) => e.test === 'records' && e.target === 'lk_whole')!.answer = '99';
    b.execs.find((e) => e.test === 'groupBy' && e.target === 'source')!.status = 'failed';
    expect(answersAgree(b).find((a) => a.test === 'records')!.agree).toBe(false);
    expect(testRows(b)[2]!.cells[0]!.runMs).toBeUndefined();
    expect(reportModel(b).caveats.join(' ')).toMatch(/Answers differed for Count the records/);
  });

  it('grades the copies against the source: whole = events, split = records, time inside the window', () => {
    const b = bench();
    const ok = gradeChecks(b, [
      { key: 'source', events: 20, records: 100, first: E, last: L - 60 },
      { key: 'lk_whole', events: 20 }, { key: 'lk_split', events: 100 }, { key: 'lh_whole', events: 20 }, { key: 'lh_split', events: 100, first: E, last: L - 1 },
    ]);
    expect(ok.ok).toBe(true);
    const bad = gradeChecks(b, [{ key: 'source', events: 20, records: 100 }, { key: 'lk_whole', events: 19 }, { key: 'lh_split', events: 100, last: NOW / 1000 }]);
    expect(bad.ok).toBe(false);
    expect(bad.problems.join(' ')).toMatch(/holds 19 events; the source has 20/);
    expect(bad.problems.join(' ')).toMatch(/outside the window/);
  });
});

function setup() {
  const cribl = new FakeCribl();
  const kv = new KvStore(cribl.fetch, '/api/v1');
  const store = new RunStore(kv);
  const benches = new BenchStore(kv);
  const api = new CriblApi(cribl.fetch, '/api/v1');
  let now = NOW;
  const clock = { now: () => now, tick: (ms: number) => { now += ms; } };
  cribl.engines.set('eng1', { id: 'eng1', tierSize: 'small', status: 'ready', polls: 0 });
  // Count searches answer with what each dataset holds; every other search answers with one row.
  cribl.planner = (job) => {
    const q = job.query;
    if (/summarize events=count\(\)/.test(q)) {
      const split = /_split"/.test(q);
      return { polls: 1, final: 'completed', rows: [{ events: split ? 100 : 20, ...(/records=/.test(q) ? { records: 100 } : {}), first: E, last: L - 60 }] };
    }
    if (/^\.show objects/.test(q)) return { polls: 1, final: 'completed', rows: [{ dataset: 'CloudTrail_V2', objects: 20, bytes: 500_000 }] };
    if (/summarize Count=count\(\)$|summarize Records=count\(\)$/.test(q)) return { polls: 1, final: 'completed', ranMs: /CloudTrail_V2/.test(q) ? 4000 : 500, rows: [{ Count: 100, Records: 100 }] };
    return { polls: 1, final: 'completed', count: 20, ranMs: 300 };
  };
  return { cribl, store, benches, api, clock };
}

async function finishCopies(s: ReturnType<typeof setup>, b: Benchmark) {
  for (let i = 0; i < 80; i++) {
    const ids = await s.store.activeRunIds('backend');
    const left = b.copies.filter((c) => ids.includes(c.runId));
    if (!left.length) return;
    for (const c of left) await driveRun(c.runId, { api: s.api, store: s.store, engine: 'backend', now: s.clock.now });
    s.clock.tick(30_000);
  }
  throw new Error('copies did not finish');
}

describe('the engine on FakeCribl', () => {
  it('copies with one export run per copy, waits, verifies, times every search one at a time, and finishes', async () => {
    const s = setup();
    const b0 = bench(spec({ tests: ['count', 'records'], dests: ['lake'] }));
    expect(b0.copies.map((c) => c.datasetId)).toEqual(['chunker_bench_b1_lk_whole', 'chunker_bench_b1_lk_split']);
    await s.benches.save(b0);
    const deps = { api: s.api, store: s.store, bench: s.benches, now: s.clock.now };
    expect(await s.benches.activeIds()).toEqual(['b1']);

    await driveBenchmarks(deps);
    let b = (await s.benches.get('b1'))!;
    expect(b.phase).toBe('wait');
    const run = (await s.store.getRun(b.copies[1]!.runId))!;
    expect(run.config).toMatchObject({ benchId: 'b1', delivery: 'export', export: { kind: 'lake', datasetId: 'chunker_bench_b1_lk_split', create: { retentionDays: 7 } } });
    expect(run.config.query).toContain('mv-expand _bench_r');
    // A second pass never makes a second run.
    await driveBenchmarks(deps);
    expect((await s.store.summaries()).length).toBe(2);

    await finishCopies(s, b);
    for (let i = 0; i < 30 && (await s.benches.get('b1'))!.phase !== 'search'; i++) {
      await driveBenchmarks(deps);
      s.clock.tick(2000);
    }
    s.cribl.maxConcurrentRunning = 0;
    for (let i = 0; i < 60 && (await s.benches.activeIds()).length; i++) {
      await driveBenchmarks(deps);
      s.clock.tick(2000);
    }
    b = (await s.benches.get('b1'))!;
    expect(b.log.map((l) => l.message).join('\n')).toMatch(/Every copy holds what the source holds/);
    expect(b.phase).toBe('done');
    expect(b.checks.find((c) => c.key === 'lk_split')).toMatchObject({ events: 100, expected: 100, ok: true });
    expect(b.env.sourceBytes).toBe(500_000);
    expect(b.execs).toHaveLength(2 * 3);
    expect(b.execs.every((e) => e.status === 'done' && e.runMs !== undefined)).toBe(true);
    expect(b.execs.find((e) => e.test === 'count' && e.target === 'source')!.runMs).toBe(4000);
    // Never two searches at once.
    expect(s.cribl.maxConcurrentRunning).toBe(1);
    expect(await s.benches.activeIds()).toEqual([]);
    const list = await s.benches.list();
    expect(list[0]).toMatchObject({ id: 'b1', phase: 'done', done: 6, total: 6 });
    expect(list[0]!.headline).toMatch(/faster/);

    // Run the searches again: one more round, then done again.
    rerun(b, s.clock.now());
    await s.benches.save(b);
    for (let i = 0; i < 30 && (await s.benches.activeIds()).length; i++) await driveBenchmarks(deps);
    b = (await s.benches.get('b1'))!;
    expect(b.execs).toHaveLength(12);
    expect(new Set(b.execs.map((e) => e.round))).toEqual(new Set([0, 1]));
  });

  it('holds on a copy that differs, until Search anyway; Stop ends it', async () => {
    const s = setup();
    const b0 = bench(spec({ tests: ['count'], dests: ['lake'], shapes: ['whole'] }));
    b0.phase = 'verify';
    b0.verifyStartedAt = NOW - 11 * 60_000;
    for (const c of b0.copies) c.status = 'completed';
    s.cribl.planner = (job) => ({ polls: 0, final: 'completed', rows: [{ events: /chunker_bench/.test(job.query) ? 19 : 20, records: 100 }] });
    await s.benches.save(b0);
    const deps = { api: s.api, store: s.store, bench: s.benches, now: s.clock.now };
    for (let i = 0; i < 4; i++) await driveBenchmarks(deps);
    let b = (await s.benches.get('b1'))!;
    expect(b.phase).toBe('verify');
    expect(b.hold).toMatch(/holds 19 events; the source has 20/);
    await s.benches.queueCommand('b1', { kind: 'searchAnyway', at: NOW, by: 'tester' });
    for (let i = 0; i < 3; i++) await driveBenchmarks(deps);
    b = (await s.benches.get('b1'))!;
    expect(b.searchAnyway).toBe(true);
    expect(b.phase).toBe('search');
    await s.benches.queueCommand('b1', { kind: 'stop', at: NOW });
    await driveBenchmarks(deps);
    b = (await s.benches.get('b1'))!;
    expect(b.phase).toBe('stopped');
    expect(await s.benches.activeIds()).toEqual([]);
    expect(reportModel(b).caveats.join(' ')).toMatch(/Searched anyway/);
  });

  it('records a failed or timed-out search as such, never as a time', async () => {
    const s = setup();
    const b0 = bench(spec({ tests: ['count'], dests: ['lake'], shapes: ['whole'], timeoutMinutes: 1 }));
    b0.phase = 'search';
    b0.execs = schedule(b0);
    s.cribl.planner = (job) => (/CloudTrail_V2/.test(job.query) ? { polls: 99, final: 'completed' } : { polls: 0, final: 'failed', reason: 'out of memory' });
    const deps = { api: s.api, store: s.store, bench: s.benches, now: s.clock.now };
    let b = b0;
    for (let i = 0; i < 6; i++) {
      b = (await stepBenchmark(b, deps)).b;
      s.clock.tick(40_000);
    }
    expect(b.execs.map((e) => e.status)).toEqual(['timeout', 'failed']);
    expect(b.execs.every((e) => e.runMs === undefined)).toBe(true);
    expect(b.phase).toBe('done');
  });

  it('builds the copy run like New run would (export into a new dataset, no suffix, own chunk size)', async () => {
    const s = setup();
    const b = bench();
    const c = b.copies.find((x) => x.dest === 'lakehouse')!;
    const cfg = await copyConfig(b, c, s.store);
    expect(cfg.export).toMatchObject({ kind: 'search', datasetId: c.datasetId, create: { engineId: 'eng1', retentionDays: 7 } });
    expect(cfg.export?.create?.suffix).toBeFalsy();
    expect(cfg.chunkSeconds).toBe(300);
    expect(cfg.earliest).toBe(E);
    expect(cfg.latest).toBe(L);
  });
});
