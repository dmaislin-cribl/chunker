// Live (1.3.113): Create Collector, then Stream cleanup, on a real Worker Group, proving each commit takes
// only the app's own files and each deploy goes live while everyone else's uncommitted changes stay
// exactly as they were. Writes to Stream: runs only with LIVE=1 LIVE_STREAM=1 (the user's go-ahead).
// Creates chunker_livecc<ts> (from the Search S3 provider LIVE_PROVIDER, bucket from LIVE_PROVIDER_DATASET)
// with the app's CloudTrail ruleset, commits and deploys, list-checks it, then removes both, commits and
// deploys again. Leaves the group as it found it, apart from two commits and the app's history entries.
import { describe, expect, it } from 'vitest';
import { CriblApi } from '../../shared/api.ts';
import { appRulesetId } from '../../shared/stream/breakers.ts';
import { workersSettled } from '../../shared/stream/collect.ts';
import { createCollector, sourceFromProvider } from '../../shared/stream/collectorCreate.ts';
import { KvStore } from '../../shared/store.ts';
import { UNDO_PREFIX, cleanupGroup, recordKey, type ObjRecord } from '../../shared/stream/streamObjects.ts';
import { statusPaths, undeployedChanges } from '../../shared/stream/streamRouting.ts';

const env: Record<string, string | undefined> = (globalThis as { process?: { env: Record<string, string> } }).process?.env ?? {};
const writes = env.LIVE === '1' && env.LIVE_STREAM === '1';
const GROUP = env.LIVE_GROUP ?? 'default';
const PROVIDER = env.LIVE_PROVIDER ?? 'CloudTrail';
const DATASET = env.LIVE_PROVIDER_DATASET ?? 'CloudTrail_V2';
const NAME = `livecc${Date.now().toString(36)}`;
const CT = { arrayField: 'Records', timeField: 'eventTime' };
const log = (...a: unknown[]) => console.log('[live]', ...a);

async function connect() {
  const tok = await fetch('https://login.cribl.cloud/oauth/token', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ grant_type: 'client_credentials', client_id: env.CRIBL_CLIENT_ID, client_secret: env.CRIBL_CLIENT_SECRET, audience: 'https://api.cribl.cloud' }),
  }).then((r) => r.json());
  const host = `https://${env.CRIBL_WORKSPACE ?? 'main'}-${env.CRIBL_ORG}.cribl.cloud/api/v1`;
  const f = (u: string, i?: RequestInit) => fetch(u, { ...i, headers: { ...(i?.headers as Record<string, string>), authorization: `Bearer ${tok.access_token as string}` } });
  return { api: new CriblApi(f as never, host), kv: new KvStore(f as never, `${host}/a/${env.LIVE_APP_ID ?? 'chunker'}`) };
}

const others = async (api: CriblApi) => statusPaths((await api.versionStatus(GROUP))!).filter((p) => p.startsWith(`groups/${GROUP}/`)).sort();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Waits until the group runs `commit` and every Worker is healthy on it. */
async function live(api: CriblApi, commit: string) {
  const t0 = Date.now();
  for (;;) {
    const v = await api.groupConfigVersion(GROUP).catch(() => undefined);
    const w = await api.groupWorkers(GROUP).catch(() => []);
    const s = workersSettled(w, commit);
    if (v && commit.startsWith(v.slice(0, 7)) && s.ok) return { version: v, seconds: Math.round((Date.now() - t0) / 1000), workers: w.map((x) => `${x.id.slice(0, 8)} ${x.status} ${x.version}`) };
    if (Date.now() - t0 > 240_000) throw new Error(`Not live after 4 minutes: version ${v}, ${s.why}`);
    await sleep(5_000);
  }
}

/** The Stream map's Remove for the test's Collector (and ruleset): commits only those files, deploys, leaves the rest. */
async function cleanupAndProve(api: CriblApi, kv: KvStore, ID: string, withRuleset: boolean, before: string[], name = NAME) {
  const ctx = { kv, by: 'Live test (Chunker)', now: () => Date.now() };
  const RS = appRulesetId(CT);
  const mine = [`groups/${GROUP}/local/cribl/jobs.yml`, ...(withRuleset ? [`groups/${GROUP}/local/cribl/breakers.yml`] : [])].sort();
  const targets = [{ kind: 'collector' as const, id: ID }, ...(withRuleset ? [{ kind: 'ruleset' as const, id: RS }] : [])];
  const clean = await cleanupGroup(api, GROUP, targets, new Map(), ctx);
  log('cleanup', JSON.stringify(clean));
  expect(clean.error).toBeUndefined();
  expect(clean.hold).toBeUndefined();
  expect(clean.removed.map((r) => r.id).sort()).toEqual(targets.map((t) => t.id).sort());
  expect([...(clean.files ?? [])].sort()).toEqual(mine);
  const cleanCommit = (await api.commitFilesOf(GROUP, clean.commit!)).sort();
  log(`commit ${clean.commit} holds`, cleanCommit);
  expect(cleanCommit).toEqual(mine);
  expect(clean.deployed).toBe(true);
  const end2 = await others(api);
  log(`after cleanup: ${end2.length} files uncommitted (same as before: ${JSON.stringify(end2) === JSON.stringify(before)})`);
  expect(end2).toEqual(before);
  const up2 = await live(api, clean.commit!);
  log(`live on ${up2.version} in ${up2.seconds} s:`, up2.workers);
  expect(await api.savedCollector(GROUP, ID)).toBeUndefined();
  expect(await api.streamBreaker(GROUP, RS)).toBeUndefined();
  expect(await kv.get(recordKey(GROUP, 'collector', ID))).toBeUndefined();
  // The undo copies (Put back) of these test objects aren't needed.
  for (const k of await kv.keys(UNDO_PREFIX)) if (k.includes(name) || (withRuleset && k.endsWith(`/ruleset/${RS}`))) await kv.delete(k);
}

describe.skipIf(!writes)(`live: Create Collector and cleanup commit only the app's files (${GROUP})`, () => {
  it('create: commits only local jobs.yml and breakers.yml, deploys, leaves the rest uncommitted; cleanup the same', async () => {
    const { api, kv } = await connect();
    const ctx = { kv, by: 'Live test (Chunker)', now: () => Date.now() };
    const before = await others(api);
    const deployed0 = await api.groupConfigVersion(GROUP);
    const undeployed0 = undeployedChanges(GROUP, deployed0 ? await api.filesChangedSince(GROUP, deployed0) : undefined, (await api.versionStatus(GROUP))!);
    log(`${GROUP}: ${before.length} files uncommitted by others; deployed ${deployed0}; undeployed commits: ${undeployed0.length}`);
    for (const p of before) log('   uncommitted (not ours):', p);

    // The source: the Search provider's role and its dataset's bucket and path.
    const p = (await api.searchS3Providers()).find((x) => x.id === PROVIDER);
    expect(p, `Search S3 provider ${PROVIDER}`).toBeTruthy();
    const raw = (await api.searchS3Datasets()).find((d) => d.id === DATASET)!;
    const loc = (await api.searchS3Source(raw)).locations[0]!;
    const source = { ...sourceFromProvider(p!, loc.bucket, loc.path, loc.region), newRuleset: CT };
    log('source', JSON.stringify({ ...source, externalId: source.externalId ? '<hidden>' : undefined }));

    // ---- Create ------------------------------------------------------------------------------------
    const res = await createCollector(api, { group: GROUP, name: NAME, source, from: `Cribl Search provider ${PROVIDER} (dataset ${DATASET})` }, ctx);
    log('create', JSON.stringify(res));
    expect(res.error).toBeUndefined();
    expect(res.hold).toBeUndefined();
    const ID = `chunker_${NAME}`;
    const RS = appRulesetId(CT);
    const mine = [`groups/${GROUP}/local/cribl/jobs.yml`, ...(res.ruleset ? [`groups/${GROUP}/local/cribl/breakers.yml`] : [])].sort();
    expect([...(res.files ?? [])].sort()).toEqual(mine);
    expect(res.deployed).toBe(true);
    const inCommit = (await api.commitFilesOf(GROUP, res.commit!)).sort();
    log(`commit ${res.commit} holds`, inCommit);
    expect(inCommit).toEqual(mine);
    const after = await others(api);
    log(`after create: ${after.length} files uncommitted (same as before: ${JSON.stringify(after) === JSON.stringify(before)})`);
    expect(after).toEqual(before);
    const up = await live(api, res.commit!);
    log(`live on ${up.version} in ${up.seconds} s:`, up.workers);
    expect((await api.savedCollector(GROUP, ID))?.id).toBe(ID);
    expect(await api.streamBreaker(GROUP, RS)).toBeTruthy();
    expect(await kv.get<ObjRecord>(recordKey(GROUP, 'collector', ID))).toMatchObject({ keep: true });

    // It works: a list-only run of the saved Collector over one day a month ago.
    const end = Math.floor(Date.now() / 1000 / 86_400) * 86_400 - 30 * 86_400;
    // Workers restart their processes after a deploy; a check run during that fails with "down processes".
    let check: Awaited<ReturnType<CriblApi['checkCollectorAccess']>> | undefined;
    try {
      for (let i = 0; i < 4; i++) {
        check = await api.checkCollectorAccess(GROUP, (await api.savedCollector(GROUP, ID))!, end - 86_400, end, { saved: true, waitMs: 120_000 });
        log(`check access (try ${i + 1})`, JSON.stringify(check));
        if (check.state !== 'failed' || !/down processes|connection with worker/i.test(String(check.message))) break;
        await sleep(20_000);
      }
    } catch (e) {
      await cleanupAndProve(api, kv, ID, !!res.ruleset, before);
      throw e;
    }
    const checkState = check?.state;

    await cleanupAndProve(api, kv, ID, !!res.ruleset, before);
    expect(checkState).not.toBe('failed');
  }, 900_000);

  it.skipIf(!env.LIVE_CC_CLEAN)('cleanup only: removes a Collector a stopped run left (LIVE_CC_CLEAN=<name>)', async () => {
    const { api, kv } = await connect();
    const before = await others(api);
    log(`${GROUP}: ${before.length} files uncommitted by others before the cleanup`);
    await cleanupAndProve(api, kv, `chunker_${env.LIVE_CC_CLEAN}`, true, before, env.LIVE_CC_CLEAN);
  }, 600_000);
});
