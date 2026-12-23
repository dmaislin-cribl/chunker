// The benchmark engine (1.3.117): one pass over a benchmark, driven by the backend tick (and preview's
// made-up tick). Every pass tolerates running twice: copy runs have deterministic ids, a job in flight is
// kept in the document, and a finished search is never run again.
//
// copy    one Chunker export run per copy (shared/app/commands.ts saveNewRun, so it runs like any run)
// wait    until every copy run ends; a failed copy holds the benchmark (fix or re-run it, or Search anyway)
// verify  one count per dataset; the copies must hold what the source holds (settles up to VERIFY_SETTLE_MS)
// search  one search at a time, in the schedule's order, timed with Cribl's own job timestamps. 1.3.127:
//         a search that had to wait for compute to spin up is stopped once it has, and started again,
//         so spin-up time is never in the results (SPINUP_MS, MAX_RESTARTS)
// done
// 1.3.127: with no copies (every dataset already where it should be) copy and wait pass straight through.
import { configFromSpec, type RunSpec } from '../agent/spec.js';
import { PROVISIONING_GRACE_MS, isTerminalJobStatus, type CriblApi } from '../api.js';
import { BENCH_ACTIVE, benchActive, type BenchCommand, type BenchStore } from '../bench/benchStore.js';
import {
  autoWindows, countsRecords, recordJob, recordTotal, type BenchJob, answerOf, benchCopies, benchQuery, otherKey, benchTargets, builtTargets, checkQuery, isLibTest, libTestId, testOf, BENCH_TESTS, copyChunk, copyLabel, copyQuery, gradeChecks, isCanceled, benchJobs, canceledJobIds, missingExecs, readCheck, schedule, targetWindow,
  COUNT_UNFINISHED, MAX_APPLIED_COMMANDS, MAX_BENCH_NOTE, MAX_TEST_NOTE, MAX_TIMEOUT_MINUTES, type BenchCopy, type BenchDest, type BenchExec, type BenchOther, type BenchmarkSpec, type BenchTestId, type Benchmark, type CountCheck, type LibSearch,
} from '../bench/benchmark.js';
import { saveNewRun } from '../app/commands.js';
import { objectsQuery, parseObjects } from '../sources/objects.js';
import type { OtherSearches } from '../plan/sharing.js';
import { summarize, type RunStore } from '../store.js';
import { errMsg } from '../text.js';
import { quiet } from '../app/bestEffort.js';

/** Counts that differ right after a copy may still be settling (Lake files closing): check again for this long. */
export const VERIFY_SETTLE_MS = 10 * 60_000;
export const VERIFY_RETRY_MS = 60_000;
/** A count search that runs longer than this fails the check. */
export const CHECK_TIMEOUT_MS = 15 * 60_000;
const LOG_MAX = 200;
/** A search that waited longer than this to start had compute spinning up: it is stopped and run again. */
export const SPINUP_MS = 10_000;
/** At most this many restarts per search; after that its time stands (and its wait is shown apart). */
export const MAX_RESTARTS = 2;
const OBJECTS_KEY = '__objects';

export interface BenchDeps {
  api: CriblApi;
  store: RunStore;
  bench: BenchStore;
  now: () => number;
  /** False when the tick's call budget can't take `n` more calls. */
  canSpend?: (n: number) => boolean;
  /** Searches outside the app, for the report's "load at the time". */
  otherSearches?: () => Promise<OtherSearches | undefined>;
}

function log(b: Benchmark, at: number, level: 'info' | 'warn' | 'error', message: string): void {
  b.log.push({ at, level, message });
  if (b.log.length > LOG_MAX) b.log.splice(0, b.log.length - LOG_MAX);
}

const spend = (d: BenchDeps, n: number) => d.canSpend?.(n) ?? true;

/** The copy run's settings: an export into a new dataset, chunked, one tag per attempt (exact counts). */
export async function copyConfig(b: Benchmark, c: BenchCopy, store: RunStore) {
  const s = b.spec;
  const settings = await store.settings();
  const spec: RunSpec = {
    name: `Benchmark ${b.name}: ${copyLabel(c, !!s.source.array)}`,
    query: copyQuery(s.source, c.shape),
    earliest: s.earliest,
    latest: s.latest,
    delivery: c.dest === 'lake' ? 'export-lake' : 'export-search',
    dataset: c.datasetId,
    createDataset: true,
    retentionDays: s.retentionDays,
    datasetSuffix: false,
    chunk: copyChunk(s.latest - s.earliest),
    concurrency: s.copyConcurrency ?? 2,
    tee: false,
    waitForEach: false,
    ...(s.timeZone ? { timeZone: s.timeZone } : {}),
    ...(c.dest === 'lake' ? { lakeFormat: s.lake?.format ?? 'json', lakeVersion: s.lake?.searchVersion ?? 'v2' } : { engine: s.lakehouse?.engineId }),
  };
  const r = configFromSpec(spec, settings, { runId: c.runId, nowSec: Math.floor(Date.now() / 1000) });
  if (!r.config) throw new Error(r.errors.join(' '));
  const config = { ...r.config, benchId: b.id };
  if (config.export && c.dest === 'lake' && s.lake?.lakeId) config.export = { ...config.export, lakeId: s.lake.lakeId };
  return config;
}

function applyCommand(b: Benchmark, cmd: BenchCommand, now: number): void {
  if (cmd.kind === 'stop') {
    if (!benchActive(b)) return;
    b.stoppedFrom = b.phase;
    b.phase = 'stopped';
    b.finishedAt = now;
    log(b, now, 'warn', `Stopped${cmd.by ? ` by ${cmd.by}` : ''}. Copies and the searches already timed are kept.`);
  } else if (cmd.kind === 'searchAnyway') {
    if (!b.hold) return;
    b.searchAnyway = true;
    log(b, now, 'warn', `Search anyway${cmd.by ? ` (${cmd.by})` : ''}: ${b.hold}`);
    b.hold = undefined;
  } else if (cmd.kind === 'rerun') {
    rerun(b, now, cmd.repeats, cmd.by);
  } else if (cmd.kind === 'runMissing') {
    runMissing(b, now, cmd.by, cmd.test && cmd.target ? { test: cmd.test, target: cmd.target } : undefined);
  } else if (cmd.kind === 'retryFailed') {
    retryFailed(b, now, cmd.by);
  } else if (cmd.kind === 'timeout') {
    setTimeoutMinutes(b, now, cmd.minutes, cmd.by);
  } else if (cmd.kind === 'rename') {
    renameBench(b, now, cmd, cmd.by);
  } else if (cmd.kind === 'resume') {
    resumeBench(b, now, cmd.by);
  } else if (cmd.kind === 'addTests') {
    addTests(b, now, cmd.tests, cmd.searches ?? [], cmd.by);
  } else if (cmd.kind === 'note') {
    setNote(b, now, cmd.text, cmd.by, { ...(cmd.from ? { from: cmd.from } : {}), ...(cmd.basis ? { basis: cmd.basis } : {}) });
  } else if (cmd.kind === 'testNote') {
    setTestNote(b, now, cmd.test, cmd.text, cmd.by);
  } else if (cmd.kind === 'removeCanceledJobs') {
    removeCanceledJobs(b, now, cmd.by);
  } else if (cmd.kind === 'removeCanceled') {
    removeCanceled(b, now, cmd.by);
  }
}

/** 1.3.139: the executive summary someone writes for the report; empty text removes it. Same text twice changes nothing. */
export function setNote(b: Benchmark, now: number, text: string, by?: string, how: { from?: 'ai' | 'numbers'; basis?: string } = {}): boolean {
  const t = text.trim().slice(0, MAX_BENCH_NOTE);
  if ((b.note?.text ?? '') === t && (b.note?.basis ?? '') === (how.basis ?? b.note?.basis ?? '')) return false;
  if (!t) delete b.note;
  else b.note = { text: t, at: now, ...(by ? { by } : {}), ...(how.from ? { from: how.from } : {}), ...(how.basis ? { basis: how.basis } : {}) };
  log(b, now, 'info', `${t ? `Executive summary ${how.from === 'ai' ? 'drafted by Ask Chunker and saved' : how.from === 'numbers' ? 'drafted from the numbers and saved' : 'written'}` : 'Executive summary removed'}${by ? ` by ${by}` : ''}.`);
  b.updatedAt = now;
  return true;
}

/** 1.3.143: a comment on one test's results; empty text removes it. Same text twice changes nothing. */
export function setTestNote(b: Benchmark, now: number, test: BenchTestId, text: string, by?: string): boolean {
  const t = text.trim().slice(0, MAX_TEST_NOTE);
  if ((b.testNotes?.[test]?.text ?? '') === t) return false;
  const notes = { ...b.testNotes };
  if (!t) delete notes[test];
  else notes[test] = { text: t, at: now, ...(by ? { by } : {}) };
  if (Object.keys(notes).length) b.testNotes = notes;
  else delete b.testNotes;
  log(b, now, 'info', `${t ? 'Comment written' : 'Comment removed'} on ${testOf(test, b.spec).title}${by ? ` by ${by}` : ''}.`);
  b.updatedAt = now;
  return true;
}

/** The count check's limit: at least CHECK_TIMEOUT_MS, longer when the benchmark's timeout is. */
export const checkTimeoutMs = (b: Benchmark) => Math.max(CHECK_TIMEOUT_MS, b.spec.timeoutMinutes * 60_000);

/**
 * 1.3.128: change the timeout per search (and per count). Held on a count that didn't finish, it counts
 * again with the new limit. Tolerates running twice: the same minutes change nothing.
 */
export function setTimeoutMinutes(b: Benchmark, now: number, minutes: number, by?: string): boolean {
  const m = Math.round(minutes);
  if (!(m >= 1 && m <= MAX_TIMEOUT_MINUTES) || b.phase === 'done' || b.phase === 'stopped') return false;
  const was = b.spec.timeoutMinutes;
  const recount = b.phase === 'verify' && !!b.hold && b.checks.some((c) => c.error === COUNT_UNFINISHED);
  if (m === was && !recount) return false;
  b.spec.timeoutMinutes = m;
  if (recount) {
    b.hold = undefined;
    b.checks = [];
    b.verifyStartedAt = now;
    b.nextAt = undefined;
  }
  log(b, now, 'info', `Timeout per search and count: ${was} → ${m} minutes${by ? ` (${by})` : ''}.${recount ? ' Counting again.' : ''}`);
  return true;
}

/** 1.3.138: what Edit searches changes on a stopped or finished benchmark. */
export interface TestEdits {
  /** Searches to drop, with their times. */
  remove?: BenchTestId[];
  /** A search to put in another's place (an edited library copy): its old times are dropped. */
  replace?: Array<{ test: BenchTestId; search: LibSearch }>;
  /** How much of the window a search reads (seconds back from the end; 0 = the whole window). Its times are dropped. */
  windows?: Record<string, number>;
  timeoutMinutes?: number;
  /**
   * 1.3.139: the same search on every dataset from now on (BenchmarkSpec.sameSearch): the times of every
   * search whose query changes (record questions on whole events, Records-as-arrays variants) are dropped.
   */
  sameSearch?: true;
}

/**
 * 1.3.138: Edit searches. Only on an idle benchmark (stop it first). Drops the times of every search it
 * changes, so Run what wasn't run (or Resume) times them again on the same datasets and copies. Returns
 * the searches whose times were dropped. Tolerates running twice: a second pass changes nothing.
 */
export function editTests(b: Benchmark, now: number, e: TestEdits, by?: string): { dropped: number; changed: string[] } {
  if (benchActive(b)) throw new Error('Stop the benchmark before editing its searches.');
  const s = b.spec;
  const changed = new Set<BenchTestId>();
  const drop = (t: BenchTestId) => { changed.add(t); b.execs = b.execs.filter((x) => x.test !== t); };
  const before = b.execs.length;
  if (e.sameSearch && !s.sameSearch) {
    const q = (test: BenchTestId, key: string) => { try { return benchQuery(b, test, key); } catch { return undefined; } };
    const was = new Map(b.execs.map((x) => [`${x.test}\u0000${x.target}`, q(x.test, x.target)]));
    s.sameSearch = true;
    const keys = new Set(benchTargets(b).map((t) => t.key));
    const kept = b.execs.filter((x) => keys.has(x.target) && q(x.test, x.target) === was.get(`${x.test}\u0000${x.target}`));
    for (const x of b.execs) if (!kept.includes(x)) changed.add(x.test);
    b.execs = kept;
    log(b, now, 'info', `Same search on every dataset from now on${by ? ` (${by})` : ''}.`);
    b.updatedAt = now;
  }
  for (const t of e.remove ?? []) {
    if (!s.tests.includes(t)) continue;
    if (s.tests.length <= 1) throw new Error('A benchmark needs at least one search: add another before removing this one.');
    s.tests = s.tests.filter((x) => x !== t);
    if (s.windows) delete s.windows[t];
    drop(t);
  }
  for (const { test, search } of e.replace ?? []) {
    const id = libTestId(search.id);
    const i = s.tests.indexOf(test);
    if (i < 0 || id === test && JSON.stringify(s.searches?.find((x) => x.id === search.id)) === JSON.stringify(search)) continue;
    s.tests = s.tests.map((x, k) => (k === i ? id : x)).filter((x, k, a) => a.indexOf(x) === k);
    s.searches = [...(s.searches ?? []).filter((x) => x.id !== search.id), structuredClone(search)];
    if (s.windows && s.windows[test] !== undefined && id !== test) { s.windows[id] = s.windows[test]!; delete s.windows[test]; }
    drop(test);
    drop(id);
  }
  // Library copies no search uses any more go.
  if (s.searches) s.searches = s.searches.filter((l) => s.tests.includes(libTestId(l.id)));
  for (const [t, w] of Object.entries(e.windows ?? {})) {
    if (!s.tests.includes(t as BenchTestId) || !(w >= 0)) continue;
    if ((s.windows?.[t] ?? 0) === w) continue;
    s.windows = { ...s.windows, [t]: w };
    drop(t as BenchTestId);
  }
  if (e.timeoutMinutes !== undefined) {
    const m = Math.round(e.timeoutMinutes);
    if (m >= 1 && m <= MAX_TIMEOUT_MINUTES && m !== s.timeoutMinutes) {
      log(b, now, 'info', `Timeout per search and count: ${s.timeoutMinutes} → ${m} minutes${by ? ` (${by})` : ''}.`);
      s.timeoutMinutes = m;
    }
  }
  const names = [...changed].map((t) => testOf(t, s).title);
  if (changed.size) {
    log(b, now, 'info', `Searches edited${by ? ` by ${by}` : ''}: ${names.join(', ')}.${before > b.execs.length ? ` ${before - b.execs.length} timed searches dropped; run them again to fill the report.` : ''}`);
    b.updatedAt = now;
  }
  return { dropped: before - b.execs.length, changed: names };
}

/**
 * 1.3.138: Resume a stopped benchmark where it stopped. Copies and counts left unfinished start again
 * (a count that failed counts again, with today's count search); searching picks up what wasn't run.
 * Returns false when there is nothing to resume.
 */
export function resumeBench(b: Benchmark, now: number, by?: string): boolean {
  if (b.phase !== 'stopped') return false;
  const from = b.stoppedFrom ?? (b.execs.length ? 'search' : b.checks.length ? 'verify' : b.copies.length ? 'wait' : 'verify');
  if (from === 'search' || from === 'done') {
    const n = runMissing(b, now, by);
    if (n) return true;
    b.phase = 'done';
    b.stoppedFrom = undefined;
    log(b, now, 'info', 'Nothing left to run: every search has a time.');
    return true;
  }
  b.phase = from;
  b.finishedAt = undefined;
  b.nextAt = undefined;
  b.hold = undefined;
  b.stoppedFrom = undefined;
  // Every dataset is counted again: a count stopped half way can't be trusted, and the count search may have changed.
  if (from === 'verify') {
    b.checks = [];
    b.verifyStartedAt = now;
  }
  log(b, now, 'info', `Resumed${by ? ` by ${by}` : ''}: ${from === 'verify' ? 'counting each dataset again' : 'the copies go on'}.`);
  return true;
}

/** Searching, or idle with every copy checked: the only times searches can be added. */
const canAddSearches = (b: Benchmark) => b.phase === 'search' || ((b.phase === 'done' || b.phase === 'stopped') && b.execs.length > 0);

function reopen(b: Benchmark): void {
  if (b.phase === 'search') return;
  b.phase = 'search';
  b.finishedAt = undefined;
  b.nextAt = undefined;
}

/**
 * 1.3.128: Run what wasn't run: a search for every empty cell (missingExecs), and a stopped benchmark's
 * searches still waiting. Returns how many will run. Tolerates running twice: a second pass finds none.
 */
export function runMissing(b: Benchmark, now: number, by?: string, only?: { test: BenchTestId; target: string }): number {
  if (!canAddSearches(b)) return 0;
  const add = missingExecs(b).filter((e) => !only || (e.test === only.test && e.target === only.target));
  if (!only) for (const e of b.execs) if (e.status === 'running' && b.phase === 'stopped') { e.status = 'pending'; delete e.jobId; delete e.submittedAt; }
  const waiting = only ? 0 : b.execs.filter((e) => e.status === 'pending').length;
  if (!add.length && !waiting) return 0;
  b.execs.push(...add);
  reopen(b);
  log(b, now, 'info', `Running what wasn't run${by ? ` (${by})` : ''}: ${add.length} ${add.length === 1 ? 'search' : 'searches'} for empty cells${waiting ? `, and ${waiting} still waiting` : ''}.`);
  return add.length + waiting;
}

/**
 * 1.3.143: Remove canceled searches: drops every canceled search (isCanceled) from the results, so the
 * report and its medians leave them out. A search still running is never touched. Their cells read as
 * not run yet; Run what wasn't run times them again. Returns how many were removed; a second pass finds none.
 */
export function removeCanceled(b: Benchmark, now: number, by?: string): number {
  const before = b.execs.length;
  const gone = new Set(b.execs.filter((e) => isCanceled(e, b) && e.jobId).map((e) => e.jobId!));
  b.execs = b.execs.filter((e) => !isCanceled(e, b));
  if (gone.size && b.jobs) b.jobs = b.jobs.filter((j) => !gone.has(j.jobId));
  const n = before - b.execs.length;
  if (!n) return 0;
  log(b, now, 'info', `Removed ${n} canceled ${n === 1 ? 'search' : 'searches'} from the results${by ? ` (${by})` : ''}.`);
  b.updatedAt = now;
  return n;
}

/**
 * 1.3.144: Remove canceled jobs from Search jobs (canceledJobIds): only the benchmark's own list changes;
 * the results and Cribl Search's History keep theirs. Older benchmarks' lists (rebuilt from their counts
 * and searches) are written out first. Returns how many were removed; a second pass finds none.
 */
export function removeCanceledJobs(b: Benchmark, now: number, by?: string): number {
  const gone = new Set(canceledJobIds(b));
  if (!gone.size) return 0;
  b.jobs = (b.jobs ? [...b.jobs] : benchJobs(b).sort((x, y) => x.at - y.at)).filter((j) => !gone.has(j.jobId));
  log(b, now, 'info', `Removed ${gone.size} canceled ${gone.size === 1 ? 'job' : 'jobs'} from Search jobs${by ? ` (${by})` : ''}.`);
  b.updatedAt = now;
  return gone.size;
}

/** 1.3.128: the failed and timed-out searches start again (same round, a new job). */
export function retryFailed(b: Benchmark, now: number, by?: string): number {
  if (!canAddSearches(b)) return 0;
  const failed = b.execs.filter((e) => e.status === 'failed' || e.status === 'timeout');
  if (!failed.length) return 0;
  for (const e of failed) {
    const keep: BenchExec = { test: e.test, target: e.target, round: e.round, earliest: e.earliest, latest: e.latest, status: 'pending' };
    for (const k of Object.keys(e) as Array<keyof BenchExec>) delete e[k];
    Object.assign(e, keep);
  }
  reopen(b);
  log(b, now, 'info', `Running the ${failed.length} failed or timed-out ${failed.length === 1 ? 'search' : 'searches'} again${by ? ` (${by})` : ''}.`);
  return failed.length;
}

export const MAX_BENCH_NAME = 120;
export const MAX_LABEL = 80;

/**
 * 1.3.130: clearer names. `name` renames the benchmark; `labels` names its datasets by target key (an
 * empty name goes back to the built one). Every view and export reads the names from benchTargets.
 */
export function renameBench(b: Benchmark, now: number, change: { name?: string; labels?: Record<string, string> }, by?: string): boolean {
  let changed = false;
  const name = change.name?.trim().slice(0, MAX_BENCH_NAME);
  if (name && name !== b.name) {
    log(b, now, 'info', `Renamed${by ? ` by ${by}` : ''}: ${b.name} → ${name}.`);
    b.name = name;
    b.spec.name = name;
    changed = true;
  }
  if (change.labels) {
    const keys = new Set(builtTargets(b).map((t) => t.key));
    const next: Record<string, string> = { ...b.spec.labels };
    for (const [k, v] of Object.entries(change.labels)) {
      if (!keys.has(k)) continue;
      const clean = v.trim().slice(0, MAX_LABEL);
      if (clean) next[k] = clean;
      else delete next[k];
    }
    if (JSON.stringify(next) !== JSON.stringify(b.spec.labels ?? {})) {
      if (Object.keys(next).length) b.spec.labels = next;
      else delete b.spec.labels;
      log(b, now, 'info', `Datasets renamed${by ? ` by ${by}` : ''}.`);
      changed = true;
    }
  }
  if (changed) b.updatedAt = now;
  return changed;
}

/**
 * 1.3.130: more searches for an existing benchmark: built-in tests it doesn't run yet and library
 * searches (copied in as they are now). Once it has searched, they run at once on the same datasets
 * and windows (runMissing); before that they join the plan. Returns the searches added to run.
 */
export function addTests(b: Benchmark, now: number, tests: BenchTestId[], searches: LibSearch[], by?: string): number {
  const have = new Set(b.spec.tests);
  const lib = searches.filter((l) => !have.has(libTestId(l.id)));
  const ids = [...new Set([...tests.filter((t) => !isLibTest(t)), ...lib.map((l) => libTestId(l.id))])].filter((t) => !have.has(t) && (isLibTest(t) || BENCH_TESTS.some((x) => x.id === t)));
  if (!ids.length) return 0;
  b.spec.tests = [...b.spec.tests, ...ids];
  if (lib.length) b.spec.searches = [...(b.spec.searches ?? []).filter((x) => !lib.some((l) => l.id === x.id)), ...lib.map((l) => structuredClone(l))];
  // 1.3.137: added record searches get the same short window the benchmark gave its own.
  if (b.spec.windows) {
    const records = recordTotal(b.checks.find((c) => c.key === 'source'), b.spec.source.array);
    b.spec.windows = { ...autoWindows({ ...b.spec, tests: ids }, records), ...b.spec.windows };
  }
  log(b, now, 'info', `Searches added${by ? ` by ${by}` : ''}: ${ids.map((t) => testOf(t, b.spec).title).join(', ')}.`);
  b.updatedAt = now;
  return canAddSearches(b) ? runMissing(b, now, by) : 0;
}

/** 1.3.130: what Add datasets adds: datasets searched as they are, and copies of the baseline to make. */
export interface AddDatasets {
  others?: Array<Pick<BenchOther, 'datasetId' | 'kind' | 'type' | 'hasArray'>>;
  dests?: BenchDest[];
  lake?: BenchmarkSpec['lake'];
  lakehouse?: BenchmarkSpec['lakehouse'];
}

/**
 * 1.3.130: more datasets for a finished (or stopped) benchmark, as new columns of the same report.
 * Datasets already in Search are searched as they are; a new Lake or Lakehouse copy of the baseline is
 * made first. Only the new datasets are counted and then run every test, over the same window; the
 * times already in the report stay. Returns the new datasets' target keys (empty: nothing added).
 */
export function addDatasets(b: Benchmark, now: number, add: AddDatasets, by?: string): string[] {
  if (benchActive(b)) throw new Error(`"${b.name}" is still running: add datasets once it has finished, or stop it first.`);
  const before = new Set(builtTargets(b).map((t) => t.key));
  const s = b.spec;
  const inUse = new Set([s.source.datasetId, ...(s.others ?? []).map((o) => o.datasetId), ...b.copies.map((c) => c.datasetId)]);
  const others = (add.others ?? []).filter((o, i, l) => o.datasetId && !inUse.has(o.datasetId) && l.findIndex((x) => x.datasetId === o.datasetId) === i);
  const used = (s.others ?? []).map((o) => Number(o.key.replace(/^o/, '')) || 0);
  let n = Math.max(0, ...used);
  if (others.length) s.others = [...(s.others ?? []), ...others.map((o): BenchOther => ({ ...o, key: otherKey(n++) }))];
  const dests = (add.dests ?? []).filter((x, i, l) => !s.dests.includes(x) && l.indexOf(x) === i);
  if (dests.includes('lakehouse') && !(add.lakehouse?.engineId ?? s.lakehouse?.engineId)) throw new Error('A Lakehouse copy needs a Lakehouse engine.');
  if (dests.includes('lake') && !(add.lake?.lakeId ?? s.lake?.lakeId)) throw new Error('A Lake copy needs a Lake.');
  if (dests.length) {
    s.dests = [...s.dests, ...dests];
    if (dests.includes('lake') && !s.lake && add.lake) s.lake = add.lake;
    if (dests.includes('lakehouse') && add.lakehouse) s.lakehouse = add.lakehouse;
    const have = new Set(b.copies.map((c) => c.key));
    b.copies.push(...benchCopies(b.id, s).filter((c) => !have.has(c.key)).map((c) => ({ ...c, status: 'waiting' as const })));
  }
  const added = builtTargets(b).map((t) => t.key).filter((k) => !before.has(k));
  if (!added.length) return [];
  b.adding = [...new Set([...(b.adding ?? []), ...added])];
  const copying = b.copies.some((c) => c.status !== 'completed' && !c.skipped);
  b.phase = copying ? 'copy' : 'verify';
  b.verifyStartedAt = now;
  b.finishedAt = undefined;
  b.nextAt = undefined;
  b.hold = undefined;
  const names = [...others.map((o) => o.datasetId), ...dests.map((x) => (x === 'lake' ? 'a Cribl Lake copy' : 'a Lakehouse copy'))];
  log(b, now, 'info', `Datasets added${by ? ` by ${by}` : ''}: ${names.join(', ')}. ${copying ? 'The copies run first, then' : 'Counting them, then'} every test runs on them over the same window.`);
  b.updatedAt = now;
  return added;
}

/** Run the searches again on the same copies: new rounds after the last one (1.3.143: one round unless asked). */
export function rerun(b: Benchmark, now: number, repeats?: number, by?: string): void {
  if (b.phase !== 'done' && b.phase !== 'stopped') return;
  const from = b.execs.reduce((m, e) => Math.max(m, e.round + 1), 0);
  const spec = { ...b.spec, repeats: Math.max(1, Math.min(10, repeats ?? 1)) };
  b.execs.push(...schedule({ ...b, spec }, from));
  b.phase = 'search';
  b.finishedAt = undefined;
  b.nextAt = undefined;
  log(b, now, 'info', `Running the searches again${by ? ` (${by})` : ''}: ${spec.repeats} more ${spec.repeats === 1 ? 'round' : 'rounds'}.`);
}

/**
 * One pass. Returns the benchmark and whether it changed (a pass that only polled a running search
 * doesn't save, which keeps the tick's calls down).
 */
export async function stepBenchmark(input: Benchmark, d: BenchDeps): Promise<{ b: Benchmark; changed: boolean }> {
  const b: Benchmark = structuredClone(input);
  const now = d.now();
  let changed = false;
  if (b.nextAt && now < b.nextAt) return { b, changed };
  if (b.nextAt) { b.nextAt = undefined; changed = true; }
  try {
    switch (b.phase) {
      case 'copy': changed = (await startCopies(b, d, now)) || changed; break;
      case 'wait': changed = (await waitCopies(b, d, now)) || changed; break;
      case 'verify': changed = (await verify(b, d, now)) || changed; break;
      case 'search': changed = (await search(b, d, now)) || changed; break;
      default: break;
    }
  } catch (e) {
    log(b, now, 'error', `Pass failed, trying again in a minute: ${errMsg(e)}`);
    b.nextAt = now + 60_000;
    changed = true;
  }
  if (changed) b.updatedAt = now;
  return { b, changed };
}

async function startCopies(b: Benchmark, d: BenchDeps, now: number): Promise<boolean> {
  for (const c of b.copies) {
    if (c.status === 'completed' || c.skipped) continue;
    if (!spend(d, 6)) return true;
    const existing = await d.store.getRun(c.runId);
    if (!existing) {
      const config = await copyConfig(b, c, d.store);
      await saveNewRun({ api: d.api, store: d.store, now: d.now, user: b.createdBy }, config, 'backend', c.runId);
      log(b, now, 'info', `Started the copy into ${c.datasetId} (run ${c.runId}).`);
    }
    c.status = 'running';
  }
  b.phase = 'wait';
  return true;
}

const FINISHED = new Set(['completed', 'completed_with_errors', 'failed', 'canceled']);

async function waitCopies(b: Benchmark, d: BenchDeps, now: number): Promise<boolean> {
  let changed = false;
  const failed: string[] = [];
  for (const c of b.copies) {
    if (c.status === 'completed' || c.skipped) continue;
    if (!spend(d, 2)) return changed;
    const run = await d.store.getRun(c.runId);
    if (!run) {
      failed.push(`the copy run ${c.runId} is gone`);
      continue;
    }
    if (!FINISHED.has(run.status)) {
      if (c.status !== 'running') { c.status = 'running'; changed = true; }
      continue;
    }
    if (run.status === 'completed') {
      const sum = summarize(run);
      c.status = 'completed';
      c.events = sum.events;
      if (run.startedAt && run.finishedAt) c.copyMs = run.finishedAt - run.startedAt;
      log(b, now, 'info', `Copy into ${c.datasetId} finished: ${sum.events?.toLocaleString('en-US') ?? 'an unknown number of'} events.`);
      changed = true;
    } else {
      if (c.status !== 'failed') { c.status = 'failed'; changed = true; }
      failed.push(`${copyLabel(c, !!b.spec.source.array)} ${run.status === 'canceled' ? 'was stopped' : 'did not finish in full'} (run ${c.runId})`);
    }
  }
  if (failed.length && !b.searchAnyway) {
    const hold = `Waiting: ${failed.join('; ')}. Open the copy run and re-run what failed, or choose Search anyway to leave it out.`;
    if (b.hold !== hold) { b.hold = hold; log(b, now, 'warn', hold); changed = true; }
    return changed;
  }
  if (failed.length && b.searchAnyway) {
    for (const c of b.copies) if (c.status !== 'completed' && !c.skipped) { c.skipped = true; log(b, now, 'warn', `Left out ${c.datasetId}: its copy didn't finish.`); }
  }
  if (b.copies.every((c) => c.status === 'completed' || c.skipped)) {
    b.hold = undefined;
    b.phase = 'verify';
    b.verifyStartedAt = now;
    // Datasets added later: the counts already in stay, only the new ones are counted.
    if (!b.adding?.length) b.checks = [];
    log(b, now, 'info', b.copies.length ? 'Every copy finished. Checking that each holds what the source holds.' : 'No copies to make. Counting the events in each dataset\'s window.');
    changed = true;
  }
  return changed;
}

/** 1.3.138: starts a Cribl Search job and records it in the benchmark's Search jobs history. */
async function startJob(b: Benchmark, d: BenchDeps, now: number, j: Omit<BenchJob, 'jobId' | 'at'>): Promise<string> {
  const jobId = await d.api.createJob(j.query, j.earliest, j.latest);
  recordJob(b, { jobId, at: now, ...j });
  return jobId;
}

async function verify(b: Benchmark, d: BenchDeps, now: number): Promise<boolean> {
  const targets = benchTargets(b);
  const s = b.spec;
  // 1.3.130: datasets added to a benchmark that has counted: count only those.
  const uncounted = b.checks.length ? targets.filter((t) => !t.variantOf && !b.checks.some((c) => c.key === t.key)) : [];
  if (uncounted.length) {
    if (!spend(d, uncounted.length)) return false;
    for (const t of uncounted) {
      const w = targetWindow(s, t);
      b.checks.push({ key: t.key, jobId: await startJob(b, d, now, { kind: 'count', target: t.key, query: checkQuery(t, s.source.array, { records: countsRecords(b, t.key) }), ...w }) });
    }
    return true;
  }
  if (!b.checks.length) {
    if (!spend(d, targets.length + 2)) return false;
    const checks: CountCheck[] = [];
    // A Records-as-arrays variant is the same dataset: one count is enough.
    for (const t of targets.filter((x) => !x.variantOf)) {
      const w = targetWindow(s, t);
      const jobId = await startJob(b, d, now, { kind: 'count', target: t.key, query: checkQuery(t, s.source.array, { records: countsRecords(b, t.key) }), ...w });
      checks.push({ key: t.key, jobId });
    }
    // Stored sizes of the source and the Lake copies (Lakehouse doesn't list objects): best effort.
    const listable = [s.source.datasetId, ...b.copies.filter((c) => c.dest === 'lake' && !c.skipped).map((c) => c.datasetId)];
    const objects = await startJob(b, d, now, { kind: 'objects', query: objectsQuery(listable), earliest: s.earliest, latest: s.latest }).catch(quiet('engine/benchmark'));
    if (objects) checks.push({ key: OBJECTS_KEY, jobId: objects });
    b.checks = checks;
    return true;
  }
  const pending = b.checks.filter((c) => c.jobId && c.events === undefined && !c.error);
  if (pending.length) {
    if (!spend(d, 1 + pending.length)) return false;
    const states = await d.api.jobStates(pending.map((c) => c.jobId!));
    let changed = false;
    for (const c of pending) {
      const st = states.get(c.jobId!)?.status ?? (await d.api.jobStatus(c.jobId!).catch(quiet('engine/benchmark', 'unknown')));
      if (!isTerminalJobStatus(st)) {
        if (now - (b.verifyStartedAt ?? now) > checkTimeoutMs(b) + VERIFY_SETTLE_MS) {
          c.error = COUNT_UNFINISHED;
          changed = true;
          await d.api.cancelJob(c.jobId!).catch(quiet('engine/benchmark', false));
        }
        continue;
      }
      changed = true;
      if (st !== 'completed') {
        c.error = (await d.api.jobFailureReason(c.jobId!).catch(quiet('engine/benchmark'))) ?? `The count search ${st}.`;
        continue;
      }
      const { rows } = await d.api.results(c.jobId!, c.key === OBJECTS_KEY ? 100 : 5);
      if (c.key === OBJECTS_KEY) {
        const o = parseObjects(rows, []);
        b.env.sourceBytes = o.datasets.find((x) => x.id === s.source.datasetId)?.bytes;
        for (const cp of b.copies) { const x = o.datasets.find((y) => y.id === cp.datasetId); if (x?.bytes) cp.bytes = x.bytes; }
        c.events = 0;
      } else Object.assign(c, readCheck(c.key, rows), { jobId: c.jobId });
    }
    return changed;
  }
  // Every count is in.
  const graded = gradeChecks(b, b.checks.filter((c) => c.key !== OBJECTS_KEY));
  b.checks = [...graded.checks, ...b.checks.filter((c) => c.key === OBJECTS_KEY)];
  if (!graded.ok && !b.searchAnyway) {
    // Only copies settle; an empty dataset or window holds at once.
    const settling = graded.problems.length > (graded.empty?.length ?? 0);
    if (settling && b.copies.length && !b.checks.some((c) => c.error === COUNT_UNFINISHED) && now - (b.verifyStartedAt ?? now) < VERIFY_SETTLE_MS) {
      log(b, now, 'info', `Counts don't match yet (${graded.problems.join(' ')}). Counting again in a minute: a copy can take a few minutes to settle.`);
      b.checks = [];
      b.nextAt = now + VERIFY_RETRY_MS;
      return true;
    }
    const ranOut = b.checks.some((c) => c.error === COUNT_UNFINISHED);
    const hold = ranOut
      ? `A count ran out of time (${Math.round(checkTimeoutMs(b) / 60_000)} minutes): ${graded.problems.join(' ')} Count again with a longer timeout, or choose Search anyway.`
      : settling && b.copies.length
      ? `The copies don't hold what the source holds: ${graded.problems.join(' ')} Check the copy runs, or choose Search anyway.`
      : (graded.empty?.length ?? 0) >= graded.problems.length
      ? `Not every dataset has data to search: ${graded.problems.join(' ')} Pick another window or dataset, or choose Search anyway.`
      : `Not every dataset could be counted: ${graded.problems.join(' ')} Choose Search anyway, or Stop and try another window.`;
    if (b.hold !== hold) { b.hold = hold; log(b, now, 'warn', hold); return true; }
    return false;
  }
  if (!graded.ok) log(b, now, 'warn', `Searching anyway: ${graded.problems.join(' ')}`);
  else log(b, now, 'info', b.copies.length ? 'Every copy holds what the source holds. Starting the searches.' : 'Counted. Starting the searches, one at a time.');
  await readEnv(b, d);
  b.hold = undefined;
  b.phase = 'search';
  if (!b.execs.length) b.execs = schedule(b);
  else if (b.adding?.length) {
    const keys = new Set(b.adding);
    b.execs.push(...missingExecs(b).filter((e) => keys.has(e.target)));
  }
  delete b.adding;
  return true;
}

async function readEnv(b: Benchmark, d: BenchDeps): Promise<void> {
  const s = b.spec;
  if (s.dests.includes('lakehouse') && s.lakehouse?.engineId && spend(d, 1)) {
    const e = await d.api.getEngine(s.lakehouse.engineId).catch(quiet('engine/benchmark'));
    b.env.engine = { id: s.lakehouse.engineId, ...(e?.tierSize ? { size: e.tierSize } : {}) };
  }
  if (s.dests.includes('lake')) b.env.lake = { format: s.lake?.format ?? 'json', searchVersion: s.lake?.searchVersion ?? 'v2' };
}

async function search(b: Benchmark, d: BenchDeps, now: number): Promise<boolean> {
  const cur = b.execs.find((e) => e.status === 'running');
  const timeoutMs = b.spec.timeoutMinutes * 60_000;
  if (cur?.jobId) {
    if (!spend(d, 4)) return false;
    const st = (await d.api.jobStates([cur.jobId])).get(cur.jobId);
    const status = st?.status ?? (await d.api.jobStatus(cur.jobId).catch(quiet('engine/benchmark', 'unknown')));
    if (!isTerminalJobStatus(status)) {
      if (st?.provisioning) {
        if (!cur.spinning) { cur.spinning = true; log(b, now, 'info', `${cur.test} on ${cur.target}: compute is spinning up. The search is started again once it has, so spin-up isn't timed.`); return true; }
        if (now - (cur.submittedAt ?? now) <= timeoutMs + PROVISIONING_GRACE_MS) return false;
      } else if (cur.spinning && (cur.restarts ?? 0) < MAX_RESTARTS) {
        // Compute is up: stop this search and start it again on warm compute.
        await d.api.cancelJob(cur.jobId).catch(quiet('engine/benchmark', false));
        restart(b, cur, now, 'compute spun up');
        return true;
      }
      if (now - (cur.submittedAt ?? now) <= timeoutMs) return false;
      await d.api.cancelJob(cur.jobId).catch(quiet('engine/benchmark', false));
      cur.status = 'timeout';
      cur.canceled = true;
      cur.error = `Did not finish in ${b.spec.timeoutMinutes} minutes (canceled).`;
      log(b, now, 'warn', `${cur.test} on ${cur.target}: timed out.`);
      return true;
    }
    const job = await d.api.getJob(cur.jobId).catch(quiet('engine/benchmark'));
    if (job?.created) cur.createdAt = job.created;
    if (job?.started) cur.startedAt = job.started;
    if (job?.completed) cur.completedAt = job.completed;
    if (cur.startedAt && cur.completedAt) cur.runMs = Math.max(0, cur.completedAt - cur.startedAt);
    else if (st?.ranMs !== undefined) cur.runMs = st.ranMs;
    if (cur.createdAt && cur.completedAt) cur.totalMs = Math.max(0, cur.completedAt - cur.createdAt);
    if (cur.createdAt && cur.startedAt) cur.waitMs = Math.max(0, cur.startedAt - cur.createdAt);
    // It finished before a pass saw compute come up, or it waited long to start: run it again, warm.
    if ((cur.spinning || (cur.waitMs ?? 0) > SPINUP_MS) && (cur.restarts ?? 0) < MAX_RESTARTS && (status === 'completed' || cur.spinning)) {
      restart(b, cur, now, cur.spinning ? 'compute spun up' : `it waited ${Math.round((cur.waitMs ?? 0) / 1000)} s to start`);
      return true;
    }
    if (status !== 'completed') {
      cur.status = 'failed';
      if (status === 'canceled') cur.canceled = true;
      cur.error = (await d.api.jobFailureReason(cur.jobId).catch(quiet('engine/benchmark'))) ?? `The search ${status}.`;
      cur.runMs = undefined;
      log(b, now, 'warn', `${cur.test} on ${cur.target}: ${cur.error}`);
      return true;
    }
    const stats = await d.api.readStats(cur.jobId).catch(() => ({} as { bytes?: number; events?: number }));
    if (stats.bytes !== undefined) cur.bytes = stats.bytes;
    if (stats.events !== undefined) cur.events = stats.events;
    const res = await d.api.results(cur.jobId, 20).catch(() => ({ rows: [] as Record<string, unknown>[], total: undefined }));
    cur.results = res.total ?? res.rows.length;
    cur.answer = answerOf(cur.test, res.rows, b.spec);
    cur.status = 'done';
    if (cur.runMs === undefined) cur.runMs = cur.totalMs ?? Math.max(0, now - (cur.submittedAt ?? now));
    return true;
  }
  const next = b.execs.find((e) => e.status === 'pending');
  if (!next) {
    b.phase = 'done';
    b.finishedAt = now;
    log(b, now, 'info', `Done: ${b.execs.filter((e) => e.status === 'done').length} searches timed, ${b.execs.filter((e) => e.status !== 'done').length} failed.`);
    return true;
  }
  if (!spend(d, 3)) return false;
  let query: string;
  try {
    query = benchQuery(b, next.test, next.target);
  } catch (e) {
    next.status = 'failed';
    next.error = errMsg(e);
    return true;
  }
  const others = await d.otherSearches?.().catch(quiet('engine/benchmark'));
  try {
    next.jobId = await startJob(b, d, now, { kind: 'search', target: next.target, test: next.test, round: next.round, query, earliest: next.earliest, latest: next.latest });
    next.status = 'running';
    next.submittedAt = now;
    if (others) next.others = others.outside;
  } catch (e) {
    next.status = 'failed';
    next.error = `Cribl refused the search: ${errMsg(e)}`;
    log(b, now, 'warn', `${next.test} on ${next.target}: ${next.error}`);
  }
  return true;
}

/** Back to pending, on warm compute next: what spin-up took is kept apart, never timed. */
function restart(b: Benchmark, e: BenchExec, now: number, why: string): void {
  e.spinupMs = (e.spinupMs ?? 0) + Math.max(0, (e.startedAt ?? now) - (e.createdAt ?? e.submittedAt ?? now));
  e.restarts = (e.restarts ?? 0) + 1;
  log(b, now, 'info', `${e.test} on ${e.target}: stopped and started again (${why}); spin-up isn't counted.`);
  for (const k of ['jobId', 'submittedAt', 'createdAt', 'startedAt', 'completedAt', 'totalMs', 'waitMs', 'runMs', 'spinning'] as const) delete e[k];
  e.status = 'pending';
}

/**
 * Drives every active benchmark once (the backend tick calls it each pass, preview too): its commands,
 * one step, and a save when something changed.
 */
export async function driveBenchmarks(d: BenchDeps, opts: { ids?: string[]; cache?: Map<string, Benchmark> } = {}): Promise<{ driven: number; active: string[]; errors: string[] }> {
  const ids = opts.ids ?? (await d.bench.activeIds());
  const errors: string[] = [];
  const active: string[] = [];
  let driven = 0;
  for (const id of ids) {
    if (!spend(d, 6)) { active.push(id); continue; }
    try {
      // Only the engine writes an active benchmark, so within one tick its last save is still current.
      const cur = opts.cache?.get(id) ?? (await d.bench.get(id));
      if (!cur) { await d.bench.kv.delete(`${BENCH_ACTIVE}${id}`).catch(quiet('engine/benchmark')); continue; }
      const { keys, byKey } = await d.bench.peekCommands(id);
      let b = cur;
      let changed = false;
      // 1.3.145: a command is applied once. Its key is recorded with the save, so a command whose
      // removal failed after the save is only removed on the next pass, not applied again.
      const done = new Set(cur.appliedCommands ?? []);
      const fresh = [...byKey].filter(([k]) => !done.has(k));
      if (fresh.length) {
        b = structuredClone(cur);
        for (const [, c] of fresh) applyCommand(b, c, d.now());
        b.appliedCommands = [...(cur.appliedCommands ?? []), ...fresh.map(([k]) => k)].slice(-MAX_APPLIED_COMMANDS);
        b.updatedAt = d.now();
        changed = true;
      }
      if (benchActive(b)) {
        const r = await stepBenchmark(b, d);
        b = r.b;
        changed ||= r.changed;
      }
      if (changed) await d.bench.save(b);
      if (keys.length) await d.bench.ackCommands(keys);
      opts.cache?.set(id, b);
      if (benchActive(b)) active.push(id);
      driven++;
    } catch (e) {
      opts.cache?.delete(id);
      active.push(id);
      errors.push(`${id}: ${errMsg(e)}`);
    }
  }
  return { driven, active, errors };
}
