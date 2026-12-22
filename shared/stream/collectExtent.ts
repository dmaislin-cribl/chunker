// Stream Replay's All time (1.3.120): where a Collector's data starts, found from the folders it lists.
//
// A Collector path with time tokens (`/AWSLogs/${account_id}/CloudTrail/${region}/${_time:%Y}/${_time:%m}/${_time:%d}/`)
// puts each file's date in its folders, and a list-only run over a window lists only that window's
// folders. Live (demo, chunker_cloudtrail_v2, 2026-12-21):
//  - a list-only run over all time had found 44,010 files after three minutes and was still going, and
//    the files it reports first are not the oldest (they came back from 2026-11-05 once, 2026-12-06 the
//    next time), so neither waiting for the listing nor reading its first files works;
//  - but whether a window holds any file is quick to tell: a run over [0, 2026-01-01) finished with
//    nothing in 1.7 s, and runs over [0, 2026-11-01) and [0, 2026-12-06) had found 260 and 270 files
//    1.8 s in (the job's own count, before any results are written).
// So the app asks "anything before T?" (a list run over [0, T), cancelled as soon as it counts a file),
// a year at a time back from now, then halves the year down to the day (to the hour when the path has
// one). About a dozen runs of two seconds. Each run is read-only: nothing is saved, committed or
// deployed, and every job is cancelled once it has answered.
// Pure apart from `collectorFirstEvent`.

import type { CriblApi } from '../api.js';
import { runBody } from './collect.js';
import type { DataExtent } from '../sources/dataExtent.js';
import { quiet } from '../app/bestEffort.js';

/** The Collector's path (S3, Azure Blob, Google Cloud Storage…), when it has one. */
export function collectorPath(job: Record<string, unknown> | undefined): string | undefined {
  const conf = (job?.collector as { conf?: Record<string, unknown> } | undefined)?.conf;
  const p = conf?.path;
  return typeof p === 'string' && p ? p.replace(/^(['"`])(.*)\1$/, '$2') : undefined;
}

/** True when the path names the date with `${_time:…}` tokens (at least the year). */
export function hasPathTime(path: string | undefined): boolean {
  return !!path && /\$\{_time:[^}]*%Y/.test(path);
}

/** The finest step the path's folders tell apart: an hour when it has %H, else a day. */
export function pathStep(path: string | undefined): number {
  return path && /\$\{_time:[^}]*%H/.test(path) ? 3600 : 86_400;
}

/** Why listing can't find the first event for this Collector, or undefined when it can. */
export function collectorAllTimeBlocked(job: Record<string, unknown> | undefined): string | undefined {
  if (!job) return 'Loading the Collector…';
  const path = collectorPath(job);
  if (!path) return 'All time needs a Collector that reads files from a path (S3, Azure Blob, Google Cloud Storage).';
  if (!hasPathTime(path)) return 'All time needs the Collector\'s path to hold the date, with time tokens like ${_time:%Y}/${_time:%m}/${_time:%d}; without them Stream would list every file.';
  return undefined;
}

export interface CollectorExtentOpts {
  /** Run the saved Collector by its id (else the job is sent inline, without one). */
  saved?: boolean;
  nowSec?: number;
  /** How long one list run may take to answer before the app stops it (ms). */
  stepMs?: number;
  pollMs?: number;
  sleep?: (ms: number) => Promise<void>;
  signal?: AbortSignal;
  /** Each question and its answer, for the log. */
  onStep?: (before: number, found: boolean) => void;
}

type Api = Pick<CriblApi, 'runCollectJob' | 'collectJob' | 'cancelCollectJob' | 'collectJobErrors'>;

/** Whether the Collector lists any file before `before` (a list run over [0, before), cancelled once it answers). */
async function anyBefore(api: Api, group: string, job: Record<string, unknown>, before: number, opts: CollectorExtentOpts): Promise<boolean> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const body = runBody(job, {}, 0, before, 'list');
  if (!opts.saved) delete body.id;
  const id = await api.runCollectJob(group, body);
  const until = Date.now() + (opts.stepMs ?? 60_000);
  try {
    for (;;) {
      if (opts.signal?.aborted) throw new Error('Stopped.');
      const info = await api.collectJob(group, id);
      if ((info.discovered ?? 0) > 0) return true;
      if (['finished', 'failed', 'cancelled', 'orphaned'].includes(info.state)) {
        if (info.state === 'finished' && !(info.tasks?.failed ?? 0)) return false;
        const why = (await api.collectJobErrors(group, id).catch(quiet('collectExtent'))) ?? info.reason ?? `The list run ${info.state}.`;
        throw new Error(`Stream couldn't list the files: ${why}`);
      }
      if (Date.now() > until) throw new Error(`Stream was still listing after ${Math.round((opts.stepMs ?? 60_000) / 1000)} seconds without an answer.`);
      await sleep(opts.pollMs ?? 1_000);
    }
  } finally {
    await api.cancelCollectJob(group, id).catch(quiet('collectExtent', false));
  }
}

/** The start of a UTC year, in epoch seconds. */
const yearStart = (y: number) => Date.UTC(y, 0, 1) / 1000;

/**
 * The first event's time for a Collector whose path holds the date (see the top): the start of the
 * oldest day (or hour) with a file. The data starts no earlier, so a range from there misses nothing.
 */
export async function collectorFirstEvent(api: Api, group: string, job: Record<string, unknown>, opts: CollectorExtentOpts = {}): Promise<DataExtent> {
  const blocked = collectorAllTimeBlocked(job);
  if (blocked) throw new Error(blocked);
  const now = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const step = pathStep(collectorPath(job));
  const ask = async (t: number) => {
    const found = await anyBefore(api, group, job, t, opts);
    opts.onStep?.(t, found);
    return found;
  };
  if (!(await ask(now))) return { method: 'collector', empty: true };
  // A year at a time: `hi` has a file before it, `lo` has none.
  let hi = now;
  let y = new Date(now * 1000).getUTCFullYear();
  let lo = yearStart(y);
  while (y > 1990 && (await ask(lo))) {
    hi = lo;
    lo = yearStart(--y);
  }
  // Halve [lo, hi) down to one step: the first file is in [lo, lo + step).
  lo = Math.floor(lo / step) * step;
  while (hi - lo > step) {
    const mid = lo + Math.floor((hi - lo) / step / 2) * step;
    if (await ask(mid)) hi = mid;
    else lo = mid;
  }
  return { method: 'collector', first: lo, last: now };
}
