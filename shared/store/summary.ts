// Run summaries for the Runs list, and whether a run still needs an engine (1.3.134: split out of shared/store.ts).
import { sharingText } from '../plan/sharing.js';
import { datasetsWrittenBy } from '../sources/datasets.js';
import { leafChunks } from '../run/chunking.js';
import { restoreOwed } from '../stream/groupScale.js';
import { approvedCollectors, openCleanup, routingMayRun, scaleTaskId, taskApproved } from '../stream/cleanupPlan.js';
import { summaryStats } from '../run/runStats.js';
import { destinationKey } from '../plan/deliver.js';
import { collectorId } from '../stream/collect.js';
import { alertEvents } from '../alerts/notify.js';
import {
  type Run,
  type RunConfig,
  type RunSummary,
} from '../types.js';

/** Where a run's events go, as one comparable string, e.g. `send:group:default` or `export:lake:web`. */
/** Joins the keys of a run with several destinations. */
export const TARGET_SEP = '\n';

export function deliveryTarget(c: RunConfig): string | undefined {
  if (c.delivery === 'lake' && c.lake?.destinations?.length) {
    const keys = c.lake.destinations.map(destinationKey).filter((k): k is string => !!k);
    return keys.length ? keys.join(TARGET_SEP) : undefined;
  }
  if ((c.delivery === 'direct' || c.delivery === 'lake') && c.send) return `send:${c.send.url ? `url:${c.send.url}` : `group:${c.send.group}`}`;
  if (c.delivery === 'collect' && c.collect) return `collect:${c.collect.group}:${collectorId(c.collect.source)}:${c.collect.output ? `output:${c.collect.output}` : 'routes'}${c.collect.land ? `:land:${c.collect.land.dataset}` : ''}`;
  if (c.delivery === 'export' && c.export) return `export:${c.export.kind}:${c.export.create?.baseId ?? c.export.datasetId}`;
  return undefined;
}

export function summarize(run: Run): RunSummary {
  let done = 0;
  let failed = 0;
  let events = 0;
  let hasEvents = false;
  const leaves = leafChunks(run.chunks);
  let running = 0;
  for (const c of leaves) {
    if (c.status === 'running' || c.status === 'launching') running++;
    if (c.status === 'completed') done++;
    if (c.status === 'failed') failed++;
    const n = c.sentCount ?? c.eventCount;
    if (n !== undefined) {
      events += n;
      hasEvents = true;
    }
  }
  return {
    id: run.id,
    name: run.config.name,
    ...(run.config.copyId ? { copyId: run.config.copyId } : {}),
    ...(run.createdBy ? { createdBy: run.createdBy } : {}),
    status: run.status,
    engine: run.engine,
    delivery: run.config.delivery,
    earliest: run.config.earliest,
    latest: run.config.latest,
    timeZone: run.config.timeZone,
    chunkLabel: run.config.chunkLabel,
    running,
    total: leaves.length,
    done,
    failed,
    events: run.cache?.sendEvents ?? run.cache?.verifyCount ?? (hasEvents ? events : undefined),
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    datasetId: run.config.lake?.datasetId ?? run.config.export?.datasetId,
    writesTo: datasetsWrittenBy(run.config),
    target: deliveryTarget(run.config),
    ...(run.config.splunk?.restore ? { restore: { indexes: run.config.splunk.restore.indexes, requestedAt: run.config.splunk.restore.requestedAt, ...(run.restore ? { state: run.restore.state } : {}) } } : {}),
    query: run.config.query.slice(0, 2000),
    finishedAt: run.finishedAt,
    alertOn: run.config.alert ? alertEvents(run.config.alert) : undefined,
    alertTargets: run.config.alert?.notify?.length ? run.config.alert.notify.map((t) => t.id) : undefined,
    after: run.after,
    part: run.part,
    concurrency: run.throttle?.limit ?? run.config.concurrency,
    startAt: run.startAt,
    ...(run.sharing && run.status === 'running' && (run.sharing.state !== 'normal' || run.sharing.ask || run.sharing.share !== undefined)
      ? { sharing: { state: run.sharing.state, text: sharingText(run.sharing), ...(run.sharing.why ? { why: run.sharing.why } : {}), ...(run.sharing.ask ? { ask: { why: run.sharing.ask.why, deadline: run.sharing.ask.deadline, at: run.sharing.ask.at } } : {}) } }
      : {}),
    stats: summaryStats(run),
    ...streamHoldOf(run),
    ...(run.trial && run.trial.state !== 'done' ? { trial: { state: run.trial.state, ...(run.trial.verdict ? { verdict: run.trial.verdict } : {}) } } : {}),
  };
}

function streamHoldOf(run: Run): Pick<RunSummary, 'streamHold' | 'streamCleanup' | 'cleanupAsk' | 'cleanupApproved'> {
  const hold = (run.streamSetup ?? []).flatMap((s) => (s.state === 'pending' && s.awaiting && run.status === 'running' ? [{ group: s.group, awaiting: s.awaiting }] : []));
  // 1.3.92: a Stream Replay Collector waiting for someone else's commit or deploy.
  const c = run.collect;
  if (c?.state === 'pending' && c.hold && run.status === 'running' && run.config.collect) hold.push({ group: run.config.collect.group, awaiting: c.holdFor ?? 'commit' });
  const FIN = new Set<Run['status']>(['completed', 'completed_with_errors', 'failed', 'canceled']);
  const cleanup = FIN.has(run.status) ? [...new Set((run.streamSetup ?? []).filter((s) => s.cleanupUncommitted && s.cleanup === 'completed').map((s) => s.group))] : [];
  const ask = openCleanup(run, FIN.has(run.status)).map((t) => t.title);
  const approved = approvedCollectors(run);
  return { ...(hold.length ? { streamHold: hold } : {}), ...(cleanup.length ? { streamCleanup: cleanup } : {}), ...(ask.length ? { cleanupAsk: ask } : {}), ...(approved.length ? { cleanupApproved: approved } : {}) };
}

/** Run states that still need an engine to do something without user input. */
/**
 * Wake-up markers share the schedules' `schedules/next/<id>/<epoch>` keys, so the backend's one
 * list call per tick finds them; this prefix (never a schedule id) tells them apart.
 */
/** `.` because schedule ids are base36 and KV keys refuse `~` (1.3.57; `late~` never saved on a live Leader). */
export const LATE_WAKE_PREFIX = 'late.';
export const lateWakeId = (runId: string): string => `${LATE_WAKE_PREFIX}${runId}`;

export function needsEngine(run: Run): boolean {
  if (run.status === 'running') return true;
  // 1.3.127: the Worker Group's original size is still owed back (or its safety deadline, while paused).
  // 1.3.134: after the run, only once the put-back is approved (the Start-time safety limit still applies).
  if (restoreOwed(run.scale) && ((FINISHED.has(run.status) && (taskApproved(run, scaleTaskId(run.scale!.group)) || run.scale!.restoreBy !== undefined)) || run.status === 'paused')) return true;
  // Searches whose cancel failed: the engine keeps trying, whatever the run's status.
  if (run.pendingCancels?.length) return true;
  // A paused run needs the engine only until the chunks that were running finish.
  // ...or while the tried window is being checked (1.3.116, Check again on a paused run).
  if (run.status === 'paused') return run.chunks.some((c) => c.status === 'running' || c.status === 'launching') || run.trial?.state === 'checking' || run.trial?.state === 'sending';
  // A finished run still owes the cleanup of the Stream Routes it added (shared/stream/streamRouting.ts).
  // 1.3.134: a cleanup that changes Stream waits, idle, for its approval (shared/stream/cleanupPlan.ts).
  if (run.streamSetup?.some((s) => (s.cleanup === 'pending' || s.cleanup === 'running') && routingMayRun(run, s)) && FINISHED.has(run.status)) return true;
  // ...and checks, for up to a day, for the commit and deploy that make that cleanup live.
  if (run.streamSetup?.some((s) => s.cleanupUncommitted && s.cleanup === 'completed' && s.cleanupWatchUntil !== undefined) && FINISHED.has(run.status)) return true;
  // The Lake arrival check: minutes, not days, so the run stays active until it is done.
  if ((run.arrivalCheck?.state === 'pending' || run.arrivalCheck?.state === 'running') && FINISHED.has(run.status)) return true;
  // Send the alert again: the engine sends it (as the app, so the app can delete its alert search later).
  if (run.alertResend && FINISHED.has(run.status)) return true;
  // Checking Cribl's logs for the finish alert's notifications: minutes after the send time.
  if ((run.alerted?.confirm?.state === 'pending' || run.alerted?.confirm?.state === 'running') && FINISHED.has(run.status)) return true;
  // A late recount in progress. A pending one waits idle: the backend wakes it from its marker
  // (lateWakeKey), so a long wait costs nothing per tick; the browser engine has no markers.
  if (run.lateCheck?.state === 'running' && FINISHED.has(run.status)) return true;
  if (run.lateCheck?.state === 'pending' && FINISHED.has(run.status) && run.engine === 'browser') return true;
  // A Lake run waiting for the user only needs the engine once Send is requested.
  return run.status === 'waiting_to_send' && !!run.cache?.sendRequested;
}

const FINISHED = new Set<Run['status']>(['completed', 'completed_with_errors', 'failed', 'canceled']);

