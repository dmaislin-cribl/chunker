// Chunks before the data starts (1.3.83). A range that begins long before a dataset's first event
// would otherwise search window after empty window (seen live: years of 0-event chunks).
//  - New run records the first event it found (config.dataFirst): chunks that end before it are
//    marked done with no data, without a search.
//  - Newest-first runs have a safety net: once the 3 oldest chunks finished so far (with every newer
//    one finished too) found nothing, one `| limit 1` search over everything older checks whether any
//    data is left. If none, the waiting chunks there are marked "no data before …". One probe per run.
import { launchOrder, leafChunks } from '../run/chunking.js';
import type { Chunk, Run, RunConfig } from '../types.js';
import { errMessage, log, type EngineDeps } from './core.js';
import { isTerminalJobStatus } from '../api/core.js';
import { quiet } from '../app/bestEffort.js';

export const EMPTY_STREAK = 3;
/** 1.3.152: how long the older-data probe may run before the run gives up on it and searches every chunk. */
export const PROBE_TIMEOUT_MS = 5 * 60_000;

/** Runs this applies to: searches over data Cribl stores (not Splunk, history, Stream Replay). */
export function probeable(cfg: RunConfig): boolean {
  return !cfg.source && cfg.delivery !== 'collect' && !cfg.splunk && /\bdataset\s*=/.test(firstStage(cfg.query));
}

/** The query's first stage (the dataset and its filters), which says whether any data is there. */
export function firstStage(query: string): string {
  let quote = '';
  for (let i = 0; i < query.length; i++) {
    const ch = query[i]!;
    if (quote) { if (ch === '\\') i++; else if (ch === quote) quote = ''; }
    else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '|') return query.slice(0, i).trim();
  }
  return query.trim();
}

const empty = (c: Chunk) => c.status === 'completed' && (c.eventCount ?? c.sentCount ?? c.writtenCount) === 0;

const utc = (t: number) => new Date(t * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';

function markNoData(run: Run, before: number, now: number): number {
  let n = 0;
  for (const c of run.chunks) {
    if (c.status !== 'pending' || c.latest > before || c.attempts) continue;
    c.status = 'completed';
    c.eventCount = 0;
    if (run.config.delivery === 'direct' || run.config.delivery === 'export') c.sentCount = 0;
    c.noDataBefore = before;
    c.completedAt = now;
    n++;
  }
  return n;
}

/** Where to probe: the start of the oldest finished chunk, when the newest-first run is due one. */
export function probeDue(run: Run): number | undefined {
  if (run.config.order !== 'newest' || run.dataProbe) return undefined;
  const newest = launchOrder(leafChunks(run.chunks), 'newest');
  let done = 0;
  while (done < newest.length && newest[done]!.status === 'completed') done++;
  if (done < EMPTY_STREAK || done === newest.length) return undefined;
  if (!newest.slice(done - EMPTY_STREAK, done).every(empty)) return undefined;
  if (!newest.slice(done).some((c) => c.status === 'pending' && !c.attempts)) return undefined;
  const before = newest[done - 1]!.earliest;
  return before > run.config.earliest ? before : undefined;
}

export async function skipBeforeData(run: Run, deps: EngineDeps): Promise<void> {
  if (run.status !== 'running' || !probeable(run.config)) return;
  const now = deps.now();
  const first = run.config.dataFirst;
  if (first !== undefined && first > run.config.earliest) {
    const n = markNoData(run, Math.floor(first / 3600) * 3600, now);
    if (n) log(run, now, 'info', `Marked ${n} chunk${n === 1 ? '' : 's'} before the data's first event (${utc(first)}) as done with no data, without searching them.`);
  }
  // 1.3.152: the probe never blocks a pass: it starts one search, then each pass reads its status once.
  // (runAndWait here polled for up to 2 minutes inside a backend tick, past its call budget and time.)
  const p = run.dataProbe;
  if (p?.jobId && p.found === undefined) {
    if (deps.canSpend && !deps.canSpend(2)) return;
    try {
      const status = await deps.api.jobStatus(p.jobId);
      if (!isTerminalJobStatus(status)) {
        if (now - p.at < PROBE_TIMEOUT_MS) return;
        await deps.api.cancelJob(p.jobId).catch(quiet('engine/dataStart'));
        throw new Error(`no answer in ${PROBE_TIMEOUT_MS / 60_000} minutes`);
      }
      if (status !== 'completed') throw new Error(`the search ${status}`);
      const found = (await deps.api.results(p.jobId, 1)).rows.length > 0;
      run.dataProbe = { at: p.at, before: p.before, found };
      if (found) {
        log(run, now, 'info', `The last ${EMPTY_STREAK} chunks found nothing, but there is older data before ${utc(p.before)}, so the run carries on.`);
        return;
      }
      const n = markNoData(run, p.before, now);
      log(run, now, 'info', `The last ${EMPTY_STREAK} chunks found nothing and one search found no data at all before ${utc(p.before)}, so ${n} older chunk${n === 1 ? ' was' : 's were'} marked done with no data instead of searched.`);
    } catch (e) {
      // Couldn't check: carry on searching every chunk (nothing is skipped on a guess).
      run.dataProbe = { at: p.at, before: p.before, found: true };
      log(run, now, 'warn', `Couldn't check for older data (${errMessage(e)}); searching every chunk.`);
    }
    return;
  }
  const before = probeDue(run);
  if (before === undefined) return;
  if (deps.canSpend && !deps.canSpend(1)) return;
  try {
    const jobId = await deps.api.createJob(`${firstStage(run.config.query)} | limit 1`, run.config.earliest, before);
    run.dataProbe = { at: now, before, jobId };
  } catch (e) {
    run.dataProbe = { at: now, before, found: true };
    log(run, now, 'warn', `Couldn't check for older data (${errMessage(e)}); searching every chunk.`);
  }
}
