// 1.3.152: reading a count search's status (Verify counts, the late recount, the Lake arrival check). A
// search whose status read keeps failing, or that runs far longer than a count should, is canceled and
// dropped, so the check counts it as a failed try instead of keeping the run active forever.
import { ApiError, isTerminalJobStatus } from '../api.js';
import { rememberCancel } from './chunks.js';
import { type EngineDeps, errMessage } from './core.js';
import type { Run } from '../types.js';

/** A count search whose status can't be read for this long is dropped (non-404 errors). */
export const COUNT_POLL_GIVE_UP_MS = 10 * 60_000;
/** A count search still running after this is canceled and dropped. */
export const COUNT_JOB_MAX_MS = 30 * 60_000;

export interface CountJob {
  jobId?: string;
  /** Epoch ms the app first saw the search (set on the first read for older runs). */
  jobSeenAt?: number;
  /** Epoch ms of the first failed status read in a row. */
  errorSince?: number;
  error?: string;
}

/** Cancels the count search (a failed cancel is retried with the run's others) and forgets it. */
export async function dropCountJob(run: Run, deps: EngineDeps, k: CountJob, why: string): Promise<void> {
  const id = k.jobId;
  delete k.jobId;
  delete k.jobSeenAt;
  delete k.errorSince;
  k.error = why;
  if (id && !(await deps.api.cancelJob(id).catch(() => false))) rememberCancel(run, id, deps.now());
}

/**
 * The count search's status, or undefined when there is nothing to read this pass: it can't be read
 * right now, or it was dropped (no longer exists, unreadable for COUNT_POLL_GIVE_UP_MS, or running past
 * COUNT_JOB_MAX_MS). A running search comes back as its status; callers skip non-terminal ones.
 */
export async function countJobStatus(run: Run, deps: EngineDeps, k: CountJob): Promise<string | undefined> {
  const now = deps.now();
  k.jobSeenAt ??= now;
  let status: string;
  try {
    status = await deps.api.jobStatus(k.jobId!);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) {
      delete k.jobId;
      delete k.jobSeenAt;
      delete k.errorSince;
      k.error = 'The count search no longer exists.';
      return undefined;
    }
    k.errorSince ??= now;
    if (now - k.errorSince >= COUNT_POLL_GIVE_UP_MS) {
      await dropCountJob(run, deps, k, `Could not check the count search for ${COUNT_POLL_GIVE_UP_MS / 60_000} minutes: ${errMessage(e)}`);
    }
    return undefined;
  }
  delete k.errorSince;
  if (!isTerminalJobStatus(status) && now - k.jobSeenAt >= COUNT_JOB_MAX_MS) {
    await dropCountJob(run, deps, k, `The count search was still running after ${COUNT_JOB_MAX_MS / 60_000} minutes, so it was canceled.`);
    return undefined;
  }
  if (isTerminalJobStatus(status)) delete k.jobSeenAt;
  return status;
}
