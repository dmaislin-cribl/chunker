// One engine pass over one run: drain queued commands, step, save. Shared by the backend tick and
// the browser fallback so both behave identically.

import { passFloodGate } from '../alerts/flood.js';
import type { CriblApi } from '../api.js';
import { markAlertSearches } from '../alerts/alertCleanup.js';
import { noteObjects, recordKey, type ObjRecord } from '../stream/streamObjects.js';
import { applyCommand, stepRun, type EngineDeps } from '../engine.js';
import { canDrive } from '../run/migrate.js';
import { needsEngine, SAVE_ERROR_PREFIX, summarize, type RunStore } from '../store.js';
import type { EngineKind, Run, ScaleHold } from '../types.js';
import { errMsg } from '../text.js';
import { quiet, noteQuiet } from './bestEffort.js';

/** KV key of a Worker Group's shared scale-up record. */
export const scaleHoldKey = (group: string) => `scalehold/${group.replace(/[^A-Za-z0-9_.-]/g, '_')}`;

/** Save a heartbeat at least this often even when nothing changed, so the UI can tell the engine is alive. */
export const HEARTBEAT_MS = 60_000;
/** Failed saves within SAVE_FAIL_WINDOW_MS after which the engine stops driving the run. */
export const SAVE_FAIL_LIMIT = 5;
export const SAVE_FAIL_WINDOW_MS = 10 * 60_000;
/** Log lines kept in the slimmed copy saved when the full run can't be. */
export const SLIM_LOG = 40;

/** What `runerr/<runId>` holds after the engine couldn't save a run. */
export interface SaveError {
  count: number;
  first: number;
  at: number;
  message: string;
  /** The engine stopped driving the run (the save kept failing, or a Stop couldn't be saved). */
  halted?: boolean;
  /** A slimmed copy (short log) was saved instead. */
  slimmed?: boolean;
}

export interface DriveOptions {
  api: CriblApi;
  store: RunStore;
  engine: EngineKind;
  now?: () => number;
  canSpend?: (calls: number) => boolean;
  /** The ids the app's searches run as (its app id), for the Usage Group limit. */
  memberIds?: string[];
  /** Search sharing (1.3.90): settings, a shared Search history read, and other runs searching. */
  sharing?: EngineDeps['sharing'];
  otherSearches?: EngineDeps['otherSearches'];
  peers?: EngineDeps['peers'];
}

export async function driveRun(runId: string, opts: DriveOptions): Promise<Run | undefined> {
  const now = opts.now ?? Date.now;
  const loaded = await opts.store.getRun(runId);
  if (!loaded) {
    // Orphaned marker (run deleted): clean it up.
    await opts.store.kv.delete(`active/${opts.engine}/${runId}`);
    return undefined;
  }
  if (loaded.engine !== opts.engine) return loaded;
  // Written by a newer version of the app (this one was downgraded): never change it.
  if (!canDrive(loaded)) return loaded;

  const wasActive = needsEngine(loaded);
  const deps: EngineDeps = {
    api: opts.api,
    now,
    engine: opts.engine,
    canSpend: opts.canSpend,
    memberIds: opts.memberIds,
    sharing: opts.sharing,
    otherSearches: opts.otherSearches,
    peers: opts.peers,
    checkpoint: (r) => opts.store.putRunDoc(r),
    markAlertSearches: (ids, at) => markAlertSearches(opts.store.kv, ids, at),
    noteObjects: (objs, r) => noteObjects(opts.store.kv, objs, r, now()).catch(quiet('driver')),
    // 1.3.134: the run's (or its copy's or schedule's) limit first, then the workspace's flood gate.
    claimAlert: async (rid, key, at, limit) => {
      const c = await opts.store.claimAlert(rid, key, at, limit.max, limit.windowMs, limit.group);
      if (c !== 'new') return c;
      return (await passFloodGate(opts.store, (m) => opts.api.postSystemMessage(m), at)) ? 'new' : 'flood';
    },
    floodGate: (at) => passFloodGate(opts.store, (m) => opts.api.postSystemMessage(m), at),
    routeInUse: (routeId, except) => opts.store.runsUsingRoute(routeId, except),
    outputInUse: (group, outputId, except) => opts.store.runsUsingOutput(group, outputId, except),
    objectRecord: (group, kind, id) => opts.store.kv.get<ObjRecord>(recordKey(group, kind, id)),
    // 1.3.152: shared scale-ups (shared/engine/scale.ts), one record per Worker Group.
    scaleHolds: {
      get: (group) => opts.store.kv.get<ScaleHold>(scaleHoldKey(group)),
      put: (hold) => opts.store.kv.put(scaleHoldKey(hold.group), hold),
      delete: (group) => opts.store.kv.delete(scaleHoldKey(group)),
    },
    lock: async (name, ttlMs) => {
      const holder = `${opts.engine}:${runId}:${now()}`;
      if (!(await opts.store.acquireLease(name, holder, ttlMs, now()))) return undefined;
      return () => opts.store.releaseLease(name, holder).catch(quiet('driver'));
    },
  };

  let run = loaded;
  // Commands are removed only after the run they changed is saved, so a failed save or a killed
  // tick never loses one. appliedCommands keeps a command from being applied twice.
  const { commands, keys } = await opts.store.peekCommands(runId);
  // Split runs go back to back: wait for the previous part to finish (any outcome) before starting.
  if (loaded.after && loaded.status === 'running' && !loaded.chunks.some((c) => c.attempts > 0)) {
    let prev: Run | undefined;
    try {
      prev = await opts.store.getRun(loaded.after);
    } catch (quietErr) {
      noteQuiet('driver', quietErr);
      return loaded; // can't tell whether the previous part is done: don't start early
    }
    if (prev && needsEngine(prev) && !commands.some((c) => c.type === 'stop')) {
      for (const cmd of commands) run = await applyCommand(run, cmd, deps);
      let dirty = commands.length > 0;
      if (!run.log.some((l) => l.message.startsWith('Waiting for'))) {
        run = { ...run, log: [...run.log, { at: now(), level: 'info', message: `Waiting for "${prev.config.name}" to finish before starting.` }], updatedAt: now() };
        dirty = true;
      }
      if (dirty) await opts.store.saveRun(run, { wasActive });
      await opts.store.ackCommands(keys);
      return run;
    }
  }
  for (const cmd of commands) run = await applyCommand(run, cmd, deps);

  const { run: next, changed } = await stepRun(run, deps);
  const heartbeatDue = now() - (loaded.heartbeat?.at ?? 0) >= HEARTBEAT_MS;
  if (changed || commands.length) {
    await saveOrHalt(opts, next, { wasActive, engineChanged: next.engine !== loaded.engine }, commands.some((c) => c.type === 'stop'), now());
  } else if (!needsEngine(next)) {
    // Leftover marker from a save that failed part-way: the run is idle, so stop driving it.
    await opts.store.kv.delete(`active/${opts.engine}/${next.id}`);
  } else if (heartbeatDue) {
    await opts.store.putRunDoc(next);
  }
  await opts.store.ackCommands(keys);
  return next;
}

/**
 * Saves the run. When that fails, the engine must not keep repeating the step's work (searches,
 * alerts) from the last saved copy forever, and a Stop must still win. So a failure is recorded in
 * `runerr/<runId>` (apart from the run); with a Stop pending, or after SAVE_FAIL_LIMIT failures in
 * SAVE_FAIL_WINDOW_MS, a slimmed copy (short log) is tried, and when that fails too the engine stops
 * driving the run: its active marker goes and its summary says where it stands. Rethrows unless the
 * slimmed copy was saved.
 */
async function saveOrHalt(opts: DriveOptions, run: Run, saveOpts: { wasActive: boolean; engineChanged?: boolean }, stopping: boolean, now: number): Promise<void> {
  try {
    await opts.store.saveRun(run, saveOpts);
    return;
  } catch (e) {
    const message = errMsg(e);
    const kv = opts.store.kv;
    const key = `${SAVE_ERROR_PREFIX}${run.id}`;
    const prev = await kv.get<SaveError>(key).catch(quiet('driver'));
    const fresh = prev && now - prev.at < SAVE_FAIL_WINDOW_MS;
    const err: SaveError = { count: fresh ? prev.count + 1 : 1, first: fresh ? prev.first : now, at: now, message };
    if (stopping || err.count >= SAVE_FAIL_LIMIT) {
      const slim: Run = {
        ...run,
        log: [...run.log.slice(-SLIM_LOG), { at: now, level: 'error', message: `The engine couldn't save this run (${message}), so it saved it with only the last ${SLIM_LOG} log lines.` }],
      };
      try {
        await opts.store.saveRun(slim, saveOpts);
        await kv.put(key, { ...err, slimmed: true }).catch(quiet('driver'));
        return;
      } catch (quietErr) {
        noteQuiet('driver', quietErr);
        err.halted = true;
        await kv.delete(`active/${opts.engine}/${run.id}`).catch(quiet('driver'));
        await kv.put(`runs/sum/${run.id}`, summarize(run)).catch(quiet('driver'));
      }
    }
    await kv.put(key, err).catch(quiet('driver'));
    throw e;
  }
}
