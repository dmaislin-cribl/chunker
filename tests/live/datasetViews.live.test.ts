// Live check of Dataset views (1.3.63) against a real Cribl.Cloud workspace: read-only calls only.
// Skipped unless LIVE=1 (same variables as cribl.live.test.ts). LIVE_VIEW (default CloudTrail_Expanded)
// is a Dataset view that exists in the workspace and returns events over all time.
import { describe, expect, it } from 'vitest';
import { CriblApi } from '../../shared/api.ts';
import { datasetKind } from '../../shared/sources/datasetKinds.ts';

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

describe.skipIf(!live)('live Dataset views', () => {
  it('lists the view with the datasets and searches it like a dataset', async () => {
    const api = await connect();
    const id = env.LIVE_VIEW ?? 'CloudTrail_Expanded';
    const all = await api.searchDatasets();
    const v = all.find((d) => d.id === id);
    log('datasets', all.filter((d) => !d.view).length, 'views', all.filter((d) => d.view).map((d) => `${d.id}: ${d.query}`));
    expect(v).toMatchObject({ view: true, lakehouse: false, migratable: false });
    expect(datasetKind(v!)).toBe('Dataset view');
    const res = await api.runAndWait(`dataset="${id}" | limit 5`, Math.floor(Date.now() / 1000) - 410 * 86_400, Math.floor(Date.now() / 1000), 5);
    log('events', res.rows.length, 'fields', Object.keys(res.rows[0] ?? {}).slice(0, 12));
    expect(res.rows.length).toBeGreaterThan(0);
  }, 180_000);
});
