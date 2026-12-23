// Shared domain types: stream (1.3.109: split out of shared/types.ts, which re-exports every part).
import type { LakeSearchVersion } from './lake.js';

/**
 * Stream Replay: a Collector in Cribl Stream reads the data (S3, Cribl Lake, …) and sends it on
 * through the Worker Group. Each chunk is one Collector run over its time window (shared/stream/collect.ts).
 */
export type CollectSource =
  /** A Collector already saved in the group; its own auth stays in Stream. */
  | {
    kind: 'saved'; id: string;
    /** 1.3.118: Event Breaker rulesets for this run only, in the run's copy of the Collector (the saved one is never changed). Unset: the Collector's own. */
    breakerRulesets?: string[];
    /** 1.3.118: the app's own JSON Array ruleset for this run, saved in the group (breakers.yml only) at Start. */
    newRuleset?: AppRulesetSpec;
    /** 1.3.118: the user said no to the ruleset the app chose by itself: don't choose one again. */
    noAutoRuleset?: true;
    /** 1.3.118: a ruleset the app picked by itself from the group, with why. */
    autoPick?: AutoPick;
  }
  /** A Cribl Lake dataset: the app saves a cribl_lake Collector for it. */
  | { kind: 'lake'; dataset: string }
  /** An S3 bucket: the app saves an S3 Collector that signs in with the Workers' IAM role or an
   * AssumeRole ARN (with its External ID, which AWS treats as an identifier, not a secret). Never
   * access keys: the app stores no credentials. `fromDataset`: copied from this Cribl Search dataset
   * (shared/stream/collectSetup.ts); '' while the user is still choosing one. */
  | { kind: 's3'; bucket: string; path?: string; region?: string; assumeRoleArn?: string; externalId?: string; fromDataset?: string; breakerRulesets?: string[]; newRuleset?: AppRulesetSpec; keepWhole?: boolean; noAutoRuleset?: true; autoPick?: AutoPick };

export interface CollectConfig {
  group: string;
  source: CollectSource;
  /** Straight to this Destination (through `pipeline`, passthru when unset). Unset: the group's Routes decide. */
  output?: string;
  pipeline?: string;
  /** 1.3.116: land the events in one Lake or Lakehouse dataset (shared/stream/landing.ts). `output` is then the
   * Lakehouse Destination, or the Lake Destination for the dataset (the app's chunker_lake_<dataset>). */
  land?: LandTarget;
  /** 1.3.116: send a short window first, check where it landed, and pause (shared/stream/trial.ts). No seconds = the first chunk. */
  trial?: { seconds?: number };
  /** 1.3.127: Scale up for this run (shared/stream/groupScale.ts). A Cribl-managed group only; the original size is put back when the run ends. */
  scale?: { to: number; fill?: boolean; maxHours?: number };
}

/**
 * Where a Stream Replay lands (1.3.116). Lakehouse: each run's Collector body adds the fields `dataset`
 * (and `datatype` when known), which Lakehouse takes as given and skips its Dataset (and Datatype) rules
 * for; the shared rulesets are never changed. Lake: a Cribl Lake Destination writes to the dataset.
 */
export type LandTarget =
  | {
    kind: 'lakehouse';
    dataset: string;
    engine?: string;
    /** Create the dataset on `engine` first, with no lower bound on its expected event times. */
    /** 1.3.123: `suffix` adds _YYYYmmddHH (UTC, when the run starts) to the name, as new export datasets do; `baseId` is the name typed. */
    create?: { retentionDays: number; suffix?: boolean; baseId?: string };
    /** Widen an existing dataset's expected time range to `earliest` (a relative time, e.g. -400d) first. */
    widen?: string;
    datatype?: string;
  }
  | {
    kind: 'lake';
    dataset: string;
    lakeId?: string;
    create?: { retentionDays: number; format?: 'json' | 'parquet'; searchVersion?: LakeSearchVersion; suffix?: boolean; baseId?: string };
    datatype?: string;
  };

/** Stream Replay setup: the Collector the chunks run, and the commit and deploy that make it live. */
/** An Event Breaker ruleset the app makes for its Collector (1.3.92, shared/stream/breakers.ts): one JSON Array rule. */
export interface AppRulesetSpec {
  /** The field that holds the records (CloudTrail: Records). Empty with `lines`. */
  arrayField: string;
  /** A field of each record to take `_time` from (CloudTrail: eventTime). */
  timeField?: string;
  /**
   * 1.3.118: no array: one event per line, each up to 134,217,728 bytes (for big single JSON events
   * Stream's default cuts at 51,200 bytes). `arrayField` is ignored.
   */
  lines?: true;
  /** 1.3.118: chosen by the app (from the names or a sample), with why; the user can say no. */
  auto?: string;
  /**
   * 1.3.118: a copy of one of the group's rulesets (Cribl's own can't be edited, and the app never edits
   * anyone else's), with every rule's Max event bytes raised to 134,217,728 and the named rules'
   * conditions opened to `true`. `arrayField` is ignored.
   */
  copyOf?: RulesetCopy;
}

/** 1.3.118: a ruleset of the group the app picked by itself (already at Stream's highest limit). */
export interface AutoPick { id: string; why: string }

export interface RulesetCopy {
  /** The ruleset copied. */
  from: string;
  /** Its rules as Stream returned them. */
  rules: Array<Record<string, unknown>>;
  /** Rules (by name) whose condition becomes `true`, so they apply to every file. */
  opened?: string[];
}

/** 1.3.127: the run's Worker Group scale-up and its restore (shared/engine/scale.ts). */
export interface CollectScale {
  group: string;
  /** estimatedIngestRate before the run (put back at the end) and the size the run asked for. */
  from: number;
  to: number;
  state: 'pending' | 'waiting' | 'ready' | 'restoring' | 'restored' | 'kept' | 'skipped' | 'failed';
  /** The app's PATCH went through: the restore is owed. */
  applied?: boolean;
  /** Healthy Worker Processes before, and the size's processes (0 when unknown). */
  before?: number;
  target?: number;
  /** Healthy processes and Workers at the last read. */
  processes?: number;
  workers?: number;
  requestedAt?: number;
  checkedAt?: number;
  steadySince?: number;
  readyAt?: number;
  /** The Workers did not reach the target by SCALE_READY_MS: the run started anyway. */
  timedOut?: boolean;
  /** Collector runs at a time before the app raised it to fill the slots. */
  concurrencyFrom?: number;
  /** Safety: put back by then even while the run still runs. */
  restoreBy?: number;
  restoredAt?: number;
  /** Failed resize attempts (up), and failed restores. */
  tries?: number;
  restoreTries?: number;
  retryAt?: number;
  error?: string;
  note?: string;
  /** 1.3.152: joined another run's scale-up (no resize of its own). */
  joined?: boolean;
  /** 1.3.152: ended while other runs still held the scale-up: they put the size back. */
  handedTo?: string[];
}

/**
 * 1.3.152: one Worker Group's scale-up, shared by the runs holding it (KV scalehold/<group>). `from` is the
 * size before the first of them; `to` the size the app set last; `holders` each run's id → its restoreBy.
 * The last holder to end puts `from` back.
 */
export interface ScaleHold {
  group: string;
  from: number;
  to: number;
  holders: Record<string, number>;
  at: number;
}

export interface CollectSetup {
  state: 'pending' | 'ready' | 'failed';
  /** The saved Collector each chunk runs (the user's, or the one the app saved). */
  jobId?: string;
  /** The app saved (or updated) the Collector for this run. */
  saved?: boolean;
  /** The app saved (or updated) its Event Breaker ruleset for this run (1.3.92). */
  rulesetSaved?: boolean;
  /** 1.3.116 landing: the app added the Lake Destination (outputs.yml, committed with the Collector),
   * and the datasets it created or widened. */
  outputSaved?: boolean;
  /** 1.3.152: a fingerprint of each file's uncommitted diff right after the app wrote it, so a resumed commit can tell someone else's later edit. */
  wroteDiffs?: Record<string, string>;
  createdOutputs?: string[];
  createdDatasets?: string[];
  widened?: string[];
  /** Waiting for someone else's changes in Stream to be committed or deployed (1.3.92): why, and since when. */
  hold?: string;
  holdSince?: number;
  /** What would end it: someone's commit (uncommitted changes in the app's files) or a deploy. */
  holdFor?: 'commit' | 'deploy';
  /** The group's version before the app wrote anything, and the commit it deployed. */
  baseVersion?: string;
  commit?: string;
  deployedAt?: number;
  /** 1.3.110: the Workers' settle check after the deploy: first seen settled, and what is still not. */
  settledAt?: number;
  settleWhy?: string;
  error?: string;
  /** Transient errors: when to try again, and since when it has been failing. */
  retryAt?: number;
  errorSince?: number;
  retries?: number;
}

export interface SendTarget {
  /** Worker Group id, `default`, or `__url__` for a custom HTTP Source URL. */
  group: string;
  url?: string;
  tee: boolean;
  /** How Stream handles the events once its Cribl HTTP Source receives them. Missing on older runs
   * = manual (Stream's existing Routes decide). shared/stream/streamRouting.ts */
  routing?: StreamRouting;
}

/** Route mode: the app adds one passthru Route for the run (to one Destination, or through an
 * Output Router to several) and removes or disables it when the run ends. Manual: Stream's own
 * Routes decide; the events still carry the sc_route marker so a Route can match them. */
export interface StreamRouting {
  mode: 'manual' | 'route';
  /** Route mode: Destination ids in the Worker Group, 1 to MAX_ROUTED_OUTPUTS. */
  outputs: string[];
  /** What happens to the Route (and Output Router) when the run ends. */
  cleanup: 'remove' | 'disable' | 'keep';
  /** Turn the group's Cribl HTTP Source on at setup if it is off. */
  enableSource?: boolean;
  /** Route mode: use one standing Route per Worker Group and Destination set, shared by every run
   * that sends there. The first run adds it (you commit and deploy); later runs find it and start
   * without another deploy. `cleanup` does not apply; see `reuseCleanup`. */
  reuse?: boolean;
  /** Reusable Route: what happens to it when this run ends. Missing = keep (for later runs). Disable
   * or remove skip it while another active run still uses the Route. */
  reuseCleanup?: 'keep' | 'disable' | 'remove';
  /** Ignored since 1.3.7: the engine never commits or deploys on its own; every routed run waits for a person to
   * commit and deploy in Stream. Kept so older saved runs, schedules and templates still load. */
  deploy?: 'auto' | 'manual';
  /** Ignored since 1.3.7 (see `deploy`). */
  deployOthers?: boolean;
  /** Route mode: Cribl Lake Destinations the app creates (id chunker_lake_<dataset>) and
   * routes to, each for a Lake dataset it creates first if asked. Their ids are also in `outputs`. */
  lakeOutputs?: LakeOutputPlan[];
  /** Route mode: existing Destinations among `outputs` that are Cribl Lake (type cribl_lake), noted
   * when they were picked, so the app can explain Lake's staging delay. */
  lakeDestinations?: string[];
  /** Route mode: the Pipeline the Route sends events through (default passthru, unchanged). */
  pipeline?: string;
}

/** A Cribl Lake Destination the app creates in Stream for one Lake dataset (lake `default`). */
export interface LakeOutputPlan {
  datasetId: string;
  /** Create the Lake dataset first if it doesn't exist. */
  create?: { retentionDays: number; searchVersion?: LakeSearchVersion } & LakeLayout;
}

/** How a new Lake dataset stores its events. Cribl Lake always partitions by _time down to the hour;
 * these add a format and up to three Lake Partitions (Cribl's `acceleratedFields`). */
export interface LakeLayout {
  /** Parquet searches faster; JSON is Cribl's default. Missing = Cribl's default. */
  format?: LakeFormat;
  /** Low-cardinality fields, broad first, at most 3. Missing or empty = none. */
  partitions?: string[];
}
export type LakeFormat = 'json' | 'parquet';

/** What the engine set up in Stream for one routed send target, and its cleanup. */
export interface StreamSetup {
  /** 'send' for a direct run, else the CacheDestination id. */
  key: string;
  group: string;
  /** Value of the sc_route field the run's events carry. */
  marker: string;
  routeId: string;
  /** Set when there is more than one Destination. */
  routerId?: string;
  /** A reusable Route (StreamRouting.reuse): kept after the run, shared with other runs. */
  shared?: boolean;
  /** The Pipeline the Route uses; absent means passthru. */
  pipeline?: string;
  /** Reusable Route: it was already in place, so this run committed and deployed nothing. */
  reused?: boolean;
  /** On hold, waiting for someone to commit and deploy (in Stream, or Commit and deploy on the run page): 'commit'
   * (commit the files and deploy the group) or 'deploy' (committed; the group isn't running it yet). */
  awaiting?: 'commit' | 'deploy';
  /** The version the group ran when the app wrote its changes; a deploy is seen as a change from it. */
  baseVersion?: string;
  /** Other people's committed, undeployed files in the group, found before deploying. */
  othersUndeployed?: string[];
  /** Cleanup changed Stream; the user commits and deploys to finish it. */
  cleanupUncommitted?: boolean;
  /** The version the group ran when cleanup changed it; the cleanup is live once the group runs another. */
  cleanupBaseVersion?: string;
  /** The app checks for the cleanup's commit and deploy until then (ms); Check again restarts it. */
  cleanupWatchUntil?: number;
  /** Next check for the cleanup's commit and deploy (ms). */
  cleanupCheckAt?: number;
  /** When the app saw the cleanup live in Stream (ms). */
  cleanupLiveAt?: number;
  /** The config files the user needs to commit in Stream, for the hold or the cleanup. */
  commitFiles?: string[];
  /** Of those files, the ones that already held someone else's uncommitted edits when the app wrote
   * them: Commit and deploy on the run page refuses them (committing would publish those edits). */
  othersInFiles?: string[];
  /** Cribl Lake Destinations to create (copied from the routing). Kept after the run. */
  lakeOutputs?: LakeOutputPlan[];
  /** Lake Destinations and datasets this setup created. */
  createdOutputs?: string[];
  /** Cribl Lake Destinations from createdOutputs that cleanup removed. */
  removedOutputs?: string[];
  createdDatasets?: string[];
  outputs: string[];
  state: 'pending' | 'ready' | 'failed';
  /** While the run sends: next check that the Route, its Destinations and the Source are still in Stream (ms). */
  watchAt?: number;
  /** What the last check found gone or changed in Stream; the run paused until it is set up again. */
  broken?: string;
  /** Commit that added the Route, and the one that cleaned it up. */
  commit?: string;
  cleanupCommit?: string;
  /** Set once the deploy was requested; ready once the group reports that version. */
  deployedAt?: number;
  /** Setup turned the Cribl HTTP Source on. */
  enabledSource?: boolean;
  /** The Route (or Output Router) may exist in Stream: set just before the first write, cleared once
   * cleanup removed it. Cleanup skips setups that never wrote anything. */
  written?: boolean;
  cleanup: 'pending' | 'running' | 'completed' | 'failed' | 'skipped';
  error?: string;
  /** Clean up now chose this instead of the run's setting. */
  cleanupMode?: 'remove' | 'disable';
  /** Transient-error retry state, as for the create steps. */
  errorSince?: number;
  retries?: number;
  retryAt?: number;
}
