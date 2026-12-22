// Continuous copy, "Keep a copy" (1.3.88). A copy is a Schedule with `copy` set: the engine's
// schedule check fires it at each window boundary (plus the wait for late data), and each fire starts
// an ordinary run over the windows that are complete and not yet copied, one chunk per window.
//
//   copiedUntil   the copied-up-to mark (epoch s). It moves only to where the last run's completed
//                 chunks reach unbroken (lastGoodEnd), so a failed or stopped window is copied again
//                 by the next run, and nothing is skipped.
//   backfill      when more than BACKFILL_WINDOWS windows wait (and at least twice the catch-up), as
//                 for a new copy that starts in the past or after a long pause or outage, one run copies
//                 them, sized like any New run (the copy's own chunk size, at most Settings' chunk limit
//                 long); then window by window.
//   catch-up      a run copies at most `catchUpWindows` windows; while more are waiting, the copy
//                 checks again every minute (after the run in flight finishes).
//   one at a time a fire while the copy's last run is still going starts nothing; it checks again in a minute
//                 (also right after starting a run), so the mark moves within a minute of the run finishing.
//
// Each run is named after the copy and the windows it covers, and carries `config.copyId`. The copy
// keeps its own short history of windows and deletes its older finished runs (the runs, never the
// copied data), so the Runs list doesn't fill up with a run every hour.
// Pure apart from nothing: the scheduler (shared/schedule/scheduler.ts) does the reads and writes.

import { createRun, withDatasetSuffix } from '../run/runs.js';
import { lastGoodEnd, scheduledRunId, type Schedule } from './schedules.js';
import { chunkLabel } from '../run/chunking.js';
import type { Run, RunConfig, RunStatus } from '../types.js';

export const COPY_WINDOWS = [
  { seconds: 300, label: '5 minutes' },
  { seconds: 900, label: '15 minutes' },
  { seconds: 3600, label: '1 hour' },
  { seconds: 14_400, label: '4 hours' },
  { seconds: 86_400, label: '1 day' },
] as const;
export const DEFAULT_COPY_WINDOW = 3600;
/** A window is copied once it ended this long ago (-10m@m): late events have arrived. */
export const DEFAULT_SETTLE_SECONDS = 600;
export const DEFAULT_CATCH_UP = 4;
export const DEFAULT_BEHIND_ALERT = 3;
/** More windows waiting than this (and at least twice the catch-up) is one backfill run instead. */
export const BACKFILL_WINDOWS = 24;
export const backfillAfter = (spec: Pick<CopySpec, 'catchUpWindows'>) => Math.max(BACKFILL_WINDOWS, spec.catchUpWindows * 2);
/** Finished runs a copy keeps; older ones are deleted (their data stays). */
export const KEEP_COPY_RUNS = 48;
/** Windows a copy remembers on its Continuous Copy page. */
export const COPY_HISTORY = 300;
/** At most this many old runs deleted per check, so a check stays cheap. */
const PRUNE_PER_FIRE = 2;
/** While a run is in flight or windows are waiting: check again this soon. */
export const COPY_POLL_SECONDS = 60;
/** At most one "behind" System Message per copy in this long. */
export const BEHIND_ALERT_EVERY_SECONDS = 6 * 3600;

export type CopyStart = 'first' | 'date' | 'now';

export interface CopyWindowRecord {
  earliest: number;
  latest: number;
  runId?: string;
  /** The run's status when last seen, or 'skipped' (Skip this window). */
  status: RunStatus | 'skipped';
  events?: number;
  /** Epoch ms it was recorded. */
  at: number;
  by?: string;
  backfill?: boolean;
}

export interface CopySpec {
  windowSeconds: number;
  settleSeconds: number;
  catchUpWindows: number;
  /** Alert when more than this many windows wait (0 = off). */
  behindAlertWindows: number;
  start: CopyStart;
  /** Where copying started (epoch s). */
  startedFrom: number;
  /** The copied-up-to mark (epoch s). */
  copiedUntil: number;
  /** The first run still has to copy everything up to the last complete window. */
  backfill: boolean;
  /** The run in flight (or the last one). */
  runId?: string;
  /** Windows waiting at the last check. */
  behindWindows?: number;
  behindAlertedAt?: number;
  history: CopyWindowRecord[];
}

export const isCopy = (s: Pick<Schedule, 'copy'>): s is Schedule & { copy: CopySpec } => !!s.copy;

const FINISHED = new Set<RunStatus>(['completed', 'completed_with_errors', 'failed', 'canceled']);

/** The end of the last window that is complete at `at` (epoch s). */
export function copyTarget(spec: Pick<CopySpec, 'windowSeconds' | 'settleSeconds'>, at: number): number {
  return Math.floor((at - spec.settleSeconds) / spec.windowSeconds) * spec.windowSeconds;
}

/** When the next window becomes complete after `at`: its end plus the wait. */
export function nextWindowAt(spec: Pick<CopySpec, 'windowSeconds' | 'settleSeconds'>, at: number): number {
  return copyTarget(spec, at) + spec.windowSeconds + spec.settleSeconds;
}

/** Where a new copy starts: the first event's hour, a date, or the last complete window (now). */
export function copyStartFrom(spec: Pick<CopySpec, 'windowSeconds' | 'settleSeconds'>, start: CopyStart, nowSec: number, at?: number): number {
  if (start === 'now' || at === undefined) return copyTarget(spec, nowSec);
  return Math.floor(at / spec.windowSeconds) * spec.windowSeconds;
}

export function windowLabel(seconds: number): string {
  return COPY_WINDOWS.find((w) => w.seconds === seconds)?.label ?? chunkLabelOf(seconds);
}

function chunkLabelOf(seconds: number): string {
  if (seconds % 86_400 === 0) return chunkLabel(seconds / 86_400, 'days');
  if (seconds % 3600 === 0) return chunkLabel(seconds / 3600, 'hours');
  return chunkLabel(Math.round(seconds / 60), 'minutes');
}

/**
 * A copy's run settings, fixed once when it is saved: a new dataset's name gets its date suffix now
 * (every run then writes to that one dataset), and exports are tagged, so each window's events are
 * counted exactly and a window copied again after a failure writes only what is missing.
 */
export function copyConfig(config: RunConfig, nowMs: number): RunConfig {
  const c = withDatasetSuffix(config, nowMs);
  if (!c.export) return c;
  const create = c.export.create ? { ...c.export.create, suffix: false } : undefined;
  return { ...c, export: { ...c.export, tag: true, ...(create ? { create } : {}) } };
}

/** Problems that block saving a copy. */
export function validateCopy(spec: CopySpec, config: RunConfig): string[] {
  const e: string[] = [];
  if (!(spec.windowSeconds >= 60)) e.push('Choose a window of at least a minute.');
  if (!(spec.settleSeconds >= 0)) e.push('The wait for late data cannot be negative.');
  if (!(spec.catchUpWindows >= 1 && spec.catchUpWindows <= 48)) e.push('Catch up 1 to 48 windows per check.');
  if (config.delivery !== 'export' || !config.export) e.push('A copy writes to a Lake or Lakehouse dataset: choose Export to Lake or Export to Lakehouse in Destinations.');
  if (config.source) e.push('A copy reads data, not saved searches from Search history.');
  return e;
}

/** A new copy's spec. `first` = the first event (start 'first') or the date (start 'date'). */
export function newCopySpec(o: { windowSeconds?: number; settleSeconds?: number; catchUpWindows?: number; behindAlertWindows?: number; start: CopyStart; from?: number; nowSec: number }): CopySpec {
  const base = { windowSeconds: o.windowSeconds ?? DEFAULT_COPY_WINDOW, settleSeconds: o.settleSeconds ?? DEFAULT_SETTLE_SECONDS };
  const from = copyStartFrom(base, o.start, o.nowSec, o.from);
  const target = copyTarget(base, o.nowSec);
  return {
    ...base,
    catchUpWindows: o.catchUpWindows ?? DEFAULT_CATCH_UP,
    behindAlertWindows: o.behindAlertWindows ?? DEFAULT_BEHIND_ALERT,
    start: o.start,
    startedFrom: from,
    copiedUntil: from,
    // More than the catch-up allows before the first check: copy it all in one run, sized like New run.
    backfill: (target - from) / base.windowSeconds > backfillAfter({ catchUpWindows: o.catchUpWindows ?? DEFAULT_CATCH_UP }),
    history: [],
  };
}

/** The first check: as soon as the first window is complete (now, when copying starts in the past). */
export function firstCopyAt(spec: CopySpec, nowSec: number): number {
  return copyTarget(spec, nowSec) > spec.copiedUntil ? nowSec : nextWindowAt(spec, nowSec);
}

export interface CopyStep {
  /** The copy as it should be saved. */
  spec: CopySpec;
  /** The range the run to start covers; undefined = start nothing now. */
  range?: { earliest: number; latest: number; backfill: boolean };
  /** When to check again (epoch s). */
  nextAt: number;
  /** Windows complete but not copied after this run starts. */
  behind: number;
  /** Send a "behind" System Message now. */
  alertBehind: boolean;
  /** Older finished runs to delete. */
  prune: string[];
  /** A line for the log. */
  note?: string;
}

/** Events a run copied (sent or counted). */
export function runEvents(run: Pick<Run, 'chunks'>): number | undefined {
  let n = 0;
  let any = false;
  for (const c of run.chunks) {
    if (c.status === 'split') continue;
    const v = c.sentCount ?? c.eventCount;
    if (v !== undefined) { n += v; any = true; }
  }
  return any ? n : undefined;
}

/**
 * One check of a copy at `at`: move the mark past what the last run completed, then decide what to
 * copy next. `last` is the copy's last run (undefined when there is none, or it was deleted).
 */
export function copyStep(s: Schedule & { copy: CopySpec }, at: number, last: Run | undefined, nowMs: number, opts: { maxBackfillSeconds?: number } = {}): CopyStep {
  const spec: CopySpec = { ...s.copy, history: [...s.copy.history] };
  const w = spec.windowSeconds;
  let note: string | undefined;
  if (last && spec.runId === last.id) {
    if (!FINISHED.has(last.status)) {
      // One run at a time: check again shortly.
      const behind = Math.max(0, Math.round((copyTarget(spec, at) - Math.max(spec.copiedUntil, last.config.latest)) / w));
      return { spec: { ...spec, behindWindows: behind }, nextAt: at + COPY_POLL_SECONDS, behind, alertBehind: false, prune: [] };
    }
    const until = lastGoodEnd(last) ?? last.config.earliest;
    const rec = spec.history.find((h) => h.runId === last.id);
    if (rec) { rec.status = last.status; const ev = runEvents(last); if (ev !== undefined) rec.events = ev; }
    if (until > spec.copiedUntil) spec.copiedUntil = until;
    if (until < last.config.latest) note = `The last run copied up to ${iso(until)}; the next one copies again from there.`;
  }
  const target = copyTarget(spec, at);
  const waiting = Math.max(0, Math.round((target - spec.copiedUntil) / w));
  // More waiting than the catch-up copies in one run (a new copy of the past, or after a long pause or
  // outage): one backfill run sized like New run, at most Settings' chunk limit long; then window by window.
  spec.backfill = waiting > backfillAfter(spec);
  let range: CopyStep['range'];
  if (target > spec.copiedUntil) {
    const cap = spec.backfill ? opts.maxBackfillSeconds ?? Infinity : spec.catchUpWindows * w;
    const latest = Math.min(target, spec.copiedUntil + Math.max(w, Math.floor(cap / w) * w));
    range = { earliest: spec.copiedUntil, latest, backfill: spec.backfill };
  }
  const behind = range ? Math.max(0, Math.round((target - range.latest) / w)) : 0;
  spec.behindWindows = range ? waiting : 0;
  // More than the alert allows waiting (not counting a backfill, which copies it all at once).
  // Not while a new copy copies its past: only once it has kept up at least once.
  const keptUp = spec.history.some((h) => !h.backfill && h.status === 'completed');
  const late = keptUp && spec.behindAlertWindows > 0 && waiting > spec.behindAlertWindows;
  const alertBehind = late && (!spec.behindAlertedAt || at - spec.behindAlertedAt >= BEHIND_ALERT_EVERY_SECONDS);
  if (alertBehind) spec.behindAlertedAt = at;
  if (!late) delete spec.behindAlertedAt;
  if (range) {
    const id = scheduledRunId(s.id, at);
    spec.runId = id;
    spec.history.unshift({ earliest: range.earliest, latest: range.latest, runId: id, status: 'running', at: nowMs, ...(range.backfill ? { backfill: true } : {}) });
    spec.history = spec.history.slice(0, COPY_HISTORY);
  }
  // Older finished runs beyond KEEP_COPY_RUNS (s.runIds is newest first; the new run joins it after).
  const prune = s.runIds.slice(KEEP_COPY_RUNS - 1).filter((id) => id !== spec.runId).slice(-PRUNE_PER_FIRE);
  // A run just started, or windows still wait: check again in a minute, so the mark moves as soon as
  // the run finishes. Otherwise at the next window's end plus the wait.
  const nextAt = range || behind > 0 ? at + COPY_POLL_SECONDS : nextWindowAt(spec, at);
  return { spec, ...(range ? { range } : {}), nextAt, behind, alertBehind, prune, ...(note ? { note } : {}) };
}

/** The run a copy check starts (not saved). One chunk per window, except the backfill. */
export function copyRunFor(s: Schedule & { copy: CopySpec }, at: number, range: { earliest: number; latest: number; backfill: boolean }, nowMs: number): Run {
  const w = s.copy.windowSeconds;
  const config: RunConfig = {
    ...s.config,
    copyId: s.id,
    earliest: range.earliest,
    latest: range.latest,
    // Oldest first: the mark moves to where completed chunks reach unbroken from the start, so a run
    // that stops part-way still counts everything copied before the gap.
    order: 'oldest',
    ...(range.backfill ? {} : { chunkSeconds: w, chunkLabel: windowLabel(w), adaptive: false, autoSplit: s.config.autoSplit }),
    name: `${s.name} · ${range.backfill ? 'backfill ' : ''}${iso(range.earliest)} to ${iso(range.latest)} UTC`,
  };
  return createRun(config, 'backend', scheduledRunId(s.id, at), nowMs, `copy "${s.name}"`);
}

/** Skip the next window: the mark moves past it without copying (Continuous Copy page, Skip a window). */
export function skipWindow(s: Schedule & { copy: CopySpec }, nowMs: number, by?: string): Schedule & { copy: CopySpec } {
  const w = s.copy.windowSeconds;
  const from = s.copy.copiedUntil;
  const rec: CopyWindowRecord = { earliest: from, latest: from + w, status: 'skipped', at: nowMs, ...(by ? { by } : {}) };
  return { ...s, copy: { ...s.copy, copiedUntil: from + w, backfill: false, history: [rec, ...s.copy.history].slice(0, COPY_HISTORY) }, updatedAt: nowMs };
}

/** Whether Skip this window is allowed: nothing in flight. */
export function canSkip(s: Schedule & { copy: CopySpec }, last: Pick<Run, 'id' | 'status'> | undefined): boolean {
  return !last || last.id !== s.copy.runId || FINISHED.has(last.status);
}

export function behindMessage(s: Schedule & { copy: CopySpec }, waiting: number, at: number): { id: string; severity: 'warn'; title: string; text: string; time: number } {
  return {
    id: `chunker-copy-${s.id}-behind-${at}`,
    severity: 'warn',
    title: `Chunker copy "${s.name}" is behind`,
    text: `${waiting} windows of ${windowLabel(s.copy.windowSeconds)} are complete but not copied yet (copied up to ${iso(s.copy.copiedUntil)} UTC). It catches up ${s.copy.catchUpWindows} windows per run; open Continuous Copy in Chunker to see why.`,
    time: at * 1000,
  };
}

/** Plain-language description for lists. */
export function describeCopy(spec: CopySpec): string {
  const wait = spec.settleSeconds % 3600 === 0 ? `${spec.settleSeconds / 3600} h` : `${Math.round(spec.settleSeconds / 60)} min`;
  return `Every ${windowLabel(spec.windowSeconds)}, once a window ended ${wait} ago; up to ${spec.catchUpWindows} windows per run`;
}

function iso(sec: number): string {
  return new Date(sec * 1000).toISOString().slice(0, 16).replace('T', ' ');
}
