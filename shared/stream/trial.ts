// Try a short window first (1.3.116, Stream Replay): the run sends one short window, checks where its
// events landed, and pauses for the user; Continue sends the rest. The window is carved out of the
// first chunk in launch order, so it is part of the run and nothing is sent twice. Pure; the engine
// part is shared/engine/trial.ts, the UI is TrialFields (Destinations) and TrialCard (run page).
import { launchOrder } from '../run/chunking.js';
import type { Chunk, ChunkOrder, CollectConfig, Run } from '../types.js';
import { numText } from '../text.js';

/** Window choices New run offers, seconds (0 = the first chunk as it is). */
export const TRIAL_CHOICES = [
  { id: 'chunk', label: 'First chunk', seconds: 0 },
  { id: '15m', label: '15 minutes', seconds: 900 },
  { id: '1h', label: '1 hour', seconds: 3600 },
  { id: 'custom', label: 'Custom', seconds: undefined },
] as const;
export const TRIAL_MIN_SECONDS = 60;
/** Lakehouse makes events searchable within seconds; check every 30 s for at most 5 minutes. */
export const TRIAL_CHECK_MS = 30_000;
export const TRIAL_LAKEHOUSE_DEADLINE_MS = 5 * 60_000;
/** Lake writes each file when it closes, about 5 minutes after its first event (Lake Destination default). */
export const TRIAL_LAKE_WAIT_MS = 5 * 60_000;
export const TRIAL_LAKE_DEADLINE_MS = 15 * 60_000;

export type TrialVerdict = 'landed' | 'partly' | 'main' | 'retimed' | 'readtime' | 'none' | 'failed' | 'sent';

/** found: own time in the window; retimed: Lakehouse gave the arrival time (real one in _original_time);
 * readTime: stamped later than the window with no _original_time (Stream's breakers didn't read the
 * event's own time); inMain: Lakehouse sent them to main with _dataset_reason. */
export interface TrialCounts { found: number; retimed: number; readTime: number; inMain: number }

export interface TrialState {
  /** sending: only the trial chunk may launch; checking: its events are being counted; paused: waiting
   * for the user; done: Continue was pressed (the rest of the run launches as usual). */
  state: 'sending' | 'checking' | 'paused' | 'done';
  chunkId: string;
  earliest: number;
  latest: number;
  /** Counts in the window before anything was sent (an existing dataset may already hold events there). */
  baseline?: TrialCounts;
  /** When the trial chunk finished (ms), and when the next check may run. */
  sentAt?: number;
  checkAt?: number;
  checkFrom?: number;
  jobId?: string;
  /** What the Collector reported sending. */
  sent?: number;
  /** The last counts (minus the baseline), and the one before, to see them settle. */
  counts?: TrialCounts;
  prevFound?: number;
  settled?: boolean;
  sample?: Array<Record<string, unknown>>;
  verdict?: TrialVerdict;
  why?: string;
  checkedAt?: number;
  /** A search failed: what it said (the check is then reported as not done, never as passed). */
  error?: string;
}

/** The trial window length a config asks for: undefined when off, 0 for the first chunk. */
export function trialSeconds(c: CollectConfig | undefined): number | undefined {
  if (!c?.trial) return undefined;
  const s = c.trial.seconds ?? 0;
  return s > 0 ? Math.max(TRIAL_MIN_SECONDS, Math.round(s)) : 0;
}

/**
 * Carves the trial window out of the first chunk in launch order: newest first takes the end of the
 * newest chunk, oldest first the start of the oldest. Returns the chunks (ids kept unique) and the
 * trial chunk's id; no trial when the run is one chunk no longer than the window.
 */
export function withTrialChunk(chunks: Chunk[], order: ChunkOrder, seconds: number): { chunks: Chunk[]; trial?: Pick<TrialState, 'chunkId' | 'earliest' | 'latest'> } {
  const first = launchOrder(chunks, order)[0];
  if (!first) return { chunks };
  const width = first.latest - first.earliest;
  const take = seconds > 0 ? Math.min(seconds, width) : width;
  if (chunks.length === 1 && take >= width) return { chunks };
  if (take >= width) return { chunks, trial: { chunkId: first.id, earliest: first.earliest, latest: first.latest } };
  const newest = order === 'newest';
  const t: Chunk = { ...first, id: `${first.id}t`, earliest: newest ? first.latest - take : first.earliest, latest: newest ? first.latest : first.earliest + take };
  const rest: Chunk = { ...first, earliest: newest ? first.earliest : first.earliest + take, latest: newest ? first.latest - take : first.latest };
  const out = chunks.flatMap((c) => (c.id === first.id ? (newest ? [rest, t] : [t, rest]) : [c]));
  return { chunks: out, trial: { chunkId: t.id, earliest: t.earliest, latest: t.latest } };
}

/** While the trial holds the run: only its chunk may launch. */
export function trialHolds(run: Pick<Run, 'trial'>): boolean {
  return !!run.trial && run.trial.state !== 'done';
}

const q = (s: string) => JSON.stringify(s);

/**
 * The one search a trial check runs, over [window start, now + 1 h]: events in the dataset with their
 * own time in the window, events Lakehouse re-timed (their real time kept in _original_time, their
 * _time the arrival), and, for Lakehouse, events that went to main with _dataset_reason instead.
 */
export function trialQuery(c: CollectConfig, latest: number): string | undefined {
  const land = c.land;
  if (!land?.dataset) return undefined;
  if (land.kind === 'lake') return `dataset=${q(land.dataset)} | summarize found=countif(_time < ${latest}), readTime=countif(_time >= ${latest})`;
  const ds = `dataset == ${q(land.dataset)}`;
  return `(dataset=${q(land.dataset)} or dataset="main") | summarize found=countif(${ds} and _time < ${latest}), retimed=countif(${ds} and isnotempty(_original_time)), readTime=countif(${ds} and _time >= ${latest} and isempty(_original_time)), inMain=countif(dataset == "main" and isnotempty(_dataset_reason))`;
}

/** A few landed events, for the card: their time, the kept real time and the datatype. */
export function trialSampleQuery(c: CollectConfig, latest: number): string | undefined {
  const land = c.land;
  if (!land?.dataset) return undefined;
  return `dataset=${q(land.dataset)} | where _time < ${latest} | limit 5 | project _time, ${land.kind === 'lakehouse' ? '_original_time, datatype, ' : ''}dataset`;
}

export function readCounts(row: Record<string, unknown> | undefined): TrialCounts {
  const n = (k: string) => { const v = Number(row?.[k]); return Number.isFinite(v) ? v : 0; };
  return { found: n('found'), retimed: n('retimed'), readTime: n('readTime'), inMain: n('inMain') };
}

export function minus(a: TrialCounts, b: TrialCounts | undefined): TrialCounts {
  if (!b) return a;
  const d = (k: keyof TrialCounts) => Math.max(0, a[k] - b[k]);
  return { found: d('found'), retimed: d('retimed'), readTime: d('readTime'), inMain: d('inMain') };
}

/** The verdict once the counts settled (or the deadline passed), in plain words. */
export function trialVerdict(t: Pick<TrialState, 'sent' | 'counts'>, kind: 'lake' | 'lakehouse', dataset: string, settled: boolean): { verdict: TrialVerdict; why: string } {
  const sent = t.sent ?? 0;
  const c = t.counts ?? { found: 0, retimed: 0, readTime: 0, inMain: 0 };
  const num = (n: number) => numText(n);
  if (!sent) return { verdict: 'none', why: 'The Collector sent no events for this window, so there was nothing to check. Try a window that holds data, or check the source with Check a sample.' };
  if (c.retimed) return { verdict: 'retimed', why: `${num(c.retimed)} of the events got the time they arrived instead of their own: they are older than ${dataset} expects. Their real time is kept in _original_time, but searches by time will miss them. Widen the dataset's expected time range before you continue.` };
  if (c.readTime) return { verdict: 'readtime', why: `${num(c.readTime)} of the events in ${dataset} carry the time they were read, not their own: the Collector's Event Breaker didn't read their time. Searches by time will put them in the wrong place. Pick or make a ruleset that reads the time (Event breaking, under Sources) before you continue.` };
  if (c.inMain) return { verdict: 'main', why: `${num(c.inMain)} events went to main instead of ${dataset}, with _dataset_reason saying why (often a dataset that doesn't exist on that engine). Search dataset="main" | where isnotempty(_dataset_reason) to see the reason.` };
  if (!c.found) return { verdict: 'none', why: settled ? `The Collector sent ${num(sent)} events but none can be found in ${dataset} yet.${kind === 'lake' ? ' Lake writes each file when it closes; give it a few more minutes and Check again.' : ' Check again in a minute; if still none, check the Destination and the dataset.'}` : 'Still counting.' };
  const share = c.found / sent;
  if (share < 0.95) return { verdict: 'partly', why: `${num(c.found)} of the ${num(sent)} events sent are in ${dataset} so far (${Math.round(share * 100)}%).${kind === 'lake' ? ' Lake may still be writing files.' : ''} A Collector can count a few more than land; Check again, or continue if that is close enough.` };
  return { verdict: 'landed', why: `${num(c.found)} events are in ${dataset} with their own time (the Collector sent ${num(sent)}). Continue sends the rest.` };
}

/** One line for the run page, the Runs list and Ask Chunker. */
export function trialText(t: TrialState | undefined): string | undefined {
  if (!t) return undefined;
  if (t.state === 'sending') return 'Sending the tried window first.';
  if (t.state === 'checking') return 'Checking where the tried window\'s events landed.';
  if (t.state === 'paused') return `Paused after the tried window: ${t.why ?? t.verdict ?? 'checked'}`;
  return undefined;
}

/** The Start dialog's line for a tried window. */
export function trialStartText(c: CollectConfig | undefined, chunkSeconds: number): string | undefined {
  const s = trialSeconds(c);
  if (s === undefined) return undefined;
  const w = s > 0 ? Math.min(s, chunkSeconds) : chunkSeconds;
  const n = w % 3600 === 0 ? w / 3600 : Math.round(w / 60);
  const words = `${n} ${w % 3600 === 0 ? 'hour' : 'minute'}${n === 1 ? '' : 's'}`;
  return `Tries ${words} first: sends that window, checks where its events landed${c?.land?.dataset ? ` in ${c.land.dataset}` : ''}, and pauses. Press Continue on the run page to send the rest.`;
}
