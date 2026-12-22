// Shared domain types: config (1.3.109: split out of shared/types.ts, which re-exports every part).
import type { SplunkConfig } from '../sources/splunk.js';
import type { VendorConfig } from '../sources/vendors.js';
import type { DeliveryMode, TimeZoneMode, ChunkOrder } from './basics.js';
import type { CollectConfig, SendTarget } from './stream.js';
import type { LakeCacheConfig, ExportTarget, ExtraField, EventTime, HistorySource } from './lake.js';
import type { RunAlert, EventTags } from './alert.js';

export interface RunConfig {
  /** The copy (Keep a copy, 1.3.88) that started this run: its schedule id. */
  copyId?: string;
  /** 1.3.134: started by this repeating or one-off schedule (its runs share one alert limit). */
  scheduleId?: string;
  /** The benchmark (1.3.117, shared/bench/benchmark.ts) this run copies data for. */
  benchId?: string;
  /** Epoch seconds of the data's first event, when New run found it (1.3.83, shared/sources/dataExtent.ts):
   * chunks that end before it are marked "no data" without a search. */
  dataFirst?: number;
  /** Missing = search the data (query over earliest..latest). history = deliver searches already in Search history. */
  source?: HistorySource;
  name: string;
  query: string;
  /** Epoch seconds. */
  earliest: number;
  /** Epoch seconds. */
  latest: number;
  chunkSeconds: number;
  chunkLabel: string;
  order: ChunkOrder;
  concurrency: number;
  /** Search sharing (1.3.90): never slow or pause this run for other searches (fair share neither). */
  noSharing?: boolean;
  /** 1.3.134: this run's own search sharing mode (Expert), over Settings' (absent = Settings). */
  sharingMode?: 'advise' | 'ask' | 'auto';
  delivery: DeliveryMode;
  send?: SendTarget;
  lake?: LakeCacheConfig;
  export?: ExportTarget;
  rowLimit: number;
  /** Runs that send to Stream: lower parallel searches while the Worker Group backs up (shared/stream/streamLoad.ts).
   * Missing = on. */
  streamPressure?: boolean;
  /** Most events the data source returns per request, for APIs that cap a call and can't page (a
   * Generic HTTP API such as Exabeam's Search API, 3,000 by default). A chunk that returns this many
   * was probably cut off by the API, whatever the delivery (shared/plan/limits.ts `sourceCapped`). */
  sourceLimit?: number;
  /** Migrate from Splunk (shared/sources/splunk.ts): the SPL and the Generic HTTP datasets that read Splunk.
   * oneshot runs use `query` as built from it; paged runs read each chunk's Splunk job a page at a time. */
  splunk?: SplunkConfig;
  /** delivery 'collect' (Stream Replay): the Collector and where its events go. */
  collect?: CollectConfig;
  /** 1.3.134: Stream cleanup after the run waits for approval ('ask'), or was approved at Start ('approved'). Missing = older runs, which clean up as before. */
  cleanupApproval?: 'ask' | 'approved';
  /** Migrate from another tool (shared/sources/vendors.ts): the tool, the kind of data and its query. `query`
   * (and sourceLimit, or splunk for XSIAM XQL) are built from it; kept to show and re-open the run. */
  vendor?: VendorConfig;
  autoSplit: boolean;
  /** Smallest chunk auto-split may create, in seconds. */
  minChunkSeconds: number;
  retries: number;
  jobTimeoutMinutes: number;
  timeZone: TimeZoneMode;
  extraFields: ExtraField[];
  /** Tags written to every event as an array field (`| extend <field>=pack_array(...)`). */
  tags?: EventTags;
  /** Rewrite _time from this field first (Re-partition by hour). Missing = keep _time. */
  eventTime?: EventTime;
  /** Results limit for every chunk's search (`set max_results_per_search=N;`), 1 to 10,000,000.
   * Raising it above the usage group's limit needs the Search Admin permission. */
  maxResults?: number;
  /** Chunks were sized for about this many events each (New run, or Change chunk size). Adaptive
   * sizing then also halves unstarted chunks expected to hold well over it. */
  targetEvents?: number;
  /** Split chunks that have not started yet when finished chunks show they are too big, and split a
   * Search-only chunk that times out. Missing on older runs = off. */
  adaptive?: boolean;
  /** Cancel a running chunk whose search makes no progress for this many minutes, then retry it
   * where that is safe (split in half if it stalls again). 0 or missing = off. */
  stallMinutes?: number;
  /** Tune how many chunks run at once to what Cribl Search actually delivers: start lower, add one
   * at a time while events per minute rise, and step back when they stop. Never above concurrency.
   * Missing on older runs = off. */
  tuneConcurrency?: boolean;
  /** 1.3.98 (shared/run/runControl.ts): Auto lets the app set parallel searches and pacing; Manual keeps the user's.
   * Missing (older runs): Auto when tuneConcurrency is on. */
  control?: 'auto' | 'manual';
  /** Start chunks at least this many seconds apart, so their searches (and their delivery through
   * the coordinator) don't all begin together. 0 or missing = no gap. */
  launchGapSeconds?: number;
  /** 1.3.73: one chunk at a time; the next starts only after the previous search has finished, plus
   * pauseSeconds. Missing = off. */
  waitForEach?: boolean;
  /** With waitForEach: seconds to wait after each chunk finishes before the next starts. */
  pauseSeconds?: number;
  /** Alert when the run finishes. */
  alert?: RunAlert;
  /** After the run's own counts settle, count what the query matches in each chunk's window and
   * compare it with what the chunk delivered (shared/run/countCheck.ts). One extra count search per chunk. */
  verifyCounts?: boolean;
  /** Minutes after the run finishes to count each chunk's window again and report chunks that
   * gained events (data that arrived late). 0 or missing = off. Reports only; nothing is resent. */
  lateRecountMinutes?: number;
  /** Lake arrival check (shared/run/arrival.ts), for runs that route to a Cribl Lake Destination through
   * Stream: after the last send, wait for Stream to close its staged files, then count the run's
   * events (by sc_route) in each Lake dataset and compare with what was sent. Missing = on. */
  lakeArrivalCheck?: boolean;
  /** Seconds to wait after the last send before counting in Lake. At least LAKE_ARRIVAL_MIN_SECONDS
   * (300, Stream's default Max file open time); longer when a Destination keeps files open longer. */
  lakeArrivalWaitSeconds?: number;
  /** Post a short Cribl System Message (the notification bell) at each stage: started, on hold in
   * Stream, ready to deliver, delivering, finished or failed (shared/alerts/stageMessages.ts). */
  stageMessages?: boolean;
}
