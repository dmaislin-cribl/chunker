// Shared domain types: basics (1.3.109: split out of shared/types.ts, which re-exports every part).

/** Where a run's engine executes. */
export type EngineKind = 'backend' | 'browser';

/** How events leave Cribl Search. */
/**
 * search: results stay in Search history. direct: each chunk sends to Stream. lake: each chunk is
 * staged in a temporary Lake dataset, then sent once. export: each chunk writes to a Lake or Search
 * dataset that you keep.
 */
export type DeliveryMode = 'search' | 'direct' | 'lake' | 'export' | 'collect';

export type TimeZoneMode = 'local' | 'utc';

export type ChunkOrder = 'oldest' | 'newest';

export type ChunkStatus =
  | 'pending' // waiting to be launched (possibly after a backoff)
  | 'launching' // intent recorded, job not yet confirmed
  | 'running' // job created, polling
  | 'completed'
  | 'failed'
  | 'canceled'
  | 'split'; // replaced by two smaller chunks after hitting the row limit

export type RunStatus =
  | 'running'
  | 'paused' // no new chunks start; running chunks finish; Resume carries on
  | 'waiting_to_send' // Lake cache filled and verified; nothing sent until the user confirms
  | 'completed'
  | 'completed_with_errors'
  | 'failed'
  | 'canceled';

export type StepStatus = 'pending' | 'running' | 'completed' | 'failed' | 'skipped';

/** Resume (1.3.73): what the chunk's earlier attempts wrote, counted until two counts agree. */
export interface ResumeState {
  jobId?: string;
  /** The last count and when it was read (epoch ms). */
  count?: number;
  countedAt?: number;
  /** Count searches run, to give up after a few failures. */
  tries?: number;
  error?: string;
  /** 1.3.75: the count found `count` events written but the run has no event ID field: sample one. */
  needKey?: boolean;
  /** The search that samples one event the failed attempt wrote, to pick the event ID field. */
  keyJobId?: string;
  /** 1.3.152: the failed attempt's search whose cancel failed: counting waits until it has ended. */
  waitJob?: string;
}
