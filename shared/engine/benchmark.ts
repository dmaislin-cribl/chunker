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
import { BENCH_ACTIVE, benchActive, type BenchStore } from '../bench/benchStore.js';
import {
  countsRecords, recordJob, type BenchJob, answerOf, benchQuery, benchTargets, checkQuery, copyChunk, copyLabel, copyQuery, gradeChecks, missingExecs, readCheck, schedule, targetWindow,
  COUNT_UNFINISHED, MAX_APPLIED_COMMANDS, type BenchCopy, type BenchExec, type Benchmark, type CountCheck,
} from '../bench/benchmark.js';
import { saveNewRun } from '../app/commands.js';
import { objectsQuery, parseObjects } from '../sources/objects.js';
import type { OtherSearches } from '../plan/sharing.js';
import { summarize, type RunStore } from '../store.js';
import { errMsg } from '../text.js';
import { quiet } from '../app/bestEffort.js';
import { applyCommand, benchLog as log, checkTimeoutMs } from '../bench/benchEdits.js';

// 1.3.146: the pure changes live in shared/bench/benchEdits.ts; re-exported so imports keep working.
export * from '../bench/benchEdits.js';

/** Counts that differ right after a copy may still be settling (Lake files closing): check again for this long. */
export const VERIFY_SETTLE_MS = 10 * 60_000;
export const VERIFY_RETRY_MS = 60_000;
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
      b.checks.push({ key: t.key, jobId: await startJob(b, d, now, { kind: 'count', target: t.key, query: checkQuery(t, s.source.array, { records: countsRecords(b, t.key) }), ...w }), startedAt: now });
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
      checks.push({ key: t.key, jobId, startedAt: now });
    }
    // Stored sizes of the source and the Lake copies (Lakehouse doesn't list objects): best effort.
    const listable = [s.source.datasetId, ...b.copies.filter((c) => c.dest === 'lake' && !c.skipped).map((c) => c.datasetId)];
    const objects = await startJob(b, d, now, { kind: 'objects', query: objectsQuery(listable), earliest: s.earliest, latest: s.latest }).catch(quiet('engine/benchmark'));
    if (objects) checks.push({ key: OBJECTS_KEY, jobId: objects, startedAt: now });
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
        // 1.3.152: each count has its own full timeout from when it started (a recount while the copies
        // settle used to share the first count's deadline). Checks saved before keep the old rule.
        const late = c.startedAt !== undefined ? now - c.startedAt > checkTimeoutMs(b) : now - (b.verifyStartedAt ?? now) > checkTimeoutMs(b) + VERIFY_SETTLE_MS;
        if (late) {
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
