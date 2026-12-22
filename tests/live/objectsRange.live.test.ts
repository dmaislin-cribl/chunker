// Live check of fitting the range to a bucket's objects (1.3.69), read-only: `.show objects` lists
// objects without reading them. Skipped unless LIVE=1. LIVE_BUCKET_DATASET (default CloudTrail_Expanded,
// a Dataset view over an S3 dataset) holds CloudTrail objects from about April 2026.
import { describe, expect, it } from 'vitest';
import { CriblApi } from '../../shared/api.ts';
import { objectsExtentQuery, parseExtent, rangeAdvice, rangeAdviceText } from '../../shared/sources/objectsRange.ts';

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

const iso = (s: number) => new Date(s * 1000).toISOString().slice(0, 16).replace('T', ' ');

describe.skipIf(!live)('live objects range', () => {
  it('finds where the bucket\'s objects are and fits the range to them', async () => {
    const api = await connect();
    const id = env.LIVE_BUCKET_DATASET ?? 'CloudTrail_Expanded';
    const q = objectsExtentQuery([id]);
    const now = Math.floor(Date.now() / 1000);
    // Before the data: 2024-12-17 to 2025-12-17.
    const before = parseExtent((await api.runAndWait(q, 1_734_393_600, 1_765_929_600, 1, 240_000)).rows[0]);
    log('2024-12-17 to 2025-12-17', JSON.stringify(before));
    expect(before.objects).toBe(0);
    const all = parseExtent((await api.runAndWait(q, 0, now, 1, 240_000)).rows[0]);
    log('all time', all.objects, iso(all.first!), iso(all.last!));
    expect(all.objects).toBeGreaterThan(0);
    const empty = rangeAdvice(before, all, 1_734_393_600, 1_765_929_600, now)!;
    log('empty advice', rangeAdviceText(empty, iso).text);
    expect(empty.kind).toBe('empty');
    // The user's range: 2024-12-17 to now. Objects only from April 2026, so most of it is trimmed.
    const wide = parseExtent((await api.runAndWait(q, 1_734_393_600, now, 1, 240_000)).rows[0]);
    const narrower = rangeAdvice(wide, undefined, 1_734_393_600, now, now)!;
    log('narrower advice', rangeAdviceText(narrower, iso).text);
    expect(narrower.kind).toBe('narrower');
    expect(narrower.earliest!).toBeGreaterThan(1_734_393_600 + 300 * 86_400);
  }, 900_000);
});
