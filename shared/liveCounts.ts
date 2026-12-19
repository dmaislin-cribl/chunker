// 1.3.102: events so far for a running chunk, read by the open run page. Cribl's job metrics report
// eventsOut only when the job ends (live, demo 2026-12-19: 0 while running, 1,050 at the end), but the
// job's results grow as it runs (202, 321, 863, 1,050) wherever the events are kept in the job: Search
// only, and exports / sends / Lake caches with tee on. The engine doesn't read these (its calls per
// minute are few); the page does, every LIVE_COUNT_MS, for at most LIVE_COUNT_MAX running chunks.
import type { Chunk, RunConfig } from './types.js';

export const LIVE_COUNT_MS = 4_000;
export const LIVE_COUNT_MAX = 8;

/** Do this run's running jobs hold their events as results, so their count is events so far? */
export function liveCountApplies(config: Pick<RunConfig, 'delivery' | 'export' | 'lake' | 'send'>): boolean {
  switch (config.delivery) {
    case 'search': return true;
    case 'export': return !!config.export?.tee;
    case 'lake': return !!config.lake?.tee;
    case 'direct': return !!config.send?.tee;
    default: return false;
  }
}

/** The running chunks' job ids to read now. */
export function liveCountJobs(chunks: Pick<Chunk, 'status' | 'jobId'>[]): string[] {
  return chunks.filter((c) => c.status === 'running' && c.jobId).map((c) => c.jobId!).slice(0, LIVE_COUNT_MAX);
}
