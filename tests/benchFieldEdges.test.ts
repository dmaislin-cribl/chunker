// 1.3.152: benchmark field and value edges from the review: record fields the split copy can't lift,
// exponent numbers, backslashes in field names, and each count's own deadline while copies settle.
import { describe, expect, it } from 'vitest';
import { CriblApi } from '../shared/api.ts';
import { BenchStore } from '../shared/bench/benchStore.ts';
import { COUNT_UNFINISHED, findRecordArray, kqlValue, plainNumber, ref, unusableFields, usableField, validateSpec, type Benchmark, type BenchmarkSpec } from '../shared/bench/benchmark.ts';
import { checkTimeoutMs } from '../shared/bench/benchEdits.ts';
import { stepBenchmark, VERIFY_SETTLE_MS } from '../shared/engine/benchmark.ts';
import { KvStore, RunStore } from '../shared/store.ts';
import { FakeCribl } from './fakeCribl.ts';

const NOW = Date.UTC(2026, 11, 20, 12);
const E = Math.floor(NOW / 1000) - 7200;
const L = E + 3600;
const rows = Array.from({ length: 10 }, (_, n) => ({ _time: E + n, _raw: JSON.stringify({ Records: [{ eventName: 'A', 'user-agent': 'x', eventTime: new Date((E + n) * 1000).toISOString() }] }) }));

function spec(over: Partial<BenchmarkSpec> = {}): BenchmarkSpec {
  return {
    name: 'edges', source: { datasetId: 'CloudTrail_V2', array: findRecordArray(rows)! }, earliest: E, latest: L, timeZone: 'utc',
    shapes: ['whole', 'split'], dests: ['lake'], lake: { lakeId: 'default', format: 'json', searchVersion: 'v2' }, retentionDays: 7,
    tests: ['count'], fields: { groupBy: 'eventName' }, n: 100, repeats: 1, timeoutMinutes: 10, ...over,
  };
}

describe('record fields on split copies', () => {
  it('only identifier-like record keys are lifted, so only they can be picked', () => {
    const a = findRecordArray(rows)!;
    expect(a.keys).toContain('eventName');
    expect(a.keys).not.toContain('user-agent');
    expect(usableField('eventName', a)).toBe(true);
    expect(usableField('user-agent', a)).toBe(false);
    expect(usableField('_time', a)).toBe(true);
    // No array, or an older array with no keys: anything goes.
    expect(usableField('user-agent')).toBe(true);
    expect(usableField('user-agent', { ...a, keys: [] })).toBe(true);
  });

  it('validateSpec refuses a picked field the copies would not hold', () => {
    expect(validateSpec(spec(), NOW / 1000)).toEqual([]);
    const s = spec({ fields: { groupBy: 'eventName', needle: { field: 'user-agent', value: 'x' } } });
    expect(unusableFields(s.fields, s.source.array)).toEqual(['user-agent']);
    expect(validateSpec(s, NOW / 1000).join(' ')).toMatch(/user-agent isn't a field the copies can search/);
  });
});

describe('numbers and field names in KQL', () => {
  it('never writes an exponent literal', () => {
    expect(kqlValue({ value: '1e-7', type: 'number' })).toBe('0.0000001');
    expect(kqlValue({ value: '1e3', type: 'number' })).toBe('1000');
    expect(kqlValue({ value: '-2.5E+2', type: 'number' })).toBe('-250');
    expect(kqlValue({ value: '12e-1', type: 'number' })).toBe('1.2');
    expect(kqlValue({ value: '0.000123e2', type: 'number' })).toBe('0.0123');
    expect(kqlValue({ value: '42', type: 'number' })).toBe('42');
    expect(kqlValue({ value: '-3.25', type: 'number' })).toBe('-3.25');
    // Too small to write plainly: quoted, never bare.
    expect(kqlValue({ value: '1e-300', type: 'number' })).toBe('"1e-300"');
    expect(plainNumber('abc')).toBeUndefined();
    for (const v of ['1e-7', '1e3', '5E21', '-7.5e-3']) expect(kqlValue({ value: v, type: 'number' })).not.toMatch(/^-?[\d.]+e/i);
  });

  it('escapes backslashes and quotes in field references', () => {
    expect(ref('eventName')).toBe('eventName');
    expect(ref("it's")).toBe("['it\\'s']");
    expect(ref('a\\')).toBe("['a\\\\']");
    expect(ref("a\\'b")).toBe("['a\\\\\\'b']");
  });
});

describe('count deadlines while copies settle', () => {
  function setup() {
    const cribl = new FakeCribl();
    const kv = new KvStore(cribl.fetch, '/api/v1');
    cribl.planner = () => ({ polls: 10_000, final: 'completed', rows: [{ events: 10 }] });
    const api = new CriblApi(cribl.fetch, '/api/v1');
    let now = NOW;
    return { api, d: { api, store: new RunStore(kv), bench: new BenchStore(kv), now: () => now }, set: (t: number) => { now = t; } };
  }
  const verifying = (verifyStartedAt: number): Benchmark => ({
    v: 1, id: 'b1', name: 'edges', createdAt: NOW, updatedAt: NOW, phase: 'verify', verifyStartedAt,
    spec: spec({ dests: [], shapes: ['whole'] }), copies: [], checks: [], execs: [], env: {}, log: [],
  });

  it('a recount gets its own full timeout, not what is left of the first count\'s', async () => {
    const s = setup();
    const job = await s.api.createJob('dataset="CloudTrail_V2" | summarize events=count()', E, L);
    const timeout = checkTimeoutMs(verifying(NOW));
    // Verify started long ago (past the old shared deadline); this recount started a minute ago.
    const b = verifying(NOW - timeout - VERIFY_SETTLE_MS - 60_000);
    b.checks = [{ key: 'source', jobId: job, startedAt: NOW - 60_000 }];
    const r = await stepBenchmark(b, s.d);
    expect(r.b.checks[0]!.error).toBeUndefined();
    // Twice in a row changes nothing.
    expect((await stepBenchmark(r.b, s.d)).b.checks[0]!.error).toBeUndefined();
    // Past its own timeout it is marked unfinished.
    s.set(NOW - 60_000 + timeout + 1000);
    expect((await stepBenchmark(r.b, s.d)).b.checks[0]!.error).toBe(COUNT_UNFINISHED);
  });

  it('checks saved before 1.3.152 keep the old shared deadline', async () => {
    const s = setup();
    const job = await s.api.createJob('dataset="CloudTrail_V2" | summarize events=count()', E, L);
    const timeout = checkTimeoutMs(verifying(NOW));
    const b = verifying(NOW - timeout - VERIFY_SETTLE_MS - 60_000);
    b.checks = [{ key: 'source', jobId: job }];
    expect((await stepBenchmark(b, s.d)).b.checks[0]!.error).toBe(COUNT_UNFINISHED);
  });

  it('new counts record when they started', async () => {
    const s = setup();
    const r = await stepBenchmark(verifying(NOW), s.d);
    expect(r.b.checks.filter((c) => c.key === 'source')[0]).toMatchObject({ startedAt: NOW });
  });
});
