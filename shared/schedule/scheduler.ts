// Starts due schedules. Called by the server-side engine at the top of every tick, before it drives
// runs, so a run a schedule starts is driven in the same tick.

import { lastGoodEnd, nextAfter, runFor, validateSchedule, type Schedule } from './schedules.js';
import { maxChunksOf } from '../run/chunkLimit.js';
import { COPY_POLL_SECONDS, behindMessage, copyRunFor, copyStep, isCopy, validateCopy, type CopySpec } from './copies.js';
import type { SystemMessage } from '../alerts/notify.js';
import { validateConfig } from '../run/runs.js';
import { LATE_WAKE_PREFIX, needsEngine, type RunStore } from '../store.js';
import { errMsg } from '../text.js';
import { noteQuiet, quiet } from '../app/bestEffort.js';

export interface FireResult {
  started: string[];
  errors: string[];
}

/**
 * For each due schedule: take its lease, re-read it, start the run for that start time (unless a
 * run with the same deterministic id already exists), then advance or finish the schedule.
 * `canSpend` stops early when the tick's API budget runs low; anything left fires next tick.
 */
export async function fireDueSchedules(store: RunStore, opts: { now: number; holder: string; canSpend: () => boolean; leaseMs: number; notify?: (m: SystemMessage) => Promise<void> }): Promise<FireResult> {
  const out: FireResult = { started: [], errors: [] };
  const due = await store.dueSchedules(Math.floor(opts.now / 1000));
  for (const d of due) {
    if (!opts.canSpend()) break;
    if (d.id.startsWith(LATE_WAKE_PREFIX)) {
      // A finished run's late recount is due: hand it to the engine, then drop the marker.
      try {
        const run = await store.getRun(d.id.slice(LATE_WAKE_PREFIX.length));
        if (run?.lateCheck?.state === 'pending') await store.kv.put(`active/${run.engine}/${run.id}`, run.updatedAt);
        await store.kv.delete(d.key);
      } catch (e) {
        out.errors.push(`${d.id}: ${errMsg(e)}`);
      }
      continue;
    }
    const lease = `schedule-${d.id}`;
    if (!(await store.acquireLease(lease, opts.holder, opts.leaseMs, opts.now))) continue;
    try {
      const s = await store.getSchedule(d.id);
      if (!s || !s.enabled || s.nextAt !== d.at) {
        // Stale marker (deleted, turned off, or already advanced). If the schedule moved on but its
        // new marker was never written, write it, or the schedule would never fire again.
        if (s) await store.ensureScheduleMarker(s);
        await store.kv.delete(d.key);
        continue;
      }
      const prev = { nextAt: s.nextAt, enabled: s.enabled };
      if (isCopy(s)) {
        await fireCopy(store, s, d.at, prev, opts, out);
        continue;
      }
      const next: Schedule = { ...s, updatedAt: opts.now };
      const problems = validateSchedule({ ...s, mode: s.mode, startAt: d.at }, await store.settings(), -Infinity).filter((e) => !/in the past/.test(e));
      if (problems.length) {
        next.enabled = false;
        next.lastError = `Not started at ${new Date(d.at * 1000).toISOString()}: ${problems.join(' ')} The schedule was turned off.`;
        await store.saveSchedule(next, prev);
        out.errors.push(`${s.id}: ${problems.join(' ')}`);
        continue;
      }
      // continueFromLastGood: start where the previous run stopped completing chunks, once it has finished.
      let from: number | undefined;
      if (s.mode === 'repeat' && s.continueFromLastGood && s.lastRunId) {
        const prevRun = await store.getRun(s.lastRunId);
        const until = prevRun ? lastGoodEnd(prevRun) : undefined;
        if (prevRun && until !== undefined) {
          next.lastGood = { runId: prevRun.id, until };
          // Never so far back that the run would pass Settings' chunk limit.
          if (until < prevRun.config.latest) from = Math.max(until, d.at - (s.lagSeconds ?? 0) - maxChunksOf(await store.settings()) * s.config.chunkSeconds);
        }
      }
      const run = runFor(s, d.at, from);
      const existing = await store.getRun(run.id);
      if (!existing) await store.saveRun(run);
      // Saved on an earlier tick that failed part-way: make sure the engine can find it.
      else if (needsEngine(existing)) await store.kv.put(`active/${existing.engine}/${existing.id}`, existing.updatedAt);
      next.lastAt = d.at;
      next.lastRunId = run.id;
      next.lastError = undefined;
      next.runIds = [run.id, ...s.runIds.filter((r) => r !== run.id)].slice(0, 50);
      next.nextAt = nextAfter(s, d.at);
      if (next.nextAt === undefined) next.enabled = false;
      await store.saveSchedule(next, prev);
      out.started.push(run.id);
    } catch (e) {
      out.errors.push(`${d.id}: ${errMsg(e)}`);
    } finally {
      await store.releaseLease(lease, opts.holder).catch(quiet('scheduler'));
    }
  }
  return out;
}

/**
 * One check of a copy (shared/schedule/copies.ts): move its copied-up-to mark past what the last run
 * completed, start a run over the next complete windows (one at a time), alert when it falls behind,
 * and delete its older finished runs (the runs only; the copied data stays).
 */
async function fireCopy(store: RunStore, s: Schedule & { copy: CopySpec }, at: number, prev: Pick<Schedule, 'nextAt' | 'enabled'>, opts: { now: number; notify?: (m: SystemMessage) => Promise<void> }, out: FireResult): Promise<void> {
  const settings = await store.settings();
  // 1.3.152: a failed read of the run in flight is not "no run": starting another would copy the same windows
  // twice. Check again in a minute instead; only a run that is really gone counts as none.
  let last: Awaited<ReturnType<RunStore['getRun']>>;
  if (s.copy.runId) {
    try {
      last = await store.getRun(s.copy.runId);
    } catch (e) {
      noteQuiet('scheduler', e);
      await store.saveSchedule({ ...s, nextAt: at + COPY_POLL_SECONDS, updatedAt: opts.now }, prev);
      return;
    }
  }
  const step = copyStep(s, at, last, opts.now, { maxBackfillSeconds: maxChunksOf(settings) * s.config.chunkSeconds });
  const next: Schedule & { copy: CopySpec } = { ...s, copy: step.spec, nextAt: step.nextAt, lastError: undefined, updatedAt: opts.now };
  if (step.range) {
    const run = copyRunFor(s, at, step.range, opts.now);
    const problems = [...validateCopy(next.copy, s.config), ...validateConfig(run.config, settings).filter((e) => !/end time|in the future|chunks\. The limit/.test(e))];
    if (problems.length) {
      next.enabled = false;
      next.lastError = `Not started at ${new Date(at * 1000).toISOString()}: ${problems.join(' ')} The copy was paused.`;
      next.copy = { ...s.copy };
      await store.saveSchedule(next, prev);
      out.errors.push(`${s.id}: ${problems.join(' ')}`);
      return;
    }
    if (!(await store.getRun(run.id))) await store.saveRun(run);
    next.lastAt = at;
    next.lastRunId = run.id;
    next.runIds = [run.id, ...s.runIds.filter((r) => r !== run.id && !step.prune.includes(r))].slice(0, 200);
    out.started.push(run.id);
  }
  await store.saveSchedule(next, prev);
  for (const id of step.prune) {
    const r = await store.getRun(id).catch(quiet('scheduler'));
    if (!r || ['completed', 'completed_with_errors', 'failed', 'canceled'].includes(r.status)) await store.deleteRun(id, { archive: false }).catch(quiet('scheduler'));
  }
  if (step.alertBehind && opts.notify) await opts.notify(behindMessage(next, next.copy.behindWindows ?? step.behind, at)).catch(quiet('scheduler'));
}
