// 1.3.150 live smoke list: read-only checks against a real Cribl.Cloud workspace of things AGENTS.md
// recorded as "confirmed in Cribl source, not on a live org". Skipped unless LIVE=1. Nothing is written:
// searches are `print` or a `| limit 5` read, the KV check is the bulk read (POST kvstore/scan), and the
// Usage Group check only reads. LIVE_SMOKE_ARRAY (default CloudTrail_V2) is a dataset whose events hold
// a `Records` array; LIVE_SMOKE_DAYS (default 30) is how far back it is read.
import { describe, expect, it } from 'vitest';
import { CriblApi } from '../../shared/api.ts';
import { copyQuery } from '../../shared/bench/benchCopy.ts';
import { unrollStage } from '../../shared/bench/benchTests.ts';
import { unrollExample } from '../../shared/stream/breakers.ts';
import { tagsStage } from '../../shared/plan/tags.ts';
import { withFieldMaps } from '../../shared/sources/schema.ts';
import { effectiveResultsLimit, groupFor, resultsLimitOf } from '../../shared/sources/usageGroups.ts';
import { KvStore } from '../../shared/store/kv.ts';

const env: Record<string, string | undefined> = (globalThis as { process?: { env: Record<string, string> } }).process?.env ?? {};
const live = env.LIVE === '1';
const log = (...a: unknown[]) => console.log('[live]', ...a);

let conn: Promise<{ api: CriblApi; f: (u: string, i?: RequestInit) => Promise<Response>; base: string }> | undefined;
function connect() {
  conn ??= (async () => {
    const tok = await fetch('https://login.cribl.cloud/oauth/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ grant_type: 'client_credentials', client_id: env.CRIBL_CLIENT_ID, client_secret: env.CRIBL_CLIENT_SECRET, audience: 'https://api.cribl.cloud' }),
    });
    if (!tok.ok) throw new Error(`OAuth token request failed: HTTP ${tok.status}`);
    const token = (await tok.json()).access_token as string;
    const base = `https://${env.CRIBL_WORKSPACE ?? 'main'}-${env.CRIBL_ORG}.cribl.cloud/api/v1`;
    const f = (url: string, init?: RequestInit) => fetch(url, { ...init, headers: { ...(init?.headers as Record<string, string>), authorization: `Bearer ${token}` } });
    return { api: new CriblApi(f as never, base), f, base };
  })();
  return conn;
}

const now = () => Math.floor(Date.now() / 1000);
const run = async (q: string, back = 3600, limit = 100) => (await (await connect()).api.runAndWait(q, now() - back, now(), limit, 180_000)).rows;

describe.skipIf(!live)('live smoke list (read-only)', () => {
  it('event tags: pack_array in an extend gives an array field', async () => {
    const stage = tagsStage({ field: 'ss_tags', templates: [], values: ['run_abc', '2026122315'] })!;
    const rows = await run(`print x=1 | ${stage}`);
    log('tags', stage, JSON.stringify(rows[0]));
    expect(rows[0]?.ss_tags).toEqual(['run_abc', '2026122315']);
  }, 200_000);

  it('field maps: case(dataset==…, …, dynamic(null)) picks each dataset\'s own field', async () => {
    const base = 'print r=dynamic([{"dataset":"a","s1":"from-a"},{"dataset":"b","s2":"from-b"}]) | mv-expand r | extend dataset=tostring(r.dataset), s1=tostring(r.s1), s2=tostring(r.s2)';
    const q = withFieldMaps(base, [{ out: 'src', from: { a: 's1', b: 's2' } }, { out: 'dataset', from: { a: 'dataset', b: 'dataset' } }], ['a', 'b']);
    const rows = await run(q);
    log('maps', q, JSON.stringify(rows));
    expect(q).toMatch(/case\(dataset=="a", s1, dataset=="b", s2, dynamic\(null\)\)/);
    expect(rows.map((r) => [r.dataset, r.src]).sort()).toEqual([['a', 'from-a'], ['b', 'from-b']]);
  }, 200_000);

  it('results limit: Usage Groups read, the effective limit, and the set prefix is accepted', async () => {
    const { api } = await connect();
    const groups = await api.listUsageGroups();
    const app = groupFor(groups, ['chunker']);
    const eff = effectiveResultsLimit(groups, app);
    log('usage groups', groups.map((g) => [g.id, resultsLimitOf(g)]), 'app group', app?.id, 'effective', eff.effective, 'set by', eff.setBy);
    expect(groups.some((g) => g.id === 'system' || g.id === 'default')).toBe(true);
    expect(eff.effective).toBeGreaterThan(0);
    const rows = await run('set max_results_per_search=1000; print ok=1');
    expect(rows[0]?.ok).toBe(1);
  }, 200_000);

  it('arrays: every unroll the app builds gives one row per record on real events', async () => {
    // 1.3.150: the app's `extend x=… | mv-expand x` left real events whole; each builder now uses `mv-expand x=…`.
    const id = env.LIVE_SMOKE_ARRAY ?? 'CloudTrail_V2';
    const back = Number(env.LIVE_SMOKE_DAYS ?? 30) * 86_400;
    const array = { field: 'Records', perEvent: 1, timeField: 'eventTime', keys: ['eventName', 'eventTime'] };
    const five = (q: string) => q.replace(/^(dataset="[^"]+")/, '$1 | limit 5');
    // Five events (more ran Search out of memory: one CloudTrail event can hold thousands of records).
    const counts = `summarize rows=count(), whole=countif(substring(tostring(_raw), 0, 1) == "["), named=countif(isnotnull(eventName))`;
    const queries = {
      copy: `${five(copyQuery({ datasetId: id, array }, 'split'))} | ${counts}`,
      unroll: `dataset="${id}" | limit 5 | ${unrollStage(array, ['eventName'])} | extend _raw="{}" | ${counts}`,
      breakers: `${five(unrollExample('Records', id))} | extend _raw=tostring(item), eventName=item.eventName | ${counts}`,
    };
    for (const [name, q] of Object.entries(queries)) {
      const r = (await run(q, back, 10))[0] ?? {};
      log('unroll', name, q, JSON.stringify(r));
      expect(Number(r.rows), name).toBeGreaterThan(5);
      expect(Number(r.whole), name).toBe(0);
      expect(Number(r.named), name).toBe(Number(r.rows));
    }
    const ts = await run(`${five(copyQuery({ datasetId: id, array }, 'split'))} | timestats span=1h Count=count() by eventName`, back, 1000);
    log('timestats rows', ts.length, 'first', JSON.stringify(ts[0])?.slice(0, 200));
    expect(ts.length).toBeGreaterThan(0);
    expect(Object.keys(ts[0]!)).toContain('_time');
  }, 600_000);

  it('app store: the bulk scan answers on the Leader and agrees with the key list', async () => {
    const { f, base } = await connect();
    const kv = new KvStore(f as never, `${base}/a/chunker`);
    const prefix = 'runs/sum/';
    const scanned = await kv.scan<unknown>(prefix);
    const keys = await kv.keys(prefix);
    log('kv scan', scanned === undefined ? 'refused' : scanned.length, 'keys', keys.length);
    expect(scanned).toBeDefined();
    expect(scanned!.map((x) => x.key).sort()).toEqual([...keys].sort());
  }, 120_000);
});
