// Live (1.3.120): Stream Replay's All time from a saved Collector whose path holds the date. Read-only:
// list-only runs (nothing saved, committed or deployed; each job cancelled once read) and one search.
// Runs with LIVE=1 LIVE_COLLECT_EXTENT=1. Compares the first folder's day with the oldest object
// Cribl Search lists in the dataset over the same bucket (its All time, less a day; reads no data).
//   LIVE_SAVED_ID (chunker_cloudtrail_v2), LIVE_GROUP (default), LIVE_SAVED_DATASET (CloudTrail_V2)
import { describe, expect, it } from 'vitest';
import { CriblApi } from '../../shared/api.ts';
import { collectorFirstEvent } from '../../shared/stream/collectExtent.ts';
import { findExtent } from '../../shared/sources/dataExtent.ts';

const env: Record<string, string | undefined> = (globalThis as { process?: { env: Record<string, string> } }).process?.env ?? {};
const on = env.LIVE === '1' && env.LIVE_COLLECT_EXTENT === '1';
const ID = env.LIVE_SAVED_ID ?? 'chunker_cloudtrail_v2';
const GROUP = env.LIVE_GROUP ?? 'default';
const DATASET = env.LIVE_SAVED_DATASET ?? 'CloudTrail_V2';
const log = (...a: unknown[]) => console.log('[live-collect-extent]', ...a);

async function connect() {
  const tok = await fetch('https://login.cribl.cloud/oauth/token', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ grant_type: 'client_credentials', client_id: env.CRIBL_CLIENT_ID, client_secret: env.CRIBL_CLIENT_SECRET, audience: 'https://api.cribl.cloud' }),
  }).then((r) => r.json());
  const host = `https://${env.CRIBL_WORKSPACE ?? 'main'}-${env.CRIBL_ORG}.cribl.cloud/api/v1`;
  const f = (u: string, i?: RequestInit) => fetch(u, { ...i, headers: { ...(i?.headers as Record<string, string>), authorization: `Bearer ${tok.access_token as string}` } });
  return new CriblApi(f as never, host);
}

describe.skipIf(!on)(`live: All time for saved Collector ${ID} (read-only)`, () => {
  it('finds the first folder\'s day by listing, and it agrees with Search', async () => {
    const api = await connect();
    const job = await api.savedCollector(GROUP, ID);
    expect(job).toBeDefined();
    const t0 = Date.now();
    const asked: string[] = [];
    const x = await collectorFirstEvent(api, GROUP, job!, { saved: true, onStep: (t, f) => asked.push(`${new Date(t * 1000).toISOString().slice(0, 10)}:${f ? 'yes' : 'no'}`) });
    log('found', x.first && new Date(x.first * 1000).toISOString(), `in ${Math.round((Date.now() - t0) / 1000)} s,`, asked.length, 'list runs:', asked.join(' '));
    expect(x.first).toBeDefined();
    const ds = (await api.searchDatasets()).find((d) => d.id === DATASET);
    const sx = ds && await findExtent(api, [ds]);
    log('Search', DATASET, sx?.method, sx?.first && new Date(sx.first * 1000).toISOString());
    // Search's bucket answer is the oldest object written, less a day; the folder is the day it is for.
    expect(sx?.first).toBeDefined();
    expect(Math.abs(sx!.first! - x.first!)).toBeLessThanOrEqual(2 * 86_400);
  }, 15 * 60_000);
});
