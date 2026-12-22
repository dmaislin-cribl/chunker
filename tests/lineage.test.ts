import { describe, expect, it } from 'vitest';
import { createRun } from '../shared/run/runs';
import type { Run, RunConfig } from '../shared/types';
import { lineageEntries, lineageKey, lineageSuggestion, mergeSpans } from '../shared/run/lineage';
import { KvStore, RunStore } from '../shared/store';
import { FakeCribl } from './fakeCribl.ts';

const cfg = (over: Partial<RunConfig> = {}): RunConfig => ({
  name: 'To Lake', query: 'dataset="fw"', earliest: 0, latest: 4 * 3600, chunkSeconds: 3600, chunkLabel: '1 hour', order: 'oldest', concurrency: 1, rowLimit: 50000,
  autoSplit: false, minChunkSeconds: 60, retries: 1, jobTimeoutMinutes: 60, timeZone: 'utc', extraFields: [], delivery: 'export',
  export: { kind: 'lake', datasetId: 'fw_lake', lakeId: 'default', tag: true }, ...over,
} as RunConfig);

function ended(over: Partial<RunConfig> = {}, failed: number[] = []): Run {
  const r = createRun(cfg(over), 'browser', 'r1', 1000, 'Ada');
  r.status = failed.length ? 'completed_with_errors' : 'completed';
  r.finishedAt = 9000;
  r.chunks.forEach((c, i) => Object.assign(c, { status: failed.includes(i) ? 'failed' : 'completed', attempts: 1, tries: 1, cacheTag: `t${i}` }));
  return r;
}

describe('dataset lineage (1.3.110)', () => {
  it('records the range an export run wrote, and the query that reads only its final attempts', () => {
    const [e] = lineageEntries(ended());
    expect(e).toMatchObject({ datasetId: 'fw_lake', kind: 'lake', runId: 'r1', runName: 'To Lake', spans: [{ earliest: 0, latest: 4 * 3600 }], missing: 0, tagged: true });
    expect(e!.cleanQuery).toContain('sc_run == "r1"');
  });

  it('leaves out windows that failed', () => {
    const [e] = lineageEntries(ended({}, [1]));
    expect(e!.spans).toEqual([{ earliest: 0, latest: 3600 }, { earliest: 7200, latest: 4 * 3600 }]);
    expect(e!.missing).toBe(1);
    const s = lineageSuggestion('fw_lake', [e!])!;
    expect(s).toMatchObject({ earliest: 0, latest: 4 * 3600, gapSeconds: 3600, missing: 1 });
  });

  it('writes nothing while a run is going, for Search only runs, or when nothing was written', () => {
    const r = ended();
    r.status = 'running';
    expect(lineageEntries(r)).toEqual([]);
    expect(lineageEntries(ended({ delivery: 'search', export: undefined }))).toEqual([]);
    expect(lineageEntries(ended({}, [0, 1, 2, 3]))).toEqual([]);
  });

  it('joins several runs into one range, newest run first', () => {
    const a = lineageEntries(ended())[0]!;
    const b = { ...a, runId: 'r2', finishedAt: 10_000, spans: [{ earliest: 4 * 3600, latest: 6 * 3600 }] };
    const s = lineageSuggestion('fw_lake', [a, b])!;
    expect(s).toMatchObject({ earliest: 0, latest: 6 * 3600, gapSeconds: 0 });
    expect(s.entries.map((x) => x.runId)).toEqual(['r2', 'r1']);
    expect(s.cleanQuery).toBeUndefined();
    expect(lineageSuggestion("fw_lake", [{ ...a, retried: 5 }])!.cleanQuery).toContain("sc_run");
    expect(lineageSuggestion("fw_lake", [a])!.cleanQuery).toBeUndefined();
  });

  it('merges touching windows and keeps KV keys to the allowed characters', () => {
    expect(mergeSpans([{ earliest: 10, latest: 20 }, { earliest: 0, latest: 10 }, { earliest: 30, latest: 40 }])).toEqual([{ earliest: 0, latest: 20 }, { earliest: 30, latest: 40 }]);
    expect(lineageKey('my ds:1', 'r 1')).toMatch(/^lineage\/[A-Za-z0-9/_.-]+$/);
    expect(lineageKey('a b', 'r')).not.toBe(lineageKey('a_b', 'r'));
  });

  it('is saved with the run and outlives it', async () => {
    const store = new RunStore(new KvStore(new FakeCribl().fetch, '/api/v1'));
    const r = ended();
    await store.saveRun(r);
    await store.deleteRun(r.id);
    const got = await store.lineage('fw_lake');
    expect(got.map((e) => e.runId)).toEqual(['r1']);
    await store.deleteLineage('fw_lake', 'r1');
    expect(await store.lineage('fw_lake')).toEqual([]);
  });
});
