// 1.3.144: Ask Chunker drafts a benchmark's executive summary on a real workspace (read-only: one Cribl AI
// chat turn, no tools, nothing saved). Skipped unless LIVE=1.
import { describe, expect, it } from 'vitest';
import { CriblApi } from '../../shared/api.ts';
import { sampleBenchmark } from '../../shared/bench/benchSample.ts';
import { draftSummary } from '../../shared/bench/benchSummaryAi.ts';

const env: Record<string, string | undefined> = (globalThis as { process?: { env: Record<string, string> } }).process?.env ?? {};
const live = env.LIVE === '1';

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

describe.skipIf(!live)('live: Ask Chunker drafts the executive summary', () => {
  it('writes plain sentences from the report, never about memory', async () => {
    const api = await connect();
    const b = sampleBenchmark();
    const t0 = Date.now();
    const d = await draftSummary(b, (agent, messages) => api.billyChat(agent, messages, `bench-summary-live-${t0}`, 'chunker'));
    console.log('[summary]', d.from, `${Math.round((Date.now() - t0) / 1000)} s`, d.why ?? '', '\n', d.text);
    expect(d.from).toBe('ai');
    expect(d.text.length).toBeGreaterThan(80);
    expect(d.text).not.toMatch(/memory|OOM|heap|^#|\*\*/im);
  }, 180_000);
});
