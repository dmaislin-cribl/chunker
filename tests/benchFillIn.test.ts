// 1.3.128: cells not run (Run what wasn't run), failed searches again, the Search library, the charts
// and the sample report (S3 federated search vs Lakehouse).
import { describe, expect, it } from 'vitest';
import { chartData, speedupChartSvg, timeChartSvg } from '../shared/bench/benchCharts.ts';
import {
  COUNT_UNFINISHED, MAX_TIMEOUT_MINUTES, SAMPLE_CAVEAT, answerOf, answersAgree, benchCopies, benchHtml, benchQuery, benchTargets, builtinTemplate, defaultTests, failedCount, fillLibQuery, findRecordArray,
  canUseSameSearch, libNeeds, libTestId, missingCount, missingExecs, missingList, pickFields, reportModel, sampleRecords, schedule, scorecard, testOf, validateLibSearch,
  type Benchmark, type BenchmarkSpec, type LibSearch,
} from '../shared/bench/benchmark.ts';
import { BenchLibrary, editsOf, libIdFor } from '../shared/bench/benchLibrary.ts';
import { SAMPLE_BENCH_ID, sampleBenchmark } from '../shared/bench/benchSample.ts';
import { BenchStore } from '../shared/bench/benchStore.ts';
import { CHECK_TIMEOUT_MS, checkTimeoutMs, driveBenchmarks, editTests, retryFailed, runMissing, setTimeoutMinutes } from '../shared/engine/benchmark.ts';
import { profileFields } from '../shared/sources/schema.ts';
import { KvStore, RunStore } from '../shared/store.ts';
import { CriblApi } from '../shared/api.ts';
import { FakeCribl } from './fakeCribl.ts';

// Benchmarks before 1.3.139 also counted the records by default.
const oldTests = (a: Parameters<typeof defaultTests>[0], f: Parameters<typeof defaultTests>[1]) => { const t = defaultTests(a, f); return a ? [...t.slice(0, 2), 'records' as const, ...t.slice(2)] : t; };
const NOW = Date.UTC(2026, 11, 20, 12);
const E = Math.floor(NOW / 1000) - 7200;
const L = E + 3600;
const record = (i: number) => ({ eventTime: new Date((E + i) * 1000).toISOString(), eventName: ['GetObject', 'PutObject', 'AssumeRole'][i % 3], eventID: `id-${i}`, awsRegion: i % 2 ? 'us-east-1' : 'eu-west-1' });
const rows = Array.from({ length: 20 }, (_, n) => ({ _time: E + n * 60, _raw: JSON.stringify({ Records: Array.from({ length: 5 }, (_, i) => record(n * 5 + i)) }) }));

function spec(over: Partial<BenchmarkSpec> = {}): BenchmarkSpec {
  const array = findRecordArray(rows)!;
  const fields = pickFields(profileFields(sampleRecords(rows, array.field)));
  return {
    name: 'CloudTrail hour', source: { datasetId: 'CloudTrail_V2', kind: 'Amazon S3', type: 's3', array }, earliest: E, latest: L, timeZone: 'utc',
    shapes: ['whole'], dests: [], retentionDays: 7, tests: oldTests(array, fields), fields, n: 100, repeats: 1, timeoutMinutes: 10,
    others: [{ key: 'o1', datasetId: 'cloudtrail_lake' }], arrayModes: ['arrays', 'expand'], ...over,
  };
}
const bench = (s = spec(), id = 'b1'): Benchmark => ({ v: 1, id, name: s.name, createdAt: NOW, updatedAt: NOW, phase: 'done', spec: s, copies: benchCopies(id, s), checks: [], execs: [], env: {}, log: [] });
const ran = (b: Benchmark) => { b.execs = schedule(b).map((e) => ({ ...e, status: 'done', runMs: 100, answer: '1' })); return b; };

describe('Run what wasn\'t run', () => {
  it('fills only the cells with no time, never one the plan left out, and names them (1.3.139)', () => {
    const b = ran(bench());
    // Records as arrays can't ask groupBy its own way: left out of the plan, never offered to run.
    expect(missingExecs(b)).toHaveLength(0);
    expect(missingCount(b)).toBe(0);
    expect(scorecard(b).rows.find((r) => r.test === 'groupBy')!.cells[1]).toMatchObject({ na: true, text: 'left out' });
    // A cell whose times were dropped (an edit, a search added later) is missing, and listed by name.
    b.execs = b.execs.filter((e) => !(e.test === 'count' && e.target === 'o1'));
    expect(missingExecs(b).map((e) => `${e.test}/${e.target}`)).toEqual(['count/o1']);
    expect(missingList(b)).toEqual([{ test: 'count', title: 'Count the events', targets: [{ key: 'o1', label: 'cloudtrail_lake' }], searches: 1 }]);
    expect(scorecard(b).rows.find((r) => r.test === 'count')!.cells.find((c) => c.target === 'o1')).toMatchObject({ missing: true, text: 'not run yet' });
    expect(runMissing(b, NOW, 'ana')).toBe(1);
    expect(b.phase).toBe('search');
    expect(b.log.at(-1)!.message).toMatch(/Running what wasn't run \(ana\)/);
    // Running it twice adds nothing more (an engine pass can repeat).
    expect(runMissing(b, NOW)).toBe(1);
    expect(b.execs.filter((e) => e.status === 'pending')).toHaveLength(1);
  });

  it('switches an older benchmark to the same search on every dataset: drops only the times whose query changes', () => {
    const b = ran(bench());
    expect(canUseSameSearch(b)).toBe(true);
    const countBefore = b.execs.filter((e) => e.test === 'count' && e.target === 'source').length;
    const r = editTests(b, NOW, { sameSearch: true }, 'ana');
    expect(b.spec.sameSearch).toBe(true);
    expect(canUseSameSearch(b)).toBe(false);
    expect(benchTargets(b).some((t) => t.arrays)).toBe(false);
    expect(r.dropped).toBeGreaterThan(0);
    // Count the events had the same query before: its times stay. groupBy unrolled the source: dropped.
    expect(b.execs.filter((e) => e.test === 'count' && e.target === 'source')).toHaveLength(countBefore);
    expect(b.execs.some((e) => e.test === 'groupBy' && e.target === 'source')).toBe(false);
    // Every dataset now runs the same text, only the dataset changes.
    for (const t of b.spec.tests.filter((x) => x !== 'records')) {
      const qs = benchTargets(b).map((x) => benchQuery(b, t, x.key).replace(/dataset="[^"]+"/, 'dataset=D'));
      expect(new Set(qs).size, t).toBe(1);
      expect(qs[0]).not.toMatch(/mv-expand|parse_json|array_length/);
    }
    expect(runMissing(b, NOW)).toBeGreaterThan(0);
    for (const e of b.execs) if (e.status === 'pending') Object.assign(e, { status: 'done', runMs: 90, answer: '1' });
    expect(scorecard(b).rows.flatMap((x) => x.cells).every((c) => !c.na)).toBe(true);
  });

  it('runs one cell on its own, and a stopped benchmark\'s waiting searches with the rest', () => {
    const b = ran(bench());
    b.execs = b.execs.filter((e) => !(e.test === 'groupBy' && e.target === 'source'));
    expect(runMissing(b, NOW, undefined, { test: 'groupBy', target: 'source_arr' })).toBe(0);
    expect(runMissing(b, NOW, undefined, { test: 'groupBy', target: 'source' })).toBe(1);
    expect(b.execs.filter((e) => e.status === 'pending')).toEqual([expect.objectContaining({ test: 'groupBy', target: 'source' })]);
    const s = ran(bench());
    s.phase = 'stopped';
    s.execs.slice(-3).forEach((e) => Object.assign(e, { status: 'pending', runMs: undefined }));
    const empty = missingExecs(s).length;
    expect(missingCount(s)).toBe(empty + 3);
    expect(runMissing(s, NOW)).toBe(empty + 3);
    expect(s.execs.filter((e) => e.status === 'pending')).toHaveLength(empty + 3);
  });

  it('never adds searches before the count check, and only re-runs what failed', () => {
    const b = bench();
    b.phase = 'verify';
    expect(runMissing(b, NOW)).toBe(0);
    const r = ran(bench());
    r.execs[0] = { ...r.execs[0]!, status: 'failed', error: 'Unknown error', jobId: 'j1', runMs: undefined };
    r.execs[1] = { ...r.execs[1]!, status: 'timeout', error: 'Did not finish', jobId: 'j2', runMs: undefined };
    expect(failedCount(r)).toBe(2);
    expect(retryFailed(r, NOW)).toBe(2);
    expect(r.execs[0]).toEqual({ test: r.execs[0]!.test, target: r.execs[0]!.target, round: 0, earliest: r.execs[0]!.earliest, latest: r.execs[0]!.latest, status: 'pending' });
    expect(failedCount(r)).toBe(0);
    expect(r.phase).toBe('search');
  });

  it('applies the command through the engine while a benchmark is active, and fills every cell', async () => {
    const cribl = new FakeCribl();
    const kv = new KvStore(cribl.fetch, '/api/v1');
    const bs = new BenchStore(kv);
    let now = NOW;
    cribl.planner = () => ({ polls: 1, final: 'completed', rows: [{ Count: 1 }] });
    const deps = { api: new CriblApi(cribl.fetch, '/api/v1'), store: new RunStore(kv), bench: bs, now: () => now };
    const b = ran(bench(spec({ tests: ['count', 'groupBy'], sameSearch: true })));
    b.phase = 'search';
    b.execs.at(-1)!.status = 'pending';
    await bs.save(b);
    await bs.queueCommand(b.id, { kind: 'runMissing', at: NOW, by: 'ana' });
    await driveBenchmarks(deps);
    const after = (await bs.get(b.id))!;
    expect(after.log.some((l) => /Running what wasn't run \(ana\)/.test(l.message))).toBe(true);
    for (let i = 0; i < 60 && (await bs.get(b.id))!.phase !== 'done'; i++) {
      await driveBenchmarks(deps);
      now += 5000;
    }
    const done = (await bs.get(b.id))!;
    expect(done.phase).toBe('done');
    expect(missingCount(done)).toBe(0);
    expect(scorecard(done).rows.flatMap((r) => r.cells).every((c) => !c.na)).toBe(true);
  });
});

describe('a longer timeout', () => {
  it('counts again when a count ran out of time, and gives searches the same limit', async () => {
    const cribl = new FakeCribl();
    const kv = new KvStore(cribl.fetch, '/api/v1');
    const bs = new BenchStore(kv);
    let now = NOW;
    // Counts never finish until the timeout is raised.
    let slow = true;
    cribl.planner = () => (slow ? { polls: 100_000, final: 'completed', rows: [{ events: 100, records: 500 }] } : { polls: 1, final: 'completed', rows: [{ events: 100, records: 500 }] });
    const deps = { api: new CriblApi(cribl.fetch, '/api/v1'), store: new RunStore(kv), bench: bs, now: () => now };
    const b = bench(spec({ tests: ['count'] }));
    Object.assign(b, { phase: 'verify', verifyStartedAt: now });
    await bs.save(b);
    expect(checkTimeoutMs(b)).toBe(CHECK_TIMEOUT_MS);
    await driveBenchmarks(deps); // counts start
    now += CHECK_TIMEOUT_MS + 10 * 60_000;
    for (let i = 0; i < 4; i++) { await driveBenchmarks(deps); now += 1000; }
    const held = (await bs.get(b.id))!;
    expect(held.hold).toMatch(/could not be counted/);
    expect(held.checks.some((c) => c.error === COUNT_UNFINISHED)).toBe(true);
    // The count that ran out of time is canceled.
    expect([...cribl.jobs.values()].some((j) => j.canceled)).toBe(true);

    slow = false;
    await bs.queueCommand(b.id, { kind: 'timeout', minutes: 60, at: now, by: 'ana' });
    for (let i = 0; i < 20 && (await bs.get(b.id))!.phase === 'verify'; i++) { await driveBenchmarks(deps); now += 5000; }
    const after = (await bs.get(b.id))!;
    expect(after.spec.timeoutMinutes).toBe(60);
    expect(checkTimeoutMs(after)).toBe(60 * 60_000);
    expect(after.log.some((l) => /10 → 60 minutes \(ana\)\. Counting again\./.test(l.message))).toBe(true);
    expect(after.phase).toBe('search');
  });

  it('refuses minutes out of range and finished benchmarks, and changes nothing the second time', () => {
    const b = bench();
    b.phase = 'search';
    expect(setTimeoutMinutes(b, NOW, MAX_TIMEOUT_MINUTES + 1)).toBe(false);
    expect(setTimeoutMinutes(b, NOW, 0)).toBe(false);
    expect(setTimeoutMinutes(b, NOW, 30)).toBe(true);
    expect(setTimeoutMinutes(b, NOW, 30)).toBe(false);
    b.phase = 'done';
    expect(setTimeoutMinutes(b, NOW, 45)).toBe(false);
    expect(b.spec.timeoutMinutes).toBe(30);
  });
});

describe('the Search library', () => {
  const lib = (over: Partial<LibSearch> = {}): LibSearch => ({ id: 'by-region', title: 'Count by region', query: '{{dataset}} | summarize Count=count() by {{groupBy}} | top {{n}} by Count', compare: true, createdAt: NOW, updatedAt: NOW, ...over });

  it('checks a search before it is saved', () => {
    expect(validateLibSearch(lib())).toEqual([]);
    expect(validateLibSearch(lib({ query: '| summarize count()' }))).toEqual([]);
    expect(validateLibSearch(lib({ id: 'Bad Id' })).join(' ')).toMatch(/lowercase/);
    expect(validateLibSearch(lib({ query: 'summarize count()' })).join(' ')).toMatch(/\{\{dataset\}\}/);
    expect(validateLibSearch(lib({ query: '{{dataset}} | where x == {{nope}}' })).join(' ')).toMatch(/Unknown token \{\{nope\}\}/);
    expect(validateLibSearch(lib({ query: '{{dataset}} | export to lake x' })).join(' ')).toMatch(/only reads/);
    expect(validateLibSearch(lib({ query: '{{dataset}} | where t > {{earliest:epoch}}' }))).toEqual([]);
    expect(libIdFor('Count by region!', ['count-by-region'])).toBe('count-by-region-2');
  });

  it('fills the tokens for each dataset, and runs in the benchmark like a built-in search', () => {
    const s = spec({ searches: [lib()], tests: ['count', libTestId('by-region')] });
    const b = ran(bench(s));
    expect(benchQuery(b, libTestId('by-region'), 'o1')).toBe(`dataset="cloudtrail_lake" | summarize Count=count() by ${s.fields.groupBy!} | top 100 by Count`);
    expect(fillLibQuery('| limit {{n}}', { dataset: 'x', stored: 'flat', fields: {}, n: 5, seconds: 60 })).toBe('dataset="x" | limit 5');
    expect(() => fillLibQuery('{{dataset}} | where {{needle.field}} == 1', { dataset: 'x', stored: 'flat', fields: {}, n: 5, seconds: 60 })).toThrow(/needle/);
    expect(libNeeds('{{dataset}} | where {{filter.field}} == {{filter.value}}', {})).toEqual(['filter']);
    expect(testOf(libTestId('by-region'), s)).toMatchObject({ title: 'Count by region', compare: 'stored' });
    // Library searches aren't record questions: the Records-as-arrays variants leave them to the dataset.
    expect(b.execs.filter((e) => e.test === libTestId('by-region')).map((e) => e.target)).toEqual(expect.arrayContaining(['source', 'o1']));
    expect(answerOf(libTestId('by-region'), [{ Count: 42, eventName: 'x' }], s)).toBe('42');
    expect(answerOf(libTestId('by-region'), [{ a: 1 }, { a: 2 }], s)).toBe('2 rows');
    expect(reportModel(b).tests.map((t) => t.test.title)).toContain('Count by region');
  });

  it('edits a copy of a built-in search, which stands in for it', async () => {
    const s = spec({ others: [], arrayModes: ['expand'] });
    const q = builtinTemplate('groupBy', s);
    expect(q.startsWith('{{dataset}} | extend _bench_o=parse_json(_raw)')).toBe(true);
    const flat = { ...s, source: { datasetId: 'ds' } };
    const b = bench({ ...flat, tests: ['groupBy'] });
    expect(fillLibQuery(builtinTemplate('groupBy', flat), { dataset: 'ds', stored: 'flat', fields: s.fields, n: 100, seconds: 3600 })).toBe(benchQuery(b, 'groupBy', 'source'));
    const cribl = new FakeCribl();
    const kv = new KvStore(cribl.fetch, 'https://x/api/v1');
    const store = new BenchLibrary(kv);
    await store.save(lib({ id: 'mine', basedOn: 'groupBy', updatedAt: NOW + 1 }));
    await store.save(lib());
    await expect(store.save(lib({ id: 'x', query: 'oops' }))).rejects.toThrow(/dataset/);
    const all = await store.list();
    expect(all.map((x) => x.id).sort()).toEqual(['by-region', 'mine']);
    expect(editsOf(all, 'groupBy').map((x) => x.id)).toEqual(['mine']);
    await store.delete('mine');
    expect((await store.list()).map((x) => x.id)).toEqual(['by-region']);
  });
});

describe('the sample report', () => {
  it('is finished, complete and says it is a sample everywhere', () => {
    const b = sampleBenchmark();
    expect(b).toMatchObject({ id: SAMPLE_BENCH_ID, phase: 'done', sample: true });
    expect(benchTargets(b).map((t) => t.datasetId)).toEqual(['aws_cloudtrail', 'chunker_bench_sample_lh_split']);
    expect(b.execs).toHaveLength(12 * 2 * 3);
    // 1.3.139: the same search on both datasets, and no count of the records by default.
    expect(b.spec.sameSearch).toBe(true);
    expect(b.spec.tests).not.toContain('records');
    expect(missingCount(b)).toBe(0);
    expect(failedCount(b)).toBe(0);
    expect(answersAgree(b).every((a) => a.agree)).toBe(true);
    const m = reportModel(b);
    expect(m.caveats[0]).toBe(SAMPLE_CAVEAT);
    expect(m.headline).toMatch(/Lakehouse 19× faster than the source/);
    expect(m.scorecard.ranking[0]!.key).toBe('lh_split');
    // Cold first rounds, warm later ones.
    const cnt = m.tests.find((t) => t.test.id === 'count')!.row.cells.find((c) => c.target === 'lh_split')!;
    expect(cnt.coldMs!).toBeGreaterThan(cnt.warmMs!);
    expect(b.execs.filter((e) => e.restarts)).toHaveLength(1);
    expect(sampleBenchmark()).toEqual(b);
    const html = benchHtml(b);
    expect(html).toContain('<div class="sample"><b>Sample report.</b>');
    expect(html).toContain('<svg class="chart"');
  });
});

describe('the charts', () => {
  it('gives one bar per test and dataset, speedups against the baseline, and a fair total', () => {
    const m = reportModel(sampleBenchmark());
    const d = chartData(m);
    expect(d.tests).toHaveLength(12);
    expect(d.series.map((s) => s.key)).toEqual(['source', 'lh_split']);
    expect(d.compared.map((s) => s.key)).toEqual(['lh_split']);
    expect(d.ms.every((r) => r.length === 2 && r.every((x) => x! > 0))).toBe(true);
    expect(d.speedup.every((r) => r[0]! > 1)).toBe(true);
    expect(d.totalTests).toBe(12);
    expect(d.totals[0]!.ms).toBeGreaterThan(d.totals[1]!.ms * 10);
    const svg = timeChartSvg(d, () => '#257de0');
    expect(svg).toContain('Source: aws_cloudtrail');
    expect(svg.match(/<path /g)).toHaveLength(24);
    expect(speedupChartSvg(d, () => '#257de0')).toContain('baseline (1×)');
    // A test some dataset didn't finish is left out of the totals, so the sums compare like with like.
    const b = sampleBenchmark();
    b.execs.filter((e) => e.test === 'count' && e.target === 'source').forEach((e) => Object.assign(e, { status: 'failed', runMs: undefined }));
    expect(chartData(reportModel(b)).totalTests).toBe(11);
  });
});
