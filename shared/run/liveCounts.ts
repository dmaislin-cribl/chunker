// 1.3.102: events so far for a running chunk, read by the open run page. Cribl's job metrics report
// eventsOut only when the job ends (live, demo 2026-12-19: 0 while running, 1,050 at the end), but the
// job's results grow as it runs (202, 321, 863, 1,050) wherever the events are kept in the job: Search
// only, and exports / sends / Lake caches with tee on. The engine doesn't read these (its calls per
// minute are few); the page does, every LIVE_COUNT_MS, for at most LIVE_COUNT_MAX running chunks.
//
// 1.3.105: an export / send without tee keeps no events in the job (its results are only the
// "Begin exporting" and "Exporting complete" rows), so the count comes from the job's metrics instead:
// totalMetrics.eventsOut grows while the job runs and ends at what the export wrote (live, demo
// 2026-12-19, Lake export of CloudTrail: 0, 271, 408 while running; 408 in "Exporting complete").
// sendMetrics.eventsOut stays 0 until the end, so it isn't used.
//
// 1.3.123: Stream Replay runs have no search job, but each running chunk is a Collector job in Stream,
// and GET /m/<group>/jobs/<id> reports its stats while it runs (files found, tasks done, events and
// bytes read so far, shared/stream/collect.ts readCollectStats). The page reads those instead.
import type { CollectJobInfo } from '../stream/collect.js';
import type { Chunk, RunConfig } from '../types.js';
import { numText } from '../text.js';

export const LIVE_COUNT_MS = 4_000;
export const LIVE_COUNT_MAX = 8;

/** Where a running job's events so far are read: its results (they hold the events), its metrics
 * (exports and sends without tee), or nowhere (Collector runs have no search job to read). */
export type LiveCountSource = 'results' | 'metrics' | 'collect';

export function liveCountSource(config: Pick<RunConfig, 'delivery' | 'export' | 'lake' | 'send'>): LiveCountSource | undefined {
  switch (config.delivery) {
    case 'search': return 'results';
    case 'export': return config.export?.tee ? 'results' : 'metrics';
    case 'lake': return config.lake?.tee ? 'results' : 'metrics';
    case 'direct': return config.send?.tee ? 'results' : 'metrics';
    case 'collect': return 'collect';
    default: return undefined;
  }
}

/** Do this run's running jobs hold their events as results, so their count is events so far? */
export function liveCountApplies(config: Pick<RunConfig, 'delivery' | 'export' | 'lake' | 'send'>): boolean {
  return liveCountSource(config) === 'results';
}

/** The running chunks' job ids to read now. */
export function liveCountJobs(chunks: Pick<Chunk, 'status' | 'jobId'>[]): string[] {
  return chunks.filter((c) => c.status === 'running' && c.jobId).map((c) => c.jobId!).slice(0, LIVE_COUNT_MAX);
}

/** A running chunk's live numbers: events so far, and for a Collector job what Stream has done. */
export interface LiveCount {
  events?: number;
  bytes?: number;
  /** Files the Collector found in the chunk's window. */
  files?: number;
  /** Collector tasks (one per batch of files): done and in all. */
  tasksDone?: number;
  tasks?: number;
}

/** A Collector job's stats as live numbers (undefined when Stream reports none yet). */
export function collectLive(info: Pick<CollectJobInfo, 'events' | 'bytes' | 'discovered' | 'tasks'>): LiveCount | undefined {
  const out: LiveCount = {};
  if (info.events !== undefined) out.events = info.events;
  if (info.bytes !== undefined) out.bytes = info.bytes;
  if (info.discovered !== undefined) out.files = info.discovered;
  const t = info.tasks;
  if (t?.count !== undefined) {
    out.tasks = t.count;
    out.tasksDone = (t.finished ?? 0) + (t.failed ?? 0) + (t.cancelled ?? 0) + (t.orphaned ?? 0);
  }
  return Object.keys(out).length ? out : undefined;
}

/** One line for a running Collector chunk: what Stream has done so far. */
export function collectLiveText(l: LiveCount | undefined, fmt: (n: number) => string = (n) => numText(n)): string {
  if (!l) return 'Started in Stream; waiting for its first numbers.';
  const parts: string[] = [];
  if (l.files !== undefined) parts.push(`${fmt(l.files)} ${l.files === 1 ? 'file' : 'files'} found`);
  if (l.tasks !== undefined) parts.push(`${fmt(l.tasksDone ?? 0)} of ${fmt(l.tasks)} tasks done`);
  if (l.events !== undefined) parts.push(`${fmt(l.events)} events read`);
  return parts.length ? `${parts.join(', ')}.` : 'Started in Stream; waiting for its first numbers.';
}

/** The same, short, for the Chunks table (events have their own column). */
export function collectLiveShort(l: LiveCount | undefined, fmt: (n: number) => string = (n) => numText(n)): string {
  if (!l || (l.files === undefined && l.tasks === undefined)) return 'Started; no numbers yet';
  return [l.files !== undefined && `${fmt(l.files)} ${l.files === 1 ? 'file' : 'files'}`, l.tasks !== undefined && `${fmt(l.tasksDone ?? 0)} of ${fmt(l.tasks)} tasks`].filter(Boolean).join(' · ');
}
