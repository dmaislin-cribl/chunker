// Ask Chunker and Benchmarks (1.3.117): plan from the source, start only after approval, read the
// report, stop and run again, all on FakeCribl.
import { describe, expect, it } from 'vitest';
import { callTool, type ToolContext } from '../shared/agent/tools.ts';
import { toolLinks } from '../shared/agent/context.ts';
import { CriblApi } from '../shared/api.ts';
import { BenchStore } from '../shared/bench/benchStore.ts';
import { availableTests, type BenchmarkSpec } from '../shared/bench/benchmark.ts';
import { KvStore, RunStore } from '../shared/store.ts';
import { FakeCribl } from './fakeCribl.ts';

const NOW = Date.UTC(2026, 11, 20, 12);
const E = Math.floor(NOW / 1000) - 2 * 3600;
const record = (i: number) => ({ eventTime: new Date((E + i) * 1000).toISOString(), eventName: ['GetObject', 'PutObject', 'AssumeRole'][i % 3], eventID: `id-${i}`, awsRegion: i % 2 ? 'us-east-1' : 'eu-west-1' });
const rows = Array.from({ length: 20 }, (_, n) => ({ _time: E + n * 60, _raw: JSON.stringify({ Records: Array.from({ length: 5 }, (_, i) => record(n * 5 + i)) }) }));

function setup(where: 'browser' | 'backend' = 'browser') {
  const cribl = new FakeCribl();
  cribl.searchDatasetList = [{ id: 'CloudTrail_V2', type: 's3' }] as never;
  cribl.engines.set('eng1', { id: 'eng1', tierSize: 'small', status: 'ready', polls: 0 });
  cribl.planner = (job) => {
    if (/\| limit 200$/.test(job.query)) return { polls: 0, final: 'completed', rows };
    if (/summarize events=count\(\)/.test(job.query)) return { polls: 0, final: 'completed', rows: [{ events: 20, records: 100, first: E, last: E + 3540 }] };
    return { polls: 0, final: 'completed', count: 1 };
  };
  const kv = new KvStore(cribl.fetch, '/api/v1');
  const store = new RunStore(kv);
  const benchPlans = new Map<string, BenchmarkSpec>();
  let woke = 0;
  const ctx: ToolContext = { api: new CriblApi(cribl.fetch, '/api/v1'), store, now: () => NOW, user: 'tester', where, benchPlans, wake: () => { woke++; } };
  return { ctx, benches: new BenchStore(kv), benchPlans, woke: () => woke };
}

describe('Ask Chunker benchmark tools', () => {
  it('plans from the source: finds Records, suggests tests, and starts only once approved', async () => {
    const s = setup();
    const plan: any = await callTool(s.ctx, 'benchmarks', { action: 'plan', dataset: 'CloudTrail_V2', earliest: '-2h@h', latest: '-1h@h', dests: ['lake'] });
    expect(plan.error).toBeUndefined();
    expect(plan.result).toMatchObject({ planId: 'bench_1', events: 20, records: 100, recordsArray: { field: 'Records', perEvent: 5 }, shapes: ['whole', 'split'], dests: ['lake'] });
    expect(plan.result.tests.length).toBeGreaterThan(3);
    expect(plan.result.tests[0]).toMatch(/^\w+: /);
    expect(s.benchPlans.get('bench_1')?.source.array?.field).toBe('Records');

    const ask: any = await callTool(s.ctx, 'benchmark_change', { action: 'start', planId: 'bench_1' });
    expect(ask.status).toBe('needs_confirmation');
    expect(ask.summary.join('\n')).toMatch(/New Lake dataset \(JSON\) chunker_bench_\w+_lk_whole, kept 7 days/);
    expect(await s.benches.list()).toEqual([]);

    const go: any = await callTool(s.ctx, 'benchmark_change', { action: 'start', planId: 'bench_1' }, true);
    expect(go.status).toBe('ok');
    const id = go.result.benchmarkId as string;
    expect(go.result.copies).toHaveLength(2);
    expect(s.woke()).toBe(1);
    expect((await s.benches.get(id))?.phase).toBe('copy');
    // Approving twice doesn't make a second benchmark.
    await callTool(s.ctx, 'benchmark_change', { action: 'start', planId: 'bench_1' }, true);
    expect(await s.benches.list()).toHaveLength(1);
    const links = toolLinks('benchmark_change', {}, go);
    expect(links.at(-1)).toEqual({ label: 'Open the benchmark', to: `/benchmarks/${id}` });
    expect(links.filter((l) => l.to.startsWith('/runs/'))).toHaveLength(2);

    const got: any = await callTool(s.ctx, 'benchmarks', { action: 'get', id });
    expect(got.result).toMatchObject({ benchmarkId: id, source: 'CloudTrail_V2' });
    const list: any = await callTool(s.ctx, 'benchmarks', { action: 'list' });
    expect(list.result[0]).toMatchObject({ benchmarkId: id });

    // Stop is queued for the engine; run again waits until it isn't running.
    expect((await callTool(s.ctx, 'benchmark_change', { action: 'run_again', id }, true)).status).toBe('error');
    expect((await callTool(s.ctx, 'benchmark_change', { action: 'search_anyway', id }, true)).status).toBe('error');
    const stop: any = await callTool(s.ctx, 'benchmark_change', { action: 'stop', id });
    expect(stop.status).toBe('needs_confirmation');
    expect((await callTool(s.ctx, 'benchmark_change', { action: 'stop', id }, true)).status).toBe('ok');
    expect((await s.benches.peekCommands(id)).commands).toMatchObject([{ kind: 'stop', by: 'tester' }]);
  });

  it('runs the searches again on a finished benchmark', async () => {
    const s = setup();
    await callTool(s.ctx, 'benchmarks', { action: 'plan', dataset: 'CloudTrail_V2', earliest: '-2h@h', latest: '-1h@h', dests: ['lake'], shapes: ['whole'], tests: ['count', 'nope'] });
    const go: any = await callTool(s.ctx, 'benchmark_change', { action: 'start', planId: 'bench_1' }, true);
    const b = (await s.benches.get(go.result.benchmarkId))!;
    expect(b.spec.shapes).toEqual(['whole']);
    expect(b.spec.tests).toEqual(['count']);
    await s.benches.save({ ...b, phase: 'done', finishedAt: NOW });
    const again: any = await callTool(s.ctx, 'benchmark_change', { action: 'run_again', id: b.id, repeats: 2 }, true);
    expect(again.status).toBe('ok');
    const after = (await s.benches.get(b.id))!;
    expect(after.phase).toBe('search');
    expect(after.execs.length).toBe(2 * 2);
  });

  it('refuses what it can\'t do: unknown dataset, no plan, planning from the backend', async () => {
    const s = setup();
    expect(await callTool(s.ctx, 'benchmarks', { action: 'plan', dataset: 'nope' })).toMatchObject({ status: 'error', error: expect.stringMatching(/No Search dataset/) });
    expect(await callTool(s.ctx, 'benchmark_change', { action: 'start', planId: 'bench_9' }, true)).toMatchObject({ status: 'error' });
    const b = setup('backend');
    expect(await callTool(b.ctx, 'benchmarks', { action: 'plan', dataset: 'CloudTrail_V2' })).toMatchObject({ status: 'error', error: expect.stringMatching(/in the app/) });
  });
});

describe('Ask Chunker: rename, add searches and add datasets (1.3.130)', () => {
  it('renames, adds a search and a dataset to a finished benchmark, each after approval', async () => {
    const s = setup();
    await callTool(s.ctx, 'benchmarks', { action: 'plan', dataset: 'CloudTrail_V2', earliest: '-2h@h', latest: '-1h@h', dests: ['lake'], tests: ['count'] });
    const go: any = await callTool(s.ctx, 'benchmark_change', { action: 'start', planId: 'bench_1' }, true);
    const id = go.result.benchmarkId as string;
    const b = (await s.benches.get(id))!;
    b.phase = 'done';
    await s.benches.save(b);

    const ask: any = await callTool(s.ctx, 'benchmark_change', { action: 'rename', id, name: 'S3 vs Lakehouse', labels: { source: 'S3 (federated)' } });
    expect(ask.status).toBe('needs_confirmation');
    expect(ask.summary.join('\n')).toMatch(/→ S3 \(federated\)/);
    const ren: any = await callTool(s.ctx, 'benchmark_change', { action: 'rename', id, name: 'S3 vs Lakehouse', labels: { source: 'S3 (federated)' } }, true);
    expect(ren.result.name).toBe('S3 vs Lakehouse');
    expect((await s.benches.get(id))!.spec.labels).toEqual({ source: 'S3 (federated)' });
    expect((await callTool(s.ctx, 'benchmark_change', { action: 'rename', id, labels: { nope: 'x' } }, true)).status).toBe('error');

    const spec = (await s.benches.get(id))!.spec;
    const extra = availableTests(spec.source.array, spec.fields).find((t) => t.id !== 'custom' && !spec.tests.includes(t.id))?.id;
    expect(extra).toBeDefined();
    if (extra) {
      const add: any = await callTool(s.ctx, 'benchmark_change', { action: 'add_searches', id, tests: [extra] }, true);
      expect(add.error ?? add.status).toBe('ok');
      expect((await s.benches.get(id))!.spec.tests).toContain(extra);
    }
    expect((await callTool(s.ctx, 'benchmark_change', { action: 'add_searches', id, tests: ['nonsense'] }, true)).status).toBe('error');

    const done = (await s.benches.get(id))!;
    done.phase = 'done';
    await s.benches.save(done);
    const askDs: any = await callTool(s.ctx, 'benchmark_change', { action: 'add_datasets', id, dests: ['lakehouse'] });
    expect(askDs.status).toBe('needs_confirmation');
    expect(askDs.summary.join('\n')).toMatch(/new Lakehouse copy of CloudTrail_V2 \(engine eng1\)/);
    const ds: any = await callTool(s.ctx, 'benchmark_change', { action: 'add_datasets', id, dests: ['lakehouse'] }, true);
    expect(ds.status).toBe('ok');
    const after = (await s.benches.get(id))!;
    expect(after.phase).toBe('copy');
    expect(after.copies.some((c) => c.dest === 'lakehouse')).toBe(true);
    expect((await callTool(s.ctx, 'benchmark_change', { action: 'add_datasets', id, others: ['missing_ds'] }, true)).status).toBe('error');
  });
});
