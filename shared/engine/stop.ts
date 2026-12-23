// Stopping a run: the user's Stop command, and a run whose search was canceled outside the app.
import { leafChunks } from '../run/chunking.js';
import { resumable } from '../run/resume.js';
import type { Run } from '../types.js';
import { rememberCancel } from './chunks.js';
import { type EngineDeps, isChunkTerminal, log } from './core.js';
import { failBatch } from './delivery.js';

/**
 * Cancels every search the run has in flight, marks what hasn't finished as canceled and ends the run
 * canceled. Cancels that fail, or don't fit this step's call budget, are retried on later steps.
 */
export async function stopRun(run: Run, deps: EngineDeps, now: number, message: string): Promise<void> {
  const cancel = async (id: string) => {
    if (deps.canSpend && !deps.canSpend(1)) rememberCancel(run, id, now);
    else if (!(await deps.api.cancelJob(id))) rememberCancel(run, id, now);
  };
  for (const c of run.chunks) {
    if (c.status === 'running' || c.status === 'launching') {
      if (c.jobId) await cancel(c.jobId);
      // 1.3.80: cut off part-way. A tagged export keeps the attempt's tag, as a failure does, so Retry
      // counts what it wrote and writes only the rest; other deliveries ask before running it again.
      c.stoppedMidway = now;
      if (resumable(run.config) && c.cacheTag) {
        c.skipTags = [...new Set([...(c.skipTags ?? []), c.cacheTag])];
        c.keptTags = [...new Set([...(c.keptTags ?? []), c.cacheTag])];
        delete c.cacheTag;
      }
    }
    if (!isChunkTerminal(c)) {
      c.status = 'canceled';
      c.completedAt = now;
      delete c.notBefore;
    }
  }
  if (run.cache) {
    if (run.cache.verifyJobId) await cancel(run.cache.verifyJobId);
    if (run.cache.send === 'running' && run.cache.sendJobId) await cancel(run.cache.sendJobId);
    for (const b of run.cache.deliveries ?? []) {
      if (b.status !== 'running') continue;
      if (b.jobId) await cancel(b.jobId);
      failBatch(b, now, 'Canceled while delivering. Some events may already have been delivered.');
    }
    if (run.cache.verify === 'running') run.cache.verify = 'pending';
    if (run.cache.send === 'running') {
      run.cache.send = 'failed';
      run.cache.error = 'Canceled while sending. Some events may already have been delivered.';
    }
    delete run.cache.verifyJobId;
    run.cache.sendRequested = false;
  }
  // Count checks in flight end with the run.
  for (const c of run.chunks) if (c.check?.jobId) { await cancel(c.check.jobId); delete c.check.jobId; }
  // 1.3.152: and so does every side search: resume counts, the trial, the restore check, the late recount,
  // the Lake arrival check and the data-start probe.
  await cancelSideSearches(run.chunks, cancel);
  if (run.trial?.jobId) { await cancel(run.trial.jobId); delete run.trial.jobId; }
  if (run.restore) {
    if (run.restore.countJob) { await cancel(run.restore.countJob); delete run.restore.countJob; }
    for (const id of Object.values(run.restore.statusJobs ?? {})) await cancel(id);
    delete run.restore.statusJobs;
  }
  for (const t of run.arrivalCheck?.targets ?? []) if (t.jobId) { await cancel(t.jobId); delete t.jobId; }
  // An unanswered probe counts as "there may be older data", so nothing is skipped on a guess later.
  if (run.dataProbe?.jobId) { await cancel(run.dataProbe.jobId); run.dataProbe = { at: run.dataProbe.at, before: run.dataProbe.before, found: true }; }
  if (run.countCheck && (run.countCheck.state === 'pending' || run.countCheck.state === 'running')) { run.countCheck.state = 'skipped'; run.countCheck.finishedAt = now; }
  run.status = 'canceled';
  run.finishedAt = now;
  const left = run.pendingCancels?.length ?? 0;
  log(run, now, 'info', `${message}${left ? ` ${left} ${left === 1 ? 'search' : 'searches'} could not be canceled yet; the engine keeps trying.` : ''}`);
}

/** Cancels the chunks' own side searches (resume count, event ID sample, late recount) and forgets them. */
async function cancelSideSearches(chunks: Run['chunks'], cancel: (id: string) => Promise<void>): Promise<void> {
  for (const c of chunks) {
    if (c.resume?.jobId) { await cancel(c.resume.jobId); delete c.resume.jobId; }
    if (c.resume?.keyJobId) { await cancel(c.resume.keyJobId); delete c.resume.keyJobId; }
    if (c.late?.jobId) { await cancel(c.late.jobId); delete c.late.jobId; }
  }
}

/**
 * Stop or skip chosen chunks (1.3.82) and let the rest of the run go on. A waiting chunk is skipped
 * (never searched); a running one has its search canceled, cut off as Stop does. Both end canceled,
 * with `skipped` set, so Validation shows them as not completed and Retry can run them later.
 */
export async function skipChunks(run: Run, deps: EngineDeps, now: number, ids: string[], by?: string): Promise<void> {
  const want = new Set(ids);
  const picked = leafChunks(run.chunks).filter((c) => want.has(c.id) && !isChunkTerminal(c));
  if (!picked.length) return;
  let stopped = 0;
  const cancel = async (id: string) => {
    if (deps.canSpend && !deps.canSpend(1)) rememberCancel(run, id, now);
    else if (!(await deps.api.cancelJob(id))) rememberCancel(run, id, now);
  };
  // 1.3.152: a skipped chunk's resume count and count check stop too.
  await cancelSideSearches(picked, cancel);
  for (const c of picked) if (c.check?.jobId) { await cancel(c.check.jobId); delete c.check.jobId; }
  for (const c of picked) {
    if (c.status === 'running' || c.status === 'launching') {
      if (c.jobId) {
        await cancel(c.jobId);
        c.lastJobId = c.jobId;
        delete c.jobId;
      }
      c.stoppedMidway = now;
      if (resumable(run.config) && c.cacheTag) {
        c.skipTags = [...new Set([...(c.skipTags ?? []), c.cacheTag])];
        c.keptTags = [...new Set([...(c.keptTags ?? []), c.cacheTag])];
        delete c.cacheTag;
      }
      c.error = `Stopped by ${by ?? 'you'} while searching; the rest of the run carries on.`;
      stopped++;
    } else c.error = `Skipped by ${by ?? 'you'}: this window wasn't searched.`;
    c.status = 'canceled';
    c.skipped = now;
    c.completedAt = now;
    delete c.notBefore;
  }
  const skipped = picked.length - stopped;
  const names = picked.length > 6 ? `${picked.slice(0, 6).map((c) => c.id).join(', ')} and ${picked.length - 6} more` : picked.map((c) => c.id).join(', ');
  log(run, now, 'info', `${[stopped ? `Stopped ${stopped} running` : '', skipped ? `skipped ${skipped} waiting` : ''].filter(Boolean).join(' and ').replace(/^s/, 'S')} ${picked.length === 1 ? 'chunk' : 'chunks'} (${names})${by ? `, asked by ${by}` : ''}. The other chunks carry on; Retry unfinished runs these later.`);
}

/** Where a job of this run lives, for the log line. */
function placeOf(run: Run): string {
  return run.config.delivery === 'collect' ? `Cribl Stream (Worker Group ${run.config.collect?.group ?? '?'})` : 'Cribl Search';
}

/**
 * One of the run's jobs was canceled outside the app's Stop (noteCanceledOutside): stop the rest of the
 * run the same way Stop does, so nothing else launches, fails or alerts as a failure. Retry runs what
 * didn't finish.
 */
export async function stopCanceledOutside(run: Run, deps: EngineDeps, now: number, o: NonNullable<Run['stoppedOutside']>): Promise<void> {
  const chunk = o.chunkId ? run.chunks.find((c) => c.id === o.chunkId) : undefined;
  if (chunk) {
    if (chunk.jobId) chunk.lastJobId = chunk.jobId;
    delete chunk.jobId;
    chunk.status = 'canceled';
    chunk.completedAt = now;
    chunk.error = `Canceled in ${placeOf(run)}${o.reason ? ` (${o.reason.replace(/\.$/, '')})` : ''}.`;
  }
  const partial = run.config.delivery === 'direct' || run.config.delivery === 'collect' || run.config.delivery === 'export'
    ? ' What it sent before the cancel stays where it went.'
    : '';
  await stopRun(run, deps, now, `Stopped: ${o.what} ${o.jobId} was canceled in ${placeOf(run)}, so the run stopped too instead of failing.${partial} Use Retry to run what didn't finish.`);
}
