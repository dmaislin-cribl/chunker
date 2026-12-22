// Live check of sizing a mostly empty range on a bucket (1.3.70), read-only. The range from the
// report: 2024-12-17 11:00 to 2026-12-17 12:00 on CloudTrail_Expanded (a Dataset view with mv-expand over
// S3 objects from about April 2026). Instead of counting the whole range (thousands of CPU seconds; it
// failed), the object listing gives the window with objects and six samples are taken only there.
// Skipped unless LIVE=1.
import { describe, expect, it } from 'vitest';
import { CriblApi } from '../../shared/api.ts';
import { objectsQuery, parseObjects } from '../../shared/sources/objects.ts';
import { extentOf, objectsWindow } from '../../shared/sources/objectsRange.ts';
import { fromWindowSamples, sampleWindows, type Sample } from '../../shared/plan/suggest.ts';
import { sizeQuery } from '../../shared/plan/query.ts';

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

describe.skipIf(!live)('live sparse bucket sizing', () => {
  it('samples only where the objects are instead of counting two years', async () => {
    const api = await connect();
    const id = env.LIVE_BUCKET_DATASET ?? 'CloudTrail_Expanded';
    const earliest = 1_734_433_200; // 2024-12-17 11:00 UTC
    const latest = 1_797_505_200; // 2026-12-17 12:00 UTC
    const t0 = Date.now();
    const listed = parseObjects((await api.runAndWait(objectsQuery([id]), earliest, latest, 100, 300_000)).rows, [id]);
    const x = extentOf(listed);
    log('listing', `${Math.round((Date.now() - t0) / 1000)} s`, x.objects, x.first && iso(x.first), x.last && iso(x.last));
    const w = objectsWindow(x, earliest, latest)!;
    expect(w).toBeDefined();
    log('window', iso(w.earliest), iso(w.latest));
    const samples: Sample[] = [];
    const t1 = Date.now();
    for (const s of sampleWindows(w.earliest, w.latest)) {
      const a = Date.now();
      const r = await api.runAndWait(sizeQuery(`dataset="${id}"`), s.earliest, s.latest, 1, 120_000);
      samples.push({ seconds: s.latest - s.earliest, events: Number(r.rows[0]?.events ?? 0), searchSeconds: (Date.now() - a) / 1000 });
    }
    log('samples', `${Math.round((Date.now() - t1) / 1000)} s`, samples.map((s) => s.events).join(', '));
    const e = fromWindowSamples(samples, w.latest - w.earliest, latest - earliest)!;
    log('estimate', e.events, 'events, peak', e.peak.toFixed(1));
    expect(samples.filter((s) => s.events > 0).length).toBeGreaterThanOrEqual(3);
    expect(e.events).toBeGreaterThan(0);
  }, 900_000);
});
