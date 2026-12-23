// Shared domain types: run (1.3.109: split out of shared/types.ts, which re-exports every part).
import type { AlertConfirm } from '../alerts/alertConfirm.js';
import type { RunSharing, SharingAnswer } from '../plan/sharing.js';
import type { StreamWatch } from '../stream/streamLoad.js';
import type { RestoreState } from '../sources/ddaa.js';
import type { TrialState } from '../stream/trial.js';
import type { EngineKind, DeliveryMode, TimeZoneMode, RunStatus, StepStatus } from './basics.js';
import type { CollectScale, CollectSetup, StreamSetup } from './stream.js';
import type { Chunk, FlowState, LateCheck, ArrivalCheck, CountCheck } from './chunk.js';
import type { DeliveryBatch } from './lake.js';
import type { RunConfig } from './config.js';
import type { AlertEvent, RunAlert, NotifyTarget, RunApproval } from './alert.js';

export interface CacheState {
  create: StepStatus;
  /** Create step retrying after 429/5xx/network errors: since when, how often, and when next. */
  createErrorSince?: number;
  createRetries?: number;
  createRetryAt?: number;
  /** Lakehouse exports that create an engine: when the app asked for it, and its last status. */
  engineRequestedAt?: number;
  engineStatus?: string;
  verify: StepStatus;
  send: StepStatus;
  cleanup: StepStatus;
  /** Last two verify totals and when they were read, to detect the count settling. */
  verifyCount?: number;
  verifyStableAt?: number;
  verifyStartedAt?: number;
  verifyNextAt?: number;
  verifyJobId?: string;
  sendJobId?: string;
  sendJobStatus?: string;
  sendEvents?: number;
  sendDropped?: number;
  /** Export runs: events in the dataset from attempts that were later retried or replaced. */
  superseded?: number;
  /** Tags of those attempts (at most 200), for the query that excludes them. */
  supersededTags?: string[];
  /** Send was requested by the user (or autoSend) and should run on the next step. */
  sendRequested?: boolean;
  /** Runs with destinations: every delivery search, batch by batch and destination by destination. */
  deliveries?: DeliveryBatch[];
  /** Destinations whose dataset was created (or found) before their first batch. */
  destReady?: string[];
  /** 1.3.152: per destination, when its dataset create first failed with a transient error (epoch ms). */
  destErrorSince?: Record<string, number>;
  /** Lakehouse destinations that create their dataset: the engine the run asked for (at the start, so
   * it can provision while the chunks run) and its last status. */
  destEngines?: Record<string, { requestedAt?: number; waitSince?: number; status?: string; error?: string }>;
  error?: string;
  note?: string;
}

export interface LogEntry {
  at: number;
  level: 'info' | 'warn' | 'error';
  message: string;
  chunkId?: string;
}

/** The run's searches waiting in the Cribl Search queue, and what else Search history showed running. */
export interface SearchLoad {
  /** Epoch ms the queue was first seen. */
  since: number;
  /** The run's searches queued at the last pass. */
  queued: number;
  /** Epoch ms the run logged it (after QUEUE_NOTICE_MS). */
  noticedAt?: number;
  /** Epoch ms of the last Search history read, and what it found not finished. */
  checkedAt?: number;
  outside?: number;
  outsideQueued?: number;
  /** Searches of this app's other runs. */
  app?: number;
  /** Who ran the outside searches (up to 5). */
  users?: string[];
}

export interface Run {
  /** Newest-first runs (1.3.83): the one probe for older data after empty chunks (shared/engine/dataStart.ts). */
  /** 1.3.152: `jobId` while the probe search runs (checked once per pass); `found` once it answered. */
  dataProbe?: { at: number; before: number; found?: boolean; jobId?: string };
  id: string;
  /** Schema version of this document (shared/run/migrate.ts RUN_SCHEMA_VERSION). */
  v: number;
  config: RunConfig;
  engine: EngineKind;
  status: RunStatus;
  /** When the run was paused (status 'paused'). */
  pausedAt?: number;
  /** Pause and Resume (1.3.80, shared/plan/pickUp.ts): each pause, the chunk it picks up at and the
   * finished chunks before it, so the run page and Validation show it carried on where it stopped. */
  pauses?: PauseMark[];
  /** 1.3.116: why the run is paused, when the app paused it (the tried window, shared/stream/trial.ts). */
  pauseWhy?: 'trial';
  /** 1.3.116: Try a short window first (Stream Replay). */
  trial?: TrialState;
  chunks: Chunk[];
  cache?: CacheState;
  createdAt: number;
  createdBy?: string;
  startedAt?: number;
  finishedAt?: number;
  /** Epoch ms the run last became active (created, retried, send requested). Older stop commands are ignored. */
  activatedAt?: number;
  /** IDs of the last commands applied, so a command read twice acts once. */
  appliedCommands?: string[];
  updatedAt: number;
  /** Refresh counts from Cribl (Validation): when it last ran and what it found. */
  countsRefresh?: { at: number; updated: number; missing: number };
  /** Who last advanced the run, for the UI's "engine heartbeat". */
  heartbeat?: { by: EngineKind; at: number };
  /** Start only after this run has finished (runs split back to back). */
  after?: string;
  /** Part n of m when the run is one of several split back to back. */
  part?: { n: number; of: number };
  approval?: RunApproval;
  /** What New run estimated when the run was created, for the run page before chunk timings exist. */
  estimate?: { totalSeconds?: number; events?: number; bytes?: number; searchSeconds?: number; searches?: number; streamBytes?: number };
  /** Launch limit lowered after Cribl throttled new searches; raised again as launches succeed. */
  throttle?: { limit: number; at: number };
  /**
   * 1.3.99: Cribl Search refusing to start this run's searches (HTTP 403) after it had accepted them,
   * in a row. Seen live right after a search ran out of memory or while Search throttled: retried like
   * throttling, and only a long streak fails the chunk. Cleared by the next search Cribl accepts.
   */
  refusals?: { streak: number; since: number };
  /** 1.3.74: Cribl Search's current limit on the app's searches at once (shared/engine/searchCap.ts), read every few minutes. */
  searchCap?: { at: number; limit?: number; setBy?: string };
  /** Stream pressure check for runs that send to Stream (shared/stream/streamLoad.ts). */
  stream?: StreamWatch;
  /** Set while some of the run's searches wait in the Cribl Search queue (shared/plan/searchLoad.ts). */
  load?: SearchLoad;
  /** Search sharing (1.3.90, shared/plan/sharing.ts): slowed or paused for searches outside the app. */
  sharing?: RunSharing;
  /** Throughput tuning (RunConfig.tuneConcurrency): the current limit and what each limit delivered. */
  flow?: FlowState;
  /** Epoch ms of the last chunk launch (RunConfig.launchGapSeconds). */
  lastLaunchAt?: number;
  /** Epoch ms the last chunk attempt finished, done or failed (RunConfig.waitForEach). */
  lastFinishedAt?: number;
  /** 1.3.101: set by Resume: the next chunk starts without the pause after each chunk or the launch
   * gap, and without waiting out retry backoffs. Cleared once a chunk launches. */
  startNow?: boolean;
  /** Epoch ms. A staggered or delayed start: no chunk launches before this. */
  startAt?: number;
  /** Verify counts against the source (RunConfig.verifyCounts). */
  countCheck?: CountCheck;
  /** Late recount (RunConfig.lateRecountMinutes). */
  lateCheck?: LateCheck;
  /** Lake arrival check (RunConfig.lakeArrivalCheck). */
  arrivalCheck?: ArrivalCheck;
  /** Jobs the engine asked Cribl to cancel without success yet; retried on later steps. */
  pendingCancels?: string[];
  /** When each pending cancel first failed (epoch ms); given up after CANCEL_GIVE_UP_MS. */
  pendingCancelSince?: Record<string, number>;
  /** One of the run's searches (or Collector jobs) was canceled outside the app's own Stop, in Cribl
   * Search or Stream: the engine stops the whole run instead of failing that chunk (shared/engine/stop.ts). */
  canceledOutside?: { at: number; jobId: string; what: string; reason?: string; chunkId?: string };
  /** The last time that stopped the run (shown on the run page; Retry clears it). */
  stoppedOutside?: { at: number; jobId: string; what: string; reason?: string; chunkId?: string };
  /** Alerts the run's alert limit held back (RunAlert.limit), with the first and last time. */
  alertsHeld?: { count: number; first: number; last: number; /** How many of them a later alert has mentioned. */ told?: number };
  /** Restore from DDAA first (RunConfig.splunk.restore): the wait before any chunk (shared/engine/restore.ts). */
  restore?: RestoreState;
  /** When the finish alert was handled, and how. */
  alerted?: { at: number; sent?: boolean; error?: string; notified?: string[]; confirm?: AlertConfirm };
  /** Send the alert again was asked for (Runs page or run page); the engine sends it and clears this. */
  alertResend?: { at: number; by?: string };
  /** How many times the alert was sent again. */
  alertResends?: number;
  /** The alert targets checked when the run started: the ones Cribl no longer has. */
  targetCheck?: { at: number; missing: string[]; error?: string };
  /** Lake cache runs alerting on cache_ready: the alert sent when the cache was complete and checked. */
  cacheAlerted?: { at: number; error?: string; notified?: string[] };
  /** progress alerts: the last digest (when, how many jobs were done then, how many digests so far). */
  progressAlerted?: { at: number; done: number; count: number; error?: string; notified?: string[] };
  /** 1.3.134: why the run isn't moving now, since when, and when it alerted (shared/alerts/stuck.ts). */
  stuck?: import('../alerts/stuck.js').StuckState;
  /** Stages whose System Message was posted (RunConfig.stageMessages). */
  stageMessages?: string[];
  /** Set when the server-side engine hit a permission error and moved the run to the browser. */
  handedOff?: { at: number; reason: string };
  /** Stream Routes the run set up (SendTarget.routing mode 'route'), and their cleanup. */
  streamSetup?: StreamSetup[];
  /** delivery 'collect' (Stream Replay): the Collector setup, done before any chunk runs. */
  collect?: CollectSetup;
  /** 1.3.127: Scale up for this run (RunConfig.collect.scale). */
  scale?: CollectScale;
  /** 1.3.134: approvals of the run's Stream cleanup tasks, by task id (shared/stream/cleanupPlan.ts computes the tasks). */
  cleanupDecisions?: Record<string, CleanupDecision>;
  log: LogEntry[];
}

/** 1.3.134 Someone approved (or kept) one Stream cleanup task of a run. */
export interface CleanupDecision {
  approved: boolean;
  by?: string;
  at: number;
  /** Approved at Start, before the run ran. */
  atStart?: boolean;
}

/** Lightweight row kept in the runs index so the list page loads without reading every run. */
export interface RunSummary {
  id: string;
  /** Started by a copy (RunConfig.copyId). */
  copyId?: string;
  /** 1.3.134: who started it (Run.createdBy: a username, or `schedule "X"` / `copy "X"`). */
  createdBy?: string;
  /** Totals for the Runs page (shared/run/runStats.ts); missing on summaries saved before 1.3.19. */
  stats?: import('../run/runStats.js').SummaryStats;
  name: string;
  status: RunStatus;
  engine: EngineKind;
  delivery: DeliveryMode;
  earliest: number;
  latest: number;
  timeZone: TimeZoneMode;
  chunkLabel: string;
  total: number;
  done: number;
  failed: number;
  events?: number;
  createdAt: number;
  updatedAt: number;
  datasetId?: string;
  /** 1.3.80: every Lake or Lakehouse dataset the run writes to (shared/sources/datasets.ts datasetsWrittenBy). */
  writesTo?: string[];
  /** shared/store.ts deliveryTarget. */
  target?: string;
  /** The query, first 2,000 characters (duplicate checks). */
  query?: string;
  /** Restore from DDAA first: the indexes, when it was asked for and where the wait is (overlap checks, Runs page). */
  restore?: { indexes: string[]; requestedAt: number; state?: 'waiting' | 'ready' | 'failed' };
  finishedAt?: number;
  /** What the run alerts on (empty or missing = no alert). */
  alertOn?: AlertEvent[];
  /** The run's alert targets (ids), for Send the alert again. */
  alertTargets?: string[];
  after?: string;
  part?: { n: number; of: number };
  /** Searches at a time (the throttled limit when Cribl is throttling). */
  concurrency?: number;
  /** Searches running right now (chunks running or launching); missing before 1.3.21. */
  running?: number;
  /** Search sharing (1.3.90): what it does to the run, and an ask waiting for an answer. */
  sharing?: { state: 'normal' | 'lowered' | 'paused'; text?: string; why?: string; ask?: { why: string; deadline: number; at: number } };
  startAt?: number;
  /** On hold until someone commits and deploys in Stream: the Worker Groups and what each needs. */
  streamHold?: Array<{ group: string; awaiting: 'commit' | 'deploy' }>;
  /** Finished, but its Stream cleanup isn't live: the Worker Groups to commit and deploy. */
  streamCleanup?: string[];
  /** 1.3.134: Stream cleanup tasks waiting for approval (their titles). */
  cleanupAsk?: string[];
  /** 1.3.134: Collectors whose removal someone approved on this run (the sweep may remove them once unused). */
  cleanupApproved?: Array<{ group: string; id: string }>;
  /** 1.3.116: Try a short window first: where it is, and the verdict once paused. */
  trial?: { state: 'sending' | 'checking' | 'paused'; verdict?: string };
}

/** `retryFailed` only resets chunks that already failed, so it is safe while a run is going. */
export type CommandType = 'stop' | 'skipChunks' | 'retry' | 'retryFailed' | 'rerunChunks' | 'send' | 'deleteCache' | 'pause' | 'resume' | 'resize' | 'cleanupStream' | 'checkCleanup' | 'refreshCounts' | 'restoreReady' | 'restoreFailed' | 'clearRestore' | 'resendAlert' | 'alertLimit' | 'sharing' | 'trialCheck' | 'scaleRestore' | 'scaleSkip' | 'approveCleanup' | 'keepCleanup';

export interface PauseMark {
  at: number;
  resumedAt?: number;
  /** The first chunk that was waiting when the pause took effect (its id and window start). */
  nextChunk?: string;
  nextEarliest?: number;
  /** Chunks finished when the run resumed. */
  doneBefore?: number;
}

export interface Command {
  id: string;
  runId: string;
  type: CommandType;
  at: number;
  by?: string;
  /** resize: new size for chunks that have not started (paused runs only), and/or parallel searches at a time. */
  chunkSeconds?: number;
  chunkLabel?: string;
  concurrency?: number;
  /** resize: the size was chosen as about this many events per chunk. */
  targetEvents?: number;
  /** resize (1.3.73): one chunk at a time, and the pause after each (RunConfig.waitForEach). */
  waitForEach?: boolean;
  pauseSeconds?: number;
  /** resize (1.3.98): Auto or Manual (shared/run/runControl.ts). */
  control?: 'auto' | 'manual';
  /** cleanupStream: remove or disable the run's Routes now, overriding the run's choice (Keep). */
  cleanupMode?: 'remove' | 'disable';
  /** rerunChunks: the chunks to run again (finished or failed leaf chunks). */
  chunkIds?: string[];
  /** retry (1.3.80): leave the chunks Stop cut off mid-search canceled, so nothing they sent arrives twice. */
  skipStopped?: boolean;
  /** resendAlert: send to these targets (and keep them as the run's targets). Missing = the run's own. */
  notify?: NotifyTarget[];
  /** alertLimit: the run's new alert limit (RunAlert.limit); null = back to the default. */
  alertLimit?: RunAlert['limit'] | null;
  /** sharing (1.3.90): Apply now, Not now, or Keep full speed. */
  sharing?: SharingAnswer;
  /** approveCleanup / keepCleanup (1.3.134): the cleanup tasks decided (missing = every open one). */
  taskIds?: string[];
}
