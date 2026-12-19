// Live check for 1.3.105's events-so-far from job metrics. Skipped unless LIVE=1 (same variables as
// cribl.live.test.ts). Starts one search-only job on LIVE_DATASET and deletes it; nothing is written.
// The export case was seen live by hand (demo 2026-12-19): a Lake export without tee reported
// totalMetrics.eventsOut 0, 271, 408 while running and 408 in its "Exporting complete" row.
// It counts what the search workers pass on, before steps the coordinator runs: with `| limit 5000`
// it read 600,000 against 5,000 results (live 2026-12-19). So the page shows it as approximate.
import { describe, expect, it } from 'vitest';
import { CriblApi, isTerminalJobStatus } from '../../shared/api.ts';

const env: Record<string, string | undefined> = (globalThis as { process?: { env: Record<string, string> } }).process?.env ?? {};
const live = env.LIVE === '1';
const DATASET = env.LIVE_DATASET ?? 'cribl_search_sample';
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

describe.skipIf(!live)(`live Cribl.Cloud events so far: ${DATASET}`, () => {
  it('reads totalMetrics.eventsOut while a job runs; for a plain dataset search it ends at the results total', async () => {
    const api = await connect();
    const now = Math.floor(Date.now() / 1000);
    const id = await api.createJob(`dataset="${DATASET}"`, now - 600, now);
    try {
      const seen: string[] = [];
      let last: number | undefined;
      for (let i = 0; i < 60; i++) {
        const st = await api.jobState(id);
        last = await api.jobEventsOut(id);
        seen.push(`${st.status}:${last ?? '-'}`);
        if (isTerminalJobStatus(st.status)) break;
        await new Promise((r) => setTimeout(r, 500));
      }
      log('status:eventsOut', seen.join(' '));
      const total = (await api.resultsPage(id, 0, 1)).total;
      log('results total', total);
      expect(typeof last).toBe('number');
      expect(last).toBe(total);
    } finally {
      await api.cancelAndWait(id, 15_000, 1000).catch(() => undefined);
      await api.deleteJob(id).catch(() => undefined);
    }
  }, 60_000);
});
