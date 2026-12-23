// 1.3.145: benchmark commands are applied exactly once, like a run's. A command the engine could not
// read stays queued for the next pass; a command whose removal failed after the save is not applied again.
import { describe, expect, it } from 'vitest';
import { benchCopies, schedule, type Benchmark, type BenchmarkSpec } from '../shared/bench/benchmark.ts';
import { BENCH_CMD, BenchStore } from '../shared/bench/benchStore.ts';
import { driveBenchmarks } from '../shared/engine/benchmark.ts';
import { CriblApi } from '../shared/api.ts';
import { KvStore, RunStore } from '../shared/store.ts';
import { FakeCribl } from './fakeCribl.ts';

const NOW = Date.UTC(2026, 11, 23, 12);
const E = Math.floor(NOW / 1000) - 7200;
const spec: BenchmarkSpec = {
  name: 'Commands', source: { datasetId: 'web_s3', kind: 'Amazon S3', type: 's3' }, earliest: E, latest: E + 3600, timeZone: 'utc',
  shapes: ['whole'], dests: [], retentionDays: 7, tests: ['count'], fields: {}, n: 100, repeats: 1, timeoutMinutes: 10,
  others: [{ key: 'o1', datasetId: 'web_lh', kind: 'Lakehouse', type: 'cribl_search' }], sameSearch: true,
};

/** A KV store whose reads or deletes of command keys can be made to fail. */
class FlakyKv extends KvStore {
  failCommandReads = 0;
  failCommandDeletes = 0;
  override async get<T>(key: string): Promise<T | undefined> {
    if (key.startsWith(BENCH_CMD) && this.failCommandReads > 0) { this.failCommandReads--; throw new Error('KV read failed'); }
    return super.get<T>(key);
  }
  override async delete(key: string): Promise<void> {
    if (key.startsWith(BENCH_CMD) && this.failCommandDeletes > 0) { this.failCommandDeletes--; throw new Error('KV delete failed'); }
    return super.delete(key);
  }
}

function setup() {
  const cribl = new FakeCribl();
  const kv = new FlakyKv(cribl.fetch, '/api/v1');
  const bench = new BenchStore(kv);
  const deps = { api: new CriblApi(cribl.fetch, '/api/v1'), store: new RunStore(kv), bench, now: () => NOW };
  const b: Benchmark = { v: 1, id: 'bc1', name: spec.name, createdAt: NOW, updatedAt: NOW, phase: 'done', spec, copies: benchCopies('bc1', spec), checks: [{ key: 'source', events: 10 }, { key: 'o1', events: 10 }], execs: [], env: {}, log: [] };
  b.execs = schedule(b).map((e) => ({ ...e, status: 'done', runMs: 1000, answer: '10' }));
  return { kv, bench, deps, b, rounds: b.execs.length };
}

describe('benchmark commands', () => {
  it('leaves a command it could not read queued, and applies it on the next pass', async () => {
    const { kv, bench, deps, b } = setup();
    await bench.save(b);
    await bench.queueCommand(b.id, { kind: 'testNote', at: NOW, by: 'ana', test: 'count', text: 'Lakehouse wins.' });
    kv.failCommandReads = 1;
    await driveBenchmarks(deps, { ids: [b.id] });
    expect((await bench.get(b.id))!.testNotes).toBeUndefined();
    expect(await kv.keys(`${BENCH_CMD}${b.id}/`)).toHaveLength(1);
    await driveBenchmarks(deps, { ids: [b.id] });
    expect((await bench.get(b.id))!.testNotes?.count?.text).toBe('Lakehouse wins.');
    expect(await kv.keys(`${BENCH_CMD}${b.id}/`)).toHaveLength(0);
  });

  it('does not apply a command twice when removing it failed after the save', async () => {
    const { kv, bench, deps, b, rounds } = setup();
    await bench.save(b);
    await bench.queueCommand(b.id, { kind: 'rerun', at: NOW, by: 'ana' });
    kv.failCommandDeletes = 1;
    await driveBenchmarks(deps, { ids: [b.id] });
    const once = (await bench.get(b.id))!;
    expect(once.execs).toHaveLength(rounds * 2);
    expect(once.appliedCommands).toHaveLength(1);
    expect(await kv.keys(`${BENCH_CMD}${b.id}/`)).toHaveLength(1);
    await driveBenchmarks(deps, { ids: [b.id] });
    expect((await bench.get(b.id))!.execs).toHaveLength(rounds * 2);
    expect(await kv.keys(`${BENCH_CMD}${b.id}/`)).toHaveLength(0);
  });
});
