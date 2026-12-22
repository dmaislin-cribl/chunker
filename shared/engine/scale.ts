// 1.3.127: Scale up for this run (shared/stream/groupScale.ts). Before the first chunk the engine sends the
// Cribl-managed group back with a bigger estimatedIngestRate and waits until the new Workers are
// healthy, on the group's config version and steady; the Collector setup runs meanwhile. When the run
// ends (finished, failed or stopped), or at its safety deadline, it puts the original size back, unless
// someone changed the size since (their change wins). Live (demo, 2026-12-21): 1024 → 2048 added a
// third Worker (9 processes) about 260 seconds after the PATCH.
import { SCALE_MAX_HOURS, SCALE_POLL_MS, SCALE_READY_MS, SCALE_RESTORE_TRIES, SCALE_STEADY_MS, jobLimitsOf, mbpsOf, processesFor, restoreOwed, restorePlan, slotsOf, workersReady } from '../stream/groupScale.js';
import type { Run } from '../types.js';
import { CONCURRENCY_LIMIT } from '../plan/searchCapacity.js';
import { type EngineDeps, errMessage, log } from './core.js';
import { numText } from '../text.js';
import { quiet } from '../app/bestEffort.js';
import { scaleTaskId, taskApproved } from '../stream/cleanupPlan.js';

const size = (rate: number) => `${mbpsOf(rate)} MB/s (${numText(rate)} GB a day)`;

/** The run asked to scale up and the engine hasn't finished that yet. */
export function scalePending(run: Run): boolean {
  const want = run.config.delivery === 'collect' ? run.config.collect?.scale : undefined;
  if (!want) return false;
  const s = run.scale;
  return !s || s.state === 'pending' || s.state === 'waiting';
}

/**
 * One step of the scale-up. Returns true once chunks may start (ready, skipped, or started anyway after
 * SCALE_READY_MS). Never throws: a failed resize logs, and the run goes on at the size it has.
 */
export async function stepScale(run: Run, deps: EngineDeps): Promise<boolean> {
  const want = run.config.collect?.scale;
  const group = run.config.collect?.group;
  if (!want || !group) return true;
  const now = deps.now();
  if (run.scale && (run.scale.retryAt ?? 0) > now && run.scale.state === 'pending') return false;
  if (run.scale && run.scale.state === 'waiting' && (run.scale.checkedAt ?? 0) + SCALE_POLL_MS > now) return false;
  if (deps.canSpend && !deps.canSpend(3)) return false;
  try {
    if (!run.scale || run.scale.state === 'pending') {
      const sz = await deps.api.groupSize(group);
      if (!sz?.managed || !sz.estimatedIngestRate) {
        run.scale = { group, from: sz?.estimatedIngestRate ?? 0, to: want.to, state: 'skipped', note: `${group} is not a Cribl-managed group, so its size can't be changed from here.` };
        log(run, now, 'warn', `Scale up skipped: ${run.scale.note} The run goes on at the size it has.`);
        return true;
      }
      if (run.scale?.requestedAt && run.scale.from && sz.estimatedIngestRate === want.to) {
        // The engine stopped right after its resize, or the resize answered with an error but went
        // through: carry on waiting, the original size is still owed.
        run.scale.applied = true;
        run.scale.state = 'waiting';
        run.scale.checkedAt = now;
        return false;
      }
      if (sz.estimatedIngestRate >= want.to) {
        run.scale = { group, from: sz.estimatedIngestRate, to: want.to, state: 'skipped', note: `${group} is already ${size(sz.estimatedIngestRate)}.` };
        log(run, now, 'info', `Scale up not needed: ${run.scale.note}`);
        await fill(run, deps, sz.processes, now);
        return true;
      }
      const hours = Math.min(48, Math.max(1, want.maxHours ?? SCALE_MAX_HOURS));
      run.scale = { group, from: sz.estimatedIngestRate, to: want.to, state: 'pending', ...(run.scale?.tries ? { tries: run.scale.tries } : {}), before: sz.processes, target: processesFor(want.to) ?? 0, requestedAt: now, restoreBy: now + hours * 3_600_000 };
      // Saved before the write, so a crash right after it still owes the restore.
      run.scale.applied = true;
      await deps.checkpoint?.(run);
      await deps.api.resizeGroup(group, want.to);
      run.scale.state = 'waiting';
      run.scale.checkedAt = now;
      log(run, now, 'info', `Scaling Worker Group ${group} up from ${size(run.scale.from)} to ${size(want.to)} for this run. The first chunk starts once the new Workers are healthy (usually a few minutes). The original size is put back when the run ends, or by ${new Date(run.scale.restoreBy!).toISOString().slice(0, 16).replace('T', ' ')} UTC at the latest.`);
      return false;
    }
    const s = run.scale;
    s.checkedAt = now;
    const [ws, version] = await Promise.all([deps.api.groupWorkers(group), deps.api.groupConfigVersion(group).catch(quiet('engine/scale'))]);
    const r = workersReady(ws, s.target ?? 0, s.before ?? 0, version);
    const grew = r.processes !== s.processes || r.healthy !== s.workers;
    s.processes = r.processes;
    s.workers = r.healthy;
    if (grew) log(run, now, 'info', `Worker Group ${group}: ${r.healthy} healthy ${r.healthy === 1 ? 'Worker' : 'Workers'}, ${r.processes} Worker Processes${s.target ? ` of ${s.target}` : ''}.`);
    if (!r.ready) {
      delete s.steadySince;
      if (now - (s.requestedAt ?? now) < SCALE_READY_MS) return false;
      s.state = 'ready';
      s.timedOut = true;
      s.readyAt = now;
      log(run, now, 'warn', `The new Workers in ${group} were not all ready after ${Math.round(SCALE_READY_MS / 60_000)} minutes (${r.processes} Worker Processes${s.target ? ` of ${s.target}` : ''}), so the run starts now. More Workers join as Cribl.Cloud adds them.`);
      await fill(run, deps, Math.max(r.processes, s.target ?? 0), now);
      return true;
    }
    s.steadySince ??= now;
    if (now - s.steadySince < SCALE_STEADY_MS) return false;
    s.state = 'ready';
    s.readyAt = now;
    log(run, now, 'info', `Worker Group ${group} is ready at ${size(s.to)}: ${r.healthy} healthy Workers, ${r.processes} Worker Processes, after ${Math.round((now - (s.requestedAt ?? now)) / 1000)} seconds.`);
    await fill(run, deps, r.processes, now);
    return true;
  } catch (e) {
    const msg = errMessage(e);
    const s = run.scale;
    if (s && s.state === 'pending' && s.applied) {
      // The PATCH itself failed: nothing to put back. Try again once, then go on without it.
      s.applied = false;
      s.tries = (s.tries ?? 0) + 1;
      if (s.tries < 2) {
        s.retryAt = now + SCALE_POLL_MS;
        log(run, now, 'warn', `Could not scale ${group} up (${msg}). Trying again in ${SCALE_POLL_MS / 1000} seconds.`);
        return false;
      }
      s.state = 'failed';
      s.error = msg;
      log(run, now, 'warn', `Could not scale ${group} up (${msg}). The run goes on at ${size(s.from)}.`);
      return true;
    }
    if (!s) {
      run.scale = { group, from: 0, to: want.to, state: 'failed', error: msg };
      log(run, now, 'warn', `Could not read ${group}'s size to scale it up (${msg}). The run goes on at the size it has.`);
      return true;
    }
    // A read failed while waiting: look again at the next step.
    s.error = msg;
    return false;
  }
}

/** Raises the run's Collector runs at a time to fill the slots (RunConfig.collect.scale.fill). */
async function fill(run: Run, deps: EngineDeps, processes: number, now: number): Promise<void> {
  if (!run.config.collect?.scale?.fill || !run.config.collect.group) return;
  const limits = await deps.api.jobLimits(run.config.collect.group).catch(() => jobLimitsOf(undefined));
  const want = Math.min(CONCURRENCY_LIMIT, slotsOf(processes, limits).jobsToFill);
  if (want <= run.config.concurrency) return;
  if (run.scale) run.scale.concurrencyFrom = run.config.concurrency;
  log(run, now, 'info', `${want} Collector runs at a time (was ${run.config.concurrency}), to fill the ${slotsOf(processes, limits).slots} task slots of ${processes} Worker Processes.`);
  run.config.concurrency = want;
}

/** Due now: the run ended, or the safety deadline passed while it still runs or is paused. */
export function scaleRestoreDue(run: Run, now: number, terminal: boolean): boolean {
  const s = run.scale;
  if (!restoreOwed(s)) return false;
  if ((s!.retryAt ?? 0) > now) return false;
  // 1.3.134: at the run's end only once approved; the safety limit chosen at Start applies regardless.
  return (terminal && taskApproved(run, scaleTaskId(s!.group))) || (s!.restoreBy !== undefined && now >= s!.restoreBy);
}

/** Puts the original size back (never over someone else's change). Retries; then leaves it for the user. */
export async function restoreScale(run: Run, deps: EngineDeps): Promise<void> {
  const s = run.scale;
  if (!s || !restoreOwed(s)) return;
  const now = deps.now();
  const early = s.restoreBy !== undefined && now >= s.restoreBy && run.status !== 'completed' && run.status !== 'completed_with_errors' && run.status !== 'failed' && run.status !== 'canceled';
  s.state = 'restoring';
  try {
    const sz = await deps.api.groupSize(s.group);
    const plan = restorePlan(s, sz?.estimatedIngestRate);
    if (plan === 'changed') {
      s.state = 'kept';
      s.applied = false;
      s.note = `Someone changed ${s.group}'s size to ${sz?.estimatedIngestRate ? size(sz.estimatedIngestRate) : 'another size'} while the run ran, so the app left it as it is.`;
      log(run, now, 'warn', `Scale up: ${s.note}`);
      return;
    }
    if (plan === 'restore') await deps.api.resizeGroup(s.group, s.from);
    s.state = 'restored';
    s.applied = false;
    s.restoredAt = now;
    delete s.error;
    delete s.retryAt;
    if (early && s.concurrencyFrom !== undefined && run.config.concurrency > s.concurrencyFrom) run.config.concurrency = s.concurrencyFrom;
    log(run, now, 'info', early
      ? `Put Worker Group ${s.group} back to ${size(s.from)}: the run's safety deadline passed while it still runs. It goes on at the original size.`
      : `Put Worker Group ${s.group} back to ${size(s.from)}. Cribl.Cloud removes the extra Workers over the next few minutes.`);
  } catch (e) {
    const msg = errMessage(e);
    s.restoreTries = (s.restoreTries ?? 0) + 1;
    s.error = msg;
    if (s.restoreTries >= SCALE_RESTORE_TRIES) {
      s.state = 'failed';
      log(run, now, 'error', `Could not put Worker Group ${s.group} back to ${size(s.from)} after ${s.restoreTries} tries (${msg}). Set it in Stream: Worker Group Settings, or use Put size back on the run page.`);
      return;
    }
    s.state = 'ready';
    s.retryAt = now + Math.min(10 * 60_000, SCALE_POLL_MS * 2 ** s.restoreTries);
    log(run, now, 'warn', `Could not put Worker Group ${s.group} back to ${size(s.from)} yet (${msg}). Trying again.`);
  }
}
