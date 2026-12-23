// Shared engine plumbing: EngineDeps, the run log, error helpers, transient-error waits.
import { ApiError, type CriblApi } from '../api.js';
import type { OtherSearches, SharingSettings } from '../plan/sharing.js';
import type { Chunk, EngineKind, LakeLayout, LakeSearchVersion, LogEntry, Run } from '../types.js';
import { retrySafe } from '../plan/limits.js';
import { resumable } from '../run/resume.js';
import { splitChunk } from '../run/chunking.js';
import { errMsg } from '../text.js';
import type { ScaleHold } from '../types/stream.js';

export interface EngineDeps {
  api: CriblApi;
  now: () => number;
  engine: EngineKind;
  /** Persists the run mid-step. Called after a launch intent is recorded and before the job is
   * created, so a crash in between can be detected instead of silently launching twice. */
  checkpoint?: (run: Run) => Promise<void>;
  /** Stop launching new work when the caller's API budget is nearly spent. */
  canSpend?: (calls: number) => boolean;
  /** The ids the app's searches run as, for the Usage Group limit (default the app's id). */
  memberIds?: string[];
  /**
   * Takes a named lease (best effort: the KV store has no compare-and-set). Resolves to a release
   * function, or undefined when someone else holds it. Without it (tests, one-off callers) the engine
   * runs unlocked, which is safe for a single engine.
   */
  lock?: (name: string, ttlMs: number) => Promise<(() => Promise<void>) | undefined>;
  /** Names of other active runs whose Stream setup uses this Route (a reusable one), so cleanup
   * never disables or removes it under them. Without it, a reusable Route is only kept. */
  routeInUse?: (routeId: string, exceptRunId: string) => Promise<string[]>;
  /** 1.3.152: names of other active runs that send to a Destination (Stream Replay landings included). */
  outputInUse?: (group: string, outputId: string, exceptRunId: string) => Promise<string[]>;
  /** 1.3.152: the Stream map's record of one object (shared/stream/streamObjects.ts), for Keep. Best effort. */
  objectRecord?: (group: string, kind: 'collector' | 'ruleset' | 'route' | 'router' | 'lake', id: string) => Promise<{ keep?: boolean } | undefined>;
  /** 1.3.152: the per-group scale-up record (shared/engine/scale.ts ScaleHold), so overlapping runs share one scale-up. */
  scaleHolds?: { get: (group: string) => Promise<ScaleHold | undefined>; put: (hold: ScaleHold) => Promise<void>; delete: (group: string) => Promise<void> };
  /** Records that the run uses these Stream objects (1.3.93, shared/stream/streamObjects.ts), `saved` when the app just wrote one. Best effort. */
  noteObjects?: (objs: Array<{ group: string; kind: 'collector' | 'ruleset' | 'route' | 'router' | 'lake'; id: string; saved?: boolean }>, run: Run) => Promise<unknown>;
  /** Records that an alert was queued for these saved searches, so idle ones can be deleted later. */
  markAlertSearches?: (savedIds: string[], at: number) => Promise<void>;
  /**
   * Claims one alert of a run before it is sent (shared/store.ts claimAlert): 'new' the first time,
   * 'seen' when it was already sent (a step repeated after the run couldn't be saved), 'cap' past
   * the run's alert limit (shared/alerts/notify.ts alertLimit). Throws when the claim can't be recorded; then nothing is sent.
   * 1.3.134: 'flood' when the workspace's alert flood gate is full (shared/alerts/flood.ts); `group` makes a copy's
   * or a schedule's runs share the limit.
   */
  claimAlert?: (runId: string, key: string, at: number, limit: { max: number; windowMs: number; group?: string }) => Promise<'new' | 'seen' | 'cap' | 'flood'>;
  /** 1.3.134: one slot of the workspace's alert flood gate for a System Message about to be posted; false = hold it back. */
  floodGate?: (at: number) => Promise<boolean>;
  /** Search sharing (1.3.90, shared/plan/sharing.ts): the settings, absent or mode off = none. */
  sharing?: SharingSettings;
  /** One Search history read shared by the runs of a tick; without it each run reads its own. */
  otherSearches?: () => Promise<OtherSearches | undefined>;
  /** Other runs of this app searching now, for fair share. */
  peers?: (runId: string) => number;
}

/** A launch intent older than this with no job id means the engine died mid-launch. */
export const LAUNCH_GRACE_MS = 2 * 60_000;
/** Lake verify: re-count this often until two counts match. */
export const VERIFY_INTERVAL_MS = 30_000;
/** Lake verify: give up waiting for counts to settle after this long. */
export const VERIFY_DEADLINE_MS = 15 * 60_000;
const MAX_LOG = 300;
export const MAX_POLL_ERRORS = 5;

export type PollErrors = Chunk & { pollErrors?: number; throttles?: number };

/** Error text from Cribl can be long (stack traces, whole queries). Cap it so run documents stay
 * small in the KV store: 1,000 chunks x 300 log lines must not grow without bound. */
const MAX_TEXT = 600;
export const clip = (t: string): string => (t.length > MAX_TEXT ? `${t.slice(0, MAX_TEXT - 1)}…` : t);

export function log(run: Run, at: number, level: LogEntry['level'], message: string, chunkId?: string): void {
  run.log.push({ at, level, message: clip(message), ...(chunkId ? { chunkId } : {}) });
  if (run.log.length > MAX_LOG) run.log.splice(0, run.log.length - MAX_LOG);
}

export const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export function isChunkTerminal(c: Chunk): boolean {
  return c.status === 'completed' || c.status === 'failed' || c.status === 'canceled' || c.status === 'split';
}

export function backoffMs(attempt: number, base = 5_000, cap = 120_000): number {
  return Math.min(cap, base * 2 ** Math.max(0, attempt - 1));
}

export function errMessage(e: unknown): string {
  return errMsg(e);
}

export function resetChunk(c: Chunk): void {
  // Keep counting launches across Retry, so a new attempt never reuses an old attempt's Lake tag.
  c.tries = Math.max(c.tries ?? 0, c.attempts);
  c.status = 'pending';
  c.attempts = 0;
  for (const k of [
    'notBefore', 'jobId', 'jobStatus', 'cacheTag', 'eventCount', 'sentCount', 'droppedCount',
    'maybeTruncated', 'sourceCapped', 'splunk', 'countIsMinimum', 'error', 'startedAt', 'completedAt', 'launchedAt', 'pollErrors', 'throttles', 'check', 'writtenCount', 'progress', 'bytesRead', 'eventsScanned', 'provisioning', 'provisionedMs', 'provisionCheckedAt', 'stoppedMidway', 'skipped',
  ] as const) {
    delete (c as PollErrors)[k];
  }
  // A chunk whose earlier attempts wrote part of it (1.3.73 resume) counts them again before its next attempt.
  if (c.skipTags?.length) c.resume = {};
}

/**
 * An export (or direct send) attempt failed or was cut off after it may have written events. A tagged
 * export with an event ID field resumes (shared/run/resume.ts): its tag joins the ones to skip and to
 * keep, Chunker counts what they wrote, and the next attempt writes only the rest. Otherwise it is
 * retried in full only when that can't duplicate data (retrySafe), else it fails and waits for you.
 */
/** A search Cribl dropped (Unable to connect to host) or that timed out: the chunk is too heavy for
 * Cribl Search right now (1.3.73, timeouts 1.3.75). */
export function isHeavyFailure(reason: string): boolean {
  return isOutOfMemory(reason) || /unable to connect to host|internal_service_error|timed? ?out|timeout/i.test(reason);
}

/** 1.3.100: a Search worker ran out of memory (live 2026-12-19, whole CloudTrail files): Cribl's job
 * error is the worker's V8 heap dump ("Last few GCs … Mark-Compact … 2034 MB"). The same window
 * fails the same way again, so one is enough to halve it. */
export function isOutOfMemory(reason: string): boolean {
  return /last few GCs|mark-compact|heap out of memory|javascript heap|out of memory|allocation failure|\bOOM\b/i.test(reason);
}

/** Counts a heavy failure on the chunk: an out-of-memory one counts as two. */
export function noteHeavy(c: Chunk, reason: string): void {
  if (!isHeavyFailure(reason)) return;
  const oom = isOutOfMemory(reason);
  c.heavy = Math.max((c.heavy ?? 0) + 1, oom ? 2 : 0);
  if (oom) c.heavyOom = true;
  else delete c.heavyOom;
}

/**
 * A chunk that timed out or was dropped twice, or ran a Search worker out of memory once, is halved in
 * time before its next attempt (1.3.75; out of memory and every delivery 1.3.100), so each search reads
 * less. Halves that skip earlier attempts count those again in their own window. A resumed export's
 * partition (c.part) and a history chunk are never halved; neither is a window under minChunkSeconds.
 */
export function halveHeavy(run: Run, c: Chunk, now: number, when = 'before its next attempt'): boolean {
  if ((c.heavy ?? 0) < 2 || c.part) return false;
  const halves = splitChunk(c, run.config.minChunkSeconds);
  if (!halves) return false;
  for (const h of halves) if (h.skipTags?.length) h.resume = {};
  if (c.jobId) c.lastJobId = c.jobId;
  c.status = 'split';
  c.completedAt = now;
  delete c.notBefore;
  run.chunks.splice(run.chunks.indexOf(c) + 1, 0, ...halves);
  const why = c.heavyOom ? 'Its search ran a Cribl Search worker out of memory' : `Timed out or dropped by Cribl Search ${c.heavy} times`;
  log(run, now, 'info', `${why}, so it was split in half by time ${when} (${halves[0].id} and ${halves[1].id}); each half reads less.${halves.some((h) => h.skipTags?.length) ? ' Each still writes only the events not written yet.' : ''}`, c.id);
  return true;
}

export function failMaybeWrote(run: Run, c: Chunk, now: number, reason: string): void {
  if (resumable(run.config) && c.cacheTag) {
    const tag = c.cacheTag;
    c.skipTags = [...new Set([...(c.skipTags ?? []), tag])];
    c.keptTags = [...new Set([...(c.keptTags ?? []), tag])];
    delete c.cacheTag;
    failAttempt(run, c, now, `${reason} It may have written part of its events, so Chunker counts them first and the next attempt writes only the rest.`, true);
    if (c.status === 'pending') c.resume = {};
    return;
  }
  const safe = retrySafe(run);
  failAttempt(run, c, now, safe ? reason : `${reason} It may already have ${run.config.delivery === 'export' ? 'written some events to the dataset' : 'sent some events'}, so it was not run again automatically. Check the destination, then use Retry if needed.`, safe);
}

/** Records a failed attempt and schedules a retry if any are left. */
export function failAttempt(run: Run, c: Chunk, now: number, reason: string, retryable = true): void {
  const maxAttempts = run.config.retries + 1;
  run.lastFinishedAt = now; // waitForEach: the pause after a chunk counts from here
  if (c.jobId) c.lastJobId = c.jobId; // keep the failed attempt's job so it can still be opened
  delete c.jobId;
  delete (c as PollErrors).pollErrors;
  delete c.provisioning;
  delete c.provisionedMs;
  delete c.provisionCheckedAt;
  noteHeavy(c, reason);
  if (retryable && c.attempts < maxAttempts) {
    // Migrate from Splunk, paged: a retry starts a new Splunk job, except after pages a delivery
    // can't take back (Direct to Stream, untagged exports): then it reads the same page again.
    if (c.splunk) {
      if (c.splunk.phase === 'page' && (c.splunk.pages ?? 0) > 0 && !retrySafe(run)) c.splunk.retry = true;
      else delete c.splunk;
    }
    c.status = 'pending';
    c.notBefore = now + backoffMs(c.attempts, 2_000, 60_000);
    c.error = clip(`Attempt ${c.attempts} failed: ${reason} Retrying.`);
    log(run, now, 'warn', `Attempt ${c.attempts} failed: ${reason} Retrying.`, c.id);
    // 1.3.100: a window too heavy for Cribl Search is halved instead of retried at the same size. A
    // tagged export that may have written part of it counts that first (resume.ts halves it after).
    if (!c.skipTags?.length) halveHeavy(run, c, now);
  } else {
    c.status = 'failed';
    c.error = clip(reason);
    c.completedAt = now;
    log(run, now, 'error', `Failed: ${reason}`, c.id);
  }
}

export function permissionHint(message: string): string | undefined {
  const grant = runtimeGrant(message);
  if (grant) {
    return `${message} This needs the Search permission ${grant}: an admin can grant it to the app (GET on /m/default_search/search/srr/${grant}, included in the app's policies) or to your role.`;
  }
  if (/not allowed to (export|send)|permission denied|unauthori[sz]ed/i.test(message)) {
    return `${message} Exporting to Lake or sending to Stream needs that permission and access to the dataset.`;
  }
  if (/forbidden|HTTP 403/i.test(message)) {
    return `${message} The call was not allowed. Check that the app is shared with you, that its policies were approved, and your own role.`;
  }
  return undefined;
}

/** The Search runtime permission behind an operator refusal, e.g. exportToLake. */
export function runtimeGrant(message: string): string | undefined {
  if (/not allowed to export data to lake dataset/i.test(message)) return 'exportToLake';
  if (/not allowed to export data to lakehouse engine dataset/i.test(message)) return 'exportToSearchEngine';
  if (/not allowed to send .*(worker ?group|group)/i.test(message)) return 'sendToCustomWorkerGroup';
  if (/not allowed to send .*url/i.test(message)) return 'sendToUrl';
  return undefined;
}

/**
 * A permission failure is final: the attempt fails with a message naming the missing grant. Runs
 * execute on Cribl, where backend functions act with the app's approved policies alone, so the fix
 * is an admin approving them. (Older builds: a server-side refusal moved the run to the browser.)
 */
/**
 * Cribl Search refused the query itself (a KQL syntax error). Every chunk runs the same query, so a
 * retry can't succeed: the caller fails the run's unstarted chunks instead of retrying each one.
 */
export function isQueryError(e: unknown): boolean {
  if (!(e instanceof ApiError) || e.status !== 400) return false;
  return /KustoError|mismatched input|no viable alternative|extraneous input|missing .* at|syntax error|parse error/i.test(e.message);
}

/**
 * Cribl Search refused every dataset the query names (1.3.66): the one running it can't read them. For a
 * Dataset view Cribl checks GET on the view itself (/m/<group>/search/dataset/views/<id>), and the
 * server-side engine has only the app's grants. Every chunk names the same datasets, so none can succeed.
 */
export function isDatasetDenied(e: unknown): boolean {
  return /datasets addressed in this query are disallowed by permissions/i.test(errMessage(e));
}

/** The words shown when every dataset was refused. */
export function datasetDeniedText(msg: string): string {
  return `${msg.replace(/\s*\(HTTP \d+\)\s*$/, '')}. Cribl Search would not let the run read the dataset: it needs GET on the dataset (or, for a Dataset view, on the view) for the app and for your role. Since 1.3.66 the app's policies include read access to Dataset views: after updating, an admin approves the new policies when Cribl asks, then start the run again. Every chunk reads the same datasets, so the other chunks were not started.`;
}

/** Matches the words below, so the run can end as failed. */
export const QUERY_ERROR = /Cribl Search could not read the query|Cribl Search would not let the run read the dataset/;

/** The words shown for a query Cribl can't parse. */
export function queryErrorText(msg: string): string {
  return `Cribl Search could not read the query: ${msg} Every chunk runs the same query, so the other chunks were not started. Fix the query (Test query on New run shows the error) and start the run again.`;
}

/** Refusals in a row (1.3.99) before a 403 on a search that Cribl accepted before counts as a real permission problem. */
export const REFUSAL_RETRIES = 6;

/**
 * A 403 when starting a search, on a run whose searches Cribl Search already accepted (1.3.99). Seen
 * live on demo (2026-12-19): 14 chunks of one export were refused as bare "Forbidden", each right after
 * a search ran out of memory or while Search throttled new searches, between accepted searches on the
 * same dataset; the user's own search was refused the same way ("All the datasets addressed in this
 * query are disallowed by permissions"). Worth retrying a few times before calling it a permission problem.
 */
export function refusedUnderStrain(e: unknown, run: Run): boolean {
  if (!(e instanceof ApiError) || e.status !== 403) return false;
  if ((run.refusals?.streak ?? 0) >= REFUSAL_RETRIES) return false;
  return run.chunks.some((c) => c.status === 'completed' || !!c.jobId || !!c.lastJobId);
}

/** The words for a chunk that Cribl refused to start too many times in a row. */
export function refusedText(msg: string, streak: number): string {
  return `${msg.replace(/\s*\(HTTP \d+\)\s*$/, '')}: Cribl Search refused to start this chunk's search ${streak} times in a row, so there is no search job to open. It accepted this run's searches before, so check whether the app's or your access to the dataset changed; if not, Cribl Search was probably overloaded. Re-run the chunk when it is quieter.`;
}

export function permissionFailure(run: Run, c: Chunk, now: number, hint: string): void {
  failAttempt(run, c, now, hint, false);
}

// ---- Commands ------------------------------------------------------------------------------------

/** Applies a user command. Returns the new run. Stop cancels in-flight jobs (best effort). */
export const CREATE_RETRY_MS = 15 * 60_000;

/** Throttling, a server error or a network error: worth trying again. */
export function isTransient(e: unknown): boolean {
  if (e instanceof ApiError) return e.status === 408 || e.status === 429 || e.status >= 500;
  // fetch() rejects with a TypeError on network failures; our own errors are plain Errors.
  return e instanceof TypeError || (e instanceof Error && /fetch failed|network|ECONNRESET|ETIMEDOUT|socket hang up|aborted/i.test(e.message));
}

/** A create step hit a transient error: wait and try again on a later step, up to CREATE_RETRY_MS. */
export function waitOnTransient(run: Run, now: number, e: unknown, what: string): boolean {
  const cache = run.cache!;
  if (!isTransient(e)) return false;
  cache.createErrorSince ??= now;
  if (now - cache.createErrorSince > CREATE_RETRY_MS) return false;
  const tries = (cache.createRetries = (cache.createRetries ?? 0) + 1);
  cache.createRetryAt = now + backoffMs(tries, 5_000, 120_000) + (e instanceof ApiError && e.retryAfterMs ? Math.min(e.retryAfterMs, 120_000) : 0);
  if (tries === 1) log(run, now, 'warn', `Could not create ${what} yet (${errMessage(e)}). Trying again for up to ${CREATE_RETRY_MS / 60_000} minutes.`);
  return true;
}

export function createDue(run: Run, now: number): boolean {
  return (run.cache?.createRetryAt ?? 0) <= now;
}

export function createDone(run: Run): void {
  delete run.cache!.createErrorSince;
  delete run.cache!.createRetries;
  delete run.cache!.createRetryAt;
}

/** What a new Lake dataset's layout adds, for the log: " as Parquet, Lake Partitions region, source". */
export function layoutText(l: LakeLayout | undefined): string {
  const parts: string[] = [];
  if (l?.format) parts.push(`as ${l.format === 'parquet' ? 'Parquet' : 'JSON'}`);
  if (l?.partitions?.length) parts.push(`Lake Partitions ${l.partitions.join(', ')}`);
  return parts.length ? ` (${parts.join(', ')}; hourly time partitions are automatic)` : '';
}

/**
 * Creates a Lake dataset with its layout (format, Lake Partitions). If Cribl refuses the layout, the
 * dataset is still created and the run log says so. Returns false when the dataset already existed.
 */
export async function createLakeDatasetLogged(
  run: Run,
  deps: EngineDeps,
  lakeId: string,
  id: string,
  create: { retentionDays: number; searchVersion?: LakeSearchVersion } & LakeLayout,
  description: string,
  datatypes?: string[],
): Promise<boolean> {
  const layout = create.format || create.partitions?.length ? { format: create.format, partitions: create.partitions } : undefined;
  const r = await deps.api.createLakeDataset(lakeId, id, create.retentionDays, description, create.searchVersion, layout, datatypes);
  if (r.layoutRefused) {
    log(run, deps.now(), 'warn', `Cribl did not take the format or Lake Partitions for ${id}, so it was created with Cribl's defaults (still partitioned by hour). Set them in Cribl Lake if you need them. ${r.layoutRefused}`);
  }
  return r.created;
}

/**
 * Records that one of the run's jobs was canceled outside the app's own Stop (in Cribl Search, Stream,
 * or the app's Jobs page). Returns true when the caller should treat it as that, not as a failure:
 * stepRun then stops the whole run (shared/engine/stop.ts). Cribl's own queue-full cancels are
 * throttling and never count. Only while the run is going: a terminal run's checks just fail.
 */
export function noteCanceledOutside(run: Run, now: number, what: string, jobId: string, reason?: string, chunkId?: string): boolean {
  if (reason && /queue limit reached|search queue (is )?full|too many (concurrent|queued) searches/i.test(reason)) return false;
  if (!['running', 'paused', 'waiting_to_send'].includes(run.status)) return false;
  run.canceledOutside ??= { at: now, jobId, what, ...(reason ? { reason } : {}), ...(chunkId ? { chunkId } : {}) };
  return true;
}
