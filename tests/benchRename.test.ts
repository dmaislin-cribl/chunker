// 1.3.130: rename a benchmark and its datasets, and add searches to one that has already run.
import { describe, expect, it } from 'vitest';
import {
  BENCH_TESTS, benchCopies, benchTargets, builtTargets, defaultTests, findRecordArray, libTestId, pickFields, reportModel, sampleRecords, schedule,
  type Benchmark, type BenchmarkSpec, type LibSearch,
} from '../shared/bench/benchmark.ts';
import { addDatasets, addTests, driveBenchmarks, renameBench } from '../shared/engine/benchmark.ts';
import { BenchStore } from '../shared/bench/benchStore.ts';
import { KvStore, RunStore } from '../shared/store.ts';
import { CriblApi } from '../shared/api.ts';
import { FakeCribl } from './fakeCribl.ts';
import { profileFields } from '../shared/sources/schema.ts';

const NOW = Date.UTC(2026, 11, 21, 12);
const E = Math.floor(NOW / 1000) - 7200;
const L = E + 3600;
const record = (i: number) => ({ eventTime: new Date((E + i) * 1000).toISOString(), eventName: ['GetObject', 'PutObject'][i % 2], eventID: `id-${i}` });
const rows = Array.from({ length: 10 }, (_, n) => ({ _time: E + n * 60, _raw: JSON.stringify({ Records: Array.from({ length: 4 }, (_, i) => record(n * 4 + i)) }) }));

function spec(over: Partial<BenchmarkSpec> = {}): BenchmarkSpec {
  const array = findRecordArray(rows)!;
  const fields = pickFields(profileFields(sampleRecords(rows, array.field)));
  return {
    name: 'CloudTrail hour', source: { datasetId: 'CloudTrail_V2', kind: 'Amazon S3', type: 's3', array }, earliest: E, latest: L, timeZone: 'utc',
    shapes: ['whole'], dests: [], retentionDays: 7, tests: defaultTests(array, fields).slice(0, 2), fields, n: 100, repeats: 1, timeoutMinutes: 10,
    others: [{ key: 'o1', datasetId: 'cloudtrail_lake' }], ...over,
  };
}
const bench = (s = spec()): Benchmark => ({ v: 1, id: 'b1', name: s.name, createdAt: NOW, updatedAt: NOW, phase: 'done', spec: s, copies: benchCopies('b1', s), checks: [], execs: [], env: {}, log: [] });
const ran = (b: Benchmark) => { b.execs = schedule(b).map((e) => ({ ...e, status: 'done', runMs: 100, answer: '1' })); return b; };

describe('Rename', () => {
  it('renames the benchmark and each dataset, and an empty name goes back to the app\'s', () => {
    const b = ran(bench());
    const [first, second] = builtTargets(b);
    expect(renameBench(b, NOW, { name: '  S3 vs Lake  ', labels: { [first!.key]: 'S3 (federated)', [second!.key]: 'Cribl Lake', nope: 'x' } }, 'ana')).toBe(true);
    expect(b.name).toBe('S3 vs Lake');
    expect(b.spec.name).toBe('S3 vs Lake');
    expect(b.spec.labels).toEqual({ [first!.key]: 'S3 (federated)', [second!.key]: 'Cribl Lake' });
    expect(benchTargets(b).map((t) => t.label)).toEqual(['S3 (federated)', 'Cribl Lake']);
    // The report, charts and exports read the names from benchTargets.
    expect(reportModel(b, String).targets.map((t) => t.target.label)).toContain('Cribl Lake');
    // The app's own names are still there for the Rename box's placeholders.
    expect(builtTargets(b)[0]!.label).toBe(first!.label);
    expect(b.log.at(-1)!.message).toMatch(/Datasets renamed by ana/);

    expect(renameBench(b, NOW, { labels: { [first!.key]: ' ', [second!.key]: '' } })).toBe(true);
    expect(b.spec.labels).toBeUndefined();
    expect(benchTargets(b).map((t) => t.label)).toEqual(builtTargets(b).map((t) => t.label));
    // Nothing new: nothing changes and nothing is logged.
    const logs = b.log.length;
    expect(renameBench(b, NOW, { name: 'S3 vs Lake', labels: {} })).toBe(false);
    expect(b.log).toHaveLength(logs);
  });
});

describe('Add searches', () => {
  it('adds built-in and library searches and runs them on every dataset of a finished benchmark', () => {
    const b = ran(bench());
    const before = b.execs.length;
    const more = BENCH_TESTS.find((t) => !b.spec.tests.includes(t.id) && !t.arrayOnly && !(t.needs ?? []).length && t.id !== 'custom')!;
    const lib: LibSearch = { id: 'errors', title: 'Count errors', query: 'dataset={{dataset}} | where eventName == "PutObject" | summarize count()' } as LibSearch;
    const n = addTests(b, NOW, [more.id, more.id], [lib], 'ana');
    const targets = benchTargets(b).length;
    expect(b.spec.tests).toEqual(expect.arrayContaining([more.id, libTestId('errors')]));
    expect(b.spec.searches?.map((s) => s.id)).toEqual(['errors']);
    expect(n).toBe(2 * targets);
    expect(b.execs.length).toBe(before + 2 * targets);
    expect(b.phase).toBe('search');
    expect(b.log.some((l) => /Searches added by ana: .*Count errors/.test(l.message))).toBe(true);
    // Adding the same ones again adds nothing.
    expect(addTests(b, NOW, [more.id], [lib])).toBe(0);
  });

  it('joins the plan before the searches start', () => {
    const b = bench();
    b.phase = 'copy';
    const more = BENCH_TESTS.find((t) => !b.spec.tests.includes(t.id) && !t.arrayOnly && !(t.needs ?? []).length && t.id !== 'custom')!;
    expect(addTests(b, NOW, [more.id], [])).toBe(0);
    expect(b.spec.tests).toContain(more.id);
    expect(b.execs).toHaveLength(0);
  });
});

describe('Add datasets', () => {
  it('adds a dataset to a finished benchmark: counts only it, runs every test on it, keeps the rest', async () => {
    const cribl = new FakeCribl();
    const kv = new KvStore(cribl.fetch, '/api/v1');
    const bs = new BenchStore(kv);
    let now = NOW;
    cribl.planner = () => ({ polls: 1, final: 'completed', rows: [{ events: 10, records: 40, Count: 1 }] });
    const deps = { api: new CriblApi(cribl.fetch, '/api/v1'), store: new RunStore(kv), bench: bs, now: () => now };
    const b = ran(bench());
    b.checks = benchTargets(b).filter((t) => !t.variantOf).map((t) => ({ key: t.key, jobId: `old_${t.key}`, events: 10, records: 40 }));
    const oldExecs = b.execs.length;
    const added = addDatasets(b, now, { others: [{ datasetId: 'cloudtrail_lakehouse', kind: 'Lakehouse' }, { datasetId: 'CloudTrail_V2' }] }, 'ana');
    // The baseline is already in: only the new dataset is added.
    expect(added).toEqual(['o2']);
    expect(b.phase).toBe('verify');
    expect(b.log.at(-1)!.message).toMatch(/Datasets added by ana: cloudtrail_lakehouse/);
    await bs.save(b);
    for (let i = 0; i < 40 && (await bs.get(b.id))!.phase !== 'done'; i++) { await driveBenchmarks(deps); now += 5000; }
    const done = (await bs.get(b.id))!;
    expect(done.phase).toBe('done');
    // Only the new dataset was counted.
    expect(done.checks.filter((c) => !String(c.jobId).startsWith('old_')).map((c) => c.key)).toEqual(['o2']);
    const fresh = done.execs.slice(oldExecs);
    expect(fresh.length).toBe(done.spec.tests.length);
    expect(fresh.every((e) => e.target === 'o2' && e.status === 'done')).toBe(true);
    expect(done.adding).toBeUndefined();
    expect(benchTargets(done).map((t) => t.datasetId)).toContain('cloudtrail_lakehouse');
  });

  it('plans a new Lakehouse copy of the baseline, needs an engine, and refuses while running', () => {
    const b = ran(bench());
    expect(() => addDatasets(b, NOW, { dests: ['lakehouse'] })).toThrow(/needs a Lakehouse engine/);
    const added = addDatasets(b, NOW, { dests: ['lakehouse'], lakehouse: { engineId: 'e1' } });
    expect(added.length).toBeGreaterThan(0);
    expect(b.phase).toBe('copy');
    expect(b.copies.filter((c) => c.dest === 'lakehouse').every((c) => c.status === 'waiting')).toBe(true);
    expect(b.spec.lakehouse).toEqual({ engineId: 'e1' });
    expect(() => addDatasets(b, NOW, { others: [{ datasetId: 'x' }] })).toThrow(/still running/);
  });
});
