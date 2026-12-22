// Live (1.3.111): the run archive against the app's real KV store on Cribl.Cloud (Cribl caps a value at
// 100 KiB, so a big run is gzipped and split). Skipped unless LIVE=1. Writes only test runs with ids
// starting "livearch" (ended, so no engine picks them up) and removes every key it wrote.
import { afterAll, describe, expect, it } from 'vitest';
import { createRun } from '../../shared/run/runs.ts';
import { KvStore, RunStore, needsEngine } from '../../shared/store.ts';
import type { Run } from '../../shared/types.ts';
import { config } from '../helpers.ts';

const env: Record<string, string | undefined> = (globalThis as { process?: { env: Record<string, string> } }).process?.env ?? {};
const live = env.LIVE === '1';
const log = (...a: unknown[]) => console.log('[live]', ...a);
const TAG = `livearch${Date.now().toString(36)}`;

async function connect() {
  const tokRes = await fetch('https://login.cribl.cloud/oauth/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ grant_type: 'client_credentials', client_id: env.CRIBL_CLIENT_ID, client_secret: env.CRIBL_CLIENT_SECRET, audience: 'https://api.cribl.cloud' }),
  });
  if (!tokRes.ok) throw new Error(`OAuth token request failed: HTTP ${tokRes.status}`);
  const token = (await tokRes.json()).access_token as string;
  const base = `https://${env.CRIBL_WORKSPACE ?? 'main'}-${env.CRIBL_ORG}.cribl.cloud/api/v1/a/${env.LIVE_APP_ID ?? 'chunker'}`;
  const fetchFn = (url: string, init?: RequestInit) => fetch(url, { ...init, headers: { ...(init?.headers as Record<string, string>), authorization: `Bearer ${token}` } });
  return new RunStore(new KvStore(fetchFn as never, base));
}

function ended(id: string, chunks: number, logLines = 0): Run {
  const now = Date.now();
  const run = createRun(config({ name: `Live archive test ${id}`, chunkSeconds: Math.max(1, Math.floor((3 * 86_400) / chunks)) }), 'backend', id, now - 3_600_000);
  return {
    ...run,
    status: 'completed',
    finishedAt: now - 60_000,
    chunks: run.chunks.map((c, i) => ({ ...c, status: 'completed' as const, eventCount: 1000 + i, jobId: `livejob${i}` })),
    log: [...run.log, ...Array.from({ length: logLines }, (_, i) => ({ at: now - i, level: 'info' as const, message: `${i} ${Array.from({ length: 4 }, () => Math.random().toString(36).slice(2)).join('')}` }))],
  };
}

let store: RunStore | undefined;
const ids: string[] = [];

afterAll(async () => {
  if (!store) return;
  for (const id of ids) {
    await store.deleteRun(id, { archive: false }).catch(() => undefined);
    await store.deleteArchived(id).catch(() => undefined);
  }
  const left = (await store.kv.keys('')).filter((k) => k.includes(TAG));
  log('keys left after cleanup:', left.length);
  expect(left).toEqual([]);
}, 120_000);

describe.skipIf(!live)('live Cribl.Cloud: run archive', () => {
  it('delete keeps a copy, it reads back whole, restore puts it back with no engine work', async () => {
    store = await connect();
    const id = `${TAG}a`;
    ids.push(id);
    const run = ended(id, 24);
    await store.saveRun(run);
    expect((await store.getRun(id))?.chunks.length).toBe(24);
    // Settings on demo decide: the archive is on by default.
    const { archived } = await store.deleteRun(id, { by: 'live test' });
    expect(archived).toBe(true);
    expect(await store.getRun(id)).toBeUndefined();
    const row = (await store.archived()).find((r) => r.id === id);
    expect(row).toMatchObject({ id, name: run.config.name, status: 'completed', archivedBy: 'live test', why: 'deleted', chunks: 24 });
    const copy = (await store.getArchived(id))!;
    expect(copy.config).toEqual(run.config);
    expect(copy.chunks.map((c) => c.jobId)).toEqual(run.chunks.map((c) => c.jobId));
    const back = await store.restoreArchived(id, { by: 'live test' });
    expect(needsEngine(back)).toBe(false);
    expect((await store.getRun(id))?.log.at(-1)?.message).toBe('Restored from the archive by live test.');
    expect(await store.kv.keys(`active/backend/${id}`)).toEqual([]);
    expect(await store.getArchived(id)).toBeUndefined();
    log('small run: archived, read back and restored');
  }, 120_000);

  it('a run too big for one 100 KiB value is split into parts and reads back the same', async () => {
    store ??= await connect();
    const id = `${TAG}b`;
    ids.push(id);
    const run = ended(id, 2000, 6000);
    const bytes = new TextEncoder().encode(JSON.stringify(run)).length;
    await store.saveRun(run);
    await store.deleteRun(id, { by: 'live test' });
    const parts = await store.kv.keys(`archive/part/${id}/`);
    log(`big run: ${Math.round(bytes / 1024)} KB as JSON, archived in ${parts.length + 1} values`);
    expect(parts.length).toBeGreaterThan(0);
    const copy = (await store.getArchived(id))!;
    expect(copy.chunks.length).toBe(run.chunks.length);
    expect(copy.log).toEqual(run.log);
    await store.deleteArchived(id);
    expect(await store.kv.keys(`archive/part/${id}/`)).toEqual([]);
    expect(await store.getArchived(id)).toBeUndefined();
  }, 300_000);
});
