// Shared domain types: chunk (1.3.109: split out of shared/types.ts, which re-exports every part).
import type { SplunkChunk } from '../sources/splunk.js';
import type { ChunkStatus, RunStatus, StepStatus, ResumeState } from './basics.js';

export interface Chunk {
  id: string;
  /** Epoch seconds, inclusive. */
  earliest: number;
  /** Epoch seconds, exclusive. */
  latest: number;
  status: ChunkStatus;
  /** Attempts in the current round; Retry resets it so the chunk gets its full retries again. */
  attempts: number;
  /** Launches over the chunk's whole life, never reset. Used for Lake attempt tags (so no tag is
   * ever reused) and to tell whether a chunk ran more than once. */
  tries?: number;
  /** Epoch ms. The chunk is not launched again before this time (retry / throttle backoff). */
  notBefore?: number;
  jobId?: string;
  /** Job of the last attempt that failed or was handed off, kept so it can still be opened. */
  lastJobId?: string;
  jobStatus?: string;
  /** Cribl Search is provisioning compute for the running job (v2 'Provisioning instances...' / 'Getting instances ready...'). */
  provisioning?: 'cold' | 'warm';
  /** Ms the current attempt spent waiting for provisioning; not counted against the chunk timeout (up to 5 minutes). */
  provisionedMs?: number;
  provisionCheckedAt?: number;
  /** Lake mode: tag written into sc_try for the attempt that produced this chunk's cached events. */
  cacheTag?: string;
  eventCount?: number;
  sentCount?: number;
  /** Lake cache: what the chunk's export reported writing. The cache count must reach it before
   * verify accepts the totals (Lake data becomes searchable gradually). */
  writtenCount?: number;
  droppedCount?: number;
  maybeTruncated?: boolean;
  /** maybeTruncated because it reached the source's limit per request (config.sourceLimit), not Cribl's row limit. */
  sourceCapped?: boolean;
  /** Migrate from Splunk, paged: the chunk's Splunk job and the pages read so far. */
  splunk?: SplunkChunk;
  /** The count came from results the job kept, which stop at the row limit, so the real number is at
   * least this (export to lake with tee=true). The events themselves were all written. */
  countIsMinimum?: boolean;
  /** Verify counts: what the query matches in this chunk's window, from a count search. */
  check?: ChunkCheck;
  /** Late recount: the count of the window some minutes after the run finished. */
  late?: ChunkCheck;
  /** Chunk id this one was split from, when auto-split created it. */
  splitFrom?: string;
  /** Resume of a tagged export (1.3.73, shared/run/resume.ts): attempts whose events count toward this
   * chunk besides its own cacheTag. They wrote part of the window before failing. */
  keptTags?: string[];
  /** Resume: earlier attempts' tags whose events this chunk's export skips (anti-join on the run's
   * event ID field), so only the events they didn't write are written. */
  skipTags?: string[];
  /** Resume: this chunk covers only the events with hash(eventId, mod) == rem, so the anti-join's
   * right side stays under Cribl's 50,000-event join limit. */
  part?: { mod: number; rem: number };
  /** Resume: chunk ids that share this chunk's window as partitions of one failed chunk. */
  partOf?: string;
  /** Resume: counting what the earlier attempts wrote before the next attempt starts. */
  resume?: ResumeState;
  /** 1.3.80: Stop canceled this chunk's search part-way (epoch ms). Retry asks whether to run it again
   * when that could deliver events twice (shared/plan/pickUp.ts stopPickUp). */
  stoppedMidway?: number;
  /** 1.3.82: when the user stopped or skipped this chunk on its own (the run went on). */
  skipped?: number;
  /** Not searched because the data starts later (1.3.83): epoch seconds of where it starts. */
  noDataBefore?: number;
  /** History runs (RunConfig.source): the Search history job whose stored results this chunk delivers. */
  sourceJobId?: string;
  error?: string;
  startedAt?: number;
  completedAt?: number;
  /** How long Cribl says the search ran (its timeStarted to timeCompleted), ms (1.3.58). The engine
   * notices a finish up to a tick later, so this is the real search time; completedAt - startedAt isn't. */
  criblMs?: number;
  launchedAt?: number;
  /** Progress of the running attempt, from the job's metrics (events and bytes read, events sent).
   * Stall detection cancels an attempt whose counters stop moving (RunConfig.stallMinutes). */
  progress?: ChunkProgress;
  /** Times this chunk was canceled for making no progress, over its whole life. */
  stalls?: number;
  /** 1.3.75: export attempts that timed out or that Cribl dropped; at 2 the chunk is halved in time before its next attempt.
   * 1.3.100: any delivery, and a Search worker running out of memory counts 2 at once, so one is enough. */
  heavy?: number;
  /** 1.3.100: the last heavy failure was a Search worker out of memory. */
  heavyOom?: boolean;
  /** What the finished search read, from its job metrics (totalMetrics bytesIn / eventsIn). */
  bytesRead?: number;
  eventsScanned?: number;
  /** Times the user re-ran this finished chunk from Validation. */
  reruns?: number;
}

export interface ChunkProgress {
  /** Epoch ms of the last metrics read. */
  at: number;
  /** Sum of the job's progress counters; any change counts as progress. */
  value: number;
  /** Events the job has sent or written so far (0 = nothing delivered yet). */
  out: number;
  /** Epoch ms the value last changed (or the attempt started running). */
  changedAt: number;
}

export interface FlowState {
  /** Parallel searches at a time right now. */
  limit: number;
  /** Epoch ms the current limit started being measured. */
  since: number;
  /** Events delivered by finished chunks when the measurement started. */
  movedAtStart: number;
  /** Events per minute measured at each limit (the latest measurement). */
  rates: Record<string, number>;
  /** Epoch ms: hold the limit until then before probing higher again. */
  holdUntil?: number;
  /** The limit measured before the current one (1.3.59: steps can be more than one). */
  prev?: number;
}

export interface ChunkCheck {
  jobId?: string;
  /** 1.3.152 (engine/countJobs.ts): when the app first saw the count search, and the first failed status read in a row. */
  jobSeenAt?: number;
  errorSince?: number;
  /** Events the query matches in the window. */
  source?: number;
  tries?: number;
  error?: string;
}

/** Counts each completed chunk's window again some minutes after the run finished (RunConfig.lateRecountMinutes). */
export interface LateCheck {
  state: StepStatus;
  /** Epoch ms: when the recount starts. */
  dueAt: number;
  startedAt?: number;
  finishedAt?: number;
  /** Chunks counted again. */
  checked?: number;
  /** Chunks whose window now holds more events than when the run counted it. */
  grew?: Array<{ id: string; earliest: number; latest: number; before: number; after: number }>;
  /** Events the windows gained in all. */
  lateEvents?: number;
}

/** One Lake dataset a routed target writes to through a Cribl Lake Destination. */
export interface ArrivalTarget {
  /** The routed target (routedTargets key: 'send', or the cache destination id). */
  key: string;
  group: string;
  /** The Cribl Lake Destination's id. */
  outputId: string;
  /** The Lake dataset it writes to; looked up from the Destination when the app didn't create it. */
  dataset?: string;
  /** The sc_route value the run's events carry. */
  marker: string;
  /** A reusable Route's marker, shared with other runs: the count can include their events. */
  shared?: boolean;
  /** Events the run sent to this target (send metrics). */
  expected?: number;
  /** Events counted in the dataset; `stable` once two counts a minute apart agree. */
  found?: number;
  stable?: boolean;
  jobId?: string;
  /** 1.3.152 (engine/countJobs.ts). */
  jobSeenAt?: number;
  errorSince?: number;
  tries?: number;
  error?: string;
}

export interface ArrivalCheck {
  state: StepStatus;
  /** Epoch ms: when counting starts (last send + the wait). */
  dueAt: number;
  /** The wait applied, seconds (after any longer Max file open time on a Destination). */
  waitSeconds: number;
  /** Epoch ms of the last send the wait counts from. */
  sentAt: number;
  startedAt?: number;
  finishedAt?: number;
  /** Next count, while waiting for the totals to settle. */
  nextAt?: number;
  /** Stop waiting for the totals to settle after this (epoch ms). */
  giveUpAt?: number;
  targets: ArrivalTarget[];
  note?: string;
}

export interface CountCheck {
  state: StepStatus;
  /** The status the run takes once the check is done. */
  then: RunStatus;
  startedAt: number;
  finishedAt?: number;
  checked?: number;
  matched?: number;
  /** Chunks whose delivered count differs from the source. */
  mismatched?: string[];
  /** Events in the source but not delivered, and delivered but not in the source (summed per chunk). */
  missing?: number;
  extra?: number;
  /** Chunks whose delivered count is unknown or only a minimum. */
  unknown?: number;
}
