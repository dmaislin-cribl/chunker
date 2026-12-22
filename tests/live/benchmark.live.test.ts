// Live (1.3.117): a Benchmark end to end on a real workspace. Writes to Lake and Lakehouse: runs only with
// LIVE=1 LIVE_BENCH=1 (the user's go-ahead).
//
// It proves what FakeCribl can't: the split copy's mv-expand export keeps one record per event with the
// file's _time; Lakehouse keeps that time; the verify counts (array_length for records) match; and every
// test (timestats by a field, the unrolled record questions) runs on every dataset. The copies are
// deleted afterwards unless LIVE_BENCH_KEEP=1.
//
// Settings (all optional):
//   LIVE_BENCH_DATASET   source dataset (CloudTrail_V2)
//   LIVE_BENCH_EARLIEST / LIVE_BENCH_LATEST  the window (-26h@h, ISO 8601 or epoch seconds); unset: the newest hour with data
//   LIVE_BENCH_DESTS     lake | lakehouse | both (both)
//   LIVE_BENCH_ENGINE    Lakehouse engine (the first ready one)
//   LIVE_BENCH_KEEP=1    keep the copies
//   LIVE_BENCH_SEARCH=1  instead: searches only, DATASET (Records as arrays and with mv-expand) beside LIVE_BENCH_OTHER
//                        (comma-separated; default cloudtrail_lake_mvexpand_2026121922), no copies; the benchmark's
//                        record stays in memory. A dataset with nothing in the window holds it (logged, test fails).
//   LIVE_BENCH_PUBLISH=1 with LIVE_BENCH_SEARCH: once done, save the finished benchmark in the app's own store on the
//                        workspace (bench/doc and bench/sum, no active marker), so it shows on Benchmarks.
//   LIVE_BENCH_NAME      its name
//   CRIBL_WORKSPACE, CRIBL_ORG, CRIBL_CLIENT_ID, CRIBL_CLIENT_SECRET as for the other live tests.
import { describe, expect, it } from 'vitest';
import { CriblApi } from '../../shared/api.ts';
import { BenchStore } from '../../shared/bench/benchStore.ts';
import {
  benchCopies, checkQuery, defaultTests, otherKey, findRecordArray, pickFields, readCheck, reportModel, sampleRecords, type Benchmark, type BenchmarkSpec, type BenchDest,
} from '../../shared/bench/benchmark.ts';
import { driveRun } from '../../shared/app/driver.ts';
import { driveBenchmarks } from '../../shared/engine/benchmark.ts';
import { profileFields } from '../../shared/sources/schema.ts';
import { KvStore, RunStore } from '../../shared/store.ts';
import { FakeCribl } from '../fakeCribl.ts';

const env: Record<string, string | undefined> = (globalThis as { process?: { env: Record<string, string> } }).process?.env ?? {};
const writes = env.LIVE === '1' && env.LIVE_BENCH === '1';
// 1.3.127: searches only (no copies, nothing written to the workspace): LIVE=1 LIVE_BENCH_SEARCH=1.
const searchesOnly = env.LIVE === '1' && env.LIVE_BENCH_SEARCH === '1';
const OTHERS = (env.LIVE_BENCH_OTHER ?? 'cloudtrail_lake_mvexpand_2026121922').split(',').map((x) => x.trim()).filter(Boolean);
const OTHER = OTHERS.join(', ');
const DATASET = env.LIVE_BENCH_DATASET ?? 'CloudTrail_V2';
const DESTS: BenchDest[] = (env.LIVE_BENCH_DESTS ?? 'both') === 'both' ? ['lake', 'lakehouse'] : [env.LIVE_BENCH_DESTS as BenchDest];
const log = (...a: unknown[]) => console.log('[live-bench]', ...a);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function token(): Promise<string> {
  const tok = await fetch('https://login.cribl.cloud/oauth/token', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ grant_type: 'client_credentials', client_id: env.CRIBL_CLIENT_ID, client_secret: env.CRIBL_CLIENT_SECRET, audience: 'https://api.cribl.cloud' }),
  }).then((r) => r.json());
  return tok.access_token as string;
}

/** The app's own benchmark store on the workspace (LIVE_BENCH_PUBLISH=1): only a finished benchmark is saved there. */
async function appBenchStore(): Promise<BenchStore> {
  const t = await token();
  const base = `https://${env.CRIBL_WORKSPACE ?? 'main'}-${env.CRIBL_ORG}.cribl.cloud/api/v1/a/${env.LIVE_APP_ID ?? 'chunker'}`;
  const f = (u: string, i?: RequestInit) => fetch(u, { ...i, headers: { ...(i?.headers as Record<string, string>), authorization: `Bearer ${t}` } });
  return new BenchStore(new KvStore(f as never, base));
}

async function connect() {
  const tok = await fetch('https://login.cribl.cloud/oauth/token', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ grant_type: 'client_credentials', client_id: env.CRIBL_CLIENT_ID, client_secret: env.CRIBL_CLIENT_SECRET, audience: 'https://api.cribl.cloud' }),
  }).then((r) => r.json());
  const host = `https://${env.CRIBL_WORKSPACE ?? 'main'}-${env.CRIBL_ORG}.cribl.cloud/api/v1`;
  const f = (u: string, i?: RequestInit) => fetch(u, { ...i, headers: { ...(i?.headers as Record<string, string>), authorization: `Bearer ${tok.access_token as string}` } });
  return new CriblApi(f as never, host);
}

/** -26h@h, ISO 8601 or epoch seconds. */
function parseLiveTime(v: string, nowSec: number): number {
  if (/^\d{9,11}$/.test(v)) return Number(v);
  if (/^\d{4}-\d\d-\d\d/.test(v)) return Math.floor(Date.parse(v) / 1000);
  const m = /^-(\d+)(m|h|d)(?:@(h|d))?$/.exec(v);
  if (!m) throw new Error(`Can't read the time "${v}".`);
  let t = nowSec - Number(m[1]) * { m: 60, h: 3600, d: 86_400 }[m[2] as 'm'];
  if (m[3]) { const snap = m[3] === 'h' ? 3600 : 86_400; t = Math.floor(t / snap) * snap; }
  return t;
}

async function window(api: CriblApi): Promise<{ earliest: number; latest: number }> {
  const now = Math.floor(Date.now() / 1000);
  if (env.LIVE_BENCH_EARLIEST || env.LIVE_BENCH_LATEST) return { earliest: parseLiveTime(env.LIVE_BENCH_EARLIEST ?? '-2h@h', now), latest: parseLiveTime(env.LIVE_BENCH_LATEST ?? '-1h@h', now) };
  const r = await api.runAndWait(`dataset=${JSON.stringify(DATASET)} | summarize last=max(_time)`, now - 2 * 86_400, now, 1, 300_000, 2000);
  const last = Number(r.rows[0]?.last);
  if (!(last > 0)) throw new Error(`No data in ${DATASET} in the last 2 days: set LIVE_BENCH_EARLIEST and LIVE_BENCH_LATEST.`);
  const latest = Math.floor(last / 3600) * 3600;
  return { earliest: latest - 3600, latest };
}

describe.skipIf(!writes)(`live: a benchmark of ${DATASET} into ${DESTS.join(' and ')}`, () => {
  it('copies whole and split, verifies the counts, times every test on every dataset, and cleans up', async () => {
    const api = await connect();
    const mem = new FakeCribl();
    const kv = new KvStore((u, i) => mem.fetch(u, i), '/api/v1');
    const store = new RunStore(kv);
    const bench = new BenchStore(kv);
    const { earliest, latest } = await window(api);
    log(`window ${new Date(earliest * 1000).toISOString()} to ${new Date(latest * 1000).toISOString()}`);

    const sample = await api.runAndWait(`dataset=${JSON.stringify(DATASET)} | limit 200`, earliest, latest, 200, 300_000, 2000);
    const array = findRecordArray(sample.rows);
    log('array', array?.field, array?.perEvent, array?.timeField);
    const fields = pickFields(profileFields(array ? sampleRecords(sample.rows, array.field) : sample.rows));
    log('fields', JSON.stringify(fields));
    const src = await api.runAndWait(checkQuery({ datasetId: DATASET, stored: array ? 'whole' : 'flat' }, array), earliest, latest, 5, 600_000, 2000);
    log('source count', JSON.stringify(readCheck('source', src.rows)));

    const engines = DESTS.includes('lakehouse') ? (await api.listEngines()).filter((e) => !e.deleting) : [];
    const engine = env.LIVE_BENCH_ENGINE ?? engines.find((e) => e.status === 'ready')?.id;
    if (DESTS.includes('lakehouse')) expect(engine, 'a ready Lakehouse engine').toBeTruthy();
    const spec: BenchmarkSpec = {
      name: `Live benchmark ${DATASET}`, source: { datasetId: DATASET, ...(array ? { array } : {}) }, earliest, latest, timeZone: 'utc',
      shapes: array ? ['whole', 'split'] : ['whole'], dests: DESTS, lake: { lakeId: 'default', format: 'json', searchVersion: 'v2' },
      ...(engine ? { lakehouse: { engineId: engine } } : {}), retentionDays: 7, tests: defaultTests(array, fields), fields, n: 100, repeats: 1, timeoutMinutes: 10,
    };
    const id = `live${Date.now().toString(36)}`;
    const b0: Benchmark = { v: 1, id, name: spec.name, createdAt: Date.now(), updatedAt: Date.now(), phase: 'copy', spec, copies: benchCopies(id, spec), checks: [], execs: [], env: {}, log: [] };
    await bench.save(b0);
    const deps = { api, store, bench, now: () => Date.now() };
    let b = b0;
    try {
      const end = Date.now() + 120 * 60_000;
      let last = '';
      while (Date.now() < end) {
        for (const c of b.copies) if ((await store.activeRunIds('backend')).includes(c.runId)) await driveRun(c.runId, { api, store, engine: 'backend', now: () => Date.now() });
        await driveBenchmarks(deps);
        b = (await bench.get(id))!;
        const line = b.log.at(-1)?.message ?? '';
        if (line !== last) { log(`  ${b.phase}: ${line.slice(0, 300)}`); last = line; }
        if (b.hold) log(`  hold: ${b.hold}`);
        if (b.phase === 'done' || b.phase === 'stopped' || b.hold) break;
        await sleep(10_000);
      }
      log('checks', JSON.stringify(b.checks));
      expect(b.hold, 'every copy holds what the source holds').toBeUndefined();
      expect(b.phase).toBe('done');
      for (const e of b.execs.filter((x) => x.status !== 'done')) log(`  ${e.test} on ${e.target}: ${e.status} ${e.error ?? ''}`);
      const m = reportModel(b);
      log(m.headline);
      for (const t of m.tests) log(`  ${t.test.title}: ${t.sentence}${t.agree && !t.agree.agree ? ' (answers differ)' : ''}`);
      expect(b.execs.filter((e) => e.status === 'done').length).toBeGreaterThan(b.execs.length / 2);
    } finally {
      if (env.LIVE_BENCH_KEEP !== '1') {
        for (const c of b.copies) {
          const gone = c.dest === 'lake' ? api.deleteDataset('default', c.datasetId) : api.deleteSearchDataset(c.datasetId);
          await gone.then(() => log(`deleted ${c.datasetId}`), (e: unknown) => log(`could not delete ${c.datasetId}: ${String(e)}`));
        }
      }
    }
  }, 150 * 60_000);
});

describe.skipIf(!searchesOnly)(`live: searches only, ${DATASET} beside ${OTHER}`, () => {
  it('searches every dataset as it is, Records as arrays and with mv-expand, one at a time, spin-up not timed', async () => {
    const api = await connect();
    const mem = new FakeCribl();
    const kv = new KvStore((u, i) => mem.fetch(u, i), '/api/v1');
    const store = new RunStore(kv);
    const bench = new BenchStore(kv);
    const { earliest, latest } = await window(api);
    log(`window ${new Date(earliest * 1000).toISOString()} to ${new Date(latest * 1000).toISOString()}`);
    const sample = await api.runAndWait(`dataset=${JSON.stringify(DATASET)} | limit 200`, earliest, latest, 200, 300_000, 2000);
    const array = findRecordArray(sample.rows);
    log('array', array?.field, array?.perEvent, array?.timeField);
    const fields = pickFields(profileFields(array ? sampleRecords(sample.rows, array.field) : sample.rows));
    log('fields', JSON.stringify(fields));
    const spec: BenchmarkSpec = {
      name: env.LIVE_BENCH_NAME ?? `Live searches ${DATASET} vs ${OTHER}`, source: { datasetId: DATASET, ...(array ? { array } : {}) }, earliest, latest, timeZone: 'utc',
      shapes: ['whole'], dests: [], others: OTHERS.map((datasetId, i) => ({ key: otherKey(i), datasetId })), ...(array ? { arrayModes: ['arrays', 'expand'] as const } : {}),
      lake: { lakeId: 'default', format: 'json', searchVersion: 'v2' }, retentionDays: 7,
      tests: defaultTests(array, fields), fields, n: 100, repeats: 1, timeoutMinutes: 10,
    } as BenchmarkSpec;
    const id = `live${Date.now().toString(36)}`;
    const b0: Benchmark = { v: 1, id, name: spec.name, createdAt: Date.now(), updatedAt: Date.now(), phase: 'copy', spec, copies: benchCopies(id, spec), checks: [], execs: [], env: {}, log: [] };
    expect(b0.copies).toEqual([]);
    await bench.save(b0);
    const deps = { api, store, bench, now: () => Date.now() };
    let b = b0;
    const end = Date.now() + 90 * 60_000;
    let last = '';
    while (Date.now() < end) {
      await driveBenchmarks(deps);
      b = (await bench.get(id))!;
      const line = b.log.at(-1)?.message ?? '';
      if (line !== last) { log(`  ${b.phase}: ${line.slice(0, 300)}`); last = line; }
      if (b.phase === 'done' || b.phase === 'stopped' || b.hold) break;
      await sleep(5_000);
    }
    log('checks', JSON.stringify(b.checks));
    for (const e of b.execs) log(`  ${e.test} on ${e.target}: ${e.status} ran ${e.runMs ?? '-'} ms, total ${e.totalMs ?? '-'} ms${e.spinupMs ? `, spin-up ${e.spinupMs} ms (restarts ${e.restarts})` : ''}${e.error ? ` ${e.error}` : ''}`);
    if (b.hold) log('hold', b.hold);
    expect(b.hold).toBeUndefined();
    expect(b.phase).toBe('done');
    const m = reportModel(b);
    log(m.headline);
    for (const c of m.caveats) log('caveat', c);
    const sc = m.scorecard;
    if (sc) {
      log('columns', sc.columns.map((c) => c.label).join(' | '));
      for (const r of sc.rows) log(`  ${r.title}: ${r.cells.map((c) => `${c.text}${c.best ? ' *' : ''}`).join(' | ')}`);
      log('verdict', sc.verdict);
    }
    expect(b.execs.filter((e) => e.status === 'done').length).toBeGreaterThan(b.execs.length / 2);
    if (env.LIVE_BENCH_PUBLISH === '1') {
      const app = await appBenchStore();
      const done: Benchmark = { ...b, createdBy: 'live test (searches only)' };
      await app.save(done);
      const back = await app.get(done.id);
      expect(back?.phase).toBe('done');
      expect(await app.activeIds()).not.toContain(done.id);
      log(`published ${done.id} to the app's Benchmarks: /benchmarks/${done.id}`);
    }
  }, 100 * 60_000);
});
