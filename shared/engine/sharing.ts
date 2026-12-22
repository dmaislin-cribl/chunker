// Search sharing in the engine (1.3.90): see shared/plan/sharing.ts for what it does and why. Runs once
// per pass before launches, only while the run has chunks to start.
import { countOthers, decide, fairShare, SHARING_CHECK_MS, SHARING_JOBS, type OtherSearches, type SharingSettings } from '../plan/sharing.js';
import type { Run } from '../types.js';
import { effectiveSharing } from '../run/runControl.js';
import { type EngineDeps, log } from './core.js';
import { DEFAULT_MEMBER_IDS, searchCapLimit } from './searchCap.js';
import { quiet, noteQuiet } from '../app/bestEffort.js';

/** Whether sharing applies to this run at all. */
export function sharingApplies(run: Pick<Run, 'config'>, s: SharingSettings | undefined): s is SharingSettings {
  return !!s && s.mode !== 'off' && !run.config.noSharing && run.config.delivery !== 'collect';
}

/** Whether a run is searching or about to (for fair share between runs). */
export function isSearching(run: Pick<Run, 'status' | 'config' | 'chunks'>): boolean {
  return run.status === 'running' && run.config.delivery !== 'collect' && run.chunks.some((c) => c.status === 'pending' || c.status === 'running' || c.status === 'launching');
}

/** One Search history read, for runs without a shared reader (tests, the browser engine). */
async function readOthers(run: Run, deps: EngineDeps): Promise<OtherSearches | undefined> {
  if (deps.canSpend && !deps.canSpend(1)) return undefined;
  try {
    const { items } = await deps.api.listJobs({ limit: SHARING_JOBS });
    const mine = new Set(run.chunks.flatMap((c) => (c.jobId ? [c.jobId] : [])));
    return countOthers(items, deps.memberIds ?? DEFAULT_MEMBER_IDS, mine, deps.now());
  } catch (quietErr) {
    noteQuiet('engine/sharing', quietErr);
    return undefined; // Search history unreadable: keep the last state
  }
}

export async function shareSearches(run: Run, deps: EngineDeps): Promise<void> {
  // Manual runs (1.3.98) only get suggestions; Auto runs follow Settings.
  const s = effectiveSharing(run.config, deps.sharing);
  const now = deps.now();
  if (!sharingApplies(run, s) || !run.chunks.some((c) => c.status === 'pending')) {
    if (run.sharing && run.sharing.state !== 'normal') log(run, now, 'info', !sharingApplies(run, s) ? 'Search sharing is off for this run now: back to its own speed.' : 'Search sharing: no chunks left to start.');
    delete run.sharing;
    return;
  }
  const cap = searchCapLimit(run);
  const own = Math.min(run.config.concurrency, cap);
  const peers = s.fairShare && Number.isFinite(cap) ? (deps.peers?.(run.id) ?? 0) : 0;
  const share = peers > 0 ? fairShare(cap, peers) : undefined;
  const base = Math.min(own, share ?? Infinity);
  let o = run.sharing?.others;
  if (!o || now - o.at >= SHARING_CHECK_MS) o = (deps.otherSearches ? await deps.otherSearches().catch(quiet('engine/sharing')) : await readOthers(run, deps)) ?? o;
  if (!o) return;
  const d = decide(run.sharing, o, base, s, now);
  if (share !== undefined && share < own) Object.assign(d.sharing, { peers, share });
  else { delete d.sharing.peers; delete d.sharing.share; }
  const prevShare = run.sharing?.share;
  run.sharing = d.sharing;
  if (d.log) log(run, now, d.log.level, d.log.message);
  if (d.sharing.share !== prevShare) {
    if (d.sharing.share !== undefined) log(run, now, 'info', `Search sharing: ${peers} other ${peers === 1 ? 'run' : 'runs'} of this app ${peers === 1 ? 'is' : 'are'} searching too, so this run starts at most ${d.sharing.share} of the ${cap} searches Cribl allows the app at once.`);
    else if (prevShare !== undefined) log(run, now, 'info', `Search sharing: no other run of this app is searching, so back to ${own} at a time.`);
  }
}
