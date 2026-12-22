// Live (1.3.98): the run's Controls panel reads real Search history and Cribl Search's limits.
// Skipped unless LIVE=1. Read-only: one Search history listing and the capacity reads; nothing is started.
import { describe, expect, it } from 'vitest';
import { CriblApi } from '../../shared/api.ts';
import { readCapacity, RUNNING_CHECK_JOBS } from '../../shared/plan/searchCapacity.ts';
import { kindOf, mixWords, searchMix } from '../../shared/plan/searchKinds.ts';

const env: Record<string, string | undefined> = (globalThis as { process?: { env: Record<string, string> } }).process?.env ?? {};
const live = env.LIVE === '1';
const log = (...a: unknown[]) => console.log('[live]', ...a);

async function connect() {
  const tokRes = await fetch('https://login.cribl.cloud/oauth/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ grant_type: 'client_credentials', client_id: env.CRIBL_CLIENT_ID, client_secret: env.CRIBL_CLIENT_SECRET, audience: 'https://api.cribl.cloud' }),
  });
  if (!tokRes.ok) throw new Error(`OAuth token request failed: HTTP ${tokRes.status}`);
  const token = (await tokRes.json()).access_token as string;
  const base = `https://${env.CRIBL_WORKSPACE ?? 'main'}-${env.CRIBL_ORG}.cribl.cloud/api/v1`;
  const fetchFn = (url: string, init?: RequestInit) => fetch(url, { ...init, headers: { ...(init?.headers as Record<string, string>), authorization: `Bearer ${token}` } });
  return new CriblApi(fetchFn as never, base);
}

describe.skipIf(!live)('live Cribl.Cloud: run controls', () => {
  it('classifies every job in a real Search history page and reads the room in Cribl Search', async () => {
    const api = await connect();
    const jobs = api.listJobs({ limit: RUNNING_CHECK_JOBS });
    const page = await jobs;
    expect(page.items.length).toBeGreaterThan(0);
    const apps = new Set(['chunker']);
    const kinds: Record<string, number> = {};
    for (const j of page.items) kinds[kindOf(j, apps, new Set())] = (kinds[kindOf(j, apps, new Set())] ?? 0) + 1;
    const types: Record<string, number> = {};
    for (const j of page.items) types[String(j.raw.type)] = (types[String(j.raw.type)] ?? 0) + 1;
    log('Cribl types', types, '→ kinds', kinds);
    // Every app-owned job in the short listing must be recognised (the appOwner fix).
    const owned = page.items.filter((j) => (j.raw.appOwner as { appId?: string } | undefined)?.appId === 'chunker');
    expect(owned.every((j) => j.appId === 'chunker')).toBe(true);
    const m = searchMix(page.items, ['chunker'], new Set(), Date.now());
    log('unfinished now:', m.others, 'queued', m.othersQueued, '-', mixWords(m), JSON.stringify(m.kinds));
    const cap = await readCapacity({ listUsageGroups: () => api.listUsageGroups(), searchLimits: () => api.searchLimits(), leaderCpus: () => api.leaderCpus(), listJobs: () => jobs }, ['chunker']);
    log('capacity', JSON.stringify(cap));
    expect(cap?.now).toBeGreaterThan(0);
  }, 60_000);
});
