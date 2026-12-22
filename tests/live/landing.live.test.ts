// Live (1.3.116): Stream Replay into a new Lakehouse dataset and a new Cribl Lake dataset, with Try a short
// window first, on a real Worker Group. Writes to Stream and Search: runs only with
// LIVE=1 LIVE_STREAM=1 LIVE_LAND=1 (the user's go-ahead).
//
// It proves what landing relies on and FakeCribl can't: that Lakehouse files events by the `dataset` /
// `datatype` fields a Collector run adds (not its shared Dataset rules), that a new dataset's expected
// time range keeps old events' own time, that a Lake dataset made with searchConfig.datatypes keeps them,
// and that each commit takes only the app's files. Then it removes everything it made.
//
// Settings (all optional):
//   LIVE_LAND_DATASET   Cribl Search S3 dataset to replay (CloudTrail_V2), read through LIVE_PROVIDER (CloudTrail)
//   LIVE_LAND_EARLIEST  start of the replay: a Search time (-26h@h, -3d), ISO 8601 or epoch seconds
//   LIVE_LAND_LATEST    its end (same forms). Unset: the newest hour that holds data, found by one search
//   LIVE_LAND_TRIAL_MINUTES  the tried window (15)
//   LIVE_LAND_KIND      lakehouse | lake | both (both)
//   LIVE_LAND_ENGINE    Lakehouse engine for the new dataset (the first ready one)
//   LIVE_LAND_KEEP=1    keep the datasets and Stream objects afterwards
//   LIVE_GROUP (default), CRIBL_WORKSPACE, CRIBL_ORG, CRIBL_CLIENT_ID, CRIBL_CLIENT_SECRET as for the other live tests.
import { describe, expect, it } from 'vitest';
import { CriblApi } from '../../shared/api.ts';
import { appRulesetId } from '../../shared/stream/breakers.ts';
import { collectorId } from '../../shared/stream/collect.ts';
import { sourceFromProvider } from '../../shared/stream/collectorCreate.ts';
import { driveRun } from '../../shared/app/driver.ts';
import { lakeOutputId } from '../../shared/ids.ts';
import { detectDatatype } from '../../shared/stream/landing.ts';
import { createRun } from '../../shared/run/runs.ts';
import { KvStore, RunStore } from '../../shared/store.ts';
import { cleanupGroup, type ObjKind } from '../../shared/stream/streamObjects.ts';
import { statusPaths } from '../../shared/stream/streamRouting.ts';
import type { CollectConfig, CollectSource, LandTarget, Run } from '../../shared/types.ts';
import { FakeCribl } from '../fakeCribl.ts';
import { config } from '../helpers.ts';

const env: Record<string, string | undefined> = (globalThis as { process?: { env: Record<string, string> } }).process?.env ?? {};
const writes = env.LIVE === '1' && env.LIVE_STREAM === '1' && env.LIVE_LAND === '1';
const GROUP = env.LIVE_GROUP ?? 'default';
const PROVIDER = env.LIVE_PROVIDER ?? 'CloudTrail';
const DATASET = env.LIVE_LAND_DATASET ?? 'CloudTrail_V2';
const KINDS = (env.LIVE_LAND_KIND ?? 'both') === 'both' ? (['lakehouse', 'lake'] as const) : ([env.LIVE_LAND_KIND] as Array<'lakehouse' | 'lake'>);
const TRIAL_S = Math.round(Number(env.LIVE_LAND_TRIAL_MINUTES ?? 15) * 60);
const TAG = Date.now().toString(36);
const CT = { arrayField: 'Records', timeField: 'eventTime' };
const log = (...a: unknown[]) => console.log('[live-land]', ...a);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A time the way the settings take it: Search relative (-26h@h), ISO 8601 or epoch seconds. */
export function parseLiveTime(v: string, nowSec: number): number {
  if (/^\d{9,11}$/.test(v)) return Number(v);
  if (/^\d{4}-\d\d-\d\d/.test(v)) return Math.floor(Date.parse(v) / 1000);
  if (v === 'now') return nowSec;
  const m = /^([+-])(\d+)(s|m|h|d|w)(?:@(m|h|d))?$/.exec(v);
  if (!m) throw new Error(`Can't read the time "${v}": use -26h@h, ISO 8601 or epoch seconds.`);
  const unit = { s: 1, m: 60, h: 3600, d: 86_400, w: 604_800 }[m[3] as 's'];
  let t = nowSec + (m[1] === '-' ? -1 : 1) * Number(m[2]) * unit;
  if (m[4]) { const snap = { m: 60, h: 3600, d: 86_400 }[m[4] as 'm']; t = Math.floor(t / snap) * snap; }
  return t;
}

async function connect() {
  const tok = await fetch('https://login.cribl.cloud/oauth/token', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ grant_type: 'client_credentials', client_id: env.CRIBL_CLIENT_ID, client_secret: env.CRIBL_CLIENT_SECRET, audience: 'https://api.cribl.cloud' }),
  }).then((r) => r.json());
  const host = `https://${env.CRIBL_WORKSPACE ?? 'main'}-${env.CRIBL_ORG}.cribl.cloud/api/v1`;
  const f = (u: string, i?: RequestInit) => fetch(u, { ...i, headers: { ...(i?.headers as Record<string, string>), authorization: `Bearer ${tok.access_token as string}` } });
  return { api: new CriblApi(f as never, host), f, host };
}

async function search(api: CriblApi, query: string, earliest: number, latest: number): Promise<Array<Record<string, unknown>>> {
  const id = await api.createJob(query, earliest, latest);
  for (let i = 0; i < 120; i++) {
    const s = await api.jobStatus(id);
    if (s === 'completed') return (await api.results(id, 100)).rows;
    if (['failed', 'canceled'].includes(s)) throw new Error(`search ${s}: ${await api.jobFailureReason(id)} (${query})`);
    await sleep(3000);
  }
  throw new Error(`search still running after 6 minutes: ${query}`);
}

/** The run's range: the settings, or the newest hour that holds data. */
async function range(api: CriblApi): Promise<{ earliest: number; latest: number; how: string }> {
  const now = Math.floor(Date.now() / 1000);
  if (env.LIVE_LAND_EARLIEST || env.LIVE_LAND_LATEST) {
    const earliest = parseLiveTime(env.LIVE_LAND_EARLIEST ?? '-2h@h', now);
    const latest = parseLiveTime(env.LIVE_LAND_LATEST ?? 'now', now);
    return { earliest, latest, how: 'from LIVE_LAND_EARLIEST / LIVE_LAND_LATEST' };
  }
  for (const days of [2, 30, 400]) {
    const rows = await search(api, `dataset=${JSON.stringify(DATASET)} | summarize last=max(_time)`, now - days * 86_400, now).catch((e: unknown) => { log(`newest event over ${days} days: ${String(e)}`); return []; });
    const last = Number(rows[0]?.last);
    if (Number.isFinite(last) && last > 0) {
      const latest = Math.min(now, Math.floor(last / 3600) * 3600 + 3600);
      return { earliest: latest - 3600, latest, how: `the newest hour with data (last event ${new Date(last * 1000).toISOString()})` };
    }
  }
  throw new Error(`No data in ${DATASET} in the last 400 days: set LIVE_LAND_EARLIEST and LIVE_LAND_LATEST.`);
}

const others = async (api: CriblApi) => statusPaths((await api.versionStatus(GROUP))!).filter((p) => p.startsWith(`groups/${GROUP}/`)).sort();

async function drive(id: string, store: RunStore, api: CriblApi, until: (r: Run) => boolean, minutes: number): Promise<Run> {
  const end = Date.now() + minutes * 60_000;
  let r: Run | undefined;
  let last = '';
  while (Date.now() < end) {
    r = (await driveRun(id, { api, store, engine: 'browser', now: () => Date.now() })) ?? r;
    const line = r?.log.at(-1)?.message ?? '';
    if (line !== last) { log(`  ${r?.status}: ${line.slice(0, 300)}`); last = line; }
    if (r && until(r)) return r;
    await sleep(5000);
  }
  throw new Error(`Not reached in ${minutes} minutes: status ${r?.status}, trial ${JSON.stringify(r?.trial)}`);
}

describe.skipIf(!writes)(`live: Stream Replay lands in new Lakehouse and Lake datasets (${GROUP})`, () => {
  it('tries a window first, lands with their own time and datatype, commits only the app\'s files, cleans up', async () => {
    const { api, f, host } = await connect();
    // The app's own KV store stays untouched: runs and Stream object records live in memory.
    const mem = new FakeCribl();
    const store = new RunStore(new KvStore((u, i) => mem.fetch(u, i), '/api/v1'));
    const r = await range(api);
    log(`range ${new Date(r.earliest * 1000).toISOString()} → ${new Date(r.latest * 1000).toISOString()} (${r.how}); tried window ${TRIAL_S / 60} minutes`);

    const p = (await api.searchS3Providers()).find((x) => x.id === PROVIDER);
    expect(p, `Search S3 provider ${PROVIDER}`).toBeTruthy();
    const raw = (await api.searchS3Datasets()).find((d) => d.id === DATASET)!;
    const loc = (await api.searchS3Source(raw)).locations[0]!;
    const source: CollectSource = { ...sourceFromProvider(p!, loc.bucket, loc.path, loc.region), newRuleset: CT };
    const JOB = collectorId(source);
    const RS = appRulesetId(CT);
    const hadJob = !!(await api.savedCollector(GROUP, JOB));
    const hadRs = !!(await api.streamBreaker(GROUP, RS));
    const before = await others(api);
    log(`${GROUP}: ${before.length} files uncommitted by others; Collector ${JOB} ${hadJob ? 'exists' : 'new'}; ruleset ${RS} ${hadRs ? 'exists' : 'new'}`);

    const types = (await api.searchDatatypes()).map((d) => ({ id: String(d.id) }));
    const outputs = await api.streamOutputs(GROUP).catch(() => []);
    const lhOut = outputs.find((o) => o.type === 'cribl_search_engine')?.id as string | undefined;
    const engines = await api.listEngines();
    const engine = env.LIVE_LAND_ENGINE ?? engines.find((e) => e.status === 'ready')?.id;
    const made: Array<{ kind: 'lakehouse' | 'lake'; ds: string }> = [];
    const removeStream: Array<{ kind: ObjKind; id: string }> = [];
    const results: string[] = [];
    const mainBefore = Number((await search(api, 'dataset="main" | where isnotempty(_dataset_reason) | summarize n=count()', r.earliest, Math.floor(Date.now() / 1000) + 3600).catch(() => [{ n: 0 }]))[0]?.n ?? 0);

    try {
      for (const kind of KINDS) {
        const ds = `chunker_liveland_${kind === 'lake' ? 'lk' : 'lh'}_${TAG}`;
        const datatype = detectDatatype({ kind: 'cloudtrail', splits: true, format: kind === 'lake' ? 'json' : undefined }, types).datatype;
        const land: LandTarget = kind === 'lake'
          ? { kind: 'lake', dataset: ds, create: { retentionDays: 1, format: 'json' }, ...(datatype ? { datatype } : {}) }
          : { kind: 'lakehouse', dataset: ds, engine, create: { retentionDays: 1 }, ...(datatype ? { datatype } : {}) };
        if (kind === 'lakehouse') {
          expect(lhOut, `${GROUP} has a Cribl Search (Lakehouse) Destination`).toBeTruthy();
          expect(engine, 'a ready Lakehouse engine').toBeTruthy();
        }
        const collect: CollectConfig = { group: GROUP, source, output: kind === 'lake' ? lakeOutputId(ds) : lhOut, land, trial: { seconds: TRIAL_S } };
        const id = `liveland${kind}${TAG}`;
        const run = createRun(config({ name: `Live landing ${kind}`, delivery: 'collect', query: '', collect, concurrency: 2, earliest: r.earliest, latest: r.latest, chunkSeconds: 3600, chunkLabel: '1 hour', order: 'oldest' }), 'browser', id, Date.now());
        log(`${kind}: run ${id} into ${ds} (datatype ${datatype ?? 'auto'}), ${run.chunks.length} chunks, trial ${JSON.stringify(run.trial)}`);
        await store.saveRun(run);
        made.push({ kind, ds });

        // 1. The tried window, then the pause.
        const paused = await drive(id, store, api, (x) => x.status === 'paused' || x.status === 'failed', kind === 'lake' ? 30 : 15);
        log(`${kind}: paused with ${JSON.stringify(paused.trial)}`);
        expect(paused.status).toBe('paused');
        expect(paused.trial?.verdict).toBe('landed');
        if (paused.collect?.commit) log(`${kind}: commit ${paused.collect.commit} holds`, (await api.commitFilesOf(GROUP, paused.collect.commit)).sort());
        if (paused.collect?.saved && !hadJob) removeStream.push({ kind: 'collector', id: JOB });
        if (paused.collect?.rulesetSaved && !hadRs) removeStream.push({ kind: 'ruleset', id: RS });
        if (paused.collect?.createdOutputs?.length) for (const o of paused.collect.createdOutputs) removeStream.push({ kind: 'lake', id: o });
        if (paused.collect?.commit) {
          const files = (await api.commitFilesOf(GROUP, paused.collect.commit)).sort();
          expect(files.every((x) => /local\/cribl\/(jobs|breakers|outputs)\.yml$/.test(x))).toBe(true);
        }

        // 2. Continue to the end.
        await store.queueCommand({ id: `c${kind}`, runId: id, type: 'resume', at: Date.now(), by: 'live test' });
        const done = await drive(id, store, api, (x) => ['completed', 'completed_with_errors', 'failed'].includes(x.status), 20);
        const sent = done.chunks.filter((c) => c.status === 'completed').reduce((a, c) => a + (c.sentCount ?? c.eventCount ?? 0), 0);
        log(`${kind}: ${done.status}, Collector sent ${sent}`);
        expect(done.status).toBe('completed');

        // 3. Where they landed, with which time and datatype (Lake: after Stream closes its files).
        if (kind === 'lake') await sleep(6 * 60_000);
        const nowSec = Math.floor(Date.now() / 1000);
        let found = 0;
        let row: Record<string, unknown> = {};
        for (let i = 0; i < 12; i++) {
          row = (await search(api, `dataset=${JSON.stringify(ds)} | summarize n=count(), own=countif(_time >= ${r.earliest} and _time < ${r.latest})${kind === 'lakehouse' ? ', retimed=countif(isnotempty(_original_time))' : ''}`, r.earliest, nowSec + 3600))[0] ?? {};
          if (Number(row.n) === found && found > 0) break;
          found = Number(row.n) || 0;
          await sleep(30_000);
        }
        log(`${kind}: in ${ds}`, JSON.stringify(row));
        const types2 = kind === 'lakehouse' ? await search(api, `dataset=${JSON.stringify(ds)} | summarize n=count() by datatype`, r.earliest, nowSec + 3600) : [];
        if (types2.length) log(`${kind}: by datatype`, JSON.stringify(types2));
        results.push(`${kind}: sent ${sent}, in ${ds} ${row.n}, with their own time ${row.own}${kind === 'lakehouse' ? `, re-timed ${row.retimed}, datatypes ${JSON.stringify(types2)}` : ''}`);
        expect(Number(row.own)).toBeGreaterThan(0);
        expect(Math.abs(Number(row.own) - sent) / Math.max(1, sent)).toBeLessThan(0.05);
        if (kind === 'lakehouse') {
          expect(Number(row.retimed)).toBe(0);
          if (datatype) expect(types2.map((t) => t.datatype)).toEqual([datatype]);
          const conf = await api.searchDatasetConfig(ds);
          log(`${kind}: dataset expects`, JSON.stringify(conf?.expectedRelativeTimeRange));
        } else {
          const lk = (await f(`${host}/products/lake/lakes/default/datasets/${ds}`).then((x) => x.json()).catch(() => undefined)) as Record<string, unknown> | undefined;
          const items = lk?.items as Array<Record<string, unknown>> | undefined;
          const item = items ? items[0] : lk;
          log(`${kind}: Lake dataset searchConfig`, JSON.stringify(item?.searchConfig));
          if (datatype) expect((item?.searchConfig as { datatypes?: string[] } | undefined)?.datatypes).toContain(datatype);
        }
      }
      const mainAfter = Number((await search(api, 'dataset="main" | where isnotempty(_dataset_reason) | summarize n=count()', r.earliest, Math.floor(Date.now() / 1000) + 3600).catch(() => [{ n: 0 }]))[0]?.n ?? 0);
      log(`main with _dataset_reason: ${mainBefore} before, ${mainAfter} after`);
      expect(mainAfter - mainBefore).toBe(0);
      for (const line of results) log('RESULT', line);
    } finally {
      if (env.LIVE_LAND_KEEP !== '1') {
        for (const m of made) {
          if (m.kind === 'lakehouse') await api.deleteSearchDataset(m.ds).then(() => log(`deleted Lakehouse dataset ${m.ds}`), (e: unknown) => log(`could not delete ${m.ds}: ${String(e)}`));
        }
        if (removeStream.length) {
          const clean = await cleanupGroup(api, GROUP, removeStream, new Map(), { kv: new KvStore((u, i) => mem.fetch(u, i), '/api/v1'), by: 'Live test (Chunker)', now: () => Date.now() });
          log('stream cleanup', JSON.stringify({ removed: clean.removed?.map((x) => x.id), files: clean.files, commit: clean.commit, deployed: clean.deployed, hold: clean.hold, error: clean.error }));
        }
        // A Lake dataset can be deleted only once no Destination writes to it.
        for (const m of made) {
          if (m.kind === 'lake') await api.deleteDataset('default', m.ds).then(() => log(`deleted Lake dataset ${m.ds}`), (e: unknown) => log(`could not delete ${m.ds}: ${String(e)}`));
        }
        const after = await others(api);
        log(`after: ${after.length} files uncommitted by others (same as before: ${JSON.stringify(after) === JSON.stringify(before)})`);
        expect(after).toEqual(before);
      }
    }
  }, 5_400_000);
});
