// Live check of the empty-samples recheck (1.3.62, src/lib/measure.ts recheckEmpty) against a real
// Cribl.Cloud workspace: read-only searches only. Skipped unless LIVE=1 (same variables as
// cribl.live.test.ts). LIVE_SPARSE_DATASET (default CloudTrail_V2) is a dataset whose events come in
// bursts; LIVE_SPARSE_DAYS (default 410) is how far back the range starts.
import { describe, expect, it } from 'vitest';
import { CriblApi } from '../../shared/api.ts';
import { estimateFromSamples, looksSparse, sampleWindows, type Sample } from '../../shared/plan/suggest.ts';
import { queryTips } from '../../shared/plan/optimize.ts';
import { measureWindow, recheckSparse } from '../../src/lib/measure.ts';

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

describe.skipIf(!live)('live sparse data', () => {
  it('counts the whole range when every sample is empty', async () => {
    const api = await connect();
    const query = `dataset="${env.LIVE_SPARSE_DATASET ?? 'CloudTrail_V2'}"`;
    const latest = Math.floor(Date.now() / 3_600_000) * 3600;
    const earliest = latest - Number(env.LIVE_SPARSE_DAYS ?? 410) * 86_400;
    const samples: Sample[] = [];
    for (const w of sampleWindows(earliest, latest)) samples.push(await measureWindow(api, query, w.earliest, w.latest, () => true));
    const sampled = estimateFromSamples(samples, latest - earliest)!;
    log('samples', samples.map((s) => s.events), 'estimate', sampled.events);
    // As New run does: sparse samples (all or most empty) are replaced by a whole-range count.
    expect(looksSparse(samples)).toBe(true);
    const r = await recheckSparse(api, query, earliest, latest, sampled, () => true);
    log('recheck', r.est && { events: r.est.events, coverage: r.est.coverage, peak: r.est.peak }, r.note);
    expect(r.est?.events).toBeGreaterThan(0);
    expect(r.est?.coverage).toBe(1);
    const tips = queryTips({ query, delivery: "search", estimate: r.est, rangeSeconds: latest - earliest } as never).map((t) => t.id);
    expect(tips).not.toContain('no-events');
  }, 600_000);
});
