// Run-end notifications: saved search plus notification per target.
import { ApiError, isTerminalJobStatus } from '../api.js';
import { CONFIRM_GIVE_UP_MS, CONFIRM_RETRY_MS, confirmQuery, confirmRange, confirmText, newConfirm, readConfirm } from '../alerts/alertConfirm.js';
import type { CriblApi } from '../api.js';
import { stuckDue } from '../alerts/stuck.js';
import { alertGroup, floodText } from '../alerts/flood.js';
import { ALERTS_DATASET, alertEvents, alertsOnStatus, ALERTS_LAKE, ALERTS_RETENTION_DAYS, ALERT_DELAY_TEXT, type AlertSubject, type NotifyTarget, alertFireAt, alertId, alertNotification, alertSavedSearch, alertTargets, alertText, alertSavedSearchId, describeTarget, notifyEventQuery, SYSTEM_EMAIL_TARGET, SYSTEM_MESSAGES_TARGET, alertCap, alertLimit, alertLimitText, anyWindow, progressDue, progressMessage, testAlertMessage, testAlertRun } from '../alerts/notify.js';
import { arrivalHolding } from './arrival.js';
import { alertQuery } from '../plan/query.js';
import type { Run } from '../types.js';
import { type EngineDeps, errMessage, log } from './core.js';
import { numText } from '../text.js';
import { quiet } from '../app/bestEffort.js';

export function shouldAlert(run: Run): boolean {
  return alertsOnStatus(run.config.alert, run.status);
}

/** The finish alert is owed now. A run that finished with no errors waits for its Lake arrival check,
 * so the success alert can say whether the events landed in Lake. Failures alert at once. */
export function finishAlertDue(run: Run): boolean {
  if (!run.config.alert || run.alerted) return false;
  return !(run.status === 'completed' && arrivalHolding(run) && shouldAlert(run));
}

export { progressDue };

/** A progress digest while the run goes: the jobs finished since the last one. */
export async function raiseProgressAlert(run: Run, deps: EngineDeps): Promise<void> {
  const now = deps.now();
  const message = progressMessage(run);
  const done = run.chunks.filter((c) => c.status !== 'split' && (c.status === 'completed' || c.status === 'failed' || c.status === 'canceled')).length;
  const count = (run.progressAlerted?.count ?? 0) + 1;
  const notify = run.config.alert?.notify ?? [];
  if (!notify.length) {
    run.progressAlerted = { at: now, done, count };
    log(run, now, 'info', `Progress: ${message}`);
    return;
  }
  try {
    const r = await queueAlert(deps.api, run, notify, now, { status: 'progress', message }, deps.markAlertSearches, { key: `progress:${count}`, claim: deps.claimAlert });
    if (r.repeat) {
      run.progressAlerted = { at: now, done, count, notified: r.ready.map((t) => t.id) };
      log(run, now, 'warn', `Progress digest ${count} was already sent; not sent again.`);
      return;
    }
    run.progressAlerted = { at: now, done, count, notified: r.ready.map((t) => t.id), ...(r.problems.length ? { error: r.problems.join('; ') } : {}) };
    if (r.ready.length) log(run, now, 'info', `Progress digest ${count} queued for ${r.ready.map(describeTarget).join(', ')} (${ALERT_DELAY_TEXT}): ${message}`);
    if (r.held) log(run, now, 'info', `Progress digest ${count} held back: ${heldReason(run, r)}.`);
    else if (r.problems.length) log(run, now, 'warn', `Could not send progress digest ${count} to ${r.problems.join('; ')}.`);
  } catch (e) {
    // Counted as sent, so a broken target doesn't retry every step; the next digest tries again.
    run.progressAlerted = { at: now, done, count, error: errMessage(e) };
    log(run, now, 'warn', `Could not send progress digest ${count}: ${errMessage(e)}${notifyHint(e)}.`);
  }
}

/** 1.3.134: the run is on hold or stuck and alerts on 'stuck', once per episode (shared/alerts/stuck.ts). */
export function stuckAlertDue(run: Run, now: number): boolean {
  return alertEvents(run.config.alert).includes('stuck') && stuckDue(run.stuck, now);
}

export async function raiseStuckAlert(run: Run, deps: EngineDeps): Promise<void> {
  const now = deps.now();
  const s = run.stuck!;
  const mins = Math.max(1, Math.round((now - s.since) / 60_000));
  const message = `"${run.config.name}" ${s.key === 'idle' ? 'looks stuck' : 'is on hold'}: ${s.text.replace(/^On hold: /, '')}${s.key === 'idle' ? '' : ` Since ${mins} ${mins === 1 ? 'minute' : 'minutes'}.`}`;
  run.stuck = { ...s, alertedAt: now };
  const notify = run.config.alert?.notify ?? [];
  if (!notify.length) {
    log(run, now, 'warn', message);
    return;
  }
  try {
    const r = await queueAlert(deps.api, run, notify, now, { status: 'stuck', message }, deps.markAlertSearches, { key: `stuck:${s.key}:${s.since}`, claim: deps.claimAlert });
    if (r.repeat) return;
    if (r.ready.length) log(run, now, 'info', `On-hold alert queued for ${r.ready.map(describeTarget).join(', ')} (${ALERT_DELAY_TEXT}): ${message}`);
    if (r.held) log(run, now, 'info', `On-hold alert held back: ${heldReason(run, r)}.`);
    else if (r.problems.length) log(run, now, 'warn', `Could not send the on-hold alert to ${r.problems.join('; ')}.`);
  } catch (e) {
    log(run, now, 'warn', `Could not send the on-hold alert: ${errMessage(e)}${notifyHint(e)}.`);
  }
}

/** Lake cache runs alerting on cache_ready: the cache is complete and checked, nothing delivered yet. */
export function cacheAlertDue(run: Run): boolean {
  return !!run.config.lake && !run.cacheAlerted && run.cache?.verify === 'completed' && alertEvents(run.config.alert).includes('cache_ready');
}

/** The first of a Lake cache run's two alerts: the cache is complete. The second comes when it is delivered (or fails). */
export async function raiseCacheAlert(run: Run, deps: EngineDeps): Promise<void> {
  const now = deps.now();
  const events = run.cache?.verifyCount ?? 0;
  const auto = !!run.config.lake?.autoSend;
  const message = `"${run.config.name}": cache ready, ${numText(events)} events. ${run.cache?.sendRequested || auto ? 'Delivering now.' : 'Choose Deliver in Chunker.'}`;
  const notify = run.config.alert?.notify ?? [];
  if (!notify.length) {
    run.cacheAlerted = { at: now };
    log(run, now, 'info', 'Alert: the Lake cache is complete. Shown on the Runs page.');
    return;
  }
  try {
    const r = await queueAlert(deps.api, run, notify, now, { status: 'cache_ready', message }, deps.markAlertSearches, { key: 'cache_ready', claim: deps.claimAlert });
    run.cacheAlerted = { at: now, notified: r.ready.map((t) => t.id), ...(r.problems.length ? { error: r.problems.join('; ') } : {}) };
    if (r.ready.length) log(run, now, 'info', `Cache-complete alert queued for ${r.ready.map(describeTarget).join(', ')} (${ALERT_DELAY_TEXT}).`);
    if (r.held) log(run, now, 'info', `The cache-complete alert held back: ${heldReason(run, r)}.`);
    else if (r.problems.length) log(run, now, 'warn', `Could not send the cache-complete alert to ${r.problems.join('; ')}.`);
  } catch (e) {
    run.cacheAlerted = { at: now, error: errMessage(e) };
    log(run, now, 'warn', `Could not send the cache-complete alert: ${errMessage(e)}${notifyHint(e)}.`);
  }
}

export async function raiseAlert(run: Run, deps: EngineDeps): Promise<void> {
  const now = deps.now();
  if (!shouldAlert(run)) {
    run.alerted = { at: now };
    return;
  }
  const notify = run.config.alert!.notify ?? [];
  const target = run.config.alert!.send;
  if (!target && !notify.length) {
    run.alerted = { at: now };
    log(run, now, run.status === 'completed' ? 'info' : 'warn', `Alert: the run finished ${run.status.replaceAll('_', ' ')}. Shown on the Runs page.`);
    return;
  }
  if (notify.length) await notifyTargets(run, notify, deps, now);
  if (!target) return;
  try {
    await deps.api.createJob(alertQuery(run, target), Math.floor(now / 1000) - 60, Math.floor(now / 1000));
    run.alerted = { ...run.alerted, at: now, sent: true };
    log(run, now, 'info', `Alert sent to ${target.url ? 'the custom URL' : `Stream group ${target.group}`}.`);
  } catch (e) {
    run.alerted = { ...run.alerted, at: now, error: errMessage(e) };
    log(run, now, 'warn', `Could not send the alert: ${errMessage(e)}. It is still shown on the Runs page.`);
  }
}

/** What alerts need from Cribl: the alert event, its saved search and one notification per target. */
type AlertApi = Pick<CriblApi, 'createDataset' | 'createSavedSearch' | 'createSavedSearchNotification' | 'createJob'>;

export interface QueueResult {
  /** Targets whose notification is set up on the alert's saved search. */
  ready: NotifyTarget[];
  /** One line per target or step that failed. */
  problems: string[];
  /** The alert's id and saved search, and when Cribl runs it (ms). */
  alert?: string;
  /** This alert was already sent (the ledger has it): nothing was sent again. */
  repeat?: boolean;
  /** Held back by the run's alert limit (RunAlert.limit): nothing was sent. */
  held?: boolean;
  /** 1.3.134: held back by the workspace's alert flood gate (shared/alerts/flood.ts). */
  flood?: boolean;
  savedId?: string;
  fireAt?: number;
}

/**
 * Writes the alert event, then creates its saved search (run once, at alertFireAt) with one
 * notification per target. The search reads only this alert_id, so each target is notified once.
 * Safe to repeat: an existing search or notification (409) counts as done.
 */
export async function queueAlert(api: AlertApi, run: AlertSubject, targets: NotifyTarget[], nowMs: number, override?: { status?: string; message?: string }, mark?: (savedIds: string[], at: number) => Promise<void>, once?: { key: string; claim?: EngineDeps['claimAlert'] }): Promise<QueueResult> {
  const alert = alertId(run.id, nowMs, once?.key);
  const savedId = alertSavedSearchId(alert);
  const fireAt = alertFireAt(nowMs);
  const fail = (why: string): QueueResult => ({ ready: [], problems: [why], alert, savedId, fireAt });
  // At most once: the ledger is written before anything is sent, and apart from the run, so a step
  // that repeats because the run couldn't be saved finds it and sends nothing.
  const lim = alertLimit(run.config.alert);
  if (once?.claim) {
    let c: 'new' | 'seen' | 'cap' | 'flood';
    // 1.3.134: a copy's or a schedule's runs share the limit, and their finish alerts count toward it.
    const group = alertGroup(run.config);
    try {
      c = await once.claim(run.id, once.key, nowMs, { max: group ? lim.count : alertCap(lim, once.key), windowMs: lim.minutes * 60_000, ...(group ? { group } : {}) });
    } catch (e) {
      return fail(`recording the alert before sending it, so it was not sent (it could otherwise go out twice): ${errMessage(e)}`);
    }
    if (c === 'seen') return { ready: alertTargets(targets), problems: [], alert, savedId, fireAt, repeat: true };
    if (c === 'flood') {
      const h = run.alertsHeld;
      run.alertsHeld = { count: (h?.count ?? 0) + 1, first: h?.first ?? nowMs, last: nowMs };
      return { ...fail(`${floodText()}, so it was held back`), held: true, flood: true };
    }
    if (c === 'cap') {
      // Held back by the run's alert limit: counted, so the run page and the next alert can say so.
      const h = run.alertsHeld;
      run.alertsHeld = { count: (h?.count ?? 0) + 1, first: h?.first ?? nowMs, last: nowMs };
      return { ...fail(`the alert limit (${lim.count} in ${anyWindow(lim.minutes)}) was reached, so it was held back. Change the limit under Alerts`), held: true };
    }
  }
  // Mark first, so the idle cleanup (shared/alerts/alertCleanup.ts) never deletes a search an alert is about to use.
  await mark?.([savedId], nowMs).catch(quiet('engine/alerts'));
  await api.createDataset(ALERTS_LAKE, ALERTS_DATASET, ALERTS_RETENTION_DAYS, 'Chunker run alerts, read by the chunker_alert_* saved searches.');
  const nowSec = Math.floor(nowMs / 1000);
  try {
    await api.createJob(notifyEventQuery(run, alert, nowSec, override), nowSec - 60, nowSec);
  } catch (e) {
    return fail(`writing the alert event: ${errMessage(e)}`);
  }
  try {
    await api.createSavedSearch(alertSavedSearch(alert, run.config.name, nowMs));
  } catch (e) {
    return fail(`creating the alert search ${savedId}: ${errMessage(e)}${notifyHint(e)}`);
  }
  const ready: NotifyTarget[] = [];
  const problems: string[] = [];
  const text = alertText(run, override);
  for (const t of alertTargets(targets)) {
    try {
      await api.createSavedSearchNotification(savedId, alertNotification(t, alert, text));
      ready.push(t);
    } catch (e) {
      problems.push(`${describeTarget(t)}: ${errMessage(e)}${notifyHint(e)}`);
    }
  }
  // This alert's text mentioned the held-back ones (alertText): don't mention them again.
  if (ready.length && run.alertsHeld) run.alertsHeld.told = run.alertsHeld.count;
  return { ready, problems, alert, savedId, fireAt };
}

/**
 * Send test alert: the same path a run's alert takes (alert event, saved search, notification), for
 * the targets picked, without a run. Cribl notifies them within a few minutes, and Logs shows it.
 */
export async function sendTestAlert(api: AlertApi, targets: NotifyTarget[], nowMs: number, mark?: (savedIds: string[], at: number) => Promise<void>): Promise<QueueResult & { runId: string }> {
  const run = testAlertRun(nowMs);
  const r = await queueAlert(api, run, targets, nowMs, { status: 'test', message: testAlertMessage(targets) }, mark);
  return { ...r, runId: run.id };
}

/** Notification targets: set up each target's saved search, then write the run's alert event to
 * the alerts dataset, which those searches pick up (shared/alerts/notify.ts). */
async function notifyTargets(run: Run, targets: NotifyTarget[], deps: EngineDeps, now: number): Promise<void> {
  let r: QueueResult;
  try {
    r = await queueAlert(deps.api, run, targets, now, undefined, deps.markAlertSearches, { key: `finish:${run.alertResends ?? 0}`, claim: deps.claimAlert });
  } catch (e) {
    run.alerted = { at: now, error: errMessage(e) };
    log(run, now, 'warn', `Could not create the alerts dataset ${ALERTS_DATASET}: ${errMessage(e)}${notifyHint(e)}. The alert is still shown on the Runs page.`);
    return;
  }
  const { ready, problems } = r;
  if (r.repeat) {
    run.alerted = { at: now, notified: ready.map((t) => t.id) };
    log(run, now, 'warn', 'The finish alert was already sent; not sent again.');
    return;
  }
  run.alerted = {
    at: now,
    notified: ready.map((t) => t.id),
    ...(problems.length ? { error: problems.join('; ') } : {}),
    // A few minutes after the send time, Cribl's logs say whether it sent each notification (shared/alerts/alertConfirm.ts).
    ...(ready.length && r.alert && r.fireAt ? { confirm: newConfirm(r.alert, r.fireAt, ready) } : {}),
  };
  if (ready.length) log(run, now, 'info', `Alert queued for ${ready.map(describeTarget).join(', ')}. Cribl runs the alert search ${r.savedId} at ${new Date(r.fireAt!).toISOString().slice(11, 16)} UTC and notifies ${ready.length === 1 ? 'it' : 'them'} then (${ALERT_DELAY_TEXT}).`);
  if (r.held) log(run, now, 'info', `The finish alert held back: ${heldReason(run, r)}. It is still shown on the Runs page.`);
  else if (problems.length) log(run, now, 'warn', `Could not alert ${problems.join('; ')}. The alert is still shown on the Runs page.`);
}

/** Why an alert was held back, for the run's log. */
export function heldReason(run: Pick<Run, 'config'>, r?: { flood?: boolean }): string {
  if (r?.flood) return `${floodText()}. Nothing more goes out until the hour has passed`;
  return `the alert limit is ${alertLimitText(alertLimit(run.config.alert))}${alertGroup(run.config) ? `, shared by every run of this ${run.config.copyId ? 'copy' : 'schedule'}` : ''}, and it was reached. Change it under Alerts on New run, or with Send alert`;
}

function notifyHint(e: unknown): string {
  return e instanceof ApiError && e.status === 403 ? ' (the app needs the saved-search and notification grants in config/policies.yml, and notification targets need a license that includes them)' : '';
}

/** The finish alert's notifications are waiting to be confirmed in Cribl's logs. */
export function alertConfirmDue(run: Run, now: number): boolean {
  const c = run.alerted?.confirm;
  return !!c && (c.state === 'pending' || c.state === 'running') && (c.state === 'running' || c.checkAt <= now);
}

/** The confirm is still open (pending or running): the run stays active until it is done. */
export function alertConfirmOpen(run: Run): boolean {
  const c = run.alerted?.confirm;
  return !!c && (c.state === 'pending' || c.state === 'running');
}

/**
 * Looks in Cribl's notifications log for the finish alert's notifications, without blocking: one
 * step starts the search, a later one reads it. Not found yet: look again until CONFIRM_GIVE_UP_MS
 * after the send time. A search Cribl refuses (the app can't read cribl_internal_logs) ends the check
 * as unknown; the alert itself is unaffected.
 */
export async function checkAlertSent(run: Run, deps: EngineDeps): Promise<void> {
  const c = run.alerted?.confirm;
  if (!c) return;
  const now = deps.now();
  if (deps.canSpend && !deps.canSpend(3)) return;
  try {
    if (!c.jobId) {
      const [e, l] = confirmRange(c, now);
      c.jobId = await deps.api.createJob(confirmQuery(c.alert), e, l);
      c.state = 'running';
      return;
    }
    const st = (await deps.api.jobState(c.jobId)).status;
    if (!isTerminalJobStatus(st)) return;
    if (st !== 'completed') throw new Error((await deps.api.jobFailure(c.jobId).catch(quiet('engine/alerts')))?.reason ?? `the log search ${st}`);
    const { rows } = await deps.api.results(c.jobId, 200);
    const found = readConfirm(c, rows);
    c.sent = found.sent;
    c.disabled = found.disabled.length ? found.disabled : undefined;
    delete c.jobId;
    const open = c.targets.filter((t) => !found.sent.some((x) => x.id === t.id) && !found.disabled.includes(t.id));
    if (open.length && now < c.fireAt + CONFIRM_GIVE_UP_MS) {
      // Not logged yet: Cribl may start the search late, or the log may lag. Look again.
      c.state = 'pending';
      c.checkAt = now + CONFIRM_RETRY_MS;
      return;
    }
    c.state = found.sent.length === c.targets.length ? 'sent' : 'missing';
    const text = confirmText(c);
    if (text) log(run, now, c.state === 'sent' ? 'info' : 'warn', text);
  } catch (e) {
    c.state = 'unknown';
    c.error = errMessage(e);
    delete c.jobId;
    log(run, now, 'info', `Couldn't check Cribl's logs for the alert notification (${errMessage(e)}). Logs shows when Cribl sent it.`);
  }
}

/**
 * Alert targets that no longer exist in Cribl, checked once when the run starts (a scheduled run
 * starts with nobody watching, and a run copied from an older one keeps its targets). The run goes on;
 * the alert reaches the targets that are left. With none left, a System Message says so.
 * Cribl's built-in targets (System Messages, Cribl.Cloud's system_email) can't be deleted, and the
 * list the app's own identity gets doesn't always include them, so they are never reported missing.
 * A system_email that is turned off is caught after the alert (alertConfirm.ts, "turned off").
 */
export async function checkAlertTargets(run: Run, deps: EngineDeps): Promise<void> {
  const notify = (run.config.alert?.notify ?? []).filter((t) => t.id !== SYSTEM_MESSAGES_TARGET && t.id !== SYSTEM_EMAIL_TARGET);
  const now = deps.now();
  if (!notify.length) {
    run.targetCheck = { at: now, missing: [] };
    return;
  }
  let have: Array<{ id: string }>;
  try {
    have = await deps.api.notificationTargets();
  } catch (e) {
    // Can't list them (permissions, a blip): don't block the run, and don't check again every step.
    run.targetCheck = { at: now, missing: [], error: errMessage(e) };
    return;
  }
  const ids = new Set(have.map((t) => t.id));
  const missing = notify.filter((t) => !ids.has(t.id)).map((t) => t.id);
  run.targetCheck = { at: now, missing };
  if (!missing.length) return;
  const left = (run.config.alert?.notify ?? []).filter((t) => !missing.includes(t.id));
  log(run, now, 'warn', `Alert target ${missing.join(', ')} ${missing.length === 1 ? 'no longer exists' : 'no longer exist'} in Cribl, so this run's alerts can't reach ${missing.length === 1 ? 'it' : 'them'}${left.length ? `; they still go to ${left.map((t) => t.id).join(', ')}` : ''}. Pick a target that exists (Run again, or edit the schedule or template).`);
  if (!left.length && (!deps.floodGate || (await deps.floodGate(now)))) {
    await deps.api.postSystemMessage({
      id: `chunker_${run.id}_targets`,
      severity: 'warn',
      time: now,
      title: 'Chunker: alert target missing',
      text: `"${run.config.name}" can't send its alerts: ${missing.join(', ')} no longer exists in Cribl.`,
    }).catch(quiet('engine/alerts'));
  }
}

/**
 * Send the alert again (the resendAlert command): the finish alert, written from the run as it is now
 * (outcome, chunks, events, delivery), to the run's targets, whatever events the run alerts on. The
 * engine sends it, so the alert search belongs to the app; Cribl's log is checked afterwards as for
 * any finish alert.
 */
export async function resendAlert(run: Run, deps: EngineDeps): Promise<void> {
  const req = run.alertResend;
  if (!req) return;
  delete run.alertResend;
  const now = deps.now();
  const notify = run.config.alert?.notify ?? [];
  if (!notify.length) return;
  const n = (run.alertResends ?? 0) + 1;
  try {
    const r = await queueAlert(deps.api, run, notify, now, undefined, deps.markAlertSearches, { key: `finish:${n}`, claim: deps.claimAlert });
    run.alertResends = n;
    run.alerted = {
      ...run.alerted,
      at: now,
      notified: r.ready.map((t) => t.id),
      ...(r.problems.length ? { error: r.problems.join('; ') } : { error: undefined }),
      ...(r.ready.length && r.alert && r.fireAt ? { confirm: newConfirm(r.alert, r.fireAt, r.ready) } : { confirm: undefined }),
    };
    if (r.ready.length) log(run, now, 'info', `Alert sent again${req.by ? ` for ${req.by}` : ''}: queued for ${r.ready.map(describeTarget).join(', ')}. Cribl runs the alert search ${r.savedId} at ${new Date(r.fireAt!).toISOString().slice(11, 16)} UTC (${ALERT_DELAY_TEXT}).`);
    if (r.held) log(run, now, 'info', `Sending the alert again held back: ${heldReason(run, r)}.`);
    else if (r.problems.length) log(run, now, 'warn', `Could not send the alert again to ${r.problems.join('; ')}.`);
  } catch (e) {
    log(run, now, 'warn', `Could not send the alert again: ${errMessage(e)}${notifyHint(e)}.`);
  }
}
