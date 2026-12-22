import { describe, expect, it } from 'vitest';
import { arrayUnrollOf, approachAdvice, replaySourceOf, searchWork, type AdviceInput } from '../shared/plan/advice.ts';

const base: AdviceInput = { delivery: 'export', exportKind: 'lake', query: 'dataset="fw" | where action=="deny"', concurrency: 4, tuneConcurrency: true };
const ids = (i: Partial<AdviceInput>) => approachAdvice({ ...base, ...i }).map((a) => a.id);

describe('recommended approach', () => {
  it('a big export is recommended Direct to Stream, with why and what it costs; small ones are not', () => {
    const [a] = approachAdvice({ ...base, events: 2e9, bytes: 2e12 });
    expect(a).toMatchObject({ id: 'use-send', action: { kind: 'use-send', label: 'Use Direct to Stream' } });
    expect(a.why).toMatch(/2,000,000,000 events \([0-9.]+ TB\).*coordinator.*send, which runs on every executor/);
    expect(a.costs.join(' ')).toMatch(/route/);
    expect(ids({ events: 1e6 })).toEqual([]);
    // No scan: a month or more counts as big.
    expect(ids({ rangeSeconds: 365 * 86_400 })).toContain('use-send');
    expect(ids({ delivery: 'search', events: 2e9 })).toEqual([]);
  });

  it('Lake cache runs are told they lose the cache check and the several destinations', () => {
    const [a] = approachAdvice({ ...base, delivery: 'lake', events: 5e8, destinations: 3 });
    expect(a.costs.join(' ')).toMatch(/no longer checked in a Lake cache.*instead of 3 destinations/);
  });

  it('a query that gathers on the coordinator gets advice, not a switch', () => {
    const [a] = approachAdvice({ ...base, events: 5e8, query: 'dataset="fw" | summarize count() by host' });
    expect(a.id).toBe('use-send');
    expect(a.action).toBeUndefined();
    expect(a.why).toMatch(/ends with summarize/);
  });

  it('Direct to Stream: a sort can be removed in one click; summarize is explained only', () => {
    const [s] = approachAdvice({ ...base, delivery: 'direct', query: 'dataset="fw" | sort by _time | where x' });
    expect(s).toMatchObject({ id: 'drop-sort', action: { kind: 'drop-sort', query: 'dataset="fw" | where x' } });
    const [g] = approachAdvice({ ...base, delivery: 'direct', query: 'dataset="fw" | summarize count() by host' });
    expect(g.id).toBe('gather-stages');
    expect(g.action).toBeUndefined();
  });

  it('suggests throughput tuning when it is off and several chunks run at once', () => {
    expect(ids({ tuneConcurrency: false, concurrency: 6 })).toEqual(['tune-on']);
    expect(ids({ tuneConcurrency: false, concurrency: 2 })).toEqual([]);
    expect(ids({ tuneConcurrency: false, concurrency: 6, delivery: 'search' })).toEqual([]);
  });
});

describe('bulk data movement goes to Stream Replay first (1.3.127)', () => {
  const lake = { kind: 'lake' as const, dataset: 'fw' };
  const plain = { ...base, query: 'dataset="fw"', replay: lake };

  it('names what a query asks a search to do', () => {
    expect(searchWork('dataset="fw"')).toEqual([]);
    expect(searchWork('(dataset="a" or dataset="b") | sort by _time desc')).toEqual([]);
    expect(searchWork('let s = 1;\ndataset=fw')).toEqual([]);
    expect(searchWork('dataset="fw" "error"')).toEqual(['finds terms or filters events']);
    expect(searchWork('dataset="fw" | where action == "deny"')).toEqual(['finds terms or filters events']);
    expect(searchWork('dataset="fw" | project _time, src')).toEqual(['selects fields']);
    expect(searchWork('dataset="fw" | summarize count() by host')).toEqual(['summarizes or aggregates']);
    expect(searchWork('dataset="fw" | limit 10')).toEqual(['keeps only a sample']);
  });

  it('finds the replay source: one Lake or S3 dataset only', () => {
    const ds = [{ id: 'fw', type: 'cribl_lake' }, { id: 'ct', type: 's3' }, { id: 'lh', type: 'cribl_search' }];
    expect(replaySourceOf('dataset="fw"', ds)).toEqual({ kind: 'lake', dataset: 'fw' });
    expect(replaySourceOf('dataset=ct | limit 5', ds)).toEqual({ kind: 's3', dataset: 'ct' });
    expect(replaySourceOf('dataset="lh"', ds)).toBeUndefined();
    expect(replaySourceOf('(dataset="fw" or dataset="ct")', ds)).toBeUndefined();
    expect(replaySourceOf('dataset="fw"', undefined)).toBeUndefined();
  });

  it('a big plain move is told to use Stream Replay, before and instead of Direct to Stream', () => {
    const a = approachAdvice({ ...plain, events: 2e9 });
    expect(a.map((x) => x.id)).toEqual(['use-replay']);
    expect(a[0].action).toMatchObject({ kind: 'use-replay', replay: lake });
    expect(a[0].why).toMatch(/selects fields, summarizes, aggregates or finds terms/);
    // Bytes alone, and the range alone when there is no estimate.
    expect(ids({ ...plain, bytes: 2e11 })).toContain('use-replay');
    expect(ids({ ...plain, rangeSeconds: 8 * 86_400 })).toContain('use-replay');
    expect(ids({ ...plain, delivery: 'direct', events: 5e7 })).toContain('use-replay');
    expect(ids({ ...plain, delivery: 'lake', events: 5e7 })).toContain('use-replay');
  });

  it('search work, a small move, search only or no replay source: no Stream Replay advice', () => {
    expect(ids({ ...plain, events: 2e9, query: 'dataset="fw" | project _time, src' })).not.toContain('use-replay');
    expect(ids({ ...plain, events: 1e6 })).not.toContain('use-replay');
    expect(ids({ ...plain, events: 1e6, rangeSeconds: 365 * 86_400 })).not.toContain('use-replay');
    expect(ids({ ...plain, delivery: 'search', events: 2e9 })).toEqual([]);
    expect(ids({ ...plain, delivery: 'collect', events: 2e9 })).not.toContain('use-replay');
    expect(ids({ ...plain, replay: undefined, events: 2e9 })).toEqual(['use-send']);
    // S3 adds the trust note.
    expect(approachAdvice({ ...plain, replay: { kind: 's3', dataset: 'ct' }, events: 2e9 })[0].costs.join(' ')).toMatch(/Check access/);
  });

  it('1.3.134: says why the coordinator is the limit, and treats unrolling an array as Collector work', () => {
    const a = approachAdvice({ ...plain, events: 2e9 });
    expect(a[0].why).toMatch(/coordinator/);
    const unroll = 'dataset="ct" | extend o=parse_json(_raw) | extend item=o.Records | mv-expand item | project-away o | extend _raw=tostring(item)';
    expect(arrayUnrollOf(unroll)).toEqual({ field: 'Records' });
    const u = approachAdvice({ ...plain, query: unroll, replay: { kind: 's3', dataset: 'ct' }, events: 2e9 });
    expect(u[0].id).toBe('use-replay');
    expect(u[0].why).toMatch(/Records array/);
    expect(u[0].gains.join(' ')).toMatch(/one event per record/);
    // A CloudTrail dataset says so even when the query only names it.
    expect(approachAdvice({ ...plain, query: 'dataset="CloudTrail_V2"', replay: { kind: 's3', dataset: 'CloudTrail_V2' }, events: 2e9 })[0].why).toMatch(/Records array/);
    // Unrolling plus real search work is still search work.
    expect(arrayUnrollOf(`${unroll} | summarize count() by eventName`)).toBeUndefined();
    expect(arrayUnrollOf('dataset="ct" | where x == 1')).toBeUndefined();
  });
});
