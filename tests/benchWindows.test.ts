// 1.3.137: Benchmarks' record searches read a shorter window by themselves (the same on every dataset),
// Records arrays are read as they are by default (no mv-expand), and the searches run in the picked order.
import { describe, expect, it } from 'vitest';
import {
  autoWindows, benchCopies, benchQuery, benchTargets, defaultTests, findRecordArray, isRecordSearch, pickFields, recordWindowSeconds, reportModel, sampleRecords, schedule,
  specWarnings, testWindow, validateSpec, windowText, type Benchmark, type BenchmarkSpec,
} from '../shared/bench/benchmark.ts';
import { addTests } from '../shared/engine/benchmark.ts';
import { profileFields } from '../shared/sources/schema.ts';

// Benchmarks before 1.3.139 also counted the records by default.
const oldTests = (a: Parameters<typeof defaultTests>[0], f: Parameters<typeof defaultTests>[1]) => { const t = defaultTests(a, f); return a ? [...t.slice(0, 2), 'records' as const, ...t.slice(2)] : t; };
const H = 3600;
const L = 1_766_000_000 - (1_766_000_000 % H);
const E = L - 24 * H;
const record = (i: number) => ({ eventTime: new Date((E + i) * 1000).toISOString(), eventName: ['GetObject', 'PutObject'][i % 2], eventID: `id-${i}`, awsRegion: 'us-east-1' });
const rows = Array.from({ length: 20 }, (_, n) => ({ _time: E + n * 60, _raw: JSON.stringify({ Records: Array.from({ length: 5 }, (_, i) => record(n * 5 + i)) }) }));
const array = findRecordArray(rows)!;
const fields = pickFields(profileFields(sampleRecords(rows, array.field)));

function spec(over: Partial<BenchmarkSpec> = {}): BenchmarkSpec {
  return {
    name: 'CloudTrail day', source: { datasetId: 'CloudTrail_S3', type: 's3', array }, earliest: E, latest: L, timeZone: 'utc',
    shapes: ['whole'], dests: [], retentionDays: 7, tests: oldTests(array, fields), fields, n: 100, repeats: 1, timeoutMinutes: 10,
    others: [{ key: 'o1', datasetId: 'ct_lake_unrolled' }, { key: 'o2', datasetId: 'ct_lakehouse_unrolled' }],
    arrayModes: ['arrays'], ...over,
  };
}
const bench = (s: BenchmarkSpec): Benchmark => ({ v: 1, id: 'b1', name: s.name, createdAt: 0, updatedAt: 0, phase: 'search', spec: s, copies: benchCopies('b1', s), checks: [], execs: [], env: {}, log: [] });

describe('record search windows', () => {
  it('picks at most an hour, less when the baseline holds many records, nothing when the window is short', () => {
    expect(recordWindowSeconds(24 * H)).toBe(H);
    expect(recordWindowSeconds(H)).toBeUndefined();
    expect(recordWindowSeconds(30 * 60)).toBeUndefined();
    // 480 million records a day = 20 million an hour: 5 minutes is the longest choice under 2 million.
    expect(recordWindowSeconds(24 * H, 480_000_000)).toBe(300);
    // 48 million a day = 2 million an hour.
    expect(recordWindowSeconds(24 * H, 48_000_000)).toBe(H);
    expect(recordWindowSeconds(24 * H, 96_000_000)).toBe(1800);
  });

  it('gives every record search its window, leaves the rest the whole window, and keeps the user\'s choice', () => {
    const s = spec();
    const w = autoWindows(s);
    const rec = s.tests.filter((t) => isRecordSearch(t, s));
    expect(rec).toEqual(expect.arrayContaining(['records', 'groupBy', 'needle']));
    expect(s.tests.filter((t) => w[t] !== undefined).sort()).toEqual([...rec].sort());
    expect(w.count).toBeUndefined();
    expect(autoWindows(s, undefined, { records: 0, count: 900 })).toMatchObject({ count: 900 });
    expect(autoWindows(s, undefined, { records: 0 }).records).toBeUndefined();
    expect(autoWindows({ ...s, source: { datasetId: 'flat' } })).toEqual({});
    // A library search that unrolls or names the array is a record search too.
    const lib = { ...s, tests: ['lib:mine' as const], searches: [{ id: 'mine', title: 'Mine', query: '{{dataset}} | mv-expand Records | count', createdAt: 0, updatedAt: 0 }] };
    expect(isRecordSearch('lib:mine', lib)).toBe(true);
    expect(windowText(H)).toBe('Last hour of the window');
    expect(windowText(undefined)).toBe('The whole window');
  });

  it('runs every dataset over the same short window for record searches, and the whole window for the rest', () => {
    const s = spec();
    s.windows = autoWindows(s);
    const execs = schedule(bench(s));
    const recs = execs.filter((e) => e.test === 'records');
    expect(new Set(recs.map((e) => `${e.earliest}-${e.latest}`))).toEqual(new Set([`${L - H}-${L}`]));
    expect(recs.map((e) => e.target).sort()).toEqual(['o1', 'o2', 'source']);
    expect(execs.filter((e) => e.test === 'count').every((e) => e.earliest === E && e.latest === L)).toBe(true);
    // A narrow slice is the last tenth of its own window.
    expect(testWindow('narrow', E, L, { windows: { narrow: 10 * H } })).toEqual({ earliest: L - H, latest: L });
    // The timechart's bin follows the search's window, not the benchmark's.
    expect(benchQuery(bench(s), 'timechart', 'o1')).toContain('span=1m');
    expect(validateSpec(s, L + 60)).toEqual([]);
    expect(reportModel(bench(s)).method.join(' ')).toContain('last hour of the window');
  });

  it('never mv-expands by default: the baseline reads Records as arrays and skips questions that need rows', () => {
    const s = spec();
    const b = bench(s);
    expect(benchTargets(b).map((t) => t.key)).toEqual(['source', 'o1', 'o2']);
    const all = schedule(b).map((e) => benchQuery(b, e.test, e.target));
    expect(all.some((q) => q.includes('mv-expand'))).toBe(false);
    expect(benchQuery(b, 'records', 'source')).toContain('array_length');
    expect(schedule(b).some((e) => e.test === 'groupBy' && e.target === 'source')).toBe(false);
    expect(schedule(b).some((e) => e.test === 'groupBy' && e.target === 'o1')).toBe(true);
    expect(reportModel(b).method.join(' ')).toContain('never mv-expand');
  });

  it('warns about mv-expand over more than an hour of records, not when the windows are short', () => {
    const s = spec({ arrayModes: ['expand'] });
    expect(specWarnings(s, L).some((w) => w.includes('run out of memory'))).toBe(true);
    expect(specWarnings({ ...s, windows: autoWindows(s) }, L).some((w) => w.includes('run out of memory'))).toBe(false);
  });

  it('runs the searches in the order picked', () => {
    const s = spec({ tests: ['count', 'records', 'show'] });
    expect([...new Set(schedule(bench(s)).map((e) => e.test))]).toEqual(['count', 'records', 'show']);
  });

  it('gives a record search added later the same short window', () => {
    const s = spec({ tests: ['count'] });
    s.windows = autoWindows(s);
    const b = bench(s);
    b.phase = 'copy';
    addTests(b, 1, ['records'], []);
    expect(b.spec.windows?.records).toBe(H);
    expect(b.spec.windows?.count).toBeUndefined();
  });
});
