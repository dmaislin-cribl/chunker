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
import type { Chunk, RunConfig } from './types.js';

export const LIVE_COUNT_MS = 4_000;
export const LIVE_COUNT_MAX = 8;

/** Where a running job's events so far are read: its results (they hold the events), its metrics
 * (exports and sends without tee), or nowhere (Collector runs have no search job to read). */
export type LiveCountSource = 'results' | 'metrics';

export function liveCountSource(config: Pick<RunConfig, 'delivery' | 'export' | 'lake' | 'send'>): LiveCountSource | undefined {
  switch (config.delivery) {
    case 'search': return 'results';
    case 'export': return config.export?.tee ? 'results' : 'metrics';
    case 'lake': return config.lake?.tee ? 'results' : 'metrics';
    case 'direct': return config.send?.tee ? 'results' : 'metrics';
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
