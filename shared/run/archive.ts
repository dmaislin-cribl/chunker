// Run archive (1.3.111): a copy of every run deleted in the app, so a test can be redone, reported or
// put back later. The copy is the whole run document (settings, range, chunks, counts, errors, Stream
// setup, log), stored as the run itself is (shared/run/runDoc.ts: plain, gzipped or in parts) under
// `archive/doc/<id>`, with a small row at `archive/sum/<id>` for the list. Runs never hold sign-ins, so
// neither does the archive. Runs a schedule or a continuous copy prunes are not archived (they are a
// series, not tests). Pure; shared/store.ts reads and writes.

import type { Run, RunStatus, RunSummary, Settings } from '../types.js';

/** Statuses an engine works on; a restored run never comes back in one. Waiting to send keeps its Deliver. */
const GOING: readonly RunStatus[] = ['running', 'paused'];

export const ARCHIVE_SUM = 'archive/sum/';
export const ARCHIVE_DOC = 'archive/doc/';
export const archivePartPrefix = (id: string) => `archive/part/${id}/`;
export const archivePartKey = (id: string, gen: string, n: number) => `${archivePartPrefix(id)}${gen}/${n}`;

export const ARCHIVE_KIND = 'chunker-run-archive';
export const ARCHIVE_FILE_VERSION = 1;
export const DEFAULT_ARCHIVE_KEEP = 500;
export const DEFAULT_ARCHIVE_DAYS = 90;
export const MAX_ARCHIVE_KEEP = 5000;
const DAY = 86_400_000;

/** One row of the archive list: the run's summary, and when and why it was archived. */
export interface ArchivedRun extends RunSummary {
  archivedAt: number;
  archivedBy?: string;
  /** deleted = archived when it was deleted; imported = from an archive file. */
  why: 'deleted' | 'imported';
  /** Chunks in the run (its windows). */
  chunks: number;
}

export interface ArchiveFile {
  kind: typeof ARCHIVE_KIND;
  v: number;
  exportedAt: string;
  runs: Run[];
}

export interface ArchiveSettings {
  enabled: boolean;
  /** Most archived runs kept (the newest). */
  keep: number;
  /** Days an archived run is kept. */
  days: number;
}

export function archiveSettings(s: Partial<Settings>): ArchiveSettings {
  const n = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d);
  return {
    enabled: s.archiveRuns !== false,
    keep: n(s.archiveKeep, 1, MAX_ARCHIVE_KEEP, DEFAULT_ARCHIVE_KEEP),
    days: n(s.archiveDays, 1, 3650, DEFAULT_ARCHIVE_DAYS),
  };
}

/** KV keys allow only [A-Za-z0-9/_.-]; run ids the app makes are base 36. */
export const validRunId = (id: unknown): id is string => typeof id === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(id);

export function archiveRow(summary: RunSummary, p: { at: number; by?: string; why: ArchivedRun['why']; chunks: number }): ArchivedRun {
  return { ...summary, archivedAt: p.at, ...(p.by ? { archivedBy: p.by } : {}), why: p.why, chunks: p.chunks };
}

/** Ids to drop: older than `days`, or past the newest `keep`. */
export function prunable(rows: Pick<ArchivedRun, 'id' | 'archivedAt'>[], now: number, cfg: Pick<ArchiveSettings, 'keep' | 'days'>): string[] {
  const sorted = [...rows].sort((a, b) => b.archivedAt - a.archivedAt);
  return sorted.filter((r, i) => i >= cfg.keep || now - r.archivedAt > cfg.days * DAY).map((r) => r.id);
}

/**
 * The run as Restore puts it back on the Runs page: ended, and needing no engine, so nothing starts,
 * retries, cleans up or alerts by itself. A run deleted while still going (Delete anyway) comes back
 * canceled; Stream cleanup it still owed is marked failed, so its run page offers Clean up.
 */
export function restoredRun(run: Run, now: number, by?: string): Run {
  const ended = !GOING.includes(run.status);
  const notes: string[] = [];
  if (!ended) notes.push(`It was ${run.status} when it was deleted, so it is back as canceled.`);
  const streamSetup = run.streamSetup?.map((s) => {
    const owed = s.cleanup === 'pending' || s.cleanup === 'running';
    if (owed) notes.push(`Stream cleanup of Route ${s.routeId} in ${s.group} was not finished: use Clean up on this page.`);
    return { ...s, ...(owed ? { cleanup: 'failed' as const } : {}), cleanupWatchUntil: undefined };
  });
  const out: Run = {
    ...run,
    status: ended ? run.status : 'canceled',
    chunks: ended ? run.chunks : run.chunks.map((c) => (c.status === 'running' || c.status === 'launching' || c.status === 'pending' ? { ...c, status: 'canceled' as const } : c)),
    pendingCancels: undefined,
    alertResend: undefined,
    arrivalCheck: run.arrivalCheck && (run.arrivalCheck.state === 'pending' || run.arrivalCheck.state === 'running') ? undefined : run.arrivalCheck,
    lateCheck: run.lateCheck?.state === 'pending' ? undefined : run.lateCheck,
    alerted: run.alerted?.confirm && (run.alerted.confirm.state === 'pending' || run.alerted.confirm.state === 'running') ? { ...run.alerted, confirm: undefined } : run.alerted,
    ...(streamSetup ? { streamSetup } : {}),
    finishedAt: run.finishedAt ?? now,
    updatedAt: now,
    log: [...run.log, { at: now, level: 'info', message: `Restored from the archive by ${by ?? 'user'}.${notes.length ? ` ${notes.join(' ')}` : ''}` }],
  };
  return out;
}

export function exportArchive(runs: Run[], now: number): ArchiveFile {
  return { kind: ARCHIVE_KIND, v: ARCHIVE_FILE_VERSION, exportedAt: new Date(now).toISOString(), runs };
}

const looksLikeRun = (r: unknown): r is Run => {
  const x = r as Partial<Run> | null;
  return !!x && typeof x === 'object' && validRunId(x.id) && !!x.config && typeof x.config === 'object' && typeof x.config.name === 'string' && Array.isArray(x.chunks) && typeof x.status === 'string';
};

/** The runs in an archive file (or one run's JSON), and what was skipped and why. */
export function parseArchiveFile(text: string): { runs: Run[]; problems: string[] } {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { runs: [], problems: ['The file is not JSON.'] };
  }
  const file = data as Partial<ArchiveFile>;
  const list: unknown[] = file && file.kind === ARCHIVE_KIND && Array.isArray(file.runs) ? file.runs : looksLikeRun(data) ? [data] : [];
  if (!list.length) return { runs: [], problems: ['No runs in it: choose a file from the archive\'s Export.'] };
  if (file.kind === ARCHIVE_KIND && typeof file.v === 'number' && file.v > ARCHIVE_FILE_VERSION) return { runs: [], problems: [`It was exported by a newer Chunker (archive file version ${file.v}); upgrade the app first.`] };
  const runs: Run[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  list.forEach((r, i) => {
    if (!looksLikeRun(r)) problems.push(`Entry ${i + 1} is not a run.`);
    else if (seen.has(r.id)) problems.push(`Run ${r.id} is in the file twice.`);
    else {
      seen.add(r.id);
      runs.push({ ...r, log: Array.isArray(r.log) ? r.log : [] });
    }
  });
  return { runs, problems };
}
