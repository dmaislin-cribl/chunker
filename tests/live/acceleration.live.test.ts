// 1.3.141 live: Fields to accelerate against a real Cribl.Cloud workspace. Read-only: a sample, the Search
// history, and the exact measure. Skipped unless LIVE=1. LIVE_ACCEL (default criblcoffee_k8s) is a
// Lakehouse dataset with events in the last 24 hours.
import { describe, expect, it } from 'vitest';
import { CriblApi } from '../../shared/api.ts';
import { accelTarget, historyUse, measureQuery, rankSample, readMeasure, recommended } from '../../shared/sources/acceleration.ts';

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

describe.skipIf(!live)('live Fields to accelerate', () => {
  it('reads accelerated fields, samples, ranks, and measures exactly', async () => {
    const api = await connect();
    const id = env.LIVE_ACCEL ?? 'criblcoffee_k8s';
    const all = await api.searchDatasets();
    const t = accelTarget(id, all);
    log('target', t, 'views', all.filter((d) => d.view).map((d) => [d.id, accelTarget(d.id, all).kind, accelTarget(d.id, all).stores]));
    expect(t.kind).toBe('dataset');
    const now = Math.floor(Date.now() / 1000);
    const s = await api.runAndWait(`dataset="${id}" | limit 1000`, now - 86_400, now, 1000, 180_000);
    const jobs = await api.listJobs({ limit: 200 });
    const queries = jobs.items.filter((j) => !j.appId && !j.appOwned && j.query).map((j) => j.query);
    const history = historyUse(queries, [id]);
    log('sample', s.rows.length, 'history', queries.length, 'of this dataset', history.searches, history.fields);
    expect(s.rows.length).toBeGreaterThan(0);
    const ranked = rankSample(s.rows, { accelerated: t.accelerated, history });
    log('ranked', ranked.slice(0, 12).map((c) => `${c.name} ${c.grade} ${c.score}${c.accelerated ? ' (acc)' : ''}`));
    log('recommended', recommended(ranked).map((c) => c.name));
    const top = ranked.filter((c) => c.grade !== 'no').slice(0, 5).map((c) => c.name);
    const q = measureQuery(id, top);
    const t0 = Date.now();
    const m = await api.runAndWait(q, now - 86_400, now, 1, 600_000);
    const measured = readMeasure(m.rows[0], top);
    log('measure', q, `${Date.now() - t0} ms`, measured);
    expect(Object.values(measured).every((x) => x.events > 0)).toBe(true);
  }, 900_000);

  // Writes: only with LIVE_ACCEL_WRITE=1 and the user's go-ahead. Adds one field (LIVE_ACCEL_FIELD, default the
  // top recommended one not accelerated yet), reads it back, then puts the dataset's fields back as they were.
  it.skipIf(env.LIVE_ACCEL_WRITE !== '1')('Accelerate these: adds a field, Cribl keeps the others, then puts them back', async () => {
    const api = await connect();
    const id = env.LIVE_ACCEL ?? 'criblcoffee_k8s';
    const before = (await api.searchDatasets()).find((d) => d.id === id)?.acceleratedFields ?? [];
    const raw0 = await api.searchDatasetConfig(id);
    const field = env.LIVE_ACCEL_FIELD ?? 'reason';
    expect(before).not.toContain(field);
    try {
      const after = await api.setAcceleratedFields(id, [...before, field]);
      log('after', after);
      expect(after).toEqual([...before, field]);
      const raw1 = await api.searchDatasetConfig(id);
      log('createdAt kept', (raw0?.acceleratedFields as unknown[] | undefined), (raw1?.acceleratedFields as unknown[] | undefined));
      for (const k of ['engine', 'retentionPeriod', 'provider', 'type']) expect(raw1?.[k], k).toEqual(raw0?.[k]);
      const now = Math.floor(Date.now() / 1000);
      const r = await api.runAndWait(`dataset="${id}" | limit 5`, now - 3600, now, 5, 180_000);
      log('searchable after the change', r.rows.length);
    } finally {
      expect(await api.setAcceleratedFields(id, before)).toEqual(before);
    }
  }, 600_000);
});
