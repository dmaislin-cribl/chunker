// Runs grouped by what started them (1.3.89), like Cribl Search's history of a scheduled search, but
// with more to go on. A Continuous Copy's runs (RunSummary.copyId) are always one group; a repeating
// schedule's runs (Schedule.runIds) are one group once it has started two. The Runs page shows each
// group as one row (counts by status, a strip of recent results, events, the range covered) and opens
// it to list its runs. Pure: the page passes the summaries and the schedules.

import { copyTarget, isCopy } from '../schedule/copies.js';
import type { Schedule } from '../schedule/schedules.js';
import type { RunStatus, RunSummary } from '../types.js';

export type GroupKind = 'copy' | 'schedule';

export interface GroupCounts {
  running: number;
  completed: number;
  /** Failed, or finished with errors. */
  failed: number;
  canceled: number;
  /** Paused, waiting to send, sending. */
  other: number;
  total: number;
}

export interface RunGroup {
  /** `copy:<id>` or `schedule:<id>`, also the row key. */
  key: string;
  kind: GroupKind;
  id: string;
  name: string;
  /** The query every run shares (the newest run's). */
  query?: string;
  /** Newest first. */
  runs: RunSummary[];
  counts: GroupCounts;
  events?: number;
  earliest: number;
  latest: number;
  updatedAt: number;
  /** The schedule or copy itself, when it still exists (deleted ones keep their runs). */
  schedule?: Schedule;
  /** Copies: the copied-up-to mark and the complete windows not copied yet. */
  copiedUntil?: number;
  waiting?: number;
}

export const groupKey = (kind: GroupKind, id: string) => `${kind}:${id}`;

const FAILED = new Set<RunStatus>(['failed', 'completed_with_errors']);

export function countStatuses(runs: Pick<RunSummary, 'status'>[]): GroupCounts {
  const c: GroupCounts = { running: 0, completed: 0, failed: 0, canceled: 0, other: 0, total: runs.length };
  for (const r of runs) {
    if (r.status === 'running') c.running++;
    else if (r.status === 'completed') c.completed++;
    else if (FAILED.has(r.status)) c.failed++;
    else if (r.status === 'canceled') c.canceled++;
    else c.other++;
  }
  return c;
}

/** Which group a run belongs to, if any. */
export function groupFor(s: Pick<RunSummary, 'id' | 'copyId'>, byRun: Map<string, Schedule>): { kind: GroupKind; id: string } | undefined {
  if (s.copyId) return { kind: 'copy', id: s.copyId };
  const sch = byRun.get(s.id);
  return sch ? { kind: isCopy(sch) ? 'copy' : 'schedule', id: sch.id } : undefined;
}

/**
 * Split the runs into ungrouped runs and groups. Schedules with a single run stay ungrouped (nothing
 * to fold yet); copies always group. Groups are ordered among the runs by their newest update.
 */
export function groupRuns(summaries: RunSummary[], schedules: Schedule[], nowSec = Date.now() / 1000): { singles: RunSummary[]; groups: RunGroup[] } {
  const byRun = new Map<string, Schedule>();
  const byId = new Map<string, Schedule>();
  for (const s of schedules) {
    byId.set(s.id, s);
    for (const id of s.runIds) byRun.set(id, s);
  }
  const buckets = new Map<string, { kind: GroupKind; id: string; runs: RunSummary[] }>();
  const singles: RunSummary[] = [];
  for (const s of summaries) {
    const g = groupFor(s, byRun);
    if (!g) { singles.push(s); continue; }
    const key = groupKey(g.kind, g.id);
    const b = buckets.get(key) ?? { ...g, runs: [] };
    b.runs.push(s);
    buckets.set(key, b);
  }
  const groups: RunGroup[] = [];
  for (const [key, b] of buckets) {
    if (b.kind === 'schedule' && b.runs.length < 2) { singles.push(...b.runs); continue; }
    const runs = [...b.runs].sort((x, y) => y.updatedAt - x.updatedAt);
    const sch = byId.get(b.id);
    const withEvents = runs.filter((r) => r.events !== undefined);
    const g: RunGroup = {
      key,
      kind: b.kind,
      id: b.id,
      name: sch?.name ?? baseName(runs[0]!.name),
      runs,
      counts: countStatuses(runs),
      ...(withEvents.length ? { events: withEvents.reduce((a, r) => a + (r.events ?? 0), 0) } : {}),
      earliest: Math.min(...runs.map((r) => r.earliest)),
      latest: Math.max(...runs.map((r) => r.latest)),
      updatedAt: runs[0]!.updatedAt,
      ...(sch ? { schedule: sch, query: sch.config.query } : {}),
    };
    if (sch && isCopy(sch)) {
      g.copiedUntil = sch.copy.copiedUntil;
      g.waiting = Math.max(0, Math.round((copyTarget(sch.copy, nowSec) - sch.copy.copiedUntil) / sch.copy.windowSeconds));
    }
    groups.push(g);
  }
  groups.sort((a, b) => b.updatedAt - a.updatedAt);
  return { singles, groups };
}

/** A copy run's name is "<copy> · <range>": the copy's own name. */
function baseName(name: string): string {
  const i = name.indexOf(' · ');
  return i > 0 ? name.slice(0, i) : name;
}

/** The newest runs' results, oldest to newest, for the row's strip. */
export function recentStatuses(g: Pick<RunGroup, 'runs'>, n = 24): RunStatus[] {
  return g.runs.slice(0, n).map((r) => r.status).reverse();
}
