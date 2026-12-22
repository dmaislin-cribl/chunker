// Dataset lineage (1.3.110): which runs wrote which time range into a Lake or Lakehouse dataset.
//
// When a run that writes to a dataset ends, the app keeps one small record per dataset and run in
// its KV store (`lineage/<dataset>/<run>`). The record outlives the run, so a later run that reads
// that dataset (for example Lake to Lakehouse) knows the time range to copy, even after the first
// run is deleted. Pure, so the rules are tested; shared/store.ts reads and writes the records.

import { leafChunks } from './chunking.js';
import { exportCleanQuery } from '../plan/query.js';
import { chunkTags } from './resume.js';
import { CACHE_DATASET_PREFIX, type Run, type RunStatus } from '../types.js';

/** A time window, epoch seconds: earliest inclusive, latest exclusive. */
export interface Span {
  earliest: number;
  latest: number;
}

export interface LineageEntry {
  datasetId: string;
  /** lake = a Cribl Lake dataset, search = a Lakehouse (Search) dataset. */
  kind: 'lake' | 'search';
  runId: string;
  runName: string;
  status: RunStatus;
  finishedAt: number;
  /** The run's whole time range. */
  earliest: number;
  latest: number;
  /** The windows that were written in full, joined where they touch (at most MAX_SPANS, oldest first). */
  spans: Span[];
  /** Windows of the range that were not written (failed, canceled or never run). */
  missing: number;
  /** The run tagged its events (sc_run, sc_try). */
  tagged: boolean;
  /** Events in the dataset from attempts that were retried (an export run's count check). */
  retried?: number;
  /** Reads only this run's events, without those of retried attempts. Only on tagged runs. */
  cleanQuery?: string;
  /** The run's query, first 500 characters. */
  query?: string;
}

export const LINEAGE_PREFIX = 'lineage/';
const MAX_SPANS = 50;

/** KV keys allow only [A-Za-z0-9/_.-]; anything else becomes _ plus its code, so names never clash. */
export function lineageSegment(id: string): string {
  return id.replace(/[^A-Za-z0-9_.-]/g, (ch) => `_${ch.codePointAt(0)!.toString(16)}_`);
}

export function lineageKey(datasetId: string, runId: string): string {
  return `${LINEAGE_PREFIX}${lineageSegment(datasetId)}/${lineageSegment(runId)}`;
}

export function lineagePrefix(datasetId: string): string {
  return `${LINEAGE_PREFIX}${lineageSegment(datasetId)}/`;
}

/** Joins windows that touch or overlap, oldest first. */
export function mergeSpans(windows: Span[]): Span[] {
  const sorted = windows.filter((w) => w.latest > w.earliest).sort((a, b) => a.earliest - b.earliest);
  const out: Span[] = [];
  for (const w of sorted) {
    const last = out[out.length - 1];
    if (last && w.earliest <= last.latest) last.latest = Math.max(last.latest, w.latest);
    else out.push({ earliest: w.earliest, latest: w.latest });
  }
  return out;
}

/** Keeps at most `max` spans by joining the smallest gaps first; the record stays small. */
function capSpans(spans: Span[], max = MAX_SPANS): Span[] {
  const out = spans.map((s) => ({ ...s }));
  while (out.length > max) {
    let at = 0;
    for (let i = 1; i < out.length - 1; i++) if (out[i + 1].earliest - out[i].latest < out[at + 1].earliest - out[at].latest) at = i;
    out.splice(at, 2, { earliest: out[at].earliest, latest: out[at + 1].latest });
  }
  return out;
}

const ENDED = new Set<RunStatus>(['completed', 'completed_with_errors', 'failed', 'canceled']);

/**
 * The lineage records for a run that has ended: one for its export dataset, or one for each Lake or
 * Lakehouse destination of a Lake cache run. None while the run is still going, for Lake caches
 * (temporary), or when nothing was written.
 */
export function lineageEntries(run: Run): LineageEntry[] {
  if (!ENDED.has(run.status)) return [];
  const cfg = run.config;
  const base = {
    runId: run.id,
    runName: cfg.name,
    status: run.status,
    finishedAt: run.finishedAt ?? run.updatedAt,
    earliest: cfg.earliest,
    latest: cfg.latest,
    query: cfg.query ? cfg.query.slice(0, 500) : undefined,
  };
  const out: LineageEntry[] = [];
  const t = cfg.export;
  if (t?.datasetId && !t.datasetId.startsWith(CACHE_DATASET_PREFIX)) {
    const leaves = leafChunks(run.chunks);
    const done = leaves.filter((c) => c.status === 'completed');
    const spans = mergeSpans(done);
    if (spans.length) {
      const tags = done.flatMap(chunkTags);
      out.push({
        ...base,
        datasetId: t.datasetId,
        kind: t.kind === 'search' ? 'search' : 'lake',
        spans: capSpans(spans),
        missing: leaves.length - done.length,
        tagged: !!t.tag,
        retried: run.cache?.superseded || undefined,
        cleanQuery: t.tag ? exportCleanQuery(t.datasetId, run.id, run.cache?.supersededTags ?? [], tags) : undefined,
      });
    }
  }
  for (const d of cfg.lake?.destinations ?? []) {
    const ex = d.export;
    if ((d.kind !== 'lake' && d.kind !== 'search') || !ex?.datasetId) continue;
    const batches = (run.cache?.deliveries ?? []).filter((b) => b.dest === d.id);
    const done = batches.filter((b) => b.status === 'completed');
    const spans = mergeSpans(done);
    if (!spans.length) continue;
    out.push({
      ...base,
      datasetId: ex.datasetId,
      kind: d.kind,
      spans: capSpans(spans),
      missing: batches.length - done.length,
      tagged: !!ex.tag,
      // Destinations are tagged per batch attempt; the run tag alone reads all of them.
      cleanQuery: ex.tag ? `dataset=${JSON.stringify(ex.datasetId)} | where sc_run == ${JSON.stringify(run.id)}` : undefined,
    });
  }
  return out;
}

/** What New run (and Chunker) suggest for a run that reads the dataset: the range earlier runs wrote. */
export interface LineageSuggestion {
  datasetId: string;
  /** From the oldest written event window to the newest. */
  earliest: number;
  latest: number;
  /** The runs that wrote it, newest first. */
  entries: LineageEntry[];
  /** Holes between written spans (seconds), summed over every run. */
  gapSeconds: number;
  /** Some run left windows unwritten. */
  missing: number;
  /** The tagged run's clean query, when exactly one run wrote the dataset and some attempts were retried. */
  cleanQuery?: string;
}

export function lineageSuggestion(datasetId: string, entries: LineageEntry[]): LineageSuggestion | undefined {
  const own = entries.filter((e) => e.datasetId === datasetId && e.spans.length);
  if (!own.length) return undefined;
  const spans = mergeSpans(own.flatMap((e) => e.spans));
  const earliest = spans[0].earliest;
  const latest = spans[spans.length - 1].latest;
  const covered = spans.reduce((n, s) => n + (s.latest - s.earliest), 0);
  const sorted = [...own].sort((a, b) => b.finishedAt - a.finishedAt);
  return {
    datasetId,
    earliest,
    latest,
    entries: sorted,
    gapSeconds: latest - earliest - covered,
    missing: own.reduce((n, e) => n + e.missing, 0),
    cleanQuery: own.length === 1 && own[0].retried ? own[0].cleanQuery : undefined,
  };
}
