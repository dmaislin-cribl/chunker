// Shared domain types: lake (1.3.109: split out of shared/types.ts, which re-exports every part).
import type { StepStatus } from './basics.js';
import type { SendTarget, LakeLayout } from './stream.js';

export interface LakeCacheConfig {
  lakeId: string;
  datasetId: string;
  retentionDays: number;
  exportClause: string;
  /** Each chunk's export keeps its events in its search job (tee=true). Missing on older runs = off. */
  tee?: boolean;
  /** Search version of the cache dataset the app creates. Missing on older runs = Cribl's default (v1). */
  searchVersion?: LakeSearchVersion;
  deleteAfterSend: boolean;
  /** Send automatically after the cache is verified, instead of waiting for confirmation. */
  autoSend: boolean;
  /** Where the verified cache is delivered: one or more Stream groups or URLs, Lake datasets and
   * Lakehouse (Search) datasets, each in batches of chunks (shared/plan/deliver.ts). Missing on older
   * runs = one send to `RunConfig.send`. */
  destinations?: CacheDestination[];
}

export type CacheDestKind = 'stream' | 'lake' | 'search';

/** One place a Lake cache run delivers to. */
export interface CacheDestination {
  /** d1, d2, ... unique within the run. */
  id: string;
  kind: CacheDestKind;
  /** stream: the Worker Group or custom URL (tee is ignored: delivery batches keep only statistics). */
  send?: SendTarget;
  /** lake and search: the dataset. `create` makes a Lake dataset (or a Search dataset on an existing
   * lakehouse engine) first if it is missing. `tag` adds sc_run and sc_try for exact counts. */
  export?: ExportTarget;
}

/** One search that delivers a batch of cached chunks to one destination. */
export interface DeliveryBatch {
  /** CacheDestination.id */
  dest: string;
  /** Batch number, from 1, the same for every destination. */
  n: number;
  /** Cache tags (Chunk.cacheTag) of the chunks in the batch. */
  tags: string[];
  /** Epoch seconds covering the batch's chunks. */
  earliest: number;
  latest: number;
  status: StepStatus;
  /** Launches, never reset; part of the destination tag so no tag is reused. */
  tries: number;
  jobId?: string;
  jobStatus?: string;
  /** sc_try written at a tagged Lake or Search destination by the current attempt. */
  tryTag?: string;
  /** Tags of earlier attempts that failed part-way and may have written some events. */
  oldTags?: string[];
  /** What the batch's search reported: sent to Stream, or written to the dataset. */
  events?: number;
  dropped?: number;
  error?: string;
  startedAt?: number;
  completedAt?: number;
}

export type ExportKind = 'lake' | 'search';
/** How Cribl Search reads a Lake dataset: v2 (the newer engine) or v1. Set when the dataset is created. */
export type LakeSearchVersion = 'v1' | 'v2';

export interface ExportTarget {
  /** `export to lake <id>` or `export to search <id>`. */
  kind: ExportKind;
  datasetId: string;
  /** Lake that holds the dataset (Lake exports only). */
  lakeId?: string;
  /** Create the dataset first if it doesn't exist. */
  create?: ExportCreate;
  /** Add sc_run and sc_try to every event, so the app can count each chunk exactly and find
   * events left by retried attempts. */
  tag: boolean;
  /** Keep each chunk's events in its search job (`tee=true`) instead of export statistics.
   * Missing on older runs = off. */
  tee?: boolean;
  /** 1.3.73, tagged exports: a field that is unique per event (CloudTrail's eventID). A chunk that
   * fails part-way is then resumed: it writes only the events its earlier attempts didn't. */
  keyField?: string;
}

/** Lakehouse engine sizes customers can pick in the UI (larger ones go through Cribl Sales). */
export const ENGINE_SIZES = ['3xsmall', '2xsmall', 'xsmall', 'small', 'medium', 'large', 'xlarge', '2xlarge'] as const;
export type EngineSize = (typeof ENGINE_SIZES)[number];
export const ENGINE_SIZE_INFO: Record<EngineSize, { label: string; perDay: string }> = {
  '3xsmall': { label: 'Nano', perDay: '75 GB' },
  '2xsmall': { label: 'Micro', perDay: '150 GB' },
  xsmall: { label: 'X-Small', perDay: '300 GB' },
  small: { label: 'Small', perDay: '600 GB' },
  medium: { label: 'Medium', perDay: '1,200 GB' },
  large: { label: 'Large', perDay: '2,400 GB' },
  xlarge: { label: 'X-Large', perDay: '4,800 GB' },
  '2xlarge': { label: '2X-Large', perDay: '9,600 GB' },
};

export interface ExportCreate extends LakeLayout {
  retentionDays: number;
  /** Lake exports: Search version of the new dataset. Missing on older runs = Cribl's default (v1). */
  searchVersion?: LakeSearchVersion;
  /** Search exports: the lakehouse engine that hosts the new dataset. */
  engineId?: string;
  /** Search exports: create `engineId` first, at this size, and wait until it is Ready. */
  newEngine?: { tierSize: EngineSize };
  /** Add `_YYYYmmddHH` (UTC, the hour the run is created) to the new dataset's name. The run's
   * `datasetId` is the stamped name; `baseId` keeps the name as typed, so Run again and schedules
   * stamp it afresh instead of adding a second suffix. */
  suffix?: boolean;
  baseId?: string;
}

export interface ExtraField {
  name: string;
  value: string;
}

/** Set each event's _time from one of its own fields before it is written (shared/plan/query.ts
 * eventTimeStage). For sources partitioned coarser than an hour, whose events can carry the
 * partition's time: written as they are, a day would land in one hour of the destination. */
export interface EventTime {
  field: string;
  /** How the field is read. auto (1.3.65): an epoch number in any unit (s, ms, us or ns, from each
   * value's size) or a date and time as text (ISO 8601, RFC 2822, Apache, US, syslog…), via todatetime.
   * text: date and time text only. s, ms, us, ns: an epoch number in that unit. */
  unit: EventTimeUnit;
  /** Offset in minutes for times written without a zone (Cribl reads those as UTC); 0 or unset = UTC. */
  zoneMinutes?: number;
  /** Keep the source's _time in _time_source. */
  keepSource?: boolean;
}
export type EventTimeUnit = 'auto' | 'text' | 's' | 'ms' | 'us' | 'ns';

/** One search picked from Search history for a history run. */
export interface HistoryJob {
  jobId: string;
  /** The search's own window, epoch seconds: a label (\$vt_results ignores time). */
  earliest: number;
  latest: number;
  /** Where it came from, for the run page: "chunk c3 of fw replay", or the job's query. */
  label?: string;
  /** Events the search kept, when known. */
  events?: number;
}

/** A run that delivers the stored results of searches already in history (shared/sources/historySource.ts). */
export interface HistorySource {
  kind: 'history';
  jobs: HistoryJob[];
  /** The run they came from, when picked from one. */
  from?: { runId: string; runName?: string };
}
