// 1.3.148 live: the wizard's access check against a real Cribl.Cloud workspace. Read-only: one GET per area.
// Run with the test's own credentials (an admin), so it proves the paths and statuses, not the app's grants.
import { describe, expect, it } from 'vitest';
import { ACCESS_AREAS, accessProblems, runAccessCheck } from '../../shared/app/accessCheck.ts';

const env: Record<string, string | undefined> = (globalThis as { process?: { env: Record<string, string> } }).process?.env ?? {};
const live = env.LIVE === '1';

describe.skipIf(!live)('live access check', () => {
  it('every area answers 200 for an admin', async () => {
    const tok = await fetch('https://login.cribl.cloud/oauth/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ grant_type: 'client_credentials', client_id: env.CRIBL_CLIENT_ID, client_secret: env.CRIBL_CLIENT_SECRET, audience: 'https://api.cribl.cloud' }),
    });
    if (!tok.ok) throw new Error(`OAuth token request failed: HTTP ${tok.status}`);
    const token = (await tok.json()).access_token as string;
    const base = `https://${env.CRIBL_WORKSPACE ?? 'main'}-${env.CRIBL_ORG}.cribl.cloud/api/v1`;
    const f = (url: string, init?: RequestInit) => fetch(url, { ...init, headers: { authorization: `Bearer ${token}` } });
    const r = await runAccessCheck(f, base, ACCESS_AREAS);
    console.log('[live] access', JSON.stringify(r));
    expect(r.map((x) => x.state)).toEqual(ACCESS_AREAS.map(() => 'ok'));
    expect(accessProblems(r)).toEqual([]);
  }, 60_000);
});
