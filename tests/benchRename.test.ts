// 1.3.130: rename a benchmark and its datasets, and add searches to one that has already run.
import { describe, expect, it } from 'vitest';
import {
  BENCH_TESTS, benchCopies, benchTargets, builtTargets, defaultTests, findRecordArray, libTestId, pickFields, reportModel, sampleRecords, schedule,
  type Benchmark, type BenchmarkSpec, type LibSearch,
} from '../shared/benchmark.ts';
import { addTests, renameBench } from '../shared/engine/benchmark.ts';
import { profileFields } from '../shared/schema.ts';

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
