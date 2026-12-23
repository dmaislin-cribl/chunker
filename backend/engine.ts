// Server-side run engine. Runs on Cribl-managed compute, so runs keep going with no browser open.
//
// Triggers (all land in onRequest):
//   - cron (config/schedules.yml, every minute): body { scheduleId, scheduledFor }. Each tick also
//     starts any of the app's own scheduled runs that are due (shared/schedule/scheduler.ts)
//   - the UI, right after it creates a run or queues a command: POST { kick: true },
//     sent with `Prefer: respond-async` so the browser doesn't wait
//   - the UI's capability probe: GET  -> { ok, app, engineVersion }
//
// The handler is idempotent: a redelivered cron occurrence, or a tick overlapping a kick, only
// re-reads state and either takes the lease or exits.

import { passFloodGate } from '../shared/alerts/flood.js';
import { ApiError, CallBudget, CriblApi, isTerminalJobStatus } from '../shared/api.js';
import { driveRun } from '../shared/app/driver.js';
import { isSearching } from '../shared/engine/sharing.js';
import { SHARING_JOBS, SharingPeers, sharingSettings } from '../shared/plan/sharing.js';
import { ApiStats, HEALTH_KEY, HEALTH_QUIET_KEPT, nextHealth, waitingReason, type EngineHealth, type WaitingRun } from '../shared/app/health.js';
import { fireDueSchedules } from '../shared/schedule/scheduler.js';
import { cleanupAlertSearches, isAlertCleanupMinute } from '../shared/alerts/alertCleanup.js';
import { isSweepMinute, sweepStreamObjects } from '../shared/stream/streamObjects.js';
import { KvStore, RunStore } from '../shared/store.js';
import { BenchStore } from '../shared/bench/benchStore.js';
import { driveBenchmarks } from '../shared/engine/benchmark.js';
import type { Benchmark } from '../shared/bench/benchmark.js';
import { accessAreasOf, runAccessCheck } from '../shared/app/accessCheck.js';
import { API_BASE, APP_ID, CALL_BUDGET_PER_TICK, CALL_LIMIT_TTL_MS, callBudgetFor, ENGINE_VERSION, LEASE_TTL_MS, TICK_WORK_MS } from './env.js';
import { errMsg } from '../shared/text.js';
import { quiet, quietFailures } from '../shared/app/bestEffort.js';

interface Context {
  appId: string;
  invocationId?: string;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The workspace's backend call limit, reused for CALL_LIMIT_TTL_MS (module scope lives while the
 * runtime keeps this endpoint warm; a cold start reads it again, one call). */
let callLimit: { value?: number; at: number } | undefined;
/** Until then, ticks use CALL_BUDGET_PER_TICK: a tick was throttled outside Cribl Search. */
let throttledUntil = 0;
/** Search sharing (1.3.90): kept across ticks while this instance is warm. */
let sharingPeers: SharingPeers | undefined;

/** For tests: forget the cached limit and any backoff. */
export function resetCallLimit(): void {
  callLimit = undefined;
  throttledUntil = 0;
}

/** Raises the tick's budget to what the workspace allows (one call when not cached). */
async function applyWorkspaceLimit(api: CriblApi, budget: CallBudget, now: number): Promise<void> {
  if (now < throttledUntil) return;
  if (!callLimit || now < callLimit.at || now - callLimit.at >= CALL_LIMIT_TTL_MS) {
    const value = await api.appCallLimit().catch(quiet('backend/engine'));
    callLimit = { value, at: now };
  }
  budget.limit = Math.max(budget.limit, callBudgetFor(callLimit.value));
}

export async function onRequest(request: Request, context: Context): Promise<Response> {
  if (request.method === 'GET') {
    // 1.3.148: `?access=datasets,jobs,…` adds the wizard's access check: one read-only GET per area, made
    // with the app's own grants (what runs use). Statuses only; no bodies are returned.
    const areas = accessAreasOf(new URL(request.url, 'https://leader.local').searchParams.get('access'));
    const access = areas.length ? await runAccessCheck((u, i) => fetch(u, i), API_BASE, areas) : undefined;
    return json({ ok: true, app: APP_ID, engineVersion: ENGINE_VERSION, now: Date.now(), ...(access ? { access } : {}) });
  }

  // The UI's job actions: cancel or delete the app's own searches (the server-side engine's, owned by
  // the app, which a user's browser may not be allowed to touch). Only jobs Cribl tags with this app's id.
  const action = await request.clone().json().catch(quiet('backend/engine')) as { jobAction?: unknown; jobIds?: unknown } | undefined;
  if (action?.jobAction === 'cancel' || action?.jobAction === 'delete') {
    return json(await jobAction(action.jobAction, action.jobIds, context.appId));
  }

  const started = Date.now();
  const budget = new CallBudget(CALL_BUDGET_PER_TICK);
  const stats = new ApiStats();
  const counted = stats.wrap((u, i) => fetch(u, i));
  const api = new CriblApi(counted, API_BASE, budget);
  const store = new RunStore(new KvStore(counted, API_BASE, budget));
  const bench = new BenchStore(store.kv);
  const holder = context.invocationId ?? `tick-${started}-${Math.random().toString(36).slice(2, 8)}`;

  // Scheduled runs first (one KV list call when nothing is due), so a run a schedule starts is
  // driven in this same tick.
  const fired = await fireDueSchedules(store, { now: started, holder, leaseMs: LEASE_TTL_MS, canSpend: () => budget.remaining >= 16, notify: async (m) => { if (await passFloodGate(store, (n) => api.postSystemMessage(n), started)) await api.postSystemMessage(m); } }).catch((e) => ({
    started: [] as string[],
    errors: [`schedules: ${errMsg(e)}`],
  }));
  if (fired.started.length || fired.errors.length) console.info('schedules', fired);

  // Every 10 minutes: delete the app's alert saved searches that no alert used for 30 minutes, so
  // they don't keep searching every 5 minutes (they are created again when an alert needs one).
  // It runs after the runs, from what is left of the call budget, so it never slows a run.
  // The Health document write after the runs takes two calls; keep them.
  const HEALTH_WRITE_CALLS = 2;
  const cleanup = async () => {
    // 1.3.93: the Stream cleanup rules (Settings), one Worker Group per sweep, only when Settings let it act by itself.
    if (isSweepMinute(started)) {
      await sweepStreamObjects(api, store, started, budget.remaining - HEALTH_WRITE_CALLS)
        .then((r) => ('removed' in r && (r.removed.length || r.hold || r.error)) && console.info('stream cleanup', r))
        .catch((e) => console.warn('stream cleanup failed', { error: errMsg(e) }));
    }
    if (!isAlertCleanupMinute(started)) return;
    await cleanupAlertSearches(api, store.kv, started, budget.remaining - HEALTH_WRITE_CALLS)
      .then((r) => (r.deleted.length || r.errors.length) && console.info('alert searches cleanup', r))
      .catch((e) => console.warn('alert searches cleanup failed', { error: errMsg(e) }));
  };

  // Cheap idle path: one KV list call per minute when nothing is running. 1.3.108: a refused list (the
  // limiter's 429) ends the tick quietly, after the cleanup, instead of failing it with a 500.
  const active = await store.activeRunIds('backend').catch((e: unknown) => (e instanceof Error ? e : new Error(String(e))));
  if (active instanceof Error) {
    await cleanup();
    return json({ ok: false, error: `Could not list the runs: ${active.message}`, scheduled: fired.started, calls: budget.used }, 202);
  }
  // Benchmarks (1.3.117): driven with the runs, one list call per tick.
  let benchIds = await bench.activeIds().catch(quiet('backend/engine', [] as string[]));
  if (!active.length && !benchIds.length) {
    await cleanup();
    return json({ ok: true, idle: true, scheduled: fired.started, calls: budget.used });
  }

  if (!(await store.acquireLease('backend', holder, LEASE_TTL_MS))) {
    return json({ ok: true, skipped: 'another tick is running' }, 202);
  }
  // Busy tick: use what the workspace allows (Leader requests limit), not only the safe 25 (1.3.59).
  await applyWorkspaceLimit(api, budget, started);

  let passes = 0;
  let driven = 0;
  const errors: string[] = [];
  const waiting = new Map<string, WaitingRun>();
  try {
    const settings = await store.settings();
    const pollMs = Math.max(5, settings.backendPollSeconds) * 1000;
    // Search sharing (1.3.90): one Search history read a minute for every run of the tick.
    const sharing = sharingSettings(settings);
    const read = () => api.listJobs({ limit: SHARING_JOBS }).then((r) => r.items);
    const peers = (sharingPeers ??= new SharingPeers(read, [context.appId]));
    peers.setRead(read);
    const benchCache = new Map<string, Benchmark>();
    for (;;) {
      // A refused list (the callback limiter's 429) ends this tick's passes; the next tick goes on.
      const ids = passes === 0 ? active : await store.activeRunIds('backend').catch((e: unknown) => {
        errors.push(`listing active runs: ${errMsg(e)}`);
        return [] as string[];
      });
      if (!ids.length && !benchIds.length) break;
      passes++;
      if (benchIds.length) {
        const r = await driveBenchmarks({ api, store, bench, now: () => Date.now(), canSpend: (n) => budget.remaining - n >= 4 + HEALTH_WRITE_CALLS, otherSearches: () => (budget.remaining >= 8 + HEALTH_WRITE_CALLS ? peers.otherSearches() : Promise.resolve(undefined)) }, { ids: benchIds, cache: benchCache });
        benchIds = r.active;
        driven += r.driven;
        errors.push(...r.errors);
      }
      // Start from a different run each pass, so one busy run can't use the whole call budget
      // every tick and starve the others.
      const offset = ids.length ? (Math.floor(started / 60_000) + passes) % ids.length : 0;
      for (const id of [...ids.slice(offset), ...ids.slice(0, offset)]) {
        // Keep room for the Health write at the end of the tick (it counts toward the budget too).
        if (budget.remaining < 6 + HEALTH_WRITE_CALLS) break;
        try {
          const run = await driveRun(id, { api, store, engine: 'backend', memberIds: [context.appId], canSpend: (n) => budget.remaining - n >= 4 + HEALTH_WRITE_CALLS, sharing, otherSearches: () => (budget.remaining >= 8 + HEALTH_WRITE_CALLS ? peers.otherSearches() : Promise.resolve(undefined)), peers: peers.peers });
          if (run) peers.seen(run.id, isSearching(run), ids);
          driven++;
          const why = run && waitingReason(run, Date.now());
          if (why) waiting.set(run.id, { id: run.id, name: run.config.name, why });
          else waiting.delete(id);
        } catch (e) {
          const msg = errMsg(e);
          errors.push(`${id}: ${msg}`);
          console.error('engine pass failed', { runId: id, error: msg });
        }
      }
      if (budget.remaining < 10 || Date.now() + pollMs > started + TICK_WORK_MS) break;
      await sleep(pollMs);
    }
  } finally {
    // The tick ends well inside the lease's TTL, so it still holds it: one delete, no read.
    await store.releaseLease('backend', holder, Date.now() - started < LEASE_TTL_MS - 10_000).catch(quiet('backend/engine'));
  }
  await cleanup();
  // A 429/503 outside Cribl Search (KV, Stream, settings) is most likely the callback limiter itself:
  // fall back to the safe budget for a while.
  if (Object.entries(stats.byClass).some(([cls, st]) => cls !== 'search' && (st?.throttled ?? 0) > 0)) throttledUntil = Date.now() + CALL_LIMIT_TTL_MS;
  const tick = { passes, driven, calls: budget.used, budget: budget.limit, ms: Date.now() - started, scheduled: fired.started.length };
  // One structured line per tick, searchable in the app's logs.
  console.info('tick complete', { ...tick, errors: errors.length, api: stats.byClass });
  if (driven) {
    // The Health page's document: two KV calls, only on ticks that drove runs.
    try {
      const prev = await store.kv.get<EngineHealth>(HEALTH_KEY);
      await store.kv.put(HEALTH_KEY, nextHealth(prev, { at: Date.now(), tick, api: stats.byClass, waiting: [...waiting.values()], engineVersion: ENGINE_VERSION, quiet: quietFailures().slice(0, HEALTH_QUIET_KEPT), newErrors: [...fired.errors, ...errors] }));
    } catch (e) {
      console.error('health write failed', { error: errMsg(e) });
    }
  }
  return json({ ok: errors.length === 0 && !fired.errors.length, passes, driven, scheduled: fired.started, calls: budget.used, errors: [...fired.errors, ...errors] });
}

/** At most this many jobs per request (each takes about three calls). */
const JOB_ACTION_MAX = 4;

async function jobAction(kind: 'cancel' | 'delete', ids: unknown, platformId: string): Promise<{ ok: boolean; results: Array<{ id: string; done: boolean; status?: string; error?: string }> }> {
  const budget = new CallBudget(CALL_BUDGET_PER_TICK);
  const api = new CriblApi((u, i) => fetch(u, i), API_BASE, budget);
  const mine = new Set([platformId, platformId?.replace(/^__dev__/, ''), APP_ID].filter(Boolean));
  const list = Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string' && /^[\w.-]{1,80}$/.test(x)).slice(0, JOB_ACTION_MAX) : [];
  const results = [];
  for (const id of list) {
    try {
      const job = await api.getJob(id).catch((e) => (e instanceof ApiError && e.status === 404 ? undefined : Promise.reject(e)));
      if (!job) { results.push({ id, done: true, status: 'gone' }); continue; }
      if (!job.appId || !mine.has(job.appId)) { results.push({ id, done: false, error: 'Not a search this app started.' }); continue; }
      const status = isTerminalJobStatus(job.status) ? job.status : await api.cancelAndWait(id, 6000);
      if (kind === 'delete' && status !== 'gone') {
        await api.deleteJob(id);
        results.push({ id, done: true, status: 'deleted' });
      } else {
        results.push({ id, done: status === 'gone' || isTerminalJobStatus(status), status });
      }
    } catch (e) {
      results.push({ id, done: false, error: errMsg(e) });
    }
  }
  return { ok: true, results };
}
