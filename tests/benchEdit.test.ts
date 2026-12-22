// 1.3.138: benchmark templates, Edit searches, Resume, the Search jobs history and the count that no
// longer parses every event.
import { describe, expect, it } from 'vitest';
import {
  benchCopies, benchJobs, benchTargets, defaultTests, findRecordArray, libTestId, pickFields, sampleRecords, schedule,
  type Benchmark, type BenchmarkSpec, type LibSearch,
} from '../shared/bench/benchmark.ts';
import { draftFromSpec, draftRange, templateIdFor, templateSummary, validateTemplate, type BenchTemplate } from '../shared/bench/benchTemplates.ts';
import { driveBenchmarks, editTests, resumeBench } from '../shared/engine/benchmark.ts';
import { BenchStore } from '../shared/bench/benchStore.ts';
import { KvStore, RunStore } from '../shared/store.ts';
import { CriblApi } from '../shared/api.ts';
import { FakeCribl } from './fakeCribl.ts';
import { profileFields } from '../shared/sources/schema.ts';

const NOW = Date.UTC(2026, 11, 22, 12);
const E = Math.floor(NOW / 1000) - 7200;
const L = E + 3600;
const record = (i: number) => ({ eventTime: new Date((E + i) * 1000).toISOString(), eventName: ['GetObject', 'PutObject'][i % 2], eventID: `id-${i}` });
const rows = Array.from({ length: 10 }, (_, n) => ({ _time: E + n * 60, _raw: JSON.stringify({ Records: Array.from({ length: 4 }, (_, i) => record(n * 4 + i)) }) }));

function spec(over: Partial<BenchmarkSpec> = {}): BenchmarkSpec {
  const array = findRecordArray(rows)!;
  const fields = pickFields(profileFields(sampleRecords(rows, array.field)));
  return {
    name: 'CloudTrail hour', source: { datasetId: 'cloudtrail_s3', kind: 'Amazon S3', type: 's3', array }, earliest: E, latest: L, timeZone: 'utc',
    shapes: ['whole'], dests: [], retentionDays: 7, tests: defaultTests(array, fields).slice(0, 3), fields, n: 100, repeats: 1, timeoutMinutes: 10,
    others: [{ key: 'o1', datasetId: 'cloudtrail_lake' }], arrayModes: ['arrays'], windows: {}, ...over,
  };
}
const bench = (s = spec()): Benchmark => ({ v: 1, id: 'b1', name: s.name, createdAt: NOW, updatedAt: NOW, phase: 'done', spec: s, copies: benchCopies('b1', s), checks: [], execs: [], env: {}, log: [] });
const ran = (b: Benchmark) => { b.execs = schedule(b).map((e) => ({ ...e, status: 'done', runMs: 100, answer: '1' })); return b; };
const lib = (id: string, query: string): LibSearch => ({ id, title: `Mine ${id}`, query, compare: true, createdAt: NOW, updatedAt: NOW } as LibSearch);

describe('templates', () => {
  it('names ids from the name, unique, in KV key characters', () => {
    expect(templateIdFor('S3 vs Lake: CloudTrail!', [])).toBe('s3-vs-lake-cloudtrail');
    expect(templateIdFor('S3 vs Lake', ['s3-vs-lake'])).toBe('s3-vs-lake-2');
    expect(templateIdFor('***', [])).toBe('benchmark');
    expect(templateIdFor('x'.repeat(100), [])).toMatch(/^[a-z0-9][a-z0-9_-]{0,47}$/);
  });
  it('checks a template before saving', () => {
    const draft = draftFromSpec(spec());
    expect(validateTemplate({ id: 'ok', name: 'Fine', step: 2, draft })).toEqual([]);
    expect(validateTemplate({ id: 'Bad Id', name: ' ', step: 7, draft: { ...draft, timeoutMinutes: 0 } })).toHaveLength(4);
  });
  it('keeps a benchmark\'s choices: every dataset, its window, searches, windows given and copies', () => {
    const s = spec({ windows: { records: 300 }, searches: [lib('m1', '{{dataset}} | summarize count()')], tests: ['count', libTestId('m1')] });
    const d = draftFromSpec(s);
    expect(d.picks.map((p) => p.datasetId)).toEqual(['cloudtrail_s3', 'cloudtrail_lake']);
    expect(draftRange(d)).toEqual({ earliest: E, latest: L });
    expect(d.windows).toEqual({ records: 300 });
    expect(d.searches?.[0]?.id).toBe('m1');
    expect(d.copyOn).toBe(false);
    const t: BenchTemplate = { id: 't', name: 'T', step: 1, draft: d, createdAt: NOW, updatedAt: NOW };
    expect(templateSummary(t)).toBe('cloudtrail_s3 and 1 more, a fixed window, 2 searches.');
  });
  it('a quick range opens as the newest hours, not the saved dates', () => {
    expect(draftRange({ range: { quick: '24h', quickSec: 86_400, earliest: 1, latest: 2 } })).toEqual({ quick: { key: '24h', sec: 86_400 } });
  });
});

describe('Edit searches', () => {
  it('removes a search with its times and keeps the others', () => {
    const b = ran(bench());
    const [a, x, c] = b.spec.tests;
    const before = b.execs.length;
    const r = editTests(b, NOW, { remove: [x!] }, 'ana');
    expect(b.spec.tests).toEqual([a, c]);
    expect(b.execs.some((e) => e.test === x)).toBe(false);
    expect(r.dropped).toBe(before - b.execs.length);
    expect(b.log.at(-1)!.message).toMatch(/Searches edited by ana/);
    expect(() => editTests(b, NOW, { remove: [a!, c!] })).toThrow(/at least one search/);
  });
  it('puts an edited copy in the search\'s place, and runs it again on the same datasets', () => {
    const b = ran(bench());
    const bad = b.spec.tests[0]!;
    const mine = lib('fixed', '{{dataset}} | summarize events=count()');
    editTests(b, NOW, { replace: [{ test: bad, search: mine }] });
    expect(b.spec.tests[0]).toBe(libTestId('fixed'));
    expect(b.spec.searches?.map((l) => l.id)).toEqual(['fixed']);
    expect(b.execs.some((e) => e.test === bad)).toBe(false);
    // The same edit again changes nothing (the engine may apply it twice).
    const n = b.execs.length;
    expect(editTests(b, NOW, { replace: [{ test: libTestId('fixed'), search: mine }] }).dropped).toBe(0);
    expect(b.execs.length).toBe(n);
    // Resume fills the cells the edit emptied.
    b.phase = 'stopped';
    expect(resumeBench(b, NOW)).toBe(true);
    expect(b.phase).toBe('search');
    expect(b.execs.filter((e) => e.test === libTestId('fixed') && e.status === 'pending')).toHaveLength(benchTargets(b).length);
  });
  it('a new window or timeout drops only that search\'s times', () => {
    const b = ran(bench());
    const t = b.spec.tests[1]!;
    const others = b.execs.filter((e) => e.test !== t).length;
    editTests(b, NOW, { windows: { [t]: 900 }, timeoutMinutes: 30 });
    expect(b.spec.windows?.[t]).toBe(900);
    expect(b.spec.timeoutMinutes).toBe(30);
    expect(b.execs.length).toBe(others);
  });
  it('refuses while the benchmark runs: stop it first', () => {
    const b = ran(bench());
    b.phase = 'search';
    expect(() => editTests(b, NOW, { remove: [b.spec.tests[0]!] })).toThrow(/Stop the benchmark/);
  });
});

describe('Resume', () => {
  it('a benchmark stopped while counting counts every dataset again, with the plain count', async () => {
    const cribl = new FakeCribl();
    const kv = new KvStore(cribl.fetch, '/api/v1');
    const bs = new BenchStore(kv);
    let now = NOW;
    cribl.planner = () => ({ polls: 1, final: 'completed', rows: [{ events: 10, Count: 1 }] });
    const deps = { api: new CriblApi(cribl.fetch, '/api/v1'), store: new RunStore(kv), bench: bs, now: () => now };
    const b = bench();
    b.phase = 'verify';
    b.checks = [{ key: 'source', jobId: 'old_1', error: 'Unknown error' }];
    await bs.queueCommand(b.id, { kind: 'stop', at: now });
    await bs.save(b);
    await driveBenchmarks(deps);
    const stopped = (await bs.get(b.id))!;
    expect(stopped.phase).toBe('stopped');
    expect(stopped.stoppedFrom).toBe('verify');
    expect(resumeBench(stopped, now, 'ana')).toBe(true);
    expect(stopped.phase).toBe('verify');
    expect(stopped.checks).toEqual([]);
    await bs.save(stopped);
    for (let i = 0; i < 40 && (await bs.get(b.id))!.phase !== 'done'; i++) { await driveBenchmarks(deps); now += 5000; }
    const done = (await bs.get(b.id))!;
    expect(done.phase).toBe('done');
    // No copy is split, so no count parses _raw (parse_json over a long window ran Search out of memory).
    const counts = done.jobs!.filter((j) => j.kind === 'count');
    expect(counts.length).toBeGreaterThan(0);
    expect(counts.every((j) => !j.query.includes('parse_json'))).toBe(true);
    // Every job is in the history, newest first.
    const listed = benchJobs(done);
    expect(listed.length).toBe(done.jobs!.length);
    expect(listed[0]!.at).toBeGreaterThanOrEqual(listed.at(-1)!.at);
    expect(listed.some((j) => j.kind === 'search')).toBe(true);
  });
  it('nothing to resume when it isn\'t stopped', () => {
    expect(resumeBench(ran(bench()), NOW)).toBe(false);
  });
});
