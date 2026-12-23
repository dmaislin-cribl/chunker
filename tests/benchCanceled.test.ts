// 1.3.143: canceled searches removed from the results, one round by default when running again, and a
// comment on each test's results in the report and every export.
import { describe, expect, it } from 'vitest';
import {
  benchCopies, benchHtml, benchMarkdown, canceledCount, isCanceled, reportModel, schedule,
  type Benchmark, type BenchmarkSpec,
} from '../shared/bench/benchmark.ts';
import { BenchStore } from '../shared/bench/benchStore.ts';
import { driveBenchmarks, removeCanceled, rerun, setTestNote } from '../shared/engine/benchmark.ts';
import { KvStore, RunStore } from '../shared/store.ts';
import { CriblApi } from '../shared/api.ts';
import { FakeCribl } from './fakeCribl.ts';

const NOW = Date.UTC(2026, 11, 22, 12);
const E = Math.floor(NOW / 1000) - 7200;
const spec = (over: Partial<BenchmarkSpec> = {}): BenchmarkSpec => ({
  name: 'S3 vs Lakehouse', source: { datasetId: 'web_s3', kind: 'Amazon S3', type: 's3' }, earliest: E, latest: E + 3600, timeZone: 'utc',
  shapes: ['whole'], dests: [], retentionDays: 7, tests: ['count', 'show'], fields: {}, n: 100, repeats: 1, timeoutMinutes: 10,
  others: [{ key: 'o1', datasetId: 'web_lh', kind: 'Lakehouse', type: 'cribl_search' }], sameSearch: true, ...over,
});
function ran(): Benchmark {
  const s = spec();
  const b: Benchmark = { v: 1, id: 'b1', name: s.name, createdAt: NOW, updatedAt: NOW, phase: 'done', spec: s, copies: benchCopies('b1', s), checks: [{ key: 'source', events: 10 }, { key: 'o1', events: 10 }], execs: [], env: {}, log: [] };
  b.execs = schedule(b).map((e) => ({ ...e, status: 'done', runMs: 1000, answer: '10' }));
  return b;
}

describe('canceled searches', () => {
  it('knows a canceled search from a failed one, and removes only those', () => {
    const b = ran();
    const [a, c, d, f] = b.execs;
    Object.assign(a!, { status: 'timeout', error: 'Did not finish in 10 minutes (canceled).', runMs: undefined });
    Object.assign(c!, { status: 'failed', canceled: true, error: 'The search canceled.', runMs: undefined });
    Object.assign(d!, { status: 'failed', error: 'Unknown field nope', runMs: undefined });
    expect([a, c, d, f].map((e) => isCanceled(e!, b))).toEqual([true, true, false, false]);
    // A running search counts only once the benchmark is stopped (Stop cut it off).
    f!.status = 'running';
    expect(isCanceled(f!, b)).toBe(false);
    b.phase = 'stopped';
    expect(canceledCount(b)).toBe(3);
    expect(removeCanceled(b, NOW, 'ana')).toBe(3);
    expect(b.execs).toHaveLength(1);
    expect(b.execs[0]!.error).toBe('Unknown field nope');
    expect(b.log.at(-1)!.message).toBe('Removed 3 canceled searches from the results (ana).');
    expect(removeCanceled(b, NOW)).toBe(0);
  });

  it('marks a search Cribl canceled, and removes canceled ones while the benchmark runs', async () => {
    const cribl = new FakeCribl();
    cribl.planner = () => ({ polls: 1, final: 'canceled' });
    const kv = new KvStore(cribl.fetch, '/api/v1');
    const bs = new BenchStore(kv);
    const deps = { api: new CriblApi(cribl.fetch, '/api/v1'), store: new RunStore(kv), bench: bs, now: () => NOW };
    const b = ran();
    b.phase = 'search';
    b.execs[0]!.status = 'pending';
    delete b.execs[0]!.runMs;
    await bs.save(b);
    for (let i = 0; i < 4 && (await bs.get(b.id))!.execs[0]!.status !== 'failed'; i++) await driveBenchmarks(deps);
    const after = (await bs.get(b.id))!;
    expect(after.execs[0]).toMatchObject({ status: 'failed', canceled: true });
    await bs.queueCommand(b.id, { kind: 'removeCanceled', at: NOW, by: 'ana' });
    await driveBenchmarks(deps);
    expect((await bs.get(b.id))!.execs.some((e) => e.canceled)).toBe(false);
  });
});

describe('Run the searches again', () => {
  it('adds one round unless asked for more, whatever the benchmark started with', () => {
    const b = ran();
    b.spec.repeats = 3;
    const before = b.execs.length;
    rerun(b, NOW);
    expect(b.execs.length - before).toBe(before);
    expect(b.log.at(-1)!.message).toMatch(/1 more round\.$/);
    b.phase = 'done';
    rerun(b, NOW, 2);
    expect(b.execs.length).toBe(before * 4);
  });
});

describe('comments on test results', () => {
  it('writes, edits and removes a comment, and shows it under the test in every export', () => {
    const b = ran();
    expect(setTestNote(b, NOW, 'count', '  Lakehouse wins: its event count is stored.  ', 'ana')).toBe(true);
    expect(setTestNote(b, NOW, 'count', 'Lakehouse wins: its event count is stored.', 'ana')).toBe(false);
    expect(b.testNotes!.count).toEqual({ text: 'Lakehouse wins: its event count is stored.', at: NOW, by: 'ana' });
    const m = reportModel(b);
    expect(m.tests.find((t) => t.test.id === 'count')!.comment!.text).toMatch(/Lakehouse wins/);
    expect(m.tests.find((t) => t.test.id === 'show')!.comment).toBeUndefined();
    expect(benchMarkdown(b)).toContain('> **Comment:** Lakehouse wins: its event count is stored.');
    expect(benchMarkdown(b)).toContain('> *Written by ana, 2026-12-22.*');
    expect(benchHtml(b)).toMatch(/<div class="vl">Comment<\/div><p>Lakehouse wins: its event count is stored\.<\/p>/);
    expect(setTestNote(b, NOW, 'count', '', 'ana')).toBe(true);
    expect(b.testNotes).toBeUndefined();
    expect(b.log.at(-1)!.message).toMatch(/^Comment removed on .+ by ana\.$/);
  });
});

describe('Performance at a glance in the exports', () => {
  it('carries Search time, Times faster and All tests in a row in HTML (PDF) and Markdown', () => {
    const b = ran();
    for (const e of b.execs) e.runMs = e.target === 'source' ? 4000 : 1000;
    const html = benchHtml(b);
    for (const h of ['<h2>Performance at a glance</h2>', '<h3>Search time</h3>', '<h3>Times faster</h3>', '<h3>All tests in a row</h3>']) expect(html, h).toContain(h);
    expect(html).toMatch(/aria-label="Every test run one after another, per dataset/);
    expect(html).toMatch(/<p class="small">[^<]*web_s3[^<]*: 8(\.0+)? s · [^<]*web_lh[^<]*: 2(\.0+)? s<\/p>/);
    const md = benchMarkdown(b);
    for (const h of ['## Performance at a glance', '### Search time', '### Times faster', '### All tests in a row']) expect(md, h).toContain(h);
    const rows = md.split('\n');
    const at = rows.indexOf('### All tests in a row');
    expect(rows.slice(at, at + 8).join('\n')).toMatch(/\| .*web_lh.* \| 2(\.00)? s \|/);
    expect(rows.slice(rows.indexOf('### Times faster'), rows.indexOf('### All tests in a row')).join('\n')).toMatch(/4(\.0)?×/);
  });
});
