// Live check of the chunk limit (1.3.67): the app reads Cribl Search's Search history job limit from
// search-limits and keeps runs 10% under it. Read-only. Skipped unless LIVE=1.
import { describe, expect, it } from 'vitest';
import { CriblApi } from '../../shared/api.ts';
import { chunkLimit } from '../../shared/run/chunkLimit.ts';
import { DEFAULT_SETTINGS } from '../../shared/types.ts';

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

describe.skipIf(!live)('live chunk limit', () => {
  it('reads the Search history job limit and stays 10% under it', async () => {
    const api = await connect();
    const l = await api.searchLimits();
    log('history', l?.searchHistoryMaxJobs, l?.searchHistoryTTL);
    expect(typeof l?.searchHistoryMaxJobs).toBe('number');
    const limit = chunkLimit({ ...DEFAULT_SETTINGS, criblHistoryMaxJobs: l!.searchHistoryMaxJobs });
    log('limit', limit.max, limit.why);
    expect(limit.max).toBe(Math.floor(l!.searchHistoryMaxJobs! * 0.9));
  });
});
