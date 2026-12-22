// Parallel searches never above what Cribl Search allows (1.3.74). New run and the Parallel searches
// dialog already cap the number at what Cribl can grow to, but a run started from a schedule, a
// template or Billy, or one that runs for hours while the Usage Groups or the dynamic cap change, could
// still ask for more. When the run first launches, then every SEARCH_CAP_IDLE_MS (SEARCH_CAP_CHECK_MS
// while Cribl queues the run's searches) as long as chunks wait, the engine reads the app's current
// limit (Usage Groups, dynamic concurrency, Leader CPUs: shared/plan/searchCapacity.ts, three calls) and
// starts at most that many searches at once. Unreadable: the last known limit stays.
import { readCapacity } from '../plan/searchCapacity.js';
import { queuedCount } from '../plan/searchLoad.js';
import type { Run } from '../types.js';
import { type EngineDeps, log } from './core.js';
import { numText } from '../text.js';
import { quiet } from '../app/bestEffort.js';

/** Read again this often while the run's searches wait in Cribl's queue (a sign it is over the limit)… */
export const SEARCH_CAP_CHECK_MS = 5 * 60_000;
/** …and this often otherwise. The server-side engine has about 25 calls a minute, so reads are rare. */
export const SEARCH_CAP_IDLE_MS = 30 * 60_000;
/** The ids the app's searches run as, when the caller doesn't say (the app's own id). */
export const DEFAULT_MEMBER_IDS = ['chunker'];

/** The launch limit from Cribl's search limits, or Infinity when unknown. */
export function searchCapLimit(run: Pick<Run, 'searchCap'>): number {
  const n = run.searchCap?.limit;
  return n !== undefined && n >= 1 ? n : Infinity;
}

export async function checkSearchCap(run: Run, deps: EngineDeps): Promise<void> {
  if (run.config.delivery === 'collect' || run.status !== 'running') return;
  if (!run.chunks.some((c) => c.status === 'pending')) return;
  const now = deps.now();
  if (run.config.concurrency <= 1) return;
  const every = queuedCount(run, now) > 0 ? SEARCH_CAP_CHECK_MS : SEARCH_CAP_IDLE_MS;
  if (run.searchCap && now - run.searchCap.at < every) return;
  if (deps.canSpend && !deps.canSpend(4)) return;
  const prev = searchCapLimit(run);
  const cap = await readCapacity(deps.api, deps.memberIds ?? DEFAULT_MEMBER_IDS, { running: false }).catch(quiet('engine/searchCap'));
  if (!cap || !(cap.now >= 1)) {
    run.searchCap = { ...run.searchCap, at: now };
    return;
  }
  run.searchCap = { at: now, limit: cap.now, setBy: cap.setBy };
  const want = run.config.concurrency;
  const was = Math.min(prev, want);
  const is = Math.min(cap.now, want);
  if (is === was) return;
  if (is < want) log(run, now, 'info', `Cribl Search allows ${numText(cap.now)} ${cap.now === 1 ? 'search' : 'searches'} at a time now (set by ${cap.setBy}), so the run starts at most ${numText(is)} at once instead of ${numText(want)}.`);
  else log(run, now, 'info', `Cribl Search allows ${numText(cap.now)} searches at a time now; back to ${numText(want)} at once.`);
}
