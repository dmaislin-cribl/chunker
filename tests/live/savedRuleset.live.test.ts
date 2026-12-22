// Live (1.3.118): Stream Replay from a saved CloudTrail Collector with the ruleset the app chooses by
// itself: a copy of Cribl's AWS Ruleset with every rule's Max event bytes at 134,217,728. Writes to Stream: runs only with LIVE=1 LIVE_SAVED_RS=1 (the user's go-ahead).
//
// It proves on a real workspace that:
//   - the app chooses chunker_aws_ruleset_large (a copy of AWS Ruleset) from the Collector's names;
//   - Start saves only that ruleset (134,217,728 bytes per record), commits only breakers.yml and deploys;
//   - each chunk's run carries the ruleset in its own body and sends whole records (to devnull);
//   - a sample with the run's body gives one valid JSON record per event, none cut;
//   - the saved Collector is exactly as it was.
// The ruleset is removed afterwards (commit and deploy breakers.yml) unless LIVE_KEEP=1.
//
// Settings (all optional):
//   LIVE_SAVED_ID       the saved Collector (chunker_cloudtrail_v2)
//   LIVE_GROUP          Worker Group (default)
//   LIVE_OUTPUT         Destination (devnull)
//   LIVE_SAVED_DATASET  Search dataset over the same bucket, to find an hour with data (CloudTrail_V2)
//   CRIBL_WORKSPACE, CRIBL_ORG, CRIBL_CLIENT_ID, CRIBL_CLIENT_SECRET as for the other live tests.
import { describe, expect, it } from 'vitest';
import { CriblApi } from '../../shared/api.ts';
import { appRulesetId, applyAuto, autoRuleset, guessData, RECORD_MAX_EVENT_BYTES, sampleVerdict, savedRulesets } from '../../shared/stream/breakers.ts';
import { runBody } from '../../shared/stream/collect.ts';
import { savedS3 } from '../../shared/stream/collectSetup.ts';
import { driveRun } from '../../shared/app/driver.ts';
import { createRun } from '../../shared/run/runs.ts';
import { KvStore, RunStore } from '../../shared/store.ts';
import { cleanupGroup } from '../../shared/stream/streamObjects.ts';
import type { Run } from '../../shared/types.ts';
import { FakeCribl } from '../fakeCribl.ts';
import { config } from '../helpers.ts';

const env: Record<string, string | undefined> = (globalThis as { process?: { env: Record<string, string> } }).process?.env ?? {};
const writes = env.LIVE === '1' && env.LIVE_SAVED_RS === '1';
const ID = env.LIVE_SAVED_ID ?? 'chunker_cloudtrail_v2';
const GROUP = env.LIVE_GROUP ?? 'default';
const OUTPUT = env.LIVE_OUTPUT ?? 'devnull';
const DATASET = env.LIVE_SAVED_DATASET ?? 'CloudTrail_V2';
const log = (...a: unknown[]) => console.log('[live-saved-rs]', ...a);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function connect() {
  const tok = await fetch('https://login.cribl.cloud/oauth/token', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ grant_type: 'client_credentials', client_id: env.CRIBL_CLIENT_ID, client_secret: env.CRIBL_CLIENT_SECRET, audience: 'https://api.cribl.cloud' }),
  }).then((r) => r.json());
  const host = `https://${env.CRIBL_WORKSPACE ?? 'main'}-${env.CRIBL_ORG}.cribl.cloud/api/v1`;
  const f = (u: string, i?: RequestInit) => fetch(u, { ...i, headers: { ...(i?.headers as Record<string, string>), authorization: `Bearer ${tok.access_token as string}` } });
  return new CriblApi(f as never, host);
}

describe.skipIf(!writes)(`live: Stream Replay from saved Collector ${ID} with the app's own ruleset (WRITES breakers.yml on ${GROUP})`, () => {
  it('chooses the ruleset, saves and deploys only it, sends whole records, and leaves the saved Collector as it was', async () => {
    const api = await connect();
    const job = await api.savedCollector(GROUP, ID);
    expect(job, `saved Collector ${ID} in ${GROUP}`).toBeDefined();
    // `history` lists the Collector's recent job runs (this test adds some); everything else must not change.
    const settings = (j: Record<string, unknown> | undefined) => JSON.stringify({ ...j, history: undefined });
    const before = settings(job);
    const conf = savedS3(job) ?? {};
    const rulesets = await api.streamBreakers(GROUP);
    const choice = autoRuleset({ name: ID, bucket: conf.bucket, path: conf.path, selected: savedRulesets(job), rulesets });
    const spec = choice && 'make' in choice ? choice.make : undefined;
    log('guess', JSON.stringify(guessData({ name: ID, bucket: conf.bucket, path: conf.path })));
    log('chosen', spec ? `${appRulesetId(spec)}: ${spec.auto}` : JSON.stringify(choice));
    // Cribl's AWS Ruleset is in every group: the app copies it with the limit raised.
    expect(spec?.copyOf?.from).toBe('AWS Ruleset');
    const rsId = appRulesetId(spec!);

    // An hour with data: the newest full hour of the Search dataset over the same bucket.
    const now = Math.floor(Date.now() / 1000);
    const last = Number((await api.runAndWait(`dataset=${JSON.stringify(DATASET)} | summarize last=max(_time)`, now - 2 * 86_400, now, 1, 300_000, 2000)).rows[0]?.last);
    expect(last > 0, `data in ${DATASET} in the last 2 days`).toBe(true);
    const latest = Math.floor(last / 3600) * 3600;
    const earliest = latest - 3600;
    log(`window ${new Date(earliest * 1000).toISOString()} to ${new Date(latest * 1000).toISOString()}`);

    const mem = new FakeCribl();
    const store = new RunStore(new KvStore((u, i) => mem.fetch(u, i), '/api/v1'));
    const collect = { group: GROUP, source: applyAuto({ kind: 'saved' as const, id: ID }, choice!), output: OUTPUT };
    const run0 = createRun(config({ name: 'live saved ruleset', delivery: 'collect', query: '', collect, earliest, latest, chunkSeconds: 1800, chunkLabel: '30 minutes', concurrency: 1, retries: 2 }), 'browser', `livers${Date.now().toString(36)}`, Date.now());
    await store.saveRun(run0);
    let r: Run | undefined;
    let removed = false;
    try {
      const end = Date.now() + 30 * 60_000;
      let seen = 0;
      while (Date.now() < end) {
        r = await driveRun(run0.id, { api, store, engine: 'browser', now: () => Date.now() });
        for (const l of r?.log.slice(seen) ?? []) log(`  ${l.level}: ${l.message.slice(0, 400)}`);
        seen = r?.log.length ?? seen;
        if (!r || ['completed', 'failed', 'stopped'].includes(r.status)) break;
        await sleep(10_000);
      }
      log('status', r?.status, 'chunks', JSON.stringify(r?.chunks.map((c) => ({ status: c.status, events: c.eventCount, sent: c.sentCount }))));
      expect(r?.status).toBe('completed');
      expect(r!.chunks.reduce((n, c) => n + (c.sentCount ?? 0), 0)).toBeGreaterThan(0);
      expect(r!.log.some((l) => /Committed only breakers\.yml/.test(l.message) && !/jobs\.yml/.test(l.message)), 'committed only breakers.yml').toBe(true);

      const saved = (await api.streamBreakers(GROUP))?.find((x) => x.id === rsId);
      log('ruleset in Stream', JSON.stringify(saved));
      expect(saved?.rules.find((x) => x.type === 'json_array')).toMatchObject({ jsonArrayField: 'Records', maxEventBytes: RECORD_MAX_EVENT_BYTES });
      expect(saved!.rules.every((x) => x.maxEventBytes === RECORD_MAX_EVENT_BYTES), 'every rule of the copy at Stream\'s highest').toBe(true);
      expect((await api.streamBreakers(GROUP))?.find((x) => x.id === 'AWS Ruleset')?.rules.find((x) => x.type === 'json_array')?.maxEventBytes, 'Cribl\'s own ruleset untouched').toBe(51_200);

      // The run's own body: what each chunk ran, sampled in Preview (sends nothing).
      const body = runBody(job!, { source: collect.source, output: OUTPUT }, earliest, earliest + 600, 'preview');
      expect((body.input as { breakerRulesets?: string[] }).breakerRulesets).toEqual([rsId]);
      const s = await api.sampleCollect(GROUP, job!.input ? { ...job!, input: { ...(job!.input as object), breakerRulesets: [rsId] } } : job!, earliest, earliest + 600, { saved: true });
      const v = sampleVerdict(s.events, { selected: [rsId], group: GROUP, maxEvents: 200, limit: RECORD_MAX_EVENT_BYTES });
      log('sample', v.headline, '|', v.lines.join(' | '));
      expect(s.events.length).toBeGreaterThan(0);
      expect(v.array).toBeUndefined();
      expect(v.broken).toBe(0);
      const whole = s.events.filter((e) => { try { return typeof JSON.parse(String(e._raw)).eventTime === 'string'; } catch { return false; } }).length;
      log(`whole records with eventTime: ${whole} of ${s.events.length}; longest ${v.longest} bytes`);
      expect(whole).toBe(s.events.length);

      const after = await api.savedCollector(GROUP, ID);
      const changed = Object.keys({ ...job, ...after }).filter((k) => k !== 'history' && JSON.stringify(job![k]) !== JSON.stringify(after?.[k]));
      log('saved Collector fields changed (history aside):', JSON.stringify(changed));
      expect(settings(after), 'the saved Collector is unchanged').toBe(before);
    } finally {
      if (env.LIVE_KEEP !== '1') {
        const c = await cleanupGroup(api, GROUP, [{ kind: 'ruleset', id: rsId }], new Map(), { by: 'live test', now: () => Date.now() }).catch((e: unknown) => ({ error: String(e) }) as never);
        removed = !!(c as { removed?: unknown[] }).removed?.length;
        log('cleanup', JSON.stringify(c));
      }
    }
    if (env.LIVE_KEEP !== '1') expect(removed, `${rsId} removed afterwards`).toBe(true);
  }, 45 * 60_000);
});
