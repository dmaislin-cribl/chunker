// 1.3.139: the same search on every dataset, no array counting by default, the executive summary first
// (the one someone writes, the datasets compared, one event with an array against the unrolled ones),
// and the searches not run named.
import { describe, expect, it } from 'vitest';
import {
  answersAgree, benchCopies, benchHtml, benchMarkdown, benchQuery, benchTargets, datasetFacts, defaultTests, findRecordArray, missingCells, missingList, runPreview, pickFields, reportModel,
  sampleRecords, schedule, sizeComparison, specWarnings,
  type Benchmark, type BenchmarkSpec,
} from '../shared/bench/benchmark.ts';
import { sampleBenchmark } from '../shared/bench/benchSample.ts';
import { BenchStore } from '../shared/bench/benchStore.ts';
import { driveBenchmarks, setNote } from '../shared/engine/benchmark.ts';
import { profileFields } from '../shared/sources/schema.ts';
import { KvStore, RunStore } from '../shared/store.ts';
import { CriblApi } from '../shared/api.ts';
import { FakeCribl } from './fakeCribl.ts';

const NOW = Date.UTC(2026, 11, 22, 12);
const E = Math.floor(NOW / 1000) - 86_400 - 3600;
const L = E + 86_400;
const record = (i: number) => ({ eventTime: new Date((E + i) * 1000).toISOString(), eventName: ['GetObject', 'PutObject', 'AssumeRole'][i % 3], eventID: `id-${i}`, awsRegion: i % 2 ? 'us-east-1' : 'eu-west-1' });
const rows = Array.from({ length: 20 }, (_, n) => ({ _time: E + n * 60, _raw: JSON.stringify({ Records: Array.from({ length: 6 }, (_, i) => record(n * 6 + i)) }) }));

/** Like the user's report: an S3 view of whole CloudTrail files, and Lake and Lakehouse holding the records unrolled. */
function spec(over: Partial<BenchmarkSpec> = {}): BenchmarkSpec {
  const array = findRecordArray(rows)!;
  const fields = pickFields(profileFields(sampleRecords(rows, array.field)));
  return {
    name: 'S3 vs Lake vs Lakehouse', source: { datasetId: 'cloudtrail_s3', kind: 'Dataset view', type: 'dataset_view', array }, earliest: E, latest: L, timeZone: 'utc',
    shapes: ['whole'], dests: [], retentionDays: 7, tests: defaultTests(array, fields), fields, n: 100, repeats: 1, timeoutMinutes: 10,
    others: [{ key: 'o1', datasetId: 'cloudtrail_lake', kind: 'Cribl Lake', type: 'cribl_lake' }, { key: 'o2', datasetId: 'cloudtrail_lakehouse', kind: 'Lakehouse', type: 'cribl_search' }],
    sameSearch: true, windows: {}, ...over,
  };
}
const bench = (s = spec()): Benchmark => ({ v: 1, id: 'b1', name: s.name, createdAt: NOW, updatedAt: NOW, phase: 'done', spec: s, copies: benchCopies('b1', s), checks: [], execs: [], env: {}, log: [] });
/** Every search done; the source reads whole files (125 MB over 4,346 events), the others ~500 bytes an event. */
function ran(b: Benchmark): Benchmark {
  b.checks = [{ key: 'source', events: 4346 }, { key: 'o1', events: 273_733 }, { key: 'o2', events: 273_733 }];
  b.env = { sourceBytes: 125_000_000 };
  b.execs = schedule(b).map((e) => ({ ...e, status: 'done', runMs: e.target === 'source' ? 9000 : 900, answer: e.target === 'source' ? '4346' : '273733', ...(e.target === 'source' ? {} : { bytes: 50_000_000, events: 100_000 }) }));
  return b;
}
const MEMORY = /out of memory|\bOOM\b|heap|memory/i;

describe('the same search on every dataset', () => {
  it('never counts the records by default, and runs exactly the same text everywhere', () => {
    const b = bench();
    expect(b.spec.tests).not.toContain('records');
    expect(benchTargets(b).map((t) => t.key)).toEqual(['source', 'o1', 'o2']);
    for (const t of b.spec.tests) {
      const qs = benchTargets(b).map((x) => benchQuery(b, t, x.key).replace(/dataset="[^"]+"/, 'dataset=D'));
      expect(new Set(qs).size, t).toBe(1);
      expect(qs[0], t).not.toMatch(/mv-expand|parse_json|array_length/);
    }
    // Records-as-arrays variants are never made, even if a template still carries array modes.
    expect(benchTargets(bench(spec({ arrayModes: ['arrays', 'expand'] }))).map((t) => t.key)).toEqual(['source', 'o1', 'o2']);
    // Record searches can still be added: Count the records unrolls, and keeps its shorter window.
    const withRecords = bench(spec({ tests: ['count', 'records'], windows: { records: 3600 } }));
    expect(benchQuery(withRecords, 'records', 'source')).toMatch(/mv-expand/);
    expect(benchQuery(withRecords, 'records', 'o1')).toBe('dataset="cloudtrail_lake" | summarize Records=count()');
    expect(specWarnings(spec()).some((w) => /mv-expand|memory/.test(w))).toBe(false);
  });

  it('plans every search on every dataset, and compares answers only among datasets stored alike', () => {
    const b = ran(bench());
    expect(b.execs).toHaveLength(b.spec.tests.length * 3);
    expect(missingList(b)).toEqual([]);
    expect(answersAgree(b).every((a) => a.agree)).toBe(true);
    const m = reportModel(b);
    expect(m.scorecard.rows.flatMap((r) => r.cells).every((c) => !c.na)).toBe(true);
    expect(m.scorecard.columns[0]!.kind).toBe('Baseline, whole events (Records arrays)');
  });

  it('names every search not run yet, by dataset', () => {
    const b = ran(bench());
    b.execs = b.execs.filter((e) => !(e.test === 'count' && e.target !== 'o2') && !(e.test === 'show' && e.target === 'o1'));
    expect(missingList(b)).toEqual([
      { test: 'show', title: 'Show N events', targets: [{ key: 'o1', label: 'cloudtrail_lake' }], searches: 1 },
      { test: 'count', title: 'Count the events', targets: [{ key: 'source', label: 'Baseline: cloudtrail_s3' }, { key: 'o1', label: 'cloudtrail_lake' }], searches: 2 },
    ]);
  });
});

describe('what a press runs, shown first', () => {
  it('lists every search with each dataset and its exact query', () => {
    const b = ran(bench());
    b.execs = b.execs.filter((e) => !(e.test === 'count' && e.target !== 'o2'));
    const items = runPreview(b, missingCells(b));
    expect(items).toEqual([{ test: 'count', title: 'Count the events', rows: [
      { target: 'source', label: 'Baseline: cloudtrail_s3', query: benchQuery(b, 'count', 'source'), searches: 1 },
      { target: 'o1', label: 'cloudtrail_lake', query: 'dataset="cloudtrail_lake" | summarize Count=count()', searches: 1 },
    ] }]);
    expect(items[0]!.rows[0]!.query).toMatch(/^dataset="cloudtrail_s3"/);
    // A stopped benchmark's waiting searches are shown too; nothing to run lists nothing.
    const s = ran(bench());
    s.phase = 'stopped';
    s.execs[0]!.status = 'pending';
    expect(runPreview(s, missingCells(s)).flatMap((i) => i.rows.map((r) => [i.test, r.target]))).toEqual([[s.execs[0]!.test, s.execs[0]!.target]]);
    expect(runPreview(ran(bench()), missingCells(ran(bench())))).toEqual([]);
  });
});

describe('the report', () => {
  it('sums up the datasets compared, and sizes one event with an array against the unrolled ones', () => {
    const b = ran(bench());
    const facts = datasetFacts(b);
    expect(facts.map((f) => [f.key, f.events, f.bytesFrom])).toEqual([['source', 4346, 'stored'], ['o1', 273_733, 'read'], ['o2', 273_733, 'read']]);
    expect(Math.round(facts[0]!.bytesPerEvent!)).toBe(28_762);
    expect(facts[1]!.bytesPerEvent).toBe(500);
    expect(facts[0]!.shape).toBe('whole events, each with a Records array (about 6 records)');
    expect(facts[1]!.shape).toMatch(/one record per event \(already unrolled before it landed/);
    const sizes = sizeComparison(facts, b.spec.source.array);
    expect(sizes[0]).toBe('One event in Baseline: cloudtrail_s3 holds a Records array of about 6 records (from the sample) and is 28.1 KB on average.');
    expect(sizes[1]).toMatch(/An event in cloudtrail_lake, one record per event as it was unrolled before it landed, is about 500 B: one whole event is 58× the size of one of these\. Over the window it holds 273,733 events where Baseline: cloudtrail_s3 holds 4,346 \(63× as many\), so its counts are higher by design\./);
    const m = reportModel(b);
    expect(m.datasetsText).toBe('3 datasets were compared over the same window, with exactly the same searches on each. The baseline, cloudtrail_s3 (Dataset view), holds whole events, each with a Records array (about 6 records): 4,346 events in the window, 119 MB stored. cloudtrail_lake (Cribl Lake) and cloudtrail_lakehouse (Lakehouse) hold one record per event (already unrolled before it landed, no Records array): 273,733 events in the window each.');
    // Never "holding 0 records": the records come from the sample (about), when they weren't counted.
    expect(m.env[0]).toMatch(/4,346 events holding about 26,076 records in the window, 119 MB stored/);
    b.checks[0] = { key: 'source', events: 4346, records: 0 };
    expect(reportModel(b).env[0]).not.toMatch(/holding 0 records/);
  });

  it('puts the executive summary first in every export, with what someone wrote, and never mentions memory', () => {
    const b = ran(bench());
    expect(setNote(b, NOW, '  S3 answers in seconds; Lakehouse in under one.\nRecommend Lakehouse for the SOC.  ', 'ana')).toBe(true);
    expect(setNote(b, NOW, 'S3 answers in seconds; Lakehouse in under one.\nRecommend Lakehouse for the SOC.', 'ana')).toBe(false);
    const m = reportModel(b);
    expect(m.note).toMatchObject({ text: 'S3 answers in seconds; Lakehouse in under one.\nRecommend Lakehouse for the SOC.', by: 'ana' });
    const md = benchMarkdown(b, m);
    const html = benchHtml(b, m);
    for (const out of [md, html]) {
      const exec = out.indexOf('Executive summary');
      expect(exec).toBeGreaterThan(-1);
      expect(exec).toBeLessThan(out.indexOf('Verdict'));
      expect(out.indexOf('Recommend Lakehouse for the SOC.')).toBeGreaterThan(exec);
      expect(out.indexOf('Datasets compared')).toBeLessThan(out.indexOf('Verdict'));
      expect(out).toContain('One event with an array against unrolled events');
      expect(out, 'no memory talk in a report').not.toMatch(MEMORY);
      expect(out).not.toMatch(/mv-expand|array_length/);
    }
    expect(md).toContain('| Baseline: cloudtrail_s3 | Dataset view | whole events, each with a Records array (about 6 records) | 4,346 | 119 MB | 28.1 KB |');
    expect(html).toContain('Events in the window, per dataset.');
    expect(html).toContain('Average size of one event, per dataset');
    expect(setNote(b, NOW, '   ')).toBe(true);
    expect(b.note).toBeUndefined();
    expect(reportModel(b).note).toBeUndefined();
  });

  it('the sample report reads the same way', () => {
    const s = sampleBenchmark();
    const m = reportModel(s);
    expect(m.sizes[0]).toMatch(/One event in Source: aws_cloudtrail holds a Records array of about 50 records/);
    expect(benchHtml(s, m)).not.toMatch(MEMORY);
  });

  it('saves the summary through the engine while a benchmark runs', async () => {
    const cribl = new FakeCribl();
    const kv = new KvStore(cribl.fetch, '/api/v1');
    const bs = new BenchStore(kv);
    const deps = { api: new CriblApi(cribl.fetch, '/api/v1'), store: new RunStore(kv), bench: bs, now: () => NOW };
    const b = ran(bench());
    b.phase = 'search';
    b.execs.at(-1)!.status = 'pending';
    await bs.save(b);
    await bs.queueCommand(b.id, { kind: 'note', at: NOW, text: 'Written while it ran.', by: 'ana' });
    await driveBenchmarks(deps);
    expect((await bs.get(b.id))!.note).toMatchObject({ text: 'Written while it ran.', by: 'ana' });
  });
});
