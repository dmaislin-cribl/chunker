// Benchmark types and limits: the spec, copies, targets, executions, notes and jobs.
// Split out of shared/bench/benchmark.ts (1.3.145), which re-exports every module.
import type { TimeZoneMode } from '../types.js';
import type { ValueType } from './benchSource.js';

export type BenchShape = 'whole' | 'split';
export type BenchDest = 'lake' | 'lakehouse';
/** How a dataset stores the data: flat (no array of records), whole (each event holds an array), split (one record per event). */
export type StoredShape = 'flat' | 'whole' | 'split';

export const BENCH_PREFIX = 'chunker_bench_';

export interface RecordArray {
  /** The field holding the array (CloudTrail: Records). */
  field: string;
  /** Records per event in the sample (average, rounded). */
  perEvent: number;
  /** The record's own time field, when it has one (CloudTrail: eventTime). */
  timeField?: string;
  /** Top-level keys of the records, most common first (at most RECORD_KEYS_MAX). */
  keys: string[];
}

export interface BenchSource {
  datasetId: string;
  /** Readable kind (shared/sources/datasetKinds.ts), for the report. */
  kind?: string;
  /** Cribl's dataset type (s3, cribl_lake, cribl_search…). */
  type?: string;
  array?: RecordArray;
}

/**
 * 1.3.127: a dataset searched as it is beside the baseline (no copy, no verify gate): another source,
 * or a run's source or destination. It holds other data, so its answers aren't compared with the
 * baseline's; its time is.
 */
export interface BenchOther {
  key: string;
  datasetId: string;
  kind?: string;
  type?: string;
  /** Each event holds the baseline's array of records (searched like whole events). */
  hasArray?: boolean;
  /** The run it came from, and which side of it. */
  from?: { runId: string; runName?: string; side: 'source' | 'destination' };
  /** Its own window (its run's range); left out: the benchmark's. */
  earliest?: number;
  latest?: number;
}

/** Datasets besides the baseline: the palette's eight hues (shared/benchmark BENCH_COLORS). */
export const BENCH_MAX_DATASETS = 8;
export const otherKey = (i: number) => `o${i + 1}`;

export type BuiltinTestId =
  | 'show' | 'count' | 'records' | 'groupBy' | 'needle' | 'timechart'
  | 'term' | 'filterCount' | 'distinct' | 'top10' | 'newest' | 'project' | 'narrow' | 'custom';
/** 1.3.128: a search from the library is `lib:<id>` (its text is kept in the spec's `searches`). */
export type BenchTestId = BuiltinTestId | `lib:${string}`;

/**
 * 1.3.128: a performance search in the library (KV `bench/lib/<id>`, shared/bench/benchLibrary.ts). The query
 * is KQL with `{{dataset}}` where the dataset goes; other tokens are filled from the benchmark (LIB_TOKENS).
 * A benchmark keeps a copy of each one it uses, so its report never changes when the library does.
 */
/** 1.3.128: the longest timeout per search (and per count) a benchmark allows. */
export const MAX_TIMEOUT_MINUTES = 240;
/** A count check's error once it ran out of time (a longer timeout counts again). */
export const COUNT_UNFINISHED = 'The count search did not finish.';

export interface LibSearch {
  id: string;
  title: string;
  what?: string;
  query: string;
  /** The answers must agree across datasets that store the data the same way. */
  compare?: boolean;
  /** An edited copy of this built-in search (New benchmark shows it in its place). */
  basedOn?: BuiltinTestId;
  createdAt: number;
  createdBy?: string;
  updatedAt: number;
}

export interface BenchFields {
  /** Low or medium cardinality: Count by, Top 10 and the timechart's split. */
  groupBy?: string;
  /** High cardinality (not _time) and one of its values: Find one value, Search a term. */
  needle?: { field: string; value: string; type?: ValueType };
  /** The timechart's split (low cardinality). */
  timeBy?: string;
  /** A common value of a field: Filter, then count. */
  filter?: { field: string; value: string; type?: ValueType };
  /** Few columns. */
  project?: string[];
}

export interface BenchmarkSpec {
  name: string;
  source: BenchSource;
  /** Epoch seconds. */
  earliest: number;
  latest: number;
  timeZone?: TimeZoneMode;
  shapes: BenchShape[];
  dests: BenchDest[];
  lake?: { lakeId: string; format: 'json' | 'parquet'; searchVersion?: 'v1' | 'v2' };
  lakehouse?: { engineId: string };
  retentionDays: number;
  tests: BenchTestId[];
  fields: BenchFields;
  /** Rows for Show N, Newest N and Few columns. */
  n: number;
  repeats: number;
  timeoutMinutes: number;
  /** Your own search: stages after the dataset (`| summarize …`). */
  custom?: string;
  /** Parallel searches at a time for the copy runs. */
  copyConcurrency?: number;
  /** 1.3.127: datasets searched as they are beside the baseline (no copies needed then). */
  others?: BenchOther[];
  /**
   * 1.3.127: how datasets that still hold arrays of records answer the record questions. expand:
   * mv-expand the array first (the only way before 1.3.127). arrays: read the Records array as it is,
   * without unrolling (each such dataset is then searched both ways). Left out: expand.
   */
  arrayModes?: ArrayMode[];
  /** 1.3.128: the library searches it runs (tests `lib:<id>`), as they were when it started. */
  searches?: LibSearch[];
  /** 1.3.130: your own names for the datasets, by target key (Rename); left out = the built name. */
  labels?: Record<string, string>;
  /**
   * 1.3.137: a search's own window, by test id: it reads only the last this-many seconds of the window
   * (the same on every dataset). Record searches get one by themselves (`recordWindowSeconds`), so a
   * long window stays fair for the rest. Left out (or 0): the whole window.
   */
  windows?: Partial<Record<string, number>>;
  /**
   * 1.3.139: every dataset runs exactly the same query text (only the dataset changes): no unrolling, no
   * Records-as-arrays variants, so `arrayModes` is ignored. New benchmarks set it; left out: the rules
   * before 1.3.139 (record questions unrolled or read as arrays on datasets holding whole events).
   */
  sameSearch?: boolean;
}

export type ArrayMode = 'arrays' | 'expand';
/** The key of a dataset's Records-as-arrays variant. */
export const arraysKey = (key: string) => `${key}_arr`;

export interface BenchCopy {
  key: string;
  shape: BenchShape;
  dest: BenchDest;
  datasetId: string;
  runId: string;
  /** Copy run outcome, read from the run. */
  status?: 'waiting' | 'running' | 'completed' | 'failed';
  /** What the run wrote. */
  events?: number;
  /** Copy run start to finish. */
  copyMs?: number;
  /** Stored bytes (Lake only, from .show objects). */
  bytes?: number;
  /** Left out of the searches after the user chose Search anyway past a failed copy. */
  skipped?: boolean;
}

/** One dataset the searches run on: the source (baseline) or a copy. */
export interface BenchTarget {
  key: string;
  label: string;
  datasetId: string;
  stored: StoredShape;
  role: 'source' | BenchDest | 'other';
  /** 1.3.127: the Records-as-arrays variant of a dataset holding whole events (record questions only). */
  arrays?: boolean;
  /** The dataset this is the Records-as-arrays variant of (it runs only the record questions). */
  variantOf?: string;
  /** Its own window, when it differs from the benchmark's (a run's range). */
  earliest?: number;
  latest?: number;
  from?: BenchOther['from'];
}

export interface CountCheck {
  key: string;
  events?: number;
  /** Records inside the events (whole events with an array). */
  records?: number;
  /** 1.3.138: records worked out from the sample (events × records per sampled event), not counted. */
  recordsAbout?: boolean;
  first?: number;
  last?: number;
  /** What this dataset should hold, and whether it does. */
  expected?: number;
  ok?: boolean;
  error?: string;
  jobId?: string;
  /** 1.3.152: when this count's search started; its own deadline runs from here. */
  startedAt?: number;
}

export type ExecStatus = 'pending' | 'running' | 'done' | 'failed' | 'timeout';

export interface BenchExec {
  test: BenchTestId;
  target: string;
  round: number;
  earliest: number;
  latest: number;
  status: ExecStatus;
  jobId?: string;
  submittedAt?: number;
  /** Cribl's job timestamps (ms). */
  createdAt?: number;
  startedAt?: number;
  completedAt?: number;
  /** completed − created, started − created, completed − started. */
  totalMs?: number;
  waitMs?: number;
  runMs?: number;
  bytes?: number;
  events?: number;
  results?: number;
  answer?: string;
  error?: string;
  /** Searches from outside the app running when this one started. */
  others?: number;
  /** 1.3.127: Cribl provisioned compute for this search (seen while it waited). */
  spinning?: boolean;
  /** 1.3.143: the search was canceled (it timed out, or someone canceled it in Cribl) instead of failing. */
  canceled?: true;
  /** Time spent spinning up before the search was stopped and started again (not counted). */
  spinupMs?: number;
  /** Times it was stopped after spinning up and started again. */
  restarts?: number;
}

export type BenchPhase = 'copy' | 'wait' | 'verify' | 'search' | 'done' | 'stopped';

export interface BenchLog {
  at: number;
  level: 'info' | 'warn' | 'error';
  message: string;
}

export interface BenchEnv {
  engine?: { id: string; size?: string };
  lake?: { format?: string; searchVersion?: string };
  sourceBytes?: number;
}

export interface Benchmark {
  v: 1;
  id: string;
  name: string;
  createdAt: number;
  createdBy?: string;
  updatedAt: number;
  phase: BenchPhase;
  spec: BenchmarkSpec;
  copies: BenchCopy[];
  checks: CountCheck[];
  /** First verify pass, for the settle wait. */
  verifyStartedAt?: number;
  /** 1.3.130: datasets added after the searches ran (target keys): only they are counted and searched next. */
  adding?: string[];
  /** Next pass not before (ms). */
  nextAt?: number;
  /** Why it is waiting for the user (a failed copy, counts that differ). */
  hold?: string;
  /** Search anyway: the user accepted counts that differ or a failed copy. */
  searchAnyway?: boolean;
  execs: BenchExec[];
  env: BenchEnv;
  log: BenchLog[];
  finishedAt?: number;
  /** 1.3.138: the phase Stop stopped it in (Resume goes back there). */
  stoppedFrom?: BenchPhase;
  /** 1.3.128: the built-in sample report (shared/bench/benchSample.ts): illustrative numbers, never stored. */
  sample?: boolean;
  /** 1.3.138: every Cribl Search job it started, newest last (counts, searches, restarts after spin-up). */
  jobs?: BenchJob[];
  /** 1.3.139: the executive summary someone wrote for the report (first in every level and export). */
  note?: BenchNote;
  /** 1.3.143: a comment someone wrote on a test's results, by test id (shown under the test in every level and export). */
  testNotes?: Record<string, BenchNote>;
  /** 1.3.145: keys of the queued commands already applied (newest kept), so a command whose removal failed is not applied twice. */
  appliedCommands?: string[];
}

/** How many applied command keys a benchmark keeps. */
export const MAX_APPLIED_COMMANDS = 50;

export interface BenchNote {
  text: string;
  by?: string;
  at: number;
  /** 1.3.144 (executive summary): drafted by Ask Chunker or from the numbers (absent = written by hand). */
  from?: 'ai' | 'numbers';
  /** 1.3.144: resultsKey of the results it was written from, so the page can say when they changed. */
  basis?: string;
}
/** The longest executive summary someone can write. */
export const MAX_BENCH_NOTE = 5000;
/** 1.3.143: "Written by alice, 2026-12-22." for a note or a test comment. */
export const noteByline = (n: BenchNote) => `Written${n.by ? ` by ${n.by}` : ''}, ${new Date(n.at).toISOString().slice(0, 10)}.`;
/** 1.3.143: the longest comment on one test's results. */
export const MAX_TEST_NOTE = 2000;

/** 1.3.138: one search job a benchmark started, for its Search jobs history. */
export interface BenchJob {
  jobId: string;
  kind: 'count' | 'objects' | 'search';
  /** The dataset's target key (count, search). */
  target?: string;
  test?: BenchTestId;
  round?: number;
  earliest: number;
  latest: number;
  query: string;
  /** When it was started (ms). */
  at: number;
}

/** The newest this many jobs are kept. */
export const MAX_BENCH_JOBS = 1000;

export interface BenchSummary {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  phase: BenchPhase;
  hold?: string;
  source: string;
  earliest: number;
  latest: number;
  timeZone?: TimeZoneMode;
  copies: Array<Pick<BenchCopy, 'shape' | 'dest' | 'datasetId'>>;
  /** 1.3.127: the datasets searched as they are. */
  others?: string[];
  done: number;
  total: number;
  headline?: string;
}

/**
 * 1.3.154: how a benchmark uses a dataset: `writes` for a copy it makes, `reads` for its source or a dataset
 * searched as it is. For the warning before a dataset's settings change.
 */
export function benchDatasetUse(s: Pick<BenchSummary, 'source' | 'copies' | 'others'>, datasetId: string): 'reads' | 'writes' | undefined {
  if (s.copies.some((c) => c.datasetId === datasetId)) return 'writes';
  if (s.source === datasetId || (s.others ?? []).includes(datasetId)) return 'reads';
  return undefined;
}
