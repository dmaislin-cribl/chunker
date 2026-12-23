// Live write of Duplicate as… (1.3.153): copies LIVE_CONFIG_DATASET (default CloudTrail_V2, Search v2 s3)
// as <id>_v1 on Search v1 with the app's large-record rulesets, then searches both briefly. Writes only
// chunker_ rulesets and the new dataset; the original is never changed. Needs LIVE=1 and
// LIVE_DATASET_WRITE=1, and the user's go-ahead. Nothing is deleted: the user decides about the copy.
import { describe, expect, it } from 'vitest';
import { CriblApi } from '../../shared/api.ts';
import { configHash, duplicateConfig, editable, versionOf } from '../../shared/sources/datasetConfig.ts';
import { rulesetWrites, SEARCH_AWS_SHIPPED } from '../../shared/sources/searchRulesets.ts';

const env: Record<string, string | undefined> = (globalThis as { process?: { env: Record<string, string> } }).process?.env ?? {};
const live = env.LIVE === '1' && env.LIVE_DATASET_WRITE === '1';
const log = (...a: unknown[]) => console.log('[live]', ...a);

async function connect(): Promise<CriblApi> {
  const tok = await fetch('https://login.cribl.cloud/oauth/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ grant_type: 'client_credentials', client_id: env.CRIBL_CLIENT_ID, client_secret: env.CRIBL_CLIENT_SECRET, audience: 'https://api.cribl.cloud' }),
  });
  if (!tok.ok) throw new Error(`OAuth token request failed: HTTP ${tok.status}`);
  const token = (await tok.json()).access_token as string;
  const base = `https://${env.CRIBL_WORKSPACE ?? 'main'}-${env.CRIBL_ORG}.cribl.cloud/api/v1`;
  const f = (url: string, init?: RequestInit) => fetch(url, { ...init, headers: { ...(init?.headers as Record<string, string>), authorization: `Bearer ${token}` } });
  return new CriblApi(f as never, base);
}

const probe = (id: string) => `dataset="${id}" | limit 1000 | summarize events=count(), longest=max(strlen(_raw)), names=dcount(eventName), first=min(_time), last=max(_time)`;

describe.skipIf(!live)('live Duplicate as v1 (writes)', () => {
  it('copies the dataset to v1 with the large-record rulesets and searches both', async () => {
    const api = await connect();
    const id = env.LIVE_CONFIG_DATASET ?? 'CloudTrail_V2';
    const newId = `${id}_v1`;
    const raw = (await api.searchDatasetConfig(id))!;
    const hashBefore = configHash(editable(raw));
    const datatypes = (await api.searchDatatypes()).map((d) => String(d.id));
    const rulesets = await api.searchRulesets();
    const dup = duplicateConfig(raw, newId, 'v1', undefined, { datatypes, haveAws: rulesets.some((r) => r.id === SEARCH_AWS_SHIPPED) });
    expect(dup.problem).toBeUndefined();
    log('copy', newId, 'rulesets', dup.config!.breakerRulesets, 'notes', dup.notes);

    for (const w of rulesetWrites(dup.config!.breakerRulesets as string[], rulesets)) {
      const done = await api.saveSearchRuleset(w.body);
      log('ruleset', w.id, done);
      const back = (await api.searchRulesets()).find((r) => r.id === w.id)!;
      const limits = ((back.rules as Record<string, unknown>[]) ?? []).map((r) => `${r.name}: ${r.type} ${r.maxEventBytes}`);
      log('read back', w.id, limits);
      expect(limits.every((l) => l.endsWith(' 134217728'))).toBe(true);
    }
    const have = await api.searchDatasetConfig(newId).catch(() => undefined);
    if (have) log('already there, not created again', newId, versionOf(have));
    else expect(await api.createSearchDatasetRaw(dup.config!)).toBe(true);
    const made = (await api.searchDatasetConfig(newId))!;
    log('created', newId, 'version', versionOf(made), 'rulesets', made.breakerRulesets, 'scheme', made.partitioningScheme);
    expect(versionOf(made)).toBe('v1');
    // The original is untouched.
    expect(configHash(editable((await api.searchDatasetConfig(id))!))).toBe(hashBefore);

    const now = Math.floor(Date.now() / 1000);
    for (const d of [id, newId]) {
      const t = Date.now();
      const res = await api.runAndWait(probe(d), now - 410 * 86_400, now, 5, 300_000);
      log('search', d, `${Math.round((Date.now() - t) / 1000)} s`, res.rows[0]);
    }
  }, 900_000);
});
