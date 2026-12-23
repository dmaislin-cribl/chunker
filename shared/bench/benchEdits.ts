// 1.3.146: the changes made to a benchmark, pure: notes and comments, edits, re-runs, renames, added
// searches and datasets, and `applyCommand`, which applies a queued command. The engine (shared/engine/
// benchmark.ts, which re-exports this file) applies them while a benchmark is active; the page applies them
// directly to an idle one (src/lib/benchmarks.ts). Split out of the engine file.
import { benchActive, type BenchCommand } from './benchStore.js';
import {
  autoWindows, recordTotal, benchCopies, benchQuery, otherKey, benchTargets, builtTargets, isLibTest, libTestId, testOf, BENCH_TESTS, isCanceled, benchJobs, canceledJobIds, missingExecs, schedule,
  COUNT_UNFINISHED, MAX_BENCH_NOTE, MAX_TEST_NOTE, MAX_TIMEOUT_MINUTES, type BenchDest, type BenchExec, type BenchOther, type BenchmarkSpec, type BenchTestId, type Benchmark, type LibSearch,
} from './benchmark.js';

/** A count search that runs longer than this fails the check. */
export const CHECK_TIMEOUT_MS = 15 * 60_000;
const LOG_MAX = 200;

/** Adds a line to the benchmark's log, keeping the newest LOG_MAX. */
export function benchLog(b: Benchmark, at: number, level: 'info' | 'warn' | 'error', message: string): void {
  b.log.push({ at, level, message });
  if (b.log.length > LOG_MAX) b.log.splice(0, b.log.length - LOG_MAX);
}
const log = benchLog;

export function applyCommand(b: Benchmark, cmd: BenchCommand, now: number): void {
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
