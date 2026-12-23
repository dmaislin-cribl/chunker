// Benchmarks (1.3.117): copy one time window of a source into Lake and Lakehouse datasets, then time the
// same plain-language searches on the source and on every copy, over exactly the same window.
// 1.3.127: more datasets can be searched as they are beside the baseline (`spec.others`): other sources,
// or the sources and destinations of runs (Runs > Benchmark searches). Copies are then optional.
// Pure: the wizard, the engine (shared/engine/benchmark.ts), the report and the tests read this file.
//
// Fairness rules, built in and stated in the report:
//  - Searches start only once every copy holds what the source holds (whole copies: the same events;
//    split copies: one event per record of the source).
//  - Every dataset is searched over the same earliest and latest.
//  - One search at a time; the order of datasets rotates each round.
//  - Times come from Cribl's own job timestamps: waiting for compute is kept apart from searching.
//  - When the source holds arrays of records, the record questions are asked of every dataset: whole
//    events unroll the array at search time, split copies already hold one record per event.
import { chartData, glanceMarkdown, speedupChartSvg, timeChartSvg, totalChartSvg } from './benchCharts.js';
import { kqlString } from '../plan/query.js';
import { eventTimeValue } from '../plan/query.js';
import type { FieldProfile } from '../sources/schema.js';
import { durationText, fmtBytes, numText } from '../text.js';
import type { TimeZoneMode } from '../types.js';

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
}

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

export function recordJob(b: Pick<Benchmark, 'jobs'>, j: BenchJob): void {
  const list = [...(b.jobs ?? []), j];
  b.jobs = list.length > MAX_BENCH_JOBS ? list.slice(-MAX_BENCH_JOBS) : list;
}

/**
 * 1.3.138: the jobs to list, newest first: the recorded ones, or for benchmarks from before 1.3.138
 * the job ids its counts and searches still hold.
 */
export function benchJobs(b: Pick<Benchmark, 'jobs' | 'checks' | 'execs' | 'spec' | 'copies' | 'createdAt'>): BenchJob[] {
  if (b.jobs?.length) return [...b.jobs].reverse();
  const out: BenchJob[] = [];
  const targets = benchTargets(b);
  for (const c of b.checks) {
    if (!c.jobId) continue;
    const t = targets.find((x) => x.key === c.key);
    const w = targetWindow(b.spec, t);
    out.push({ jobId: c.jobId, kind: c.key === '__objects' ? 'objects' : 'count', ...(t ? { target: c.key } : {}), ...w, query: t ? checkQuery(t, b.spec.source.array, { records: countsRecords(b, c.key) }) : '', at: b.createdAt });
  }
  for (const e of b.execs) {
    if (!e.jobId) continue;
    let query = '';
    try { query = benchQuery(b, e.test, e.target); } catch { /* no longer built */ }
    out.push({ jobId: e.jobId, kind: 'search', target: e.target, test: e.test, round: e.round, earliest: e.earliest, latest: e.latest, query, at: e.submittedAt ?? e.createdAt ?? b.createdAt });
  }
  return out.sort((a, z) => z.at - a.at);
}

/**
 * 1.3.144: the benchmark's jobs that were canceled: a search stopped and started again after spin-up (or
 * whose search was removed), a search whose time is a cancel (isCanceled), and a count that ran out of
 * time. A search still running on an active benchmark is never one.
 */
export function canceledJobIds(b: Pick<Benchmark, 'jobs' | 'checks' | 'execs' | 'spec' | 'copies' | 'createdAt' | 'phase'>): string[] {
  return benchJobs(b).filter((j) => {
    if (j.kind === 'search') {
      const e = b.execs.find((x) => x.jobId === j.jobId);
      return !e || isCanceled(e, b);
    }
    return b.checks.some((c) => c.jobId === j.jobId && c.error === COUNT_UNFINISHED);
  }).map((j) => j.jobId);
}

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

// ---- Ids and names -------------------------------------------------------------------------------

export function newBenchId(now = Date.now()): string {
  return `b${now.toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

export const copyKey = (dest: BenchDest, shape: BenchShape) => `${dest === 'lake' ? 'lk' : 'lh'}_${shape}`;

export function copyDatasetId(benchId: string, dest: BenchDest, shape: BenchShape): string {
  return `${BENCH_PREFIX}${benchId}_${copyKey(dest, shape)}`;
}

/** The copy run's id: deterministic, so a repeated engine pass finds the run it already made. */
export const copyRunId = (benchId: string, key: string) => `${benchId}${key.replace('_', '')}`;

export const DEST_LABEL: Record<BenchDest, string> = { lake: 'Cribl Lake', lakehouse: 'Lakehouse' };
export const SHAPE_LABEL: Record<BenchShape, string> = { whole: 'whole events', split: 'one event per record' };

export function copyLabel(c: Pick<BenchCopy, 'dest' | 'shape'>, withShape: boolean): string {
  return withShape ? `${DEST_LABEL[c.dest]} (${SHAPE_LABEL[c.shape]})` : DEST_LABEL[c.dest];
}

export function benchCopies(benchId: string, spec: BenchmarkSpec): BenchCopy[] {
  const shapes: BenchShape[] = spec.source.array ? spec.shapes : ['whole'];
  return spec.dests.flatMap((dest) => shapes.map((shape) => {
    const key = copyKey(dest, shape);
    return { key, shape, dest, datasetId: copyDatasetId(benchId, dest, shape), runId: copyRunId(benchId, key) };
  }));
}

const SIDE_LABEL = { source: 'source', destination: 'destination' } as const;

/** How a dataset searched as it is reads in the report. */
export function otherLabel(o: Pick<BenchOther, 'datasetId' | 'from'>): string {
  return o.from ? `${o.datasetId} (${o.from.runName ?? o.from.runId}, ${SIDE_LABEL[o.from.side]})` : o.datasetId;
}

/**
 * The source first (the baseline), then the datasets searched as they are, then each copy that wasn't
 * left out. With arrayModes arrays and expand, each dataset holding whole events also gets a Records-as-
 * arrays variant right after it (record questions only; its other questions are the dataset's own).
 */
export function benchTargets(b: Pick<Benchmark, 'spec' | 'copies'>): BenchTarget[] {
  const names = b.spec.labels;
  const built = builtTargets(b);
  return names ? built.map((t) => (names[t.key]?.trim() ? { ...t, label: names[t.key]!.trim() } : t)) : built;
}

/** 1.3.130: the targets with the names the app gives them (what Rename shows as each default). */
export function builtTargets(b: Pick<Benchmark, 'spec' | 'copies'>): BenchTarget[] {
  const base = baseTargets(b);
  if (b.spec.sameSearch) return base;
  const modes = b.spec.source.array ? b.spec.arrayModes ?? ['expand'] : ['expand'];  // left out: expand (benchmarks before 1.3.137)
  if (!modes.includes('arrays')) return base;
  const both = modes.includes('expand');
  return base.flatMap((t) => {
    if (t.stored !== 'whole') return [t];
    const arr: BenchTarget = { ...t, key: arraysKey(t.key), label: `${t.label}, Records as arrays`, arrays: true, variantOf: t.key };
    return both ? [{ ...t, label: `${t.label}, mv-expand` }, arr] : [{ ...arr, key: t.key, variantOf: undefined }];
  });
}

function baseTargets(b: Pick<Benchmark, 'spec' | 'copies'>): BenchTarget[] {
  const arr = !!b.spec.source.array;
  const both = arr && new Set(b.copies.map((c) => c.shape)).size > 1;
  const many = (b.spec.others ?? []).length > 0;
  return [
    { key: 'source', label: many ? `Baseline: ${b.spec.source.datasetId}` : `Source: ${b.spec.source.datasetId}`, datasetId: b.spec.source.datasetId, stored: arr ? 'whole' : 'flat', role: 'source' },
    ...(b.spec.others ?? []).map((o): BenchTarget => ({
      key: o.key,
      label: otherLabel(o),
      datasetId: o.datasetId,
      stored: arr && o.hasArray ? 'whole' : 'flat',
      role: 'other',
      ...(o.earliest !== undefined && o.latest !== undefined && (o.earliest !== b.spec.earliest || o.latest !== b.spec.latest) ? { earliest: o.earliest, latest: o.latest } : {}),
      ...(o.from ? { from: o.from } : {}),
    })),
    ...b.copies.filter((c) => !c.skipped).map((c): BenchTarget => ({
      key: c.key,
      label: copyLabel(c, both),
      datasetId: c.datasetId,
      stored: !arr ? 'flat' : c.shape,
      role: c.dest,
    })),
  ];
}

/** The window a dataset is searched over: its own (a run's range) or the benchmark's. */
export function targetWindow(s: Pick<BenchmarkSpec, 'earliest' | 'latest'>, t: Pick<BenchTarget, 'earliest' | 'latest'> | undefined): { earliest: number; latest: number } {
  return t?.earliest !== undefined && t.latest !== undefined ? { earliest: t.earliest, latest: t.latest } : { earliest: s.earliest, latest: s.latest };
}

/** Every dataset is searched over the same window. */
export const sameWindow = (b: Pick<Benchmark, 'spec' | 'copies'>) => benchTargets(b).every((t) => t.earliest === undefined);

// ---- Looking at the source -----------------------------------------------------------------------

const RECORD_KEYS_MAX = 40;
const TIME_FIELDS = ['eventTime', 'timestamp', '@timestamp', 'time', 'Time', 'TimeGenerated', 'date', 'ts'];
const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

function objectOf(row: Record<string, unknown>): Record<string, unknown> | undefined {
  const raw = row._raw;
  if (typeof raw === 'string' && raw.trimStart().startsWith('{')) {
    try {
      const v = JSON.parse(raw);
      if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
    } catch {
      // not whole JSON
    }
  }
  return undefined;
}

const isRecordList = (x: unknown): x is Record<string, unknown>[] =>
  Array.isArray(x) && x.length > 0 && x.every((e) => !!e && typeof e === 'object' && !Array.isArray(e));

/**
 * An array of records inside the sampled events (CloudTrail's Records): the field found in most
 * events, read from `_raw` JSON (what a copy keeps) or from a top-level field. Needs at least half
 * the sample to have it.
 */
/** Fields Cribl adds to every event, not part of the data. */
const EVENT_META = new Set(['dataset', 'source', 'host', 'sourcetype', 'datatype', 'index', 'cribl_breaker', 'cribl_pipe', 'cribl_host']);
const MAX_FIELDS_BESIDE = 4;

export function findRecordArray(rows: Record<string, unknown>[]): RecordArray | undefined {
  if (!rows.length) return undefined;
  const seen = new Map<string, { events: number; records: number; keys: Map<string, number> }>();
  for (const row of rows) {
    const obj = objectOf(row);
    const candidates = new Map<string, Record<string, unknown>[]>();
    for (const src of [obj, row]) {
      if (!src) continue;
      // A records array is the event's content (CloudTrail's {"Records":[…]}), not one field among many:
      // an event with many other fields beside the array (CloudTrail's own `resources`) is a record itself.
      const others = Object.keys(src).filter((k) => !k.startsWith('_') && !EVENT_META.has(k)).length - 1;
      if (others > MAX_FIELDS_BESIDE) continue;
      for (const [f, v] of Object.entries(src)) if (!f.startsWith('_') && isRecordList(v) && !candidates.has(f)) candidates.set(f, v);
    }
    // Only one array per event counts: the longest.
    const best = [...candidates.entries()].sort((a, b) => b[1].length - a[1].length)[0];
    if (!best || !IDENT.test(best[0])) continue;
    const [field, list] = best;
    let s = seen.get(field);
    if (!s) seen.set(field, (s = { events: 0, records: 0, keys: new Map() }));
    s.events++;
    s.records += list.length;
    for (const r of list.slice(0, 50)) for (const k of Object.keys(r)) s.keys.set(k, (s.keys.get(k) ?? 0) + 1);
  }
  const top = [...seen.entries()].sort((a, b) => b[1].events - a[1].events)[0];
  if (!top || top[1].events < rows.length / 2) return undefined;
  const [field, s] = top;
  const keys = [...s.keys.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k).filter((k) => IDENT.test(k)).slice(0, RECORD_KEYS_MAX);
  const timeField = TIME_FIELDS.find((t) => keys.includes(t));
  return { field, perEvent: Math.max(1, Math.round(s.records / s.events)), ...(timeField ? { timeField } : {}), keys };
}

/** The records inside the sample, flattened, to profile their fields. */
export function sampleRecords(rows: Record<string, unknown>[], field: string, max = 2000): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const row of rows) {
    const list = (objectOf(row)?.[field] ?? row[field]);
    if (isRecordList(list)) for (const r of list) { out.push(r); if (out.length >= max) return out; }
  }
  return out;
}

export type Cardinality = 'low' | 'medium' | 'high';

/** Low: few distinct values for the sample; high: nearly every event different. */
export function cardinality(p: Pick<FieldProfile, 'distinct' | 'present' | 'distinctCapped'>): Cardinality {
  if (p.distinctCapped) return 'high';
  const ratio = p.present ? p.distinct / p.present : 0;
  if (p.distinct <= 20 || ratio < 0.05) return 'low';
  if (ratio > 0.5) return 'high';
  return 'medium';
}

const scalar = (p: FieldProfile) => p.types[0] === 'string' || p.types[0] === 'number' || p.types[0] === 'boolean';
const usable = (p: FieldProfile) => !p.name.startsWith('_') && IDENT.test(p.name) && scalar(p) && p.coverage >= 0.5;

/** Suggested fields for the tests, from the profile of the events (or of the records). */
export type ValueType = 'string' | 'number' | 'boolean';
/** The value type to quote a field's value by (strings unless the sample says otherwise). */
export function typeOf(p: Pick<FieldProfile, 'types'>): { type?: ValueType } {
  const t = p.types[0];
  return t === 'number' || t === 'boolean' ? { type: t } : {};
}

export function pickFields(profiles: FieldProfile[]): BenchFields {
  // Strings first: a group or a filter on a boolean or number field says little about the data.
  const ok = profiles.filter(usable).sort((a, b) => Number(a.types[0] !== 'string') - Number(b.types[0] !== 'string'));
  const low = ok.filter((p) => cardinality(p) !== 'high' && p.distinct > 1).sort((a, b) => Number(a.types[0] !== 'string') - Number(b.types[0] !== 'string') || b.coverage - a.coverage || a.distinct - b.distinct);
  const high = ok.filter((p) => cardinality(p) === 'high' && p.top.length).sort((a, b) => b.distinct - a.distinct || b.coverage - a.coverage);
  const groupBy = low.find((p) => p.distinct >= 3)?.name ?? low[0]?.name;
  const timeBy = [...low].sort((a, b) => a.distinct - b.distinct).find((p) => p.distinct >= 2 && p.distinct <= 12)?.name ?? groupBy;
  const needleP = high[0];
  const needle = needleP ? { field: needleP.name, value: needleP.top[0]!.value, ...typeOf(needleP) } : undefined;
  const str = (p: FieldProfile) => p.types[0] === 'string' && p.top.length > 0;
  const filterP = low.find((p) => p.name !== groupBy && str(p)) ?? low.find(str) ?? low.find((p) => p.top.length);
  const filter = filterP ? { field: filterP.name, value: filterP.top[0]!.value, ...typeOf(filterP) } : undefined;
  const project = [groupBy, needle?.field, ...ok.map((p) => p.name)].filter((x, i, a): x is string => !!x && a.indexOf(x) === i).slice(0, 3);
  return { ...(groupBy ? { groupBy } : {}), ...(needle ? { needle } : {}), ...(timeBy ? { timeBy } : {}), ...(filter ? { filter } : {}), ...(project.length ? { project } : {}) };
}

// ---- The tests -----------------------------------------------------------------------------------

export interface QueryCtx {
  dataset: string;
  stored: StoredShape;
  array?: RecordArray;
  fields: BenchFields;
  n: number;
  /** The window's length in seconds (for the timechart's bin). */
  seconds: number;
  custom?: string;
  /** 1.3.127: read the Records array as it is (no mv-expand) for the record questions. */
  arrays?: boolean;
}

/** Which datasets must agree on the answer: all of them, or those that store the data the same way. */
export type Compare = 'all' | 'stored' | 'none';

export interface BenchTest {
  id: BenchTestId;
  title: string;
  /** One sentence: what it shows. */
  what: string;
  /** What makes one dataset faster for it (Intermediate level). */
  why: string;
  compare: Compare;
  /** Off unless chosen. */
  optional?: boolean;
  /** Only with an array of records. */
  arrayOnly?: boolean;
  /** Fields it needs (a test without them is left out). */
  needs?: Array<keyof BenchFields>;
  /** Asks about the records: whole events unroll the array first. */
  records?: boolean;
  query: (c: QueryCtx) => string;
  /** 1.3.127: the same question asked of the Records array as it is, without mv-expand (proven live). */
  arrayQuery?: (c: QueryCtx) => string;
  /** What the Records-as-arrays answer counts, when it differs from the question. */
  arrayWhat?: string;
  /** 1.3.128: from the library (run as written on every dataset). */
  library?: LibSearch;
}

const ref = (name: string) => (IDENT.test(name) ? name : `['${name.replace(/'/g, "\\'")}']`);
const ds = (c: QueryCtx) => `dataset=${kqlString(c.dataset)}`;
const needleOf = (c: QueryCtx) => c.fields.needle!;
/** A value as KQL: a boolean or number field compared with a string ("true") matches nothing. */
export function kqlValue(v: { value: string; type?: ValueType }): string {
  const t = v.value.trim();
  if (v.type === 'boolean' && /^(true|false)$/i.test(t)) return t.toLowerCase();
  if (v.type === 'number' && /^-?\d+(\.\d+)?(e-?\d+)?$/i.test(t)) return t;
  return kqlString(v.value);
}

/** The fields a record test reads, so the unroll stage extends only those. */
function fieldsUsed(id: BenchTestId, f: BenchFields): string[] {
  switch (id) {
    case 'groupBy': return [f.groupBy!];
    case 'needle': return [f.needle!.field];
    case 'timechart': return [f.timeBy ?? f.groupBy!];
    case 'filterCount': return [f.filter!.field];
    case 'distinct': return [f.needle!.field];
    case 'top10': return [f.needle!.field];
    case 'project': return f.project ?? [];
    default: return [];
  }
}

/** Whole events with an array: one row per record, with the fields the test reads lifted to the top. */
export function unrollStage(array: RecordArray, fields: string[]): string {
  const lift = fields.filter((x, i, a) => a.indexOf(x) === i).map((f) => `${ref(f)}=_bench_r.${ref(f)}`);
  return `extend _bench_o=parse_json(_raw) | extend _bench_r=_bench_o.${ref(array.field)} | mv-expand _bench_r${lift.length ? ` | extend ${lift.join(', ')}` : ''} | project-away _bench_o, _bench_r`;
}

/** The start of a record test: the dataset, unrolled when it stores whole events. */
function recordsOf(c: QueryCtx, id: BenchTestId): string {
  if (c.stored !== 'whole' || !c.array) return ds(c);
  return `${ds(c)} | ${unrollStage(c.array, fieldsUsed(id, c.fields))}`;
}

/** _bench_n = the records in each event, without unrolling (parse_json must be its own stage, live). */
export function arrayLengthStage(array: RecordArray): string {
  return `extend _bench_o=parse_json(_raw) | extend _bench_n=array_length(_bench_o.${ref(array.field)})`;
}

/** Events whose Records array holds a value anywhere (a term match on the array's text, no unroll). */
function arrayHas(c: QueryCtx, value: string): string {
  return `${ds(c)} | extend _bench_o=parse_json(_raw) | extend _bench_r=tostring(_bench_o.${ref(c.array!.field)}) | where _bench_r has ${kqlString(value)} | summarize Count=count()`;
}

/** A bin for the timechart that gives about 60 points. */
export function timechartSpan(seconds: number): string {
  const nice = [60, 300, 600, 900, 1800, 3600, 7200, 14_400, 21_600, 43_200, 86_400];
  const s = nice.find((x) => seconds / x <= 60) ?? 86_400;
  return s % 3600 === 0 ? `${s / 3600}h` : `${s / 60}m`;
}

export const BENCH_TESTS: readonly BenchTest[] = [
  {
    id: 'show', title: 'Show N events', compare: 'none',
    what: 'Returns the first events it finds, with no other terms. The quickest answer a dataset can give.',
    why: 'Nothing to filter or add up: the search stops once it has N events, so this mostly shows how fast a dataset starts answering (finding and opening the first files, or the engine replying).',
    query: (c) => `${ds(c)} | limit ${c.n}`,
  },
  {
    id: 'count', title: 'Count the events', compare: 'stored',
    what: 'Counts every stored event in the window.',
    why: 'Every event in the window is counted, so this shows how fast the whole window is read. Lakehouse keeps counts ready on its engine; Lake and S3 read the files in the window.',
    query: (c) => `${ds(c)} | summarize Count=count()`,
  },
  {
    id: 'records', title: 'Count the records', compare: 'all', arrayOnly: true, records: true,
    what: 'Counts the records inside the events (with mv-expand, whole events unroll their array first).',
    why: 'A split copy already holds one record per event, so it just counts. Whole events are parsed and unrolled on every search: that is the price of not splitting at ingest.',
    query: (c) => `${recordsOf(c, 'records')} | summarize Records=count()`,
    arrayQuery: (c) => `${ds(c)} | ${arrayLengthStage(c.array!)} | summarize Records=sum(_bench_n)`,
    arrayWhat: 'Records as arrays: adds up each event\'s array length, without unrolling.',
  },
  {
    id: 'groupBy', title: 'Count by a field', compare: 'all', records: true, needs: ['groupBy'],
    what: 'Counts events for each value of a field, most first.',
    why: 'Reads one field of every event. Column-oriented storage (Parquet in Lake, Lakehouse) reads only that column; JSON files are read and parsed whole.',
    query: (c) => `${recordsOf(c, 'groupBy')} | summarize Count=count() by ${ref(c.fields.groupBy!)} | sort by Count desc`,
  },
  {
    id: 'needle', title: 'Find one value of a high-cardinality field', compare: 'all', records: true, needs: ['needle'],
    what: 'Looks for one exact value of a field that is different in nearly every event (a needle in a haystack).',
    why: 'Lakehouse can skip what can\'t match; Lake and S3 read every file in the window to find a few events.',
    query: (c) => `${recordsOf(c, 'needle')} | where ${ref(needleOf(c).field)} == ${kqlValue(needleOf(c))} | summarize Count=count()`,
    arrayQuery: (c) => arrayHas(c, needleOf(c).value),
    arrayWhat: 'Records as arrays: counts the events whose Records hold the value anywhere (a term match), not the records.',
  },
  {
    id: 'timechart', title: 'Events over time', compare: 'all', records: true, needs: ['groupBy'],
    what: 'Counts events per time bucket, split by a field: the data behind a timechart.',
    why: 'A full read of the window grouped by time and one field: what most dashboards ask over and over.',
    query: (c) => `${recordsOf(c, 'timechart')} | timestats span=${timechartSpan(c.seconds)} Count=count() by ${ref(c.fields.timeBy ?? c.fields.groupBy!)}`,
  },
  {
    id: 'term', title: 'Search a term anywhere', compare: 'stored', needs: ['needle'],
    what: 'Free-text search for the same value in the whole event, without naming the field.',
    why: 'Compare with Find one value: naming the field lets a dataset narrow faster than a text search through every event.',
    query: (c) => `${ds(c)} ${kqlString(needleOf(c).value)} | summarize Count=count()`,
  },
  {
    id: 'filterCount', title: 'Filter, then count', compare: 'all', records: true, needs: ['filter'],
    what: 'Keeps events with a common value of a field, then counts them.',
    why: 'A typical first question in an investigation. A filter on a common value still reads much of the window.',
    query: (c) => `${recordsOf(c, 'filterCount')} | where ${ref(c.fields.filter!.field)} == ${kqlValue(c.fields.filter!)} | summarize Count=count()`,
    arrayQuery: (c) => arrayHas(c, c.fields.filter!.value),
    arrayWhat: 'Records as arrays: counts the events whose Records hold the value anywhere (a term match), not the records.',
  },
  {
    id: 'distinct', title: 'Distinct values', compare: 'all', records: true, needs: ['needle'],
    what: 'Counts the different values of a high-cardinality field.',
    why: 'Heavier than a count: every value has to be kept and compared. Shows how a dataset copes with many distinct values.',
    query: (c) => `${recordsOf(c, 'distinct')} | summarize Distinct=dcount(${ref(needleOf(c).field)})`,
  },
  {
    id: 'top10', title: 'Top 10 of a high-cardinality field', compare: 'all', records: true, needs: ['needle'],
    what: 'The 10 most common values of a field that has many.',
    why: 'Groups by a field with many values, then keeps the 10 largest: more work to group than Count by a field.',
    query: (c) => `${recordsOf(c, 'top10')} | summarize Count=count() by ${ref(needleOf(c).field)} | top 10 by Count`,
  },
  {
    id: 'newest', title: 'Newest N, sorted', compare: 'none',
    what: 'The N most recent events, newest first.',
    why: 'Sorting needs every event in the window before the first can be returned, unlike Show N events.',
    query: (c) => `${ds(c)} | sort by _time desc | limit ${c.n}`,
  },
  {
    id: 'project', title: 'Few columns', compare: 'none', records: true, needs: ['project'],
    what: 'Returns N events with only a few fields.',
    why: 'Column-oriented storage reads only the columns asked for; row-oriented files are read whole.',
    query: (c) => `${recordsOf(c, 'project')} | project _time, ${(c.fields.project ?? []).map(ref).join(', ')} | limit ${c.n}`,
  },
  {
    id: 'narrow', title: 'A narrow slice of time', compare: 'stored',
    what: 'Counts the events in only the last tenth of the window.',
    why: 'Shows pruning by time: a dataset that knows which files or parts hold which times reads only those.',
    query: (c) => `${ds(c)} | summarize Count=count()`,
  },
  {
    id: 'custom', title: 'Your own search', compare: 'none', optional: true,
    what: 'Your own stages after the dataset, run the same way on every dataset.',
    why: 'Whatever your search does: the same rules apply (same window, one at a time).',
    query: (c) => `${ds(c)} ${(c.custom ?? '').trim().replace(/^\|?\s*/, '| ')}`,
  },
];

// ---- The library (1.3.128) -----------------------------------------------------------------------

export const libTestId = (id: string): BenchTestId => `lib:${id}`;
export const isLibTest = (id: string): id is `lib:${string}` => id.startsWith('lib:');
export const LIB_ID = /^[a-z0-9][a-z0-9_-]{0,47}$/;

/** The tokens a library search can use, and what fills each one. */
export const LIB_TOKENS: ReadonlyArray<{ token: string; means: string; needs?: keyof BenchFields }> = [
  { token: '{{dataset}}', means: 'the dataset term, dataset="…" (required, or start the search with |)' },
  { token: '{{n}}', means: 'N, the rows to show' },
  { token: '{{span}}', means: 'a time bin that gives about 60 points over the window' },
  { token: '{{groupBy}}', means: 'the Count by field', needs: 'groupBy' },
  { token: '{{timeBy}}', means: 'the Events over time split field', needs: 'timeBy' },
  { token: '{{needle.field}}', means: 'the high-cardinality field', needs: 'needle' },
  { token: '{{needle.value}}', means: 'the value to find, quoted', needs: 'needle' },
  { token: '{{filter.field}}', means: 'the Filter on field', needs: 'filter' },
  { token: '{{filter.value}}', means: 'the value it equals, quoted', needs: 'filter' },
  { token: '{{earliest}}', means: 'the window\'s start (filled by Cribl, as in any Chunker search)' },
  { token: '{{latest}}', means: 'the window\'s end' },
];
const LIB_TOKEN = /\{\{\s*([a-zA-Z.]+)(?::[a-z_]+)?\s*\}\}/g;
const TIME_TOKENS = new Set(['earliest', 'latest']);

/** The fields a library search needs that aren't chosen. */
export function libNeeds(query: string, fields: BenchFields): string[] {
  const out = new Set<string>();
  for (const m of query.matchAll(LIB_TOKEN)) {
    const t = LIB_TOKENS.find((x) => x.token === `{{${m[1]}}}`);
    if (t?.needs && fields[t.needs] === undefined) out.add(t.needs);
  }
  return [...out];
}

/** Problems with a library search before it is saved. */
export function validateLibSearch(s: Pick<LibSearch, 'id' | 'title' | 'query'>): string[] {
  const out: string[] = [];
  if (!LIB_ID.test(s.id)) out.push('The id needs lowercase letters, digits, - or _ (up to 48).');
  if (!s.title.trim()) out.push('Give the search a title.');
  const q = s.query.trim();
  if (!q) out.push('Write the search.');
  else if (!/\{\{\s*dataset\s*\}\}/.test(q) && !q.startsWith('|')) out.push('Put {{dataset}} where the dataset goes, or start the search with | (the dataset is added in front).');
  for (const m of q.matchAll(LIB_TOKEN)) {
    if (!TIME_TOKENS.has(m[1]!) && !LIB_TOKENS.some((x) => x.token === `{{${m[1]}}}`)) out.push(`Unknown token {{${m[1]}}}. Use one of: ${LIB_TOKENS.map((x) => x.token).join(' ')}.`);
  }
  if (/\|\s*(export|send)\b/i.test(q)) out.push('A benchmark search can\'t export or send: it only reads.');
  return [...new Set(out)];
}

/** A library search's KQL for one dataset. */
export function fillLibQuery(query: string, c: QueryCtx): string {
  const missing = libNeeds(query, c.fields);
  if (missing.length) throw new Error(`Needs ${missing.join(', ')} chosen under Fields the searches use.`);
  const f = c.fields;
  const filled = query.trim().replace(LIB_TOKEN, (all, name: string) => {
    switch (name) {
      case 'dataset': return ds(c);
      case 'n': return String(c.n);
      case 'span': return timechartSpan(c.seconds);
      case 'groupBy': return ref(f.groupBy!);
      case 'timeBy': return ref(f.timeBy ?? f.groupBy!);
      case 'needle.field': return ref(f.needle!.field);
      case 'needle.value': return kqlValue(f.needle!);
      case 'filter.field': return ref(f.filter!.field);
      case 'filter.value': return kqlValue(f.filter!);
      default: return all; // {{earliest}} / {{latest}}: Cribl's time tokens (fillTimeTokens)
    }
  });
  return filled.startsWith('|') ? `${ds(c)} ${filled}` : filled;
}

export function libTest(l: LibSearch): BenchTest {
  return {
    id: libTestId(l.id),
    title: l.title,
    what: l.what?.trim() || 'A search from your library.',
    why: 'Your own search, run as written on every dataset (same window, one at a time).',
    compare: l.compare ? 'stored' : 'none',
    library: l,
    query: (c) => fillLibQuery(l.query, c),
  };
}

const BENCH_DS_MARK = '__chunker_bench_dataset__';
/**
 * A built-in search as a library query, to edit a copy of it: the dataset becomes {{dataset}}, the
 * fields stay as chosen. Records questions keep their mv-expand (the copy runs as written everywhere).
 */
export function builtinTemplate(test: BuiltinTestId, spec: Pick<BenchmarkSpec, 'source' | 'fields' | 'n' | 'earliest' | 'latest' | 'custom'>): string {
  const def = BENCH_TESTS.find((t) => t.id === test)!;
  const q = def.query({ dataset: BENCH_DS_MARK, stored: spec.source.array ? 'whole' : 'flat', array: spec.source.array, fields: spec.fields, n: spec.n, seconds: spec.latest - spec.earliest, custom: spec.custom });
  return q.split(`dataset=${kqlString(BENCH_DS_MARK)}`).join('{{dataset}}');
}

/** A test by id: built in, or from the benchmark's library searches. */
export function testOf(id: BenchTestId, spec?: Pick<BenchmarkSpec, 'searches'>): BenchTest {
  const builtin = BENCH_TESTS.find((t) => t.id === id);
  if (builtin) return builtin;
  const l = isLibTest(id) ? spec?.searches?.find((x) => libTestId(x.id) === id) : undefined;
  if (l) return libTest(l);
  return {
    id, title: id.replace(/^lib:/, ''), what: 'A library search this benchmark no longer holds.', why: '', compare: 'none',
    query: () => { throw new Error(`The search ${id} isn't in this benchmark.`); },
  };
}

/** The tests that can run for this source and these fields. */
export function availableTests(array: RecordArray | undefined, fields: BenchFields, custom?: string): BenchTest[] {
  return BENCH_TESTS.filter((t) => (!t.arrayOnly || !!array) && (t.needs ?? []).every((k) => fields[k] !== undefined && (!Array.isArray(fields[k]) || (fields[k] as unknown[]).length > 0)) && (t.id !== 'custom' || !!custom?.trim()));
}

/**
 * On by default: every available test that isn't optional. 1.3.139: never Count the records (it reads
 * each event's array); it can still be added.
 */
export function defaultTests(array: RecordArray | undefined, fields: BenchFields): BenchTestId[] {
  return availableTests(array, fields).filter((t) => !t.optional && !t.arrayOnly).map((t) => t.id);
}

/**
 * The window a test reads: the whole one, or (1.3.137) the last part its own window says (`spec.windows`),
 * then for A narrow slice the last tenth of that.
 */
export function testWindow(id: BenchTestId, earliest: number, latest: number, spec?: Pick<BenchmarkSpec, 'windows'>): { earliest: number; latest: number } {
  const own = spec?.windows?.[id];
  const start = own && own > 0 && latest - own > earliest ? latest - own : earliest;
  if (id !== 'narrow') return { earliest: start, latest };
  return { earliest: Math.floor(latest - Math.max(60, (latest - start) / 10)), latest };
}

// ---- Search windows (1.3.137) --------------------------------------------------------------------

/** The windows a search can be given (seconds back from the window's end); 0 = the whole window. */
export const WINDOW_CHOICES: ReadonlyArray<{ seconds: number; label: string }> = [
  { seconds: 0, label: 'The whole window' },
  { seconds: 300, label: 'Last 5 minutes' },
  { seconds: 900, label: 'Last 15 minutes' },
  { seconds: 1800, label: 'Last 30 minutes' },
  { seconds: 3600, label: 'Last hour' },
  { seconds: 4 * 3600, label: 'Last 4 hours' },
  { seconds: 86_400, label: 'Last day' },
];
/** Record searches read at most this much by themselves. */
export const RECORD_WINDOW_MAX = 3600;
/** …and about this many records at most, when the baseline's count is known. */
export const RECORD_BUDGET = 2_000_000;

/**
 * Whether a search asks about the records inside an array (CloudTrail's Records): built-in record
 * questions, and library searches that unroll or name the array.
 */
export function isRecordSearch(id: BenchTestId, spec: Pick<BenchmarkSpec, 'searches' | 'source'> & { sameSearch?: boolean }): boolean {
  const def = testOf(id, spec);
  if (def.arrayOnly || (def.records && !spec.sameSearch)) return true;
  const a = spec.source.array;
  const q = def.library?.query ?? '';
  return !!a && (/\bmv-expand\b/.test(q) || new RegExp(`\\b${a.field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(q));
}

/**
 * The window record searches read by themselves: the longest choice up to an hour that the whole
 * window holds and that keeps to about RECORD_BUDGET records (from the baseline's count, when known).
 * Undefined when the whole window is already short enough.
 */
export function recordWindowSeconds(spanSeconds: number, recordsInSpan?: number): number | undefined {
  if (spanSeconds <= 0) return undefined;
  const fits = (x: number) => recordsInSpan === undefined || recordsInSpan * (x / spanSeconds) <= RECORD_BUDGET;
  if (spanSeconds <= RECORD_WINDOW_MAX && fits(spanSeconds)) return undefined;
  const pick = [...WINDOW_CHOICES].reverse().find((c) => c.seconds > 0 && c.seconds <= RECORD_WINDOW_MAX && c.seconds < spanSeconds && fits(c.seconds));
  return pick?.seconds ?? WINDOW_CHOICES[1]!.seconds;
}

/**
 * The windows to start with: every record search gets `recordWindowSeconds` unless the user gave it one
 * (`chosen`, by test id; 0 = the whole window on purpose). Only with an array of records.
 */
export function autoWindows(spec: Pick<BenchmarkSpec, 'tests' | 'searches' | 'source' | 'earliest' | 'latest'> & { sameSearch?: boolean }, recordsInSpan?: number, chosen: Partial<Record<string, number>> = {}): Partial<Record<string, number>> {
  const out: Partial<Record<string, number>> = {};
  const auto = spec.source.array ? recordWindowSeconds(spec.latest - spec.earliest, recordsInSpan) : undefined;
  for (const t of spec.tests) {
    if (chosen[t] !== undefined) { if (chosen[t]! > 0) out[t] = chosen[t]; continue; }
    if (auto && isRecordSearch(t, spec)) out[t] = auto;
  }
  return out;
}

/** A search's window in words ("Last hour of the window"). */
export function windowText(seconds: number | undefined): string {
  if (!seconds) return 'The whole window';
  const c = WINDOW_CHOICES.find((x) => x.seconds === seconds);
  return `${c ? c.label : `Last ${durationText(seconds * 1000, 'words')}`} of the window`;
}

export function benchQuery(b: Pick<Benchmark, 'spec' | 'copies'>, test: BenchTestId, targetKey: string): string {
  const t = benchTargets(b).find((x) => x.key === targetKey);
  if (!t) throw new Error(`No dataset ${targetKey} in this benchmark.`);
  const s = b.spec;
  const tw = targetWindow(s, t);
  const w = testWindow(test, tw.earliest, tw.latest, s);
  const def = testOf(test, b.spec);
  // 1.3.139: the same search everywhere: only Count the records (added on purpose) still unrolls.
  const stored = s.sameSearch && !def.arrayOnly ? 'flat' : t.stored;
  const c: QueryCtx = { dataset: t.datasetId, stored, array: s.source.array, fields: s.fields, n: s.n, seconds: w.latest - w.earliest, custom: s.custom, ...(t.arrays ? { arrays: true } : {}) };
  // 1.3.128: a question Records as arrays can't ask its own way is asked the plain way (mv-expand for
  // records), so its cell can be filled on request (Run what wasn't run); sameSearchAs says so.
  if (t.arrays && def.records && def.arrayQuery) return def.arrayQuery(c);
  return def.query(c);
}

/**
 * Whether a test is in a benchmark's plan for a dataset. Records as arrays answers only the record
 * questions it can ask without unrolling; a dataset's arrays variant leaves the other questions to the
 * dataset itself. 1.3.128: the rest can still be run on request (missingExecs), with the plain search.
 */
export function runsOn(test: BenchTestId, t: Pick<BenchTarget, 'arrays' | 'variantOf'>, spec?: Pick<BenchmarkSpec, 'searches'>): boolean {
  if (!t.arrays) return true;
  const def = testOf(test, spec);
  return def.records ? !!def.arrayQuery : !t.variantOf;
}

/** The dataset whose search a Records-as-arrays cell repeats, when it can't ask the question its own way. */
export function sameSearchAs(test: BenchTestId, t: Pick<BenchTarget, 'arrays' | 'variantOf'>, spec?: Pick<BenchmarkSpec, 'searches'>): string | undefined {
  if (!t.arrays || !t.variantOf) return undefined;
  const def = testOf(test, spec);
  return def.records && def.arrayQuery ? undefined : t.variantOf;
}

/** Whether a test can be asked of a dataset at all (its fields are chosen and its query builds). */
export function canAsk(b: Pick<Benchmark, 'spec' | 'copies'>, test: BenchTestId, key: string): boolean {
  try { return !!benchQuery(b, test, key); } catch { return false; }
}

/**
 * 1.3.128: the searches that would fill every empty cell: a test and dataset with no search at all
 * (not in the plan, or added later), one per round the benchmark has (up to its rounds). A stopped
 * benchmark's searches still waiting count too (missingCount).
 */
export function missingExecs(b: Pick<Benchmark, 'spec' | 'copies' | 'execs'>): BenchExec[] {
  const s = b.spec;
  const have = new Set(b.execs.map((e) => `${e.test}\u0000${e.target}`));
  const seen = [...new Set(b.execs.map((e) => e.round))].sort((x, y) => x - y);
  const rounds = (seen.length ? seen : [0]).slice(0, Math.max(1, s.repeats));
  const out: BenchExec[] = [];
  const targets = benchTargets(b);
  for (const r of rounds) {
    for (const test of s.tests) {
      for (const t of targets) {
        // 1.3.139: a cell the plan left out stays out (it would run another search than its dataset's).
        if (have.has(`${test}\u0000${t.key}`) || !runsOn(test, t, s) || !canAsk(b, test, t.key)) continue;
        const tw = targetWindow(s, t);
        const w = testWindow(test, tw.earliest, tw.latest, s);
        out.push({ test, target: t.key, round: r, earliest: w.earliest, latest: w.latest, status: 'pending' });
      }
    }
  }
  return out;
}

/** Searches to run so every cell has a time: the empty cells, plus (stopped) those still waiting. */
export function missingCount(b: Pick<Benchmark, 'spec' | 'copies' | 'execs' | 'phase'>): number {
  return missingExecs(b).length + (b.phase === 'stopped' ? b.execs.filter((e) => e.status === 'pending' || e.status === 'running').length : 0);
}

/** 1.3.139: what Run what wasn't run would run, by search: which datasets have no time for it. */
export interface MissingSearch { test: BenchTestId; title: string; targets: Array<{ key: string; label: string }>; searches: number }

export function missingList(b: Pick<Benchmark, 'spec' | 'copies' | 'execs' | 'phase'>): MissingSearch[] {
  const targets = benchTargets(b);
  const waiting = b.phase === 'stopped' ? b.execs.filter((e) => e.status === 'pending' || e.status === 'running') : [];
  const all = [...missingExecs(b), ...waiting];
  return b.spec.tests.flatMap((test) => {
    const xs = all.filter((e) => e.test === test);
    if (!xs.length) return [];
    const keys = [...new Set(xs.map((e) => e.target))];
    return [{ test, title: testOf(test, b.spec).title, targets: targets.filter((t) => keys.includes(t.key)).map((t) => ({ key: t.key, label: t.label })), searches: xs.length }];
  });
}

/** 1.3.140: the exact searches a press would run, by search: each dataset and the query it runs. */
export interface RunPreview { test: BenchTestId; title: string; rows: Array<{ target: string; label: string; query: string; searches: number }> }

export function runPreview(b: Pick<Benchmark, 'spec' | 'copies'>, cells: Array<Pick<BenchExec, 'test' | 'target'>>): RunPreview[] {
  const targets = benchTargets(b);
  return b.spec.tests.flatMap((test) => {
    const xs = cells.filter((e) => e.test === test);
    if (!xs.length) return [];
    const rows = targets.filter((t) => xs.some((e) => e.target === t.key)).map((t) => {
      let query = '';
      try { query = benchQuery(b, test, t.key); } catch { query = ''; }
      return { target: t.key, label: t.label, query, searches: xs.filter((e) => e.target === t.key).length };
    });
    return [{ test, title: testOf(test, b.spec).title, rows }];
  });
}

/** What Run what wasn't run would run now (missingExecs, plus a stopped benchmark's waiting searches). */
export function missingCells(b: Pick<Benchmark, 'spec' | 'copies' | 'execs' | 'phase'>): BenchExec[] {
  return [...missingExecs(b), ...(b.phase === 'stopped' ? b.execs.filter((e) => e.status === 'pending' || e.status === 'running') : [])];
}

/** 1.3.139: whether a benchmark searches datasets differently (pre-1.3.139 rules), so it can be switched to the same search everywhere. */
export function canUseSameSearch(b: Pick<Benchmark, 'spec' | 'copies'>): boolean {
  if (b.spec.sameSearch || !b.spec.source.array) return false;
  const targets = benchTargets(b);
  return targets.some((t) => t.arrays || t.stored === 'whole' && b.spec.tests.some((x) => testOf(x, b.spec).records));
}

/**
 * 1.3.143: a search that was canceled rather than answered: it timed out (the app cancels it), it was
 * canceled in Cribl, or the benchmark was stopped while it ran. Remove canceled searches drops them.
 */
export function isCanceled(e: BenchExec, b?: Pick<Benchmark, 'phase'>): boolean {
  if (e.canceled || e.status === 'timeout') return true;
  if (e.status === 'failed') return /\bcancel(?:l?ed)?\b/i.test(e.error ?? '');
  return e.status === 'running' && b?.phase === 'stopped';
}
export const canceledCount = (b: Pick<Benchmark, 'execs' | 'phase'>) => b.execs.filter((e) => isCanceled(e, b)).length;

export const failedCount = (b: Pick<Benchmark, 'execs'>) => b.execs.filter((e) => e.status === 'failed' || e.status === 'timeout').length;

// ---- Copying -------------------------------------------------------------------------------------

/**
 * The copy query for one shape. Whole: the source as it is. Split: one event per record, `_raw` the
 * record's JSON and its top-level keys as fields. Each record keeps its file's `_time`, so every
 * dataset answers over exactly the same records (the record's own time stays in its time field).
 */
export function copyQuery(source: BenchSource, shape: BenchShape): string {
  const base = `dataset=${kqlString(source.datasetId)}`;
  const a = source.array;
  if (shape === 'whole' || !a) return base;
  const keys = a.keys.length ? a.keys : [];
  const lift = keys.map((k) => `${ref(k)}=_bench_r.${ref(k)}`);
  return [
    base,
    'extend _bench_o=parse_json(_raw)',
    `extend _bench_r=_bench_o.${ref(a.field)}`,
    'mv-expand _bench_r',
    `extend _raw=tostring(_bench_r)${lift.length ? `, ${lift.join(', ')}` : ''}`,
    `project _time, _raw${keys.length ? `, ${keys.map(ref).join(', ')}` : ''}`,
  ].join(' | ');
}

/** The record's own time as epoch seconds (for the report's check that records stay in the window). */
export function recordTimeExpr(a: RecordArray): string | undefined {
  return a.timeField ? eventTimeValue({ field: a.timeField, unit: 'auto' }) : undefined;
}

/** A chunk size that keeps a copy to at most about 24 chunks, never more than 6 hours. */
export function copyChunk(seconds: number): string {
  const sizes: Array<[number, string]> = [[300, '5m'], [900, '15m'], [1800, '30m'], [3600, '1h'], [7200, '2h'], [21_600, '6h']];
  return (sizes.find(([s]) => seconds / s <= 24) ?? sizes[sizes.length - 1]!)[1];
}

/**
 * The count search Verify runs on one dataset: events, first and last. 1.3.138: the records inside whole
 * events are counted only when `records` is asked for (a split copy is checked against them):
 * parse_json of every event's _raw over a long window runs Search out of memory (live, CloudTrail on S3).
 */
export function checkQuery(t: Pick<BenchTarget, 'datasetId' | 'stored'>, array?: RecordArray, opts: { records?: boolean } = {}): string {
  const base = `dataset=${kqlString(t.datasetId)}`;
  if (opts.records && t.stored === 'whole' && array) {
    // array_length(parse_json(_raw).X) is a syntax error in Cribl Search (live 2026-12-21): parse first.
    return `${base} | ${arrayLengthStage(array)} | summarize events=count(), records=sum(_bench_n), first=min(_time), last=max(_time)`;
  }
  return `${base} | summarize events=count(), first=min(_time), last=max(_time)`;
}

/** Whether Verify must count the records in a dataset: only the baseline, and only for a split copy. */
export function countsRecords(b: Pick<Benchmark, 'spec' | 'copies'>, key: string): boolean {
  return key === 'source' && !!b.spec.source.array && b.copies.some((c) => c.shape === 'split' && !c.skipped);
}

/** The records a count stands for: counted, or about (events × records per sampled event). */
export function recordTotal(c: Pick<CountCheck, 'events' | 'records'> | undefined, array?: RecordArray): number | undefined {
  if (!c) return undefined;
  if (c.records !== undefined) return c.records;
  return array && c.events !== undefined ? Math.round(c.events * array.perEvent) : undefined;
}

const num = (v: unknown): number | undefined => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) ? n : undefined;
};

export function readCheck(key: string, rows: Record<string, unknown>[]): CountCheck {
  const r = rows[0] ?? {};
  const events = num(r.events) ?? 0;
  const out: CountCheck = { key, events };
  const records = num(r.records);
  if (records !== undefined) out.records = records;
  const first = num(r.first);
  const last = num(r.last);
  if (first !== undefined) out.first = first;
  if (last !== undefined) out.last = last;
  return out;
}

/**
 * The verify gate: what each copy should hold, from the source's count. Whole copies hold the source's
 * events; split copies hold its records (or its events when the source has no array).
 */
export function gradeChecks(b: Pick<Benchmark, 'spec' | 'copies'>, checks: CountCheck[]): { checks: CountCheck[]; ok: boolean; problems: string[]; empty?: string[] } {
  const src = checks.find((c) => c.key === 'source');
  const problems: string[] = [];
  if (!src || src.error) return { checks, ok: false, problems: [`The source could not be counted${src?.error ? `: ${src.error}` : '.'}`] };
  const arr = !!b.spec.source.array;
  // 1.3.127: a dataset with nothing in its window would be timed searching nothing (live on demo, a
  // dataset view empty in the hour came out "5.7× faster"), so it holds the benchmark like a copy that
  // doesn't match. Its count isn't compared otherwise: it holds other data than the baseline.
  const empty: string[] = [];
  if (!src.events) empty.push(`The baseline, ${b.spec.source.datasetId}, holds no events in the window.`);
  const out = checks.map((c) => {
    if (c.key === 'source') return c;
    const other = b.spec.others?.find((o) => o.key === c.key);
    if (other) {
      if (c.error) problems.push(`${otherLabel(other)} could not be counted: ${c.error}`);
      else if (!c.events) empty.push(`${otherLabel(other)} holds no events in ${other.earliest !== undefined ? 'its' : 'the'} window, so its searches would read nothing.`);
      return { ...c, ok: !c.error && !!c.events };
    }
    const copy = b.copies.find((x) => x.key === c.key);
    if (!copy) return c;
    const expected = copy.shape === 'split' && arr ? src.records ?? src.events ?? 0 : src.events ?? 0;
    const ok = !c.error && c.events === expected && (c.first === undefined || c.first >= b.spec.earliest - 1) && (c.last === undefined || c.last < b.spec.latest + 1);
    if (!ok) {
      const label = copyLabel(copy, arr);
      problems.push(c.error ? `${label}: ${c.error}`
        : c.events !== expected ? `${label} holds ${numText(c.events ?? 0)} events; the source has ${numText(expected)}${copy.shape === 'split' && arr ? ' records' : ''}.`
        : `${label}: some events' time is outside the window (Lakehouse moves events outside a dataset's expected time range to now).`);
    }
    return { ...c, expected, ok };
  });
  return { checks: out, ok: problems.length === 0 && empty.length === 0, problems: [...problems, ...empty], ...(empty.length ? { empty } : {}) };
}

// ---- The search schedule -------------------------------------------------------------------------

/**
 * Every search, in the order it runs: test by test, every dataset once per round. The dataset order
 * rotates each round, so no dataset always goes first (and finds the source warm).
 */
export function schedule(b: Pick<Benchmark, 'spec' | 'copies'>, fromRound = 0): BenchExec[] {
  const targets = benchTargets(b);
  const s = b.spec;
  const out: BenchExec[] = [];
  for (let r = fromRound; r < fromRound + s.repeats; r++) {
    for (const test of s.tests) {
      const k = r % targets.length;
      for (const t of [...targets.slice(k), ...targets.slice(0, k)]) {
        if (!runsOn(test, t, s)) continue;
        const tw = targetWindow(s, t);
        const w = testWindow(test, tw.earliest, tw.latest, s);
        out.push({ test, target: t.key, round: r, earliest: w.earliest, latest: w.latest, status: 'pending' });
      }
    }
  }
  return out;
}

/** A short form of a test's answer, compared across datasets. */
export function answerOf(test: BenchTestId, rows: Record<string, unknown>[], spec?: Pick<BenchmarkSpec, 'searches'>): string | undefined {
  const f = testOf(test, spec);
  if (f.compare === 'none') return `${rows.length} rows`;
  if (f.library) {
    // A library search's answer: its first number when it gives one row, else how many rows.
    if (rows.length !== 1) return `${rows.length} rows`;
    const v = Object.entries(rows[0]!).filter(([k]) => !k.startsWith('_')).map(([, x]) => num(x)).find((x) => x !== undefined);
    return v === undefined ? '1 row' : String(v);
  }
  if (test === 'groupBy' || test === 'top10') {
    const key = (r: Record<string, unknown>) => Object.entries(r).find(([k]) => k !== 'Count' && !k.startsWith('_'))?.[1];
    return rows.slice(0, 5).map((r) => `${String(key(r))}=${num(r.Count) ?? '?'}`).join(', ');
  }
  if (test === 'timechart') return `${rows.length} points`;
  const r = rows[0];
  if (!r) return '0';
  const v = num(r.Count ?? r.Records ?? r.Distinct);
  return v === undefined ? undefined : String(v);
}

export interface AnswerCheck {
  test: BenchTestId;
  agree: boolean;
  /** Each dataset's answer (latest round). */
  answers: Array<{ target: string; answer?: string }>;
  note?: string;
}

/** Datasets that should agree, for one test. dcount is approximate: within 2%. */
export function answersAgree(b: Pick<Benchmark, 'spec' | 'copies' | 'execs'>): AnswerCheck[] {
  const targets = benchTargets(b);
  return b.spec.tests.flatMap((test) => {
    const t = testOf(test, b.spec);
    if (t.compare === 'none') return [];
    // 1.3.139: the same search on whole events and on unrolled ones answers differently by design.
    const compare = b.spec.sameSearch && t.compare === 'all' && !t.arrayOnly ? 'stored' : t.compare;
    const latest = new Map<string, string | undefined>();
    for (const e of b.execs) if (e.test === test && e.status === 'done') latest.set(e.target, e.answer);
    const answers = targets.map((x) => ({ target: x.key, answer: latest.get(x.key) }));
    // Datasets searched as they are hold other data: only the source and its copies must agree.
    const same = targets.filter((x) => x.role !== 'other' && !x.arrays);
    const groups = compare === 'all' ? [same] : [...new Set(same.map((x) => x.stored))].map((s) => same.filter((x) => x.stored === s));
    let agree = true;
    for (const g of groups) {
      const vals = g.map((x) => latest.get(x.key)).filter((v): v is string => v !== undefined);
      if (vals.length < 2) continue;
      if (test === 'distinct') {
        const ns = vals.map(Number);
        const hi = Math.max(...ns);
        if (hi > 0 && (hi - Math.min(...ns)) / hi > 0.02) agree = false;
      } else if (new Set(vals).size > 1) agree = false;
    }
    const notes = [
      ...(compare === 'stored' && new Set(same.map((x) => x.stored)).size > 1 ? ['Compared among datasets that store the data the same way: whole events and split records count differently by design.'] : []),
      ...(b.spec.sameSearch && b.spec.source.array && t.compare === 'all' && targets.some((x) => x.stored === 'whole') && targets.some((x) => x.stored !== 'whole') ? [`The same search reads a whole event (one ${b.spec.source.array.field} array) where an unrolled dataset reads one record, so their answers differ by design.`] : []),
      ...(targets.some((x) => x.role === 'other') ? ['The other datasets hold other data, so their answers are shown, not compared.'] : []),
      ...(targets.some((x) => x.arrays) ? ['Records as arrays answers some questions differently (see each test), so it is shown, not compared.'] : []),
    ];
    const note = notes.length ? notes.join(' ') : undefined;
    return [{ test, agree, answers, ...(note ? { note } : {}) }];
  });
}

// ---- Results -------------------------------------------------------------------------------------

export function median(xs: number[]): number | undefined {
  if (!xs.length) return undefined;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1]! + s[m]!) / 2;
}

export function geoMean(xs: number[]): number | undefined {
  const ok = xs.filter((x) => x > 0 && Number.isFinite(x));
  if (!ok.length) return undefined;
  return Math.exp(ok.reduce((a, x) => a + Math.log(x), 0) / ok.length);
}

export interface Cell {
  target: string;
  /** Median search time (Cribl: started to completed) over the rounds that finished. */
  runMs?: number;
  /** Median total (created to completed: waiting for compute plus searching). */
  totalMs?: number;
  waitMs?: number;
  /** First round, and the median of the rest. */
  coldMs?: number;
  warmMs?: number;
  bytes?: number;
  events?: number;
  done: number;
  failed: number;
  /** Baseline run time ÷ this one (> 1 = faster than the source). */
  speedup?: number;
  error?: string;
  /** 1.3.127: not asked of this dataset (no search for it). 1.3.128: `missing` when it can still be run. */
  na?: boolean;
  /** 1.3.128: no search yet, but one can be run (Run what wasn't run). */
  missing?: boolean;
  /** 1.3.128: Records as arrays repeating this dataset's search (it can't ask the question its own way). */
  sameAs?: string;
  /** Median spin-up time of the searches stopped and started again (not counted). */
  spinupMs?: number;
  restarts?: number;
}

export interface TestRow {
  test: BenchTestId;
  cells: Cell[];
  /** The fastest dataset (lowest median run time). */
  fastest?: string;
}

export function testRows(b: Pick<Benchmark, 'spec' | 'copies' | 'execs'>): TestRow[] {
  const targets = benchTargets(b);
  return b.spec.tests.map((test) => {
    const cells = targets.map((t): Cell => {
      const xs = b.execs.filter((e) => e.test === test && e.target === t.key);
      if (!xs.length) return { target: t.key, done: 0, failed: 0, na: true, ...(runsOn(test, t, b.spec) && canAsk(b, test, t.key) ? { missing: true } : {}) };
      const same = sameSearchAs(test, t, b.spec);
      const spun = xs.filter((e) => e.spinupMs !== undefined);
      const done = xs.filter((e) => e.status === 'done' && e.runMs !== undefined);
      const runs = done.map((e) => e.runMs!);
      const first = done.find((e) => e.round === Math.min(...done.map((d) => d.round)));
      const warm = done.filter((e) => e !== first).map((e) => e.runMs!);
      const failed = xs.filter((e) => e.status === 'failed' || e.status === 'timeout');
      return {
        target: t.key,
        runMs: median(runs),
        totalMs: median(done.map((e) => e.totalMs ?? e.runMs!)),
        waitMs: median(done.map((e) => e.waitMs ?? 0)),
        ...(first ? { coldMs: first.runMs } : {}),
        ...(warm.length ? { warmMs: median(warm) } : {}),
        bytes: median(done.filter((e) => e.bytes !== undefined).map((e) => e.bytes!)),
        events: median(done.filter((e) => e.events !== undefined).map((e) => e.events!)),
        done: done.length,
        failed: failed.length,
        ...(same ? { sameAs: same } : {}),
        ...(spun.length ? { spinupMs: median(spun.map((e) => e.spinupMs!)), restarts: spun.reduce((a, e) => a + (e.restarts ?? 0), 0) } : {}),
        ...(failed[0]?.error ? { error: failed[0].error } : failed[0] ? { error: failed[0].status === 'timeout' ? 'Timed out' : 'Failed' } : {}),
      };
    });
    const base = cells.find((c) => c.target === 'source')?.runMs;
    for (const c of cells) if (base !== undefined && c.runMs) c.speedup = base / c.runMs;
    const ranked = cells.filter((c) => c.runMs !== undefined).sort((a, z) => a.runMs! - z.runMs!);
    return { test, cells, ...(ranked[0] ? { fastest: ranked[0].target } : {}) };
  });
}

export interface TargetResult {
  target: BenchTarget;
  /** Geometric mean of the per-test speedups vs the source (tests both finished). */
  speedup?: number;
  /** Sum of the per-test medians. */
  totalMs?: number;
  /** Tests this dataset answered fastest. */
  wins: number;
  tests: number;
  failed: number;
  /** Tests not asked of it. */
  na?: number;
}

export function targetResults(b: Pick<Benchmark, 'spec' | 'copies' | 'execs'>, rows = testRows(b)): TargetResult[] {
  return benchTargets(b).map((target) => {
    const cells = rows.map((r) => r.cells.find((c) => c.target === target.key)!).filter(Boolean);
    const ok = cells.filter((c) => c.runMs !== undefined);
    return {
      target,
      speedup: target.key === 'source' ? 1 : geoMean(ok.map((c) => c.speedup ?? NaN)),
      totalMs: ok.length ? ok.reduce((a, c) => a + c.runMs!, 0) : undefined,
      wins: rows.filter((r) => r.fastest === target.key).length,
      tests: ok.length,
      failed: cells.filter((c) => c.failed > 0 && c.runMs === undefined).length,
      ...(cells.some((c) => c.na) ? { na: cells.filter((c) => c.na).length } : {}),
    };
  });
}

// ---- Words ---------------------------------------------------------------------------------------

export const fmtMs = (ms: number | undefined): string => durationText(ms, 'precise');

export function fmtTimes(x: number | undefined): string {
  if (x === undefined) return '—';
  if (x >= 10) return `${Math.round(x)}×`;
  return `${x.toFixed(1)}×`;
}

/** "9× faster" / "1.4× slower" / "about the same". */
export function speedWords(x: number | undefined): string {
  if (x === undefined) return 'not compared';
  if (x >= 1.1) return `${fmtTimes(x)} faster`;
  if (x <= 0.9) return `${fmtTimes(1 / x)} slower`;
  return 'about the same speed';
}

/** One line for the list and the executive summary. */
export function headline(b: Pick<Benchmark, 'spec' | 'copies' | 'execs'>): string | undefined {
  const res = targetResults(b).filter((r) => r.target.key !== 'source' && r.speedup !== undefined && r.tests > 0);
  if (!res.length) return undefined;
  const n = Math.max(...res.map((r) => r.tests));
  const parts = res.sort((a, z) => (z.speedup ?? 0) - (a.speedup ?? 0)).map((r) => `${r.target.label} ${speedWords(r.speedup)}`);
  const base = (b.spec.others ?? []).length ? `the baseline (${b.spec.source.datasetId})` : 'the source';
  return `On the same ${n} ${n === 1 ? 'search' : 'searches'} over ${sameWindow(b) ? 'the same window' : 'each dataset\'s own window'}: ${parts.join('; ')} than ${base} (typical search, geometric mean).`;
}

export function benchSummary(b: Benchmark): BenchSummary {
  return {
    id: b.id,
    name: b.name,
    createdAt: b.createdAt,
    updatedAt: b.updatedAt,
    phase: b.phase,
    ...(b.hold ? { hold: b.hold } : {}),
    source: b.spec.source.datasetId,
    earliest: b.spec.earliest,
    latest: b.spec.latest,
    ...(b.spec.timeZone ? { timeZone: b.spec.timeZone } : {}),
    copies: b.copies.map((c) => ({ shape: c.shape, dest: c.dest, datasetId: c.datasetId })),
    ...(b.spec.others?.length ? { others: b.spec.others.map((o) => o.datasetId) } : {}),
    done: b.execs.filter((e) => e.status !== 'pending' && e.status !== 'running').length,
    total: b.execs.length,
    ...(headline(b) ? { headline: headline(b) } : {}),
  };
}

export const PHASE_TEXT: Record<BenchPhase, string> = {
  copy: 'Starting the copies',
  wait: 'Copying',
  verify: 'Checking the copies',
  search: 'Running the searches',
  done: 'Done',
  stopped: 'Stopped',
};

function recordMethod(s: BenchmarkSpec): string {
  const a = s.source.array!;
  if (s.sameSearch) return `The same search on every dataset: each query is written once and only the dataset changes. Datasets that hold whole events read each event with its ${a.field} array (about ${a.perEvent} records in each sampled event) as it is stored; datasets that hold one record per event read records. Counts and answers differ between the two by design, so answers are compared only among datasets that store the data the same way.`;
  const modes = s.arrayModes ?? ['expand'];
  if (!modes.includes('expand')) return `Record questions (marked) are asked of every dataset. Datasets holding whole events read ${a.field} as it is (array_length to count, a term match to find a value), never mv-expand; questions that need one row per record are asked only of datasets that hold records.`;
  return modes.includes('arrays')
    ? `Record questions (marked) are asked of every dataset; datasets holding whole events are searched both ways: ${a.field} as it is, and unrolled with mv-expand.`
    : `Record questions (marked) are asked of every dataset: datasets holding whole events unroll ${a.field} at search time first (mv-expand).`;
}

function windowsMethod(s: BenchmarkSpec): string[] {
  const own = s.tests.filter((t) => (s.windows?.[t] ?? 0) > 0 && s.windows![t]! < s.latest - s.earliest);
  if (!own.length) return [];
  return [`Searches with their own window read only the end of it, the same on every dataset: ${own.map((t) => `${testOf(t, s).title} (${windowText(s.windows![t]).toLowerCase()})`).join('; ')}.`];
}

/** Problems that stop Start. */
export function validateSpec(s: BenchmarkSpec, nowSec = Date.now() / 1000): string[] {
  const out: string[] = [];
  if (!s.source.datasetId) out.push('Choose the source dataset.');
  if (!(s.latest > s.earliest)) out.push('The window must end after it starts.');
  if (s.latest > nowSec + 60) out.push('The window can\'t end in the future: the copy would miss what arrives later.');
  const others = s.others ?? [];
  if (!s.dests.length && !others.length) out.push('Choose Lake, Lakehouse or both, or add more datasets to search as they are.');
  const copies = s.dests.length * (s.source.array ? Math.max(1, s.shapes.length) : 1);
  if (copies + others.length > BENCH_MAX_DATASETS) out.push(`At most ${BENCH_MAX_DATASETS} datasets besides the baseline (${copies} ${copies === 1 ? 'copy' : 'copies'} and ${others.length} more datasets now).`);
  if (others.some((o) => o.datasetId === s.source.datasetId) || new Set(others.map((o) => o.datasetId)).size < others.length) out.push('Each dataset can be in the benchmark once.');
  if (others.some((o) => o.earliest !== undefined && !(o.latest! > o.earliest))) out.push('A dataset\'s own window must end after it starts.');
  if (s.source.array && !s.sameSearch && s.arrayModes && !s.arrayModes.length) out.push('Choose how datasets holding arrays are searched: as arrays, with mv-expand, or both.');
  if (s.dests.length && s.source.array && !s.shapes.length) out.push('Choose whole events, one event per record, or both.');
  if (s.dests.includes('lakehouse') && !s.lakehouse?.engineId) out.push('Choose the Lakehouse engine.');
  if (s.dests.includes('lake') && !s.lake?.lakeId) out.push('Choose the Lake.');
  if (!s.tests.length) out.push('Choose at least one search.');
  if (Object.values(s.windows ?? {}).some((w) => w !== undefined && !(Number.isFinite(w) && w >= 0))) out.push('A search\'s window must be a positive number of seconds.');
  if (!(s.repeats >= 1 && s.repeats <= 10)) out.push('Repeats must be from 1 to 10.');
  if (!(s.n >= 1 && s.n <= 10_000)) out.push('N must be from 1 to 10,000.');
  if (!(s.timeoutMinutes >= 1 && s.timeoutMinutes <= MAX_TIMEOUT_MINUTES)) out.push(`The timeout per search must be from 1 to ${MAX_TIMEOUT_MINUTES} minutes.`);
  if (s.tests.includes('custom') && !s.custom?.trim()) out.push('Write your own search, or untick it.');
  if (s.custom && /\b(export|send|collect)\b/i.test(s.custom)) out.push('Your own search can\'t write anywhere (export, send or collect).');
  return out;
}

/** Warnings that don't stop Start. */
export function specWarnings(s: BenchmarkSpec, nowSec = Date.now() / 1000): string[] {
  const out: string[] = [];
  if (s.dests.includes('lakehouse') && s.earliest < nowSec - 29 * 86_400) out.push('Lakehouse keeps an event\'s own time only inside its dataset\'s expected time range (by default the last 30 days). Older events get the time they arrived, and the copy check will say so. Pick a window in the last 29 days.');
  const whole = s.source.array && !s.sameSearch && (s.arrayModes ?? ['expand']).length > 1 ? 1 + (s.others ?? []).filter((o) => o.hasArray).length + (s.dests.length && s.shapes.includes('whole') ? s.dests.length : 0) : 0;
  const copies = s.dests.length * (s.source.array ? Math.max(1, s.shapes.length) : 1);
  if (1 + (s.others?.length ?? 0) + copies + whole > 9) out.push('More than nine datasets to chart (Records as arrays counts as one more for each dataset holding arrays): past nine, the charts show some in grey. The tables name every one.');
  if (s.latest - s.earliest > 2 * 86_400) out.push('A window over 2 days makes long copies and slow source searches. A day or less is plenty to compare.');
  const expandSpan = Math.max(0, ...s.tests.filter((t) => isRecordSearch(t, s)).map((t) => { const w = testWindow(t, s.earliest, s.latest, s); return w.latest - w.earliest; }));
  if (s.source.array && (s.sameSearch || (s.arrayModes ?? ['expand']).includes('expand')) && expandSpan > 3600) out.push('mv-expand over more than an hour of records can run out of memory in Cribl Search (it did on CloudTrail live). Give the record searches a shorter window, or read the arrays as they are.');
  if (s.source.array && !s.sameSearch && s.shapes.includes('whole') && s.dests.length && (s.arrayModes ?? ['expand']).includes('expand') && s.latest - s.earliest > 6 * 3600) out.push('Unrolling whole events at search time can run out of memory over long windows (it did on CloudTrail live). A failed search is recorded as failed, never as a time.');
  return out;
}

/** Every search the benchmark will run. */
export const searchCount = (s: BenchmarkSpec, copies: number) => s.tests.length * (copies + 1 + (s.others?.length ?? 0)) * s.repeats;

// ---- The report ----------------------------------------------------------------------------------

/** 1.3.128: said first in every level and export of the sample report. */
export const SAMPLE_CAVEAT = 'Sample report: the numbers are illustrative, modelled on a typical run of these searches, not measured in your workspace. Start a benchmark to measure your own data.';

/** 1.3.139: one dataset of the comparison, for the executive summary. */
export interface DatasetFact {
  key: string;
  label: string;
  datasetId: string;
  /** What it is: the dataset's kind, or the copy's destination. */
  kind?: string;
  role: BenchTarget['role'];
  stored: StoredShape;
  /** How its events hold the data, in words. */
  shape: string;
  events?: number;
  storedBytes?: number;
  /** Average size of one event: stored bytes ÷ events, else from what the searches read (about). */
  bytesPerEvent?: number;
  bytesFrom?: 'stored' | 'read';
  /** Records in one event (whole events: the sample's average). */
  recordsPerEvent?: number;
}

/** The datasets compared: kind, how they hold the data, events in the window, size and size of one event. */
export function datasetFacts(b: Pick<Benchmark, 'spec' | 'copies' | 'execs' | 'checks' | 'env'>): DatasetFact[] {
  const s = b.spec;
  const a = s.source.array;
  return benchTargets(b).filter((t) => !t.arrays || !t.variantOf).map((t): DatasetFact => {
    const check = b.checks.find((c) => c.key === (t.variantOf ?? t.key));
    const copy = b.copies.find((c) => c.key === t.key);
    const other = s.others?.find((o) => o.key === t.key);
    const kind = t.role === 'source' ? s.source.kind : t.role === 'other' ? other?.kind : DEST_LABEL[t.role];
    const shape = t.stored === 'whole' && a ? `whole events, each with a ${a.field} array (about ${a.perEvent} records)`
      : t.stored === 'split' ? 'one event per record (unrolled by the benchmark\'s copy)'
      : a && t.role === 'other' ? `one record per event (already unrolled before it landed, no ${a.field} array)`
      : 'events as stored';
    const storedBytes = t.role === 'source' ? b.env.sourceBytes : copy?.bytes;
    const events = check?.events;
    let bytesPerEvent: number | undefined;
    let bytesFrom: DatasetFact['bytesFrom'];
    if (storedBytes && events) { bytesPerEvent = storedBytes / events; bytesFrom = 'stored'; } else {
      const ratios = b.execs.filter((e) => e.target === t.key && e.status === 'done' && (e.events ?? 0) > 0 && (e.bytes ?? 0) > 0).map((e) => e.bytes! / e.events!);
      if (ratios.length) { bytesPerEvent = Math.max(...ratios); bytesFrom = 'read'; }
    }
    return {
      key: t.key, label: t.label, datasetId: t.datasetId, role: t.role, stored: t.stored, shape,
      ...(kind ? { kind } : {}),
      ...(events !== undefined ? { events } : {}),
      ...(storedBytes ? { storedBytes } : {}),
      ...(bytesPerEvent ? { bytesPerEvent, bytesFrom } : {}),
      ...(a ? { recordsPerEvent: t.stored === 'whole' ? a.perEvent : 1 } : {}),
    };
  });
}

const aboutBytes = (f: DatasetFact) => `${f.bytesFrom === 'read' ? 'about ' : ''}${fmtBytes(Math.round(f.bytesPerEvent!))}`;

/**
 * 1.3.139: one event holding an array of records against the already unrolled events: their sizes and
 * how many events the window holds in each. Empty without an array, or with nothing unrolled to compare.
 */
export function sizeComparison(facts: DatasetFact[], array: RecordArray | undefined): string[] {
  if (!array) return [];
  const whole = facts.filter((f) => f.stored === 'whole');
  const flat = facts.filter((f) => f.stored !== 'whole');
  const w = whole.find((f) => f.bytesPerEvent) ?? whole[0];
  if (!w || !flat.length) return [];
  const out = [`One event in ${w.label} holds a ${array.field} array of about ${array.perEvent} records (from the sample)${w.bytesPerEvent ? ` and is ${aboutBytes(w)} on average` : ''}.`];
  for (const f of flat) {
    const how = f.stored === 'split' ? 'as the benchmark\'s copy unrolled it' : 'as it was unrolled before it landed';
    const size = f.bytesPerEvent ? ` is ${aboutBytes(f)}` : '';
    const ratio = w.bytesPerEvent && f.bytesPerEvent ? `: one whole event is ${fmtTimes(w.bytesPerEvent / f.bytesPerEvent)} the size of one of these` : '';
    const count = w.events && f.events !== undefined ? ` Over the window it holds ${numText(f.events)} events where ${w.label} holds ${numText(w.events)}${f.events > w.events ? ` (${fmtTimes(f.events / w.events)} as many), so its counts are higher by design` : ''}.` : '';
    if (size || count) out.push(`An event in ${f.label}, one record per event ${how},${size || ' holds one record'}${ratio}.${count}`);
  }
  if (out.length > 1 && facts.some((f) => f.bytesFrom === 'read')) out.push('Sizes marked about come from what the searches read (bytes ÷ events), where the stored size isn\'t known.');
  return out.length > 1 ? out : [];
}

/** 1.3.139: the datasets compared in a few sentences: the baseline, then the others grouped by how they hold the data. */
export function datasetsSummary(facts: DatasetFact[], s: Pick<BenchmarkSpec, 'sameSearch'>, same: boolean): string {
  const facts1 = (f: DatasetFact) => [f.events !== undefined ? `${numText(f.events)} events in the window` : undefined, f.storedBytes ? `${fmtBytes(f.storedBytes)} stored` : undefined].filter(Boolean).join(', ');
  const name = (f: DatasetFact) => `${f.label}${f.kind && !f.label.includes(f.kind) ? ` (${f.kind})` : ''}`;
  const [base, ...rest] = facts;
  if (!base) return '';
  const out = [`${facts.length} ${facts.length === 1 ? 'dataset was' : 'datasets were'} compared${same ? ' over the same window' : ''}, with ${s.sameSearch ? 'exactly the same searches on each' : 'the same questions on each'}.`];
  out.push(`The baseline, ${base.datasetId}${base.kind ? ` (${base.kind})` : ''}, holds ${base.shape}${facts1(base) ? `: ${facts1(base)}` : ''}.`);
  const groups = new Map<string, DatasetFact[]>();
  for (const f of rest) groups.set(f.shape, [...(groups.get(f.shape) ?? []), f]);
  for (const [shape, g] of groups) {
    const one = new Set(g.map((f) => f.events)).size === 1 && g[0]!.events !== undefined;
    const list = g.length === 1 ? name(g[0]!) : `${g.slice(0, -1).map(name).join(', ')} and ${name(g.at(-1)!)}`;
    out.push(`${list} ${g.length === 1 ? 'holds' : 'hold'} ${shape}${one ? `: ${numText(g[0]!.events)} events in the window${g.length > 1 ? ' each' : ''}` : ''}${!one && g.some((f) => f.events !== undefined) ? ` (${g.map((f) => `${f.label} ${numText(f.events)}`).join(', ')} events)` : ''}.`);
  }
  return out.join(' ');
}

export interface ReportModel {
  title: string;
  window: string;
  /** 1.3.139: the executive summary someone wrote. */
  note?: BenchNote;
  /** 1.3.139: the datasets compared, and one event with an array against the unrolled ones. */
  datasets: DatasetFact[];
  datasetsText: string;
  sizes: string[];
  headline?: string;
  heroes: Array<{ label: string; value: string; detail: string }>;
  executive: string[];
  caveats: string[];
  targets: TargetResult[];
  tests: Array<{ test: BenchTest; row: TestRow; sentence: string; agree?: AnswerCheck; comment?: BenchNote }>;
  copies: Array<{ label: string; datasetId: string; events?: number; copyMs?: number; bytes?: number; check?: CountCheck }>;
  method: string[];
  env: string[];
  /** 1.3.127: every dataset against every test, the ranking and the verdict. */
  scorecard: Scorecard;
}

export interface ScoreCell {
  target: string;
  /** Median search time, or why there is none. */
  text: string;
  /** Against the baseline ("3.1× faster"). */
  sub?: string;
  ms?: number;
  /** The fastest dataset for this test. */
  best?: boolean;
  na?: boolean;
  /** 1.3.128: no search yet, but one can be run. */
  missing?: boolean;
  failed?: boolean;
  /** 1.3.128: a short note under the time (Records as arrays repeating another dataset's search). */
  note?: string;
}

export interface Scorecard {
  columns: Array<{ key: string; label: string; datasetId: string; kind: string }>;
  rows: Array<{ test: BenchTestId; title: string; records?: boolean; cells: ScoreCell[] }>;
  /** Rows under the tests: typical speedup, fastest on, total time, failed. */
  summary: Array<{ label: string; cells: string[] }>;
  ranking: Array<{ rank: number; key: string; label: string; speedup?: number; wins: number; tests: number; totalMs?: number }>;
  verdict?: string;
}

/** What a dataset is in the benchmark, for the scorecard's column heads. */
export function targetKind(t: BenchTarget, spec?: Pick<BenchmarkSpec, 'sameSearch' | 'source'>): string {
  const base = t.role === 'source' ? 'Baseline' : t.role === 'other' ? (t.from ? `Run ${t.from.side}` : 'Dataset') : `Copy (${DEST_LABEL[t.role]})`;
  if (spec?.sameSearch) return t.stored === 'whole' ? `${base}, whole events (${spec.source.array?.field ?? 'arrays'} arrays)` : t.stored === 'split' ? `${base}, one event per record` : base;
  return t.arrays ? `${base}, Records as arrays` : t.stored === 'whole' ? `${base}, mv-expand` : t.stored === 'split' ? `${base}, one event per record` : base;
}

/** The comparison table: every dataset against every test, fastest marked, then the totals and the ranking. */
export function scorecard(b: Pick<Benchmark, 'spec' | 'copies' | 'execs'>, rows = testRows(b), res = targetResults(b, rows)): Scorecard {
  const targets = benchTargets(b);
  const columns = targets.map((t) => ({ key: t.key, label: t.label, datasetId: t.datasetId, kind: targetKind(t, b.spec) }));
  const outRows = rows.map((r) => {
    const def = testOf(r.test, b.spec);
    return {
      test: r.test,
      title: def.title,
      ...(b.spec.source.array && isRecordSearch(r.test, b.spec) ? { records: true } : {}),
      cells: targets.map((t): ScoreCell => {
        const c = r.cells.find((x) => x.target === t.key);
        if (!c || c.na) return c?.missing ? { target: t.key, text: 'not run yet', na: true, missing: true } : { target: t.key, text: 'left out', na: true };
        const note = c.sameAs ? `same search as ${label(targets, c.sameAs)}` : undefined;
        if (c.runMs === undefined) return c.failed ? { target: t.key, text: c.error && c.error.length < 40 ? c.error : 'failed', failed: true } : { target: t.key, text: '—' };
        return {
          target: t.key,
          text: fmtMs(c.runMs),
          ms: c.runMs,
          ...(note ? { note } : {}),
          ...(t.key !== 'source' && c.speedup !== undefined ? { sub: speedWords(c.speedup) } : t.key === 'source' ? { sub: 'baseline' } : {}),
          ...(r.fastest === t.key && r.cells.filter((x) => x.runMs !== undefined).length > 1 ? { best: true } : {}),
        };
      }),
    };
  });
  const by = new Map(res.map((x) => [x.target.key, x]));
  const summary = [
    { label: 'Typical search vs the baseline (geometric mean)', cells: targets.map((t) => (t.key === 'source' ? 'baseline' : speedWords(by.get(t.key)?.speedup))) },
    { label: 'Fastest on', cells: targets.map((t) => { const x = by.get(t.key); return x ? `${x.wins} of ${rows.length}` : '—'; }) },
    { label: 'Total of the medians', cells: targets.map((t) => { const x = by.get(t.key); return x?.totalMs === undefined ? '—' : `${fmtMs(x.totalMs)}${x.tests < rows.length ? ` (${x.tests} ${x.tests === 1 ? 'test' : 'tests'})` : ''}`; }) },
    { label: 'Failed or timed out', cells: targets.map((t) => String(by.get(t.key)?.failed ?? 0)) },
  ];
  const ranked = [...res].filter((x) => x.tests > 0).sort((a, z) => (z.speedup ?? 0) - (a.speedup ?? 0) || z.wins - a.wins);
  const ranking = ranked.map((x, i) => ({ rank: i + 1, key: x.target.key, label: x.target.label, ...(x.speedup !== undefined ? { speedup: x.speedup } : {}), wins: x.wins, tests: x.tests, ...(x.totalMs !== undefined ? { totalMs: x.totalMs } : {}) }));
  const top = ranking[0];
  const verdict = !top || ranking.length < 2 ? undefined
    : top.key === 'source'
      ? `The baseline, ${b.spec.source.datasetId}, was the fastest overall: no other dataset beat it on a typical search. It was fastest on ${top.wins} of ${rows.length} tests.`
      : `${top.label} was the fastest overall: ${speedWords(top.speedup)} than the baseline on a typical search, and fastest on ${top.wins} of ${rows.length} tests.`;
  return { columns, rows: outRows, summary, ranking, ...(verdict ? { verdict } : {}) };
}

const label = (targets: BenchTarget[], key: string) => targets.find((t) => t.key === key)?.label ?? key;

function testSentence(row: TestRow, targets: BenchTarget[]): string {
  const baseWord = targets.some((t) => t.role === 'other') ? 'the baseline' : 'the source';
  const ok = row.cells.filter((c) => c.runMs !== undefined);
  const failed = row.cells.filter((c) => c.runMs === undefined && c.failed > 0);
  const fail = failed.length ? ` ${failed.map((c) => `${label(targets, c.target)}: ${c.error ?? 'failed'}`).join('; ')}.` : '';
  if (!ok.length) return `No dataset finished this search.${fail}`;
  const fastest = ok.reduce((a, c) => (c.runMs! < a.runMs! ? c : a));
  const base = row.cells.find((c) => c.target === 'source');
  const vs = fastest.target !== 'source' && base?.runMs ? `, ${speedWords(fastest.speedup)} than ${baseWord} (${fmtMs(base.runMs)})` : '';
  return `${label(targets, fastest.target)} answered fastest in ${fmtMs(fastest.runMs)}${vs}.${fail}`;
}

/** Everything the three levels show, in one place, for the page and every export. */
export function reportModel(b: Benchmark, fmtTime: (sec: number) => string = (s) => new Date(s * 1000).toISOString().slice(0, 16).replace('T', ' ')): ReportModel {
  const targets = benchTargets(b);
  const rows = testRows(b);
  const res = targetResults(b, rows);
  const agree = answersAgree(b);
  const s = b.spec;
  const arr = s.source.array;
  const copies = res.filter((r) => r.target.key !== 'source' && r.speedup !== undefined);
  const best = [...copies].sort((a, z) => (z.speedup ?? 0) - (a.speedup ?? 0))[0];
  const searches = b.execs.filter((e) => e.status === 'done').length;
  const failed = b.execs.filter((e) => e.status === 'failed' || e.status === 'timeout').length;
  const hours = (s.latest - s.earliest) / 3600;
  const window = `${fmtTime(s.earliest)} to ${fmtTime(s.latest)}${s.timeZone === 'local' ? ' (local time)' : ' UTC'}, ${hours < 1 ? `${Math.round(hours * 60)} minutes` : `${+hours.toFixed(1)} ${+hours.toFixed(1) === 1 ? 'hour' : 'hours'}`}`;
  const src = b.checks.find((c) => c.key === 'source');
  // 1.3.139: the records in the source, counted or (about) from the sample; never "0 records" for events.
  const srcRecords = src?.events ? (src.records ? src.records : recordTotal({ events: src.events }, arr)) : undefined;
  const srcRecordsAbout = !src?.records || !!src.recordsAbout;
  const facts = datasetFacts(b);

  const heroes: ReportModel['heroes'] = [];
  const others = s.others ?? [];
  const baseWord = others.length ? 'the baseline' : 'the source';
  if (best) heroes.push({ label: b.copies.length && !others.length ? 'Fastest copy' : 'Fastest dataset', value: speedWords(best.speedup), detail: `${best.target.label}, against ${baseWord}, typical search` });
  const wins = [...res].sort((a, z) => z.wins - a.wins)[0];
  if (wins && wins.wins) heroes.push({ label: 'Fastest most often', value: wins.target.label, detail: `Fastest on ${wins.wins} of ${rows.length} searches` });
  heroes.push({ label: 'Searches timed', value: numText(searches), detail: `${s.tests.length} tests on ${targets.length} datasets${s.repeats > 1 ? `, ${s.repeats} rounds` : ''}${failed ? `; ${failed} failed` : ''}` });

  const executive: string[] = [];
  if (best?.speedup !== undefined) {
    executive.push(others.length
      ? `The same questions came back ${speedWords(best.speedup)} from ${best.target.label} than from the baseline, ${s.source.datasetId}${s.source.kind ? ` (${s.source.kind})` : ''}.`
      : `The same questions, asked of the same ${window.split(', ').pop()} of ${s.source.datasetId}, came back ${speedWords(best.speedup)} from ${best.target.label} than from the source${s.source.kind ? ` (${s.source.kind})` : ''}.`);
    executive.push('Faster answers mean shorter investigations and dashboards that load while people wait, and less compute spent per question.');
  } else {
    executive.push('The searches have not finished on enough datasets to compare yet.');
  }
  const split = res.find((r) => r.target.stored === 'split');
  const whole = res.find((r) => r.target.stored === 'whole' && r.target.key !== 'source');
  if (arr && split?.totalMs && whole?.totalMs) {
    executive.push(`Splitting each ${arr.field} array into one event per record made the record questions ${speedWords(whole.totalMs / split.totalMs)} overall: whole events must be unrolled on every search.`);
  }
  for (const r of copies) if (r.target.key !== best?.target.key) executive.push(`${r.target.label}: ${speedWords(r.speedup)} than ${baseWord}.`);

  const caveats: string[] = [
    ...(b.sample ? [SAMPLE_CAVEAT] : []),
    `One window, ${s.repeats === 1 ? 'one round' : `${s.repeats} rounds`}: results depend on the data, the window and what else Cribl was running. Run the searches again to add rounds.`,
  ];
  if (others.length) caveats.push(`${others.length} ${others.length === 1 ? 'dataset was' : 'datasets were'} searched as ${others.length === 1 ? 'it is' : 'they are'}: ${others.length === 1 ? 'it holds' : 'they hold'} other data than the baseline, so the times compare how fast each answers, not the same events.`);
  if (!sameWindow(b)) caveats.push('Not every dataset was searched over the same window (each run\'s own range): more data takes longer, so compare the bytes and events read too.');
  if (b.searchAnyway) caveats.push('Searched anyway: at least one dataset didn\'t hold what it should when the searches started (a copy short of the source, or nothing in the window), so its answers and times can differ.');
  const emptyOthers = others.filter((o) => b.checks.some((c) => c.key === o.key && c.events === 0));
  if (emptyOthers.length) caveats.push(`${emptyOthers.map((o) => otherLabel(o)).join(', ')} held no events in the window, so ${emptyOthers.length === 1 ? 'its times are' : 'their times are'} for searching nothing: don't read ${emptyOthers.length === 1 ? 'it' : 'them'} as faster.`);
  const disagree = agree.filter((a) => !a.agree);
  if (disagree.length) caveats.push(`Answers differed for ${disagree.map((a) => testOf(a.test, s).title).join(', ')}: see the Expert level.`);
  const busy = b.execs.filter((e) => (e.others ?? 0) > 0).length;
  if (busy) caveats.push(`${busy} of the searches ran while other searches were running in Cribl Search; times can be higher for those.`);

  const copyRows = b.copies.map((c) => ({ label: copyLabel(c, !!arr && new Set(b.copies.map((x) => x.shape)).size > 1), datasetId: c.datasetId, events: c.events, copyMs: c.copyMs, bytes: c.bytes, check: b.checks.find((x) => x.key === c.key) }));

  const method = [
    sameWindow(b)
      ? `Window: ${window}. Every dataset was searched over exactly this window (A narrow slice: its last tenth).`
      : `Window: ${window}, except where a dataset's own window is listed under Environment (its run's range). A narrow slice reads the last tenth of each.`,
    ...(others.length ? [`Searched as they are (no copy, no count check): ${others.map((o) => otherLabel(o)).join('; ')}. The fields and tests come from the baseline.`] : []),
    ...(b.copies.length ? [] : ['No copies were made.']),
    `Copies: one Chunker run per copy (Search export, chunked like any run${arr ? `; split copies unroll ${arr.field} so each record is one event and keeps its file's _time` : ''}).`,
    'Verify: searches start only once each copy holds what the source holds (whole copies: the same events; split copies: one event per record).',
    'One search at a time. Each round runs every test on every dataset, and the order of datasets rotates each round.',
    'Search time is Cribl\'s own: from the job starting to completing. Waiting for compute (provisioning, queue) is shown apart and not counted.',
    `Spin-up: a search that had to wait for compute (Cribl provisioning it, or more than 10 s before it started) was stopped once compute was up and started again, up to twice, so spin-up is never in a time.${b.execs.some((e) => e.restarts) ? ` ${b.execs.filter((e) => e.restarts).length} searches were started again.` : ''}`,
    arr ? recordMethod(s) : 'The source has no array of records: every dataset holds the same events.',
    ...windowsMethod(s),
    'Speedup = the source\'s median search time ÷ the dataset\'s, per test; the overall figure is the geometric mean over the tests both finished.',
    'A failed or timed-out search is recorded as failed, never as a time.',
  ];
  const env = [
    `Source: ${s.source.datasetId}${s.source.kind ? ` (${s.source.kind})` : ''}${src?.events !== undefined ? `, ${numText(src.events)} events${srcRecords ? ` holding ${srcRecordsAbout ? 'about ' : ''}${numText(srcRecords)} records` : ''} in the window` : ''}${b.env.sourceBytes ? `, ${fmtBytes(b.env.sourceBytes)} stored` : ''}.`,
    ...others.map((o) => {
      const c = b.checks.find((x) => x.key === o.key);
      const own = o.earliest !== undefined && o.latest !== undefined && (o.earliest !== s.earliest || o.latest !== s.latest);
      return `${otherLabel(o)}${o.kind ? ` (${o.kind})` : ''}${own ? `, own window ${fmtTime(o.earliest!)} to ${fmtTime(o.latest!)}` : ''}${c?.events !== undefined ? `, ${numText(c.events)} events in the window` : ''}.`;
    }),
    ...(s.dests.includes('lake') ? [`Cribl Lake: ${s.lake?.lakeId ?? 'default'}, ${(b.env.lake?.format ?? s.lake?.format ?? 'json').toUpperCase()}${b.env.lake?.searchVersion ?? s.lake?.searchVersion ? `, Search ${b.env.lake?.searchVersion ?? s.lake?.searchVersion}` : ''}.`] : []),
    ...(s.dests.includes('lakehouse') ? [`Lakehouse engine: ${b.env.engine?.id ?? s.lakehouse?.engineId}${b.env.engine?.size ? ` (${b.env.engine.size})` : ''}.`] : []),
    `Tests: ${s.tests.length}; rounds: ${s.repeats}; N = ${s.n}; timeout ${s.timeoutMinutes} minutes per search.`,
    ...(arr ? [`Records: ${arr.field}, about ${arr.perEvent} per event${arr.timeField ? `; each record's own time is in ${arr.timeField}` : ''}.`] : []),
  ];

  const datasetsText = datasetsSummary(facts, s, sameWindow(b));
  return {
    title: b.name,
    window,
    ...(b.note?.text.trim() ? { note: b.note } : {}),
    datasets: facts,
    datasetsText,
    sizes: sizeComparison(facts, arr),
    ...(headline(b) ? { headline: headline(b) } : {}),
    heroes,
    executive,
    caveats,
    targets: res,
    tests: rows.map((row) => {
      const t = testOf(row.test, s);
      const comment = b.testNotes?.[row.test];
      return { test: t, row, sentence: testSentence(row, targets), agree: agree.find((a) => a.test === row.test), ...(comment?.text.trim() ? { comment } : {}) };
    }),
    copies: copyRows,
    method,
    env,
    scorecard: scorecard(b, rows, res),
  };
}

// ---- Exports -------------------------------------------------------------------------------------

const csv = (v: unknown) => {
  const s = v === undefined || v === null ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const CSV_HEADER = ['test', 'title', 'dataset', 'dataset_id', 'stored', 'round', 'status', 'search_ms', 'wait_ms', 'total_ms', 'bytes_read', 'events_read', 'results', 'answer', 'other_searches', 'earliest', 'latest', 'job_id', 'error', 'query'];

/** One row per search execution. */
export function benchCsv(b: Benchmark): string {
  const targets = benchTargets(b);
  const lines = [CSV_HEADER.join(',')];
  for (const e of b.execs) {
    const t = targets.find((x) => x.key === e.target);
    let q = '';
    try { q = benchQuery(b, e.test, e.target); } catch { /* a copy left out */ }
    lines.push([e.test, testOf(e.test, b.spec).title, t?.label ?? e.target, t?.datasetId, t?.stored, e.round + 1, e.status, e.runMs, e.waitMs, e.totalMs, e.bytes, e.events, e.results, e.answer, e.others, new Date(e.earliest * 1000).toISOString(), new Date(e.latest * 1000).toISOString(), e.jobId, e.error, q].map(csv).join(','));
  }
  return `${lines.join('\n')}\n`;
}

const mdCell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

/** 1.3.139: the datasets compared, one row each (Markdown). */
function datasetsMd(m: ReportModel): string[] {
  return ['| Dataset | Kind | Holds | Events in the window | Stored | One event |', '|---|---|---|---|---|---|',
    ...m.datasets.map((f) => `| ${mdCell(f.label)} | ${mdCell(f.kind ?? '—')} | ${mdCell(f.shape)} | ${numText(f.events)} | ${f.storedBytes ? fmtBytes(f.storedBytes) : '—'} | ${f.bytesPerEvent ? aboutBytes(f) : '—'} |`)];
}

/** The whole report (three levels) as Markdown. */
export function benchMarkdown(b: Benchmark, m = reportModel(b)): string {
  const targets = m.targets.map((r) => r.target);
  const out: string[] = [`# ${m.title}`, '', `Benchmark ${b.id}. ${m.window}.`, ''];
  const sc = m.scorecard;
  // 1.3.139: the executive summary first, with the datasets compared.
  out.push('## Executive summary', '');
  if (m.note) out.push(...m.note.text.trim().split(/\n+/), '', `*Written${m.note.by ? ` by ${m.note.by}` : ''}, ${new Date(m.note.at).toISOString().slice(0, 10)}.*`, '');
  if (m.headline) out.push(`**${m.headline}**`, '');
  for (const h of m.heroes) out.push(`- **${h.label}:** ${h.value} (${h.detail})`);
  out.push('', ...m.executive.map((x) => `${x}`), '');
  out.push('### Datasets compared', '', m.datasetsText, '', ...datasetsMd(m), '');
  if (m.sizes.length) out.push('### One event with an array against unrolled events', '', ...m.sizes.map((x) => `- ${x}`), '');
  out.push(...m.caveats.map((x) => `> ${x}`), '');
  out.push('## Verdict', '');
  if (sc.verdict) out.push(`**${sc.verdict}**`, '');
  if (sc.ranking.length) out.push(...sc.ranking.map((r) => `${r.rank}. ${r.label}: ${r.key === 'source' ? 'baseline' : speedWords(r.speedup)}, fastest on ${r.wins} of ${sc.rows.length}`), '');
  out.push('## Comparison', '', `| Test | ${sc.columns.map((c) => mdCell(`${c.label} (${c.kind})`)).join(' | ')} |`, `|---|${sc.columns.map(() => '---').join('|')}|`);
  for (const r of sc.rows) out.push(`| ${mdCell(r.title)}${r.records ? ' (records)' : ''} | ${r.cells.map((c) => `${c.best ? '**' : ''}${mdCell(c.text)}${c.best ? '** (fastest)' : ''}${c.sub && c.sub !== 'baseline' ? `, ${c.sub}` : ''}`).join(' | ')} |`);
  for (const x of sc.summary) out.push(`| *${mdCell(x.label)}* | ${x.cells.map(mdCell).join(' | ')} |`);
  out.push('');
  const glance = chartData(m);
  if (glance.series.length > 1 && glance.tests.length) out.push('## Performance at a glance', '', ...glanceMarkdown(glance));
  out.push('## Test by test', '');
  for (const t of m.tests) {
    out.push(`### ${t.test.title}${t.test.records ? ' (record question)' : ''}`, '', t.test.what, '', `*Why:* ${t.test.why}`, '');
    out.push(`| Dataset | Search time | Speedup vs source | Wait for compute |`, '|---|---|---|---|');
    for (const c of t.row.cells) out.push(`| ${mdCell(label(targets, c.target))} | ${c.runMs !== undefined ? fmtMs(c.runMs) : mdCell(c.error ?? '—')} | ${c.target === 'source' ? 'baseline' : fmtTimes(c.speedup)} | ${fmtMs(c.waitMs)} |`);
    out.push('', t.sentence, '');
    if (t.comment) out.push(`> **Comment:** ${t.comment.text.trim().split(/\n+/).join(' ')}`, `> *${noteByline(t.comment)}*`, '');
  }
  if (m.copies.length) out.push('## Copies', '', '| Copy | Dataset | Events | Copy time | Stored | Check |', '|---|---|---|---|---|---|');
  for (const c of m.copies) out.push(`| ${mdCell(c.label)} | ${c.datasetId} | ${numText(c.events)} | ${fmtMs(c.copyMs)} | ${c.bytes ? fmtBytes(c.bytes) : '—'} | ${c.check?.ok === undefined ? '—' : c.check.ok ? 'matches the source' : 'differs'} |`);
  out.push('', '## Expert detail', '', '### Method', '', ...m.method.map((x) => `- ${x}`), '', '### Environment', '', ...m.env.map((x) => `- ${x}`), '', '### Every search', '');
  out.push('| Test | Dataset | Round | Status | Search | Wait | Bytes read | Events read | Results | Answer |', '|---|---|---|---|---|---|---|---|---|---|');
  for (const e of b.execs) out.push(`| ${testOf(e.test, b.spec).title} | ${mdCell(label(targets, e.target))} | ${e.round + 1} | ${e.status}${e.error ? `: ${mdCell(e.error.slice(0, 120))}` : ''} | ${fmtMs(e.runMs)} | ${fmtMs(e.waitMs)} | ${e.bytes !== undefined ? fmtBytes(e.bytes) : '—'} | ${numText(e.events)} | ${numText(e.results)} | ${mdCell(e.answer ?? '—')} |`);
  out.push('', '### Queries', '');
  for (const t of m.tests) for (const x of targets) {
    try { out.push(`- ${t.test.title}, ${x.label}: \`${benchQuery(b, t.test.id, x.key).replace(/`/g, "'")}\``); } catch { /* left out */ }
  }
  const checks = answersAgree(b);
  if (checks.length) {
    out.push('', '### Answer checks', '');
    for (const a of checks) out.push(`- ${testOf(a.test, b.spec).title}: ${a.agree ? 'the same on every dataset compared' : 'answers differ'} (${a.answers.map((x) => `${label(targets, x.target)} ${x.answer ?? '—'}`).join('; ')})${a.note ? `. ${a.note}` : ''}`);
  }
  return `${out.join('\n')}\n`;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Fixed colours per dataset role for the HTML report (light page, validated with the dataviz checker). */
/**
 * One fixed colour per dataset key (the source grey, each copy its own hue), the same on the page and in
 * the exports. Categorical slots 1-4 of the dataviz reference palette, in this order: checked with its
 * validator in light and dark (lightness, chroma, colour-blind and normal-vision separation). Three are
 * under 3:1 on white, so every bar carries its value as text too.
 */
export const BENCH_COLORS: Record<'light' | 'dark', Record<string, string>> = {
  light: { source: '#8a8a8a', lk_whole: '#257de0', lk_split: '#f47230', lh_whole: '#00b894', lh_split: '#f2a600' },
  dark: { source: '#8a8a8a', lk_whole: '#338ced', lk_split: '#e76624', lh_whole: '#00a888', lh_split: '#d28e05' },
};
/** The palette's slots in order (the copies keep theirs); the datasets searched as they are take the free ones. */
const BENCH_SLOTS: Record<'light' | 'dark', string[]> = {
  light: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'],
  dark: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'],
};
export const benchColor = (key: string, dark = false) => BENCH_COLORS[dark ? 'dark' : 'light'][key] ?? '#8a8a8a';
/** Each dataset's fixed colour in this benchmark: copies by their key, others in the free slots in order. */
export function benchColors(b: Pick<Benchmark, 'spec' | 'copies'>, dark = false): Record<string, string> {
  const mode = dark ? 'dark' : 'light';
  const fixed = BENCH_COLORS[mode];
  const used = new Set(b.copies.map((c) => fixed[c.key]));
  const free = BENCH_SLOTS[mode].filter((c) => !used.has(c));
  const out: Record<string, string> = { source: fixed.source! };
  for (const c of b.copies) out[c.key] = fixed[c.key] ?? '#8a8a8a';
  // The others and every Records-as-arrays variant take the free slots, in the order they are listed.
  let i = 0;
  for (const t of benchTargets(b)) if (!out[t.key]) out[t.key] = free[i++] ?? '#8a8a8a';
  return out;
}

function htmlBars(cells: Array<{ name: string; ms?: number; color: string; note?: string }>): string {
  const max = Math.max(1, ...cells.map((c) => c.ms ?? 0));
  return `<table class="bars">${cells.map((c) => `<tr><th>${esc(c.name)}</th><td><div class="track">${c.ms !== undefined ? `<div class="bar" style="width:${Math.max(1, (c.ms / max) * 100).toFixed(1)}%;background:${c.color}"></div>` : ''}</div></td><td class="v">${c.ms !== undefined ? esc(fmtMs(c.ms)) : esc(c.note ?? '—')}</td></tr>`).join('')}</table>`;
}

/** Bars for any value (events, bytes), each with its value as text. */
function htmlValueBars(cells: Array<{ name: string; value?: number; text: string; color: string }>): string {
  const max = Math.max(1, ...cells.map((c) => c.value ?? 0));
  return `<table class="bars">${cells.map((c) => `<tr><th>${esc(c.name)}</th><td><div class="track">${c.value ? `<div class="bar" style="width:${Math.max(1, (c.value / max) * 100).toFixed(1)}%;background:${c.color}"></div>` : ''}</div></td><td class="v">${esc(c.text)}</td></tr>`).join('')}</table>`;
}

/** A self-contained HTML report (all three levels), to open and print to PDF. */
export function benchHtml(b: Benchmark, m = reportModel(b)): string {
  const targets = m.targets.map((r) => r.target);
  const colors = benchColors(b);
  const color = (key: string) => colors[key] ?? benchColor(key);
  const p = (s: string) => `<p>${esc(s)}</p>`;
  const body: string[] = [];
  const sc = m.scorecard;
  body.push(`<header class="cover"><div class="kicker">Search performance review</div><h1>${esc(m.title)}</h1><p class="sub">${esc(m.window)} · ${sc.columns.length} datasets · ${sc.rows.length} tests${b.spec.repeats > 1 ? ` · ${b.spec.repeats} rounds` : ''}</p></header>`);
  if (b.sample) body.push(`<div class="sample"><b>Sample report.</b> ${esc(SAMPLE_CAVEAT.replace(/^Sample report: the/, 'The'))}</div>`);
  body.push('<h2>Executive summary</h2>');
  if (m.note) body.push(`<div class="mynote">${m.note.text.trim().split(/\n+/).map(p).join('')}<div class="cap">Written${m.note.by ? ` by ${esc(m.note.by)}` : ''}, ${esc(new Date(m.note.at).toISOString().slice(0, 10))}.</div></div>`);
  if (m.headline) body.push(`<p class="headline">${esc(m.headline)}</p>`);
  body.push(`<div class="heroes">${m.heroes.map((h) => `<div class="hero"><div class="hl">${esc(h.label)}</div><div class="hv">${esc(h.value)}</div><div class="hd">${esc(h.detail)}</div></div>`).join('')}</div>`);
  body.push(...m.executive.map(p));
  body.push('<h3>Datasets compared</h3>', p(m.datasetsText));
  body.push(`<table class="grid"><tr><th>Dataset</th><th>Kind</th><th>Holds</th><th>Events in the window</th><th>Stored</th><th>One event</th></tr>${m.datasets.map((f) => `<tr><td><span class="sw" style="background:${color(f.key)}"></span>${esc(f.label)}</td><td>${esc(f.kind ?? '—')}</td><td>${esc(f.shape)}</td><td>${numText(f.events)}</td><td>${f.storedBytes ? esc(fmtBytes(f.storedBytes)) : '—'}</td><td>${f.bytesPerEvent ? esc(aboutBytes(f)) : '—'}</td></tr>`).join('')}</table>`);
  if (m.datasets.some((f) => f.events !== undefined)) {
    body.push('<p class="cap">Events in the window, per dataset.</p>', htmlValueBars(m.datasets.map((f) => ({ name: f.label, value: f.events, text: f.events !== undefined ? numText(f.events) : '—', color: color(f.key) }))));
  }
  if (m.datasets.filter((f) => f.bytesPerEvent).length > 1) {
    body.push('<p class="cap">Average size of one event, per dataset (about: from what the searches read).</p>', htmlValueBars(m.datasets.map((f) => ({ name: f.label, value: f.bytesPerEvent, text: f.bytesPerEvent ? aboutBytes(f) : '—', color: color(f.key) }))));
  }
  if (m.sizes.length) body.push('<h3>One event with an array against unrolled events</h3><ul>', ...m.sizes.map((x) => `<li>${esc(x)}</li>`), '</ul>');
  if (m.targets.some((r) => r.totalMs !== undefined)) {
    body.push('<p class="cap">Sum of the median search time of every test, per dataset. Shorter is faster.</p>', htmlBars(m.targets.map((r) => ({ name: r.target.label, ms: r.totalMs, color: color(r.target.key) }))));
  }
  body.push(...m.caveats.map((c) => `<p class="note">${esc(c)}</p>`));
  if (sc.verdict) body.push(`<div class="verdict"><div class="vl">Verdict</div><p>${esc(sc.verdict)}</p>${sc.ranking.length ? `<ol class="rank">${sc.ranking.map((r) => `<li><span class="sw" style="background:${colors[r.key] ?? '#8a8a8a'}"></span><b>${esc(r.label)}</b> <span class="muted">${r.key === 'source' ? 'baseline' : esc(speedWords(r.speedup))} · fastest on ${r.wins} of ${sc.rows.length}</span></li>`).join('')}</ol>` : ''}</div>`);
  body.push('<h2>Comparison</h2><p class="cap">Median search time per test (Cribl\'s own job time, spin-up never counted). Fastest per test in bold and marked. Below each time: against the baseline.</p>');
  body.push(`<div class="scroll"><table class="score"><thead><tr><th>Test</th>${sc.columns.map((c) => `<th><span class="sw" style="background:${colors[c.key] ?? '#8a8a8a'}"></span>${esc(c.label)}<div class="kind">${esc(c.kind)}</div></th>`).join('')}</tr></thead><tbody>`);
  for (const r of sc.rows) body.push(`<tr><th>${esc(r.title)}${r.records ? ' <span class="tag">records</span>' : ''}</th>${r.cells.map((c) => `<td class="${c.best ? 'best' : c.na ? 'na' : c.failed ? 'fail' : ''}">${c.best ? '<b>' : ''}${esc(c.text)}${c.best ? '</b> <span class="mark">fastest</span>' : ''}${c.sub ? `<div class="s">${esc(c.sub)}</div>` : ''}</td>`).join('')}</tr>`);
  body.push(`</tbody><tfoot>${sc.summary.map((x) => `<tr><th>${esc(x.label)}</th>${x.cells.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tfoot></table></div>`);
  const cd = chartData(m);
  if (cd.series.length > 1 && cd.tests.length) {
    body.push('<h2>Performance at a glance</h2><p class="cap">Each dataset keeps its colour throughout the report.</p>');
    body.push('<h3>Search time</h3><p class="cap">Median search time for each test, one bar per dataset. Shorter is faster.</p>', timeChartSvg(cd, color));
    const speed = speedupChartSvg(cd, color);
    if (speed) body.push('<h3>Times faster</h3><p class="cap">How many times faster than the baseline each test ran. Past the dashed line is faster; short of it, slower.</p>', speed);
    const total = totalChartSvg(cd, color);
    if (total) body.push(`<h3>All tests in a row</h3><p class="cap">Every test run one after another (the sum of the medians, over the ${cd.totalTests} tests every dataset finished). Shorter is faster.</p>`, total, `<p class="small">${cd.totals.map((t) => `${esc(t.label)}: ${esc(fmtMs(t.ms))}`).join(' · ')}</p>`);
  }
  body.push('<h2>Test by test</h2>');
  for (const t of m.tests) {
    body.push(`<section class="test"><h3>${esc(t.test.title)}${t.test.records ? ' <span class="tag">record question</span>' : ''}</h3>${p(t.test.what)}<p class="why">${esc(t.test.why)}</p>`);
    body.push(htmlBars(t.row.cells.map((c) => ({ name: label(targets, c.target), ms: c.runMs, color: color(c.target), note: c.error }))));
    body.push(`${p(t.sentence)}${t.comment ? `<div class="mynote"><div class="vl">Comment</div>${t.comment.text.trim().split(/\n+/).map(p).join('')}<div class="cap">${esc(noteByline(t.comment))}</div></div>` : ''}</section>`);
  }
  if (m.copies.length) {
    body.push('<h2>Copies</h2><table class="grid"><tr><th>Copy</th><th>Dataset</th><th>Events</th><th>Copy time</th><th>Stored</th><th>Check</th></tr>');
    for (const c of m.copies) body.push(`<tr><td>${esc(c.label)}</td><td><code>${esc(c.datasetId)}</code></td><td>${numText(c.events)}</td><td>${esc(fmtMs(c.copyMs))}</td><td>${c.bytes ? esc(fmtBytes(c.bytes)) : '—'}</td><td>${c.check?.ok === undefined ? '—' : c.check.ok ? 'matches the source' : 'differs'}</td></tr>`);
    body.push('</table>');
  }
  body.push('<h2>Expert detail</h2><h3>Method</h3><ul>', ...m.method.map((x) => `<li>${esc(x)}</li>`), '</ul><h3>Environment</h3><ul>', ...m.env.map((x) => `<li>${esc(x)}</li>`), '</ul>');
  body.push('<h3>Every search</h3><table class="grid small"><tr><th>Test</th><th>Dataset</th><th>Round</th><th>Status</th><th>Search</th><th>Wait</th><th>Bytes read</th><th>Events read</th><th>Results</th><th>Answer</th></tr>');
  for (const e of b.execs) body.push(`<tr><td>${esc(testOf(e.test, b.spec).title)}</td><td>${esc(label(targets, e.target))}</td><td>${e.round + 1}</td><td>${esc(e.status)}${e.error ? `: ${esc(e.error.slice(0, 120))}` : ''}</td><td>${esc(fmtMs(e.runMs))}</td><td>${esc(fmtMs(e.waitMs))}</td><td>${e.bytes !== undefined ? esc(fmtBytes(e.bytes)) : '—'}</td><td>${numText(e.events)}</td><td>${numText(e.results)}</td><td>${esc(e.answer ?? '—')}</td></tr>`);
  body.push('</table><h3>Queries</h3><ul class="q">');
  for (const t of m.tests) for (const x of targets) {
    try { body.push(`<li><b>${esc(t.test.title)}, ${esc(x.label)}:</b> <code>${esc(benchQuery(b, t.test.id, x.key))}</code></li>`); } catch { /* left out */ }
  }
  body.push('</ul>');
  const css = 'body{font:14px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;color:#1f2328;max-width:960px;margin:24px auto;padding:0 24px}h1{font-size:24px;margin:0}h2{font-size:19px;margin-top:32px;border-bottom:1px solid #d0d7de;padding-bottom:4px}h3{font-size:15px;margin:16px 0 4px}.sub,.cap{color:#59636e}.headline{font-size:16px;font-weight:600}.heroes{display:flex;gap:12px;margin:12px 0}.hero{flex:1;border:1px solid #d0d7de;border-radius:8px;padding:10px}.hl{color:#59636e;font-size:12px}.hv{font-size:20px;font-weight:600}.hd{font-size:12px;color:#59636e}.note{color:#59636e;font-size:13px;border-left:3px solid #d0d7de;padding-left:8px}.why{color:#59636e}.tag{font-size:11px;font-weight:400;border:1px solid #d0d7de;border-radius:10px;padding:0 6px}.bars{width:100%;border-collapse:collapse}.bars th{text-align:left;font-weight:400;width:32%;padding:2px 8px 2px 0}.bars .v{width:90px;text-align:right;font-variant-numeric:tabular-nums}.track{background:#f6f8fa;height:14px;border-radius:0 4px 4px 0}.bar{height:14px;border-radius:0 4px 4px 0}.grid{border-collapse:collapse;width:100%}.grid th,.grid td{border:1px solid #d0d7de;padding:4px 6px;text-align:left;vertical-align:top}.small{font-size:12px}code{font-size:12px;word-break:break-all}.q li{margin-bottom:4px}section.test{break-inside:avoid}.cover{border-bottom:3px solid #1f2328;padding-bottom:12px;margin-bottom:16px}.kicker{text-transform:uppercase;letter-spacing:.08em;font-size:11px;color:#59636e;font-weight:600}.verdict{border:1px solid #d0d7de;border-left:4px solid #1f2328;border-radius:6px;padding:12px 16px;margin:16px 0;background:#f6f8fa}.verdict p{font-size:16px;font-weight:600;margin:4px 0 8px}.vl{text-transform:uppercase;letter-spacing:.08em;font-size:11px;color:#59636e;font-weight:600}.rank{margin:0;padding-left:20px}.mynote{border-left:4px solid #1f2328;padding:4px 12px;margin:8px 0 12px}.mynote p{margin:4px 0}.sample{border:1px solid #d4a72c;background:#fff8c5;border-radius:6px;padding:10px 14px;margin:12px 0}svg.chart{display:block;margin:8px 0 16px;break-inside:avoid}.rank li{margin:2px 0}.muted{color:#59636e}.sw{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:6px;vertical-align:baseline}.scroll{overflow-x:auto}.score{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}.score th,.score td{border-bottom:1px solid #d0d7de;padding:6px 8px;text-align:right;vertical-align:top}.score thead th{text-align:right;font-size:12px;vertical-align:bottom;border-bottom:2px solid #1f2328}.score th:first-child{text-align:left;font-weight:400}.score thead th:first-child{font-weight:600}.kind{font-weight:400;color:#59636e;font-size:11px}.score .s{font-size:11px;color:#59636e}.score td.best{background:#eef1f4}.mark{font-size:10px;text-transform:uppercase;letter-spacing:.06em;border:1px solid #1f2328;border-radius:8px;padding:0 4px;margin-left:4px}.score td.na,.score td.fail{color:#59636e;font-style:italic}.score tfoot th,.score tfoot td{font-size:12px;border-top:2px solid #1f2328;border-bottom:none}@media print{body{margin:0}h2{break-after:avoid}}';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(m.title)}</title><style>${css}</style></head><body>${body.join('\n')}<p class="cap">Made with Chunker.</p></body></html>`;
}
