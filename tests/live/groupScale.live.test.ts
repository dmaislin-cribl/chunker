// Live Worker Group slots and Scale up for this run (1.3.127) against a real Cribl.Cloud workspace.
//
//   Read-only (LIVE=1): the group's job limits and its running jobs' busy task slots, and the group's
//   size against the size table. Changes nothing.
//
//   Writes (LIVE=1 LIVE_SCALE=1): RESIZES Worker Group GROUP (default `default`, Cribl-managed) one size
//   up through the engine's own step (shared/engine/scale.ts), waits until the new Workers are healthy
//   and settled, then puts the original size back and waits for the extra Workers to go. Cribl.Cloud
//   bills the bigger size for the ~10 minutes this takes. Proven on demo 2026-12-21: 1024 → 2048 added a
//   third Worker (9 processes) in about 260 seconds; it left about 5.5 minutes after the restore.
//
//   Credentials: CRIBL_CLIENT_ID, CRIBL_CLIENT_SECRET, CRIBL_ORG, optional CRIBL_WORKSPACE (main), LIVE_GROUP.
import { describe, expect, it } from 'vitest';
import { CriblApi } from '../../shared/api.ts';
import { biggerSizes, processesFor, slotsOf } from '../../shared/stream/groupScale.ts';
import { restoreScale, stepScale } from '../../shared/engine/scale.ts';
import { createRun } from '../../shared/run/runs.ts';
import { config } from '../helpers.ts';

const env: Record<string, string | undefined> = (globalThis as { process?: { env: Record<string, string> } }).process?.env ?? {};
const live = env.LIVE === '1';
const writes = live && env.LIVE_SCALE === '1';
const GROUP = env.LIVE_GROUP ?? 'default';
const log = (...a: unknown[]) => console.log('[live-scale]', ...a);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function connect() {
  const tokRes = await fetch('https://login.cribl.cloud/oauth/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ grant_type: 'client_credentials', client_id: env.CRIBL_CLIENT_ID, client_secret: env.CRIBL_CLIENT_SECRET, audience: 'https://api.cribl.cloud' }),
  });
  if (!tokRes.ok) throw new Error(`OAuth token request failed: HTTP ${tokRes.status}`);
  const token = (await tokRes.json()).access_token as string;
  const base = `https://${env.CRIBL_WORKSPACE ?? 'main'}-${env.CRIBL_ORG}.cribl.cloud/api/v1`;
  return new CriblApi(((url: string, init?: RequestInit) => fetch(url, { ...init, headers: { ...(init?.headers as Record<string, string>), authorization: `Bearer ${token}` } })) as never, base);
}

describe.skipIf(!live)('live: Worker Group slots', () => {
  it('reads the job limits, busy slots and the size', async () => {
    const api = await connect();
    const limits = await api.jobLimits(GROUP);
    const busy = await api.groupTasksInFlight(GROUP);
    const size = await api.groupSize(GROUP);
    log('limits', limits, 'busy', busy.total, 'size', size?.estimatedIngestRate, size?.processes);
    expect(limits.taskLimit).toBeGreaterThanOrEqual(1);
    expect(limits.maxTaskPerc).toBeGreaterThan(0);
    expect(busy.total).toBeGreaterThanOrEqual(0);
    if (size?.managed && size.estimatedIngestRate && processesFor(size.estimatedIngestRate)) expect(size.processes).toBe(processesFor(size.estimatedIngestRate));
    log('slots', slotsOf(size?.processes ?? 0, limits));
  }, 60_000);
});

describe.skipIf(!writes)('live: Scale up for this run', () => {
  it('scales up through the engine, waits for the Workers, and puts the size back', async () => {
    const api = await connect();
    const before = await api.groupSize(GROUP);
    expect(before?.managed).toBe(true);
    const to = biggerSizes(before!.estimatedIngestRate)[0];
    const run = createRun(config({ delivery: 'collect', query: '', collect: { group: GROUP, source: { kind: 'saved', id: 'none' }, scale: { to, maxHours: 1 } }, concurrency: 1 }), 'browser', 'live-scale', Date.now());
    const deps = { api, now: () => Date.now(), engine: 'browser' as const };
    const t0 = Date.now();
    try {
      let ready = await stepScale(run, deps);
      log('requested', run.scale);
      for (let i = 0; !ready && i < 120; i++) {
        await sleep(15_000);
        ready = await stepScale(run, deps);
        log(`${Math.round((Date.now() - t0) / 1000)}s`, run.scale?.state, run.scale?.workers, run.scale?.processes);
      }
      expect(ready).toBe(true);
      expect(run.scale).toMatchObject({ state: 'ready', from: before!.estimatedIngestRate, to });
      expect(run.scale?.timedOut).toBeUndefined();
      log('ready after', Math.round(((run.scale!.readyAt ?? 0) - (run.scale!.requestedAt ?? 0)) / 1000), 's');
    } finally {
      run.status = 'completed';
      await restoreScale(run, deps);
      log('restore', run.scale?.state, run.log.at(-1)?.message);
    }
    expect(run.scale?.state).toBe('restored');
    expect((await api.groupSize(GROUP))?.estimatedIngestRate).toBe(before!.estimatedIngestRate);
    const tr = Date.now();
    for (let i = 0; i < 60; i++) {
      const s = await api.groupSize(GROUP);
      if (s && s.processes <= before!.processes) break;
      await sleep(15_000);
    }
    log('extra Workers gone after', Math.round((Date.now() - tr) / 1000), 's');
    expect((await api.groupSize(GROUP))?.processes).toBe(before!.processes);
  }, 45 * 60_000);
});
