// Try a short window first (1.3.116): the engine side of shared/stream/trial.ts. While the trial holds the run,
// launchChunks starts only the trial chunk. Once it finishes, the app counts where its events landed
// (one small search per pass, repeated until the count settles) and pauses the run for the user.
// Every step tolerates running twice: a search in flight is kept in run.trial.jobId and polled.
import { isTerminalJobStatus } from '../api.js';
import {
  TRIAL_CHECK_MS, TRIAL_LAKE_DEADLINE_MS, TRIAL_LAKE_WAIT_MS, TRIAL_LAKEHOUSE_DEADLINE_MS,
  minus, readCounts, trialQuery, trialSampleQuery, trialVerdict, type TrialState,
} from '../stream/trial.js';
import type { Run } from '../types.js';
import { type EngineDeps, errMessage, isChunkTerminal, log } from './core.js';
import { numText } from '../text.js';
import { quiet } from '../app/bestEffort.js';

/** An existing dataset may already hold events in the window: count them first. */
export function trialNeedsBaseline(run: Run): boolean {
  const land = run.config.collect?.land;
  return !!land?.dataset && !land.create && !!run.trial && !run.trial.baseline;
}

/** Whether `id` is the chunk or was split from it (directly or through other halves). */
function derivedFrom(run: Run, id: string, root: string): boolean {
  let x = run.chunks.find((c) => c.id === id);
  for (let i = 0; x && i < 32; i++) {
    if (x.id === root) return true;
    const from = x.splitFrom;
    x = from ? run.chunks.find((c) => c.id === from) : undefined;
  }
  return false;
}

/** 1.3.152: the trial window's chunks: the trial chunk, or the halves it was split into (heavy windows are halved). */
export function trialChunks(run: Run, root: string): Run['chunks'] {
  return run.chunks.filter((c) => c.status !== 'split' && derivedFrom(run, c.id, root));
}

/** Whether launchChunks may start this chunk now (only the trial chunk or its halves, once its baseline is read). */
export function trialAllows(run: Run, chunkId: string): boolean {
  const t = run.trial;
  if (!t || t.state === 'done') return true;
  return t.state === 'sending' && derivedFrom(run, chunkId, t.chunkId) && !trialNeedsBaseline(run);
}

type Searched = { rows: Array<Record<string, unknown>> } | { error: string } | undefined;

/** One search across passes: starts it, then polls it on later passes; rows once it completed. */
async function search(t: TrialState, deps: EngineDeps, query: string, earliest: number, latest: number): Promise<Searched> {
  if (deps.canSpend && !deps.canSpend(3)) return undefined;
  if (!t.jobId) {
    try {
      t.jobId = await deps.api.createJob(query, earliest, latest);
    } catch (e) {
      return { error: errMessage(e) };
    }
    return undefined;
  }
  let status: string;
  try {
    status = await deps.api.jobStatus(t.jobId);
  } catch (e) {
    delete t.jobId;
    return { error: errMessage(e) };
  }
  if (!isTerminalJobStatus(status)) return undefined;
  const id = t.jobId;
  delete t.jobId;
  if (status !== 'completed') return { error: (await deps.api.jobFailureReason(id).catch(quiet('engine/trial'))) ?? `The search ${status}.` };
  const { rows } = await deps.api.results(id, 20);
  return { rows };
}

function pauseForUser(run: Run, t: TrialState, now: number): void {
  t.state = 'paused';
  t.checkedAt = now;
  delete t.checkAt;
  if (run.status === 'running') {
    run.status = 'paused';
    run.pausedAt = now;
    run.pauseWhy = 'trial';
    run.pauses = [...(run.pauses ?? []), { at: now }].slice(-20);
  }
  log(run, now, t.verdict === 'landed' || t.verdict === 'sent' ? 'info' : 'warn', `Paused after the tried window: ${t.why ?? ''} Continue sends the rest.`);
}

/** Advances the trial: baseline, then (once the trial chunk ends) the checks, then the pause. */
export async function stepTrial(run: Run, deps: EngineDeps): Promise<void> {
  const t = run.trial;
  const c = run.config.collect;
  if (!t || !c || t.state === 'done' || t.state === 'paused') return;
  const now = deps.now();
  const nowSec = Math.floor(now / 1000);
  const land = c.land;
  const query = trialQuery(c, t.latest);

  if (t.state === 'sending') {
    if (query && trialNeedsBaseline(run)) {
      const r = await search(t, deps, query, t.earliest, nowSec + 3600);
      if (r && 'rows' in r) t.baseline = readCounts(r.rows[0]);
      // A baseline that can't be read: check without one, and say so.
      if (r && 'error' in r) {
        t.baseline = { found: 0, retimed: 0, readTime: 0, inMain: 0 };
        log(run, now, 'warn', `Could not count what ${land!.dataset} already holds in the tried window (${r.error}); the check counts everything there.`);
      }
      return;
    }
    // A tried window too heavy for one Collector run is halved: it is decided by its halves.
    const parts = trialChunks(run, t.chunkId);
    if (!parts.length || !parts.every(isChunkTerminal)) return;
    t.sentAt = now;
    t.sent = parts.reduce((a, x) => a + (x.sentCount ?? x.eventCount ?? 0), 0);
    const bad = parts.find((x) => x.status !== 'completed');
    if (bad) {
      t.verdict = 'failed';
      t.why = `The tried window's Collector run ${bad.status}${parts.length > 1 ? ` (${bad.id}, one of the ${parts.length} parts it was split into)` : ''}${bad.error ? `: ${bad.error}` : ''}.`;
      return pauseForUser(run, t, now);
    }
    if (!query || !land) {
      t.verdict = 'sent';
      t.why = `The Collector sent ${numText(t.sent)} events to ${c.output || 'the group\'s Routes'}. Check them there.`;
      return pauseForUser(run, t, now);
    }
    t.state = 'checking';
    t.checkFrom = now;
    t.checkAt = now + (land.kind === 'lake' ? TRIAL_LAKE_WAIT_MS : 10_000);
    log(run, now, 'info', `The tried window sent ${numText(t.sent)} events; ${land.kind === 'lake' ? 'checking Lake once it has written its files (about 5 minutes)' : 'checking where they landed'}.`);
    return;
  }

  // checking: count once per pass until the counts settle (or the deadline), then the sample.
  if (!query || !land) return;
  if (!t.settled) {
    if ((t.checkAt ?? 0) > now && !t.jobId) return;
    const r = await search(t, deps, query, t.earliest, nowSec + 3600);
    if (!r) return;
    if ('error' in r) {
      t.error = r.error;
      t.verdict = 'none';
      t.why = `The check could not run: ${r.error}. Search the dataset yourself, then Continue or Stop.`;
      return pauseForUser(run, t, now);
    }
    delete t.error;
    const counts = minus(readCounts(r.rows[0]), t.baseline);
    t.prevFound = t.counts?.found;
    t.counts = counts;
    const deadline = (t.checkFrom ?? now) + (land.kind === 'lake' ? TRIAL_LAKE_WAIT_MS + TRIAL_LAKE_DEADLINE_MS : TRIAL_LAKEHOUSE_DEADLINE_MS);
    const all = counts.found + counts.retimed + counts.readTime + counts.inMain >= (t.sent ?? 0);
    const stable = t.prevFound === counts.found && counts.found > 0;
    if (!(all || stable) && now < deadline) {
      t.checkAt = now + TRIAL_CHECK_MS;
      return;
    }
    t.settled = true;
  }
  // A few events for the card, then the verdict.
  if (!t.sample && t.counts && t.counts.found > 0) {
    const sq = trialSampleQuery(c, t.latest);
    const r = sq ? await search(t, deps, sq, t.earliest, t.latest) : { rows: [] };
    if (!r) return;
    t.sample = 'rows' in r ? r.rows.slice(0, 5) : [];
  }
  const v = trialVerdict(t, land.kind, land.dataset, true);
  t.verdict = v.verdict;
  t.why = v.why;
  pauseForUser(run, t, now);
}

/** Check again (command trialCheck): count once more, the run staying paused. */
export function recheckTrial(run: Run, now: number): boolean {
  const t = run.trial;
  if (!t || t.state !== 'paused' || !run.config.collect?.land) return false;
  t.state = 'checking';
  t.checkAt = now;
  t.checkFrom = now;
  delete t.counts;
  delete t.settled;
  delete t.prevFound;
  delete t.sample;
  delete t.jobId;
  return true;
}
