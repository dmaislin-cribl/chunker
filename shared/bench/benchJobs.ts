// The search jobs a benchmark started, for its Search jobs history.
// Split out of shared/bench/benchmark.ts (1.3.145), which re-exports every module.
import { type BenchJob, type Benchmark, COUNT_UNFINISHED, MAX_BENCH_JOBS } from './benchModel.js';
import { benchTargets, targetWindow } from './benchNames.js';
import { benchQuery, isCanceled } from './benchTests.js';
import { checkQuery, countsRecords } from './benchCopy.js';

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