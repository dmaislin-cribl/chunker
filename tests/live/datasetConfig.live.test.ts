// Live check of dataset settings (1.3.153) against a real Cribl.Cloud workspace: read-only calls only,
// nothing is written. Skipped unless LIVE=1 (same variables as cribl.live.test.ts). LIVE_CONFIG_DATASET
// (default CloudTrail_V2) is a Search v2 s3 dataset. Logs only keys, types and non-secret values.
import { describe, expect, it } from 'vitest';
import { CriblApi } from '../../shared/api.ts';
import { configProblems, editable, fieldModel, forSave, toVersion, typeOf, versionOf } from '../../shared/sources/datasetConfig.ts';
import { rulesetWrites, SEARCH_AWS_LARGE, SEARCH_AWS_SHIPPED, SEARCH_RECORDS_LARGE } from '../../shared/sources/searchRulesets.ts';

const env: Record<string, string | undefined> = (globalThis as { process?: { env: Record<string, string> } }).process?.env ?? {};
const live = env.LIVE === '1';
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

const shape = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Array.isArray(v) ? `array(${v.length})` : typeof v]));

describe.skipIf(!live)('live dataset settings (read-only)', () => {
  it('models the real record, converts it to v1 and back, and saves it unchanged', async () => {
    const api = await connect();
    const id = env.LIVE_CONFIG_DATASET ?? 'CloudTrail_V2';
    const raw = await api.searchDatasetConfig(id);
    expect(raw).toBeTruthy();
    log('type', typeOf(raw!), 'version', versionOf(raw!), 'editable keys', shape(editable(raw!)));
    expect(fieldModel(typeOf(raw!), versionOf(raw!)).length).toBeGreaterThan(0);
    expect(configProblems(editable(raw!), raw!)).toEqual([]);
    // Saving with no edits sends back every field the record has (PATCH replaces the whole record).
    const body = forSave(raw!, editable(raw!));
    for (const k of Object.keys(editable(raw!))) expect(body).toHaveProperty(k);

    const datatypes = (await api.searchDatatypes()).map((d) => String(d.id));
    const rulesets = await api.searchRulesets();
    const v1 = toVersion(raw!, 'v1', { datatypes, haveAws: rulesets.some((r) => r.id === SEARCH_AWS_SHIPPED) });
    log('to v1', { problem: v1.problem, lost: v1.lost, notes: v1.notes, breakerRulesets: v1.config?.breakerRulesets, keys: v1.config && shape(v1.config) });
    expect(v1.problem).toBeUndefined();
    expect(configProblems(v1.config!)).toEqual([]);
    expect(v1.config!.breakerRulesets).toEqual(expect.arrayContaining([SEARCH_RECORDS_LARGE]));
    const back = toVersion(v1.config!, 'v2', { datatypes });
    expect(back.problem).toBeUndefined();
    log('back to v2 paths', JSON.stringify((back.config!.paths as unknown[])?.map((p) => (p as { filters?: unknown }).filters)));

    // Cribl's shipped Search rulesets and their limits; what the app would write.
    for (const r of rulesets.filter((x) => /AWS|Azure|Cribl Search/.test(String(x.id)))) {
      const rules = ((r.rules as Record<string, unknown>[]) ?? []).map((x) => `${x.name}: ${x.type} ${x.maxEventBytes} if ${x.condition}`);
      log('ruleset', r.id, r.lib, rules);
    }
    const writes = rulesetWrites(v1.config!.breakerRulesets as string[], rulesets);
    log('would write', writes.map((w) => `${w.method} ${w.id}: ${w.line}`));
    expect(writes.every((w) => w.id.startsWith('chunker_'))).toBe(true);
    expect(writes.map((w) => w.id)).toEqual(expect.arrayContaining(rulesets.some((r) => r.id === SEARCH_AWS_SHIPPED) ? [SEARCH_AWS_LARGE] : []));
  }, 120_000);
});
