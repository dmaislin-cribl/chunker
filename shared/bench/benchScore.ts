// The search schedule, answer checks and results (medians, speedups, rows per test).
// Split out of shared/bench/benchmark.ts (1.3.145), which re-exports every module.
import { median } from '../math.js';
import type { BenchExec, Benchmark, BenchmarkSpec, BenchTarget, BenchTestId } from './benchModel.js';
import { benchTargets, targetWindow } from './benchNames.js';
import { canAsk, runsOn, sameSearchAs, testOf, testWindow } from './benchTests.js';
import { num } from './benchCopy.js';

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
    // 1.3.152: ties come back in any order, so pairs are put in one order (count, then value) before comparing.
    const pairs = rows.map((r) => ({ k: String(key(r)), n: num(r.Count) }));
    pairs.sort((a, b) => (b.n ?? -1) - (a.n ?? -1) || (a.k < b.k ? -1 : a.k > b.k ? 1 : 0));
    return pairs.slice(0, 5).map((p) => `${p.k}=${p.n ?? '?'}`).join(', ');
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

export { median } from '../math.js';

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
  /** 1.3.152: sum of the medians over only the tests every dataset finished (comparable across datasets). */
  sharedMs?: number;
  /** How many tests `sharedMs` covers. */
  sharedTests?: number;
  /** Tests this dataset answered fastest. */
  wins: number;
  tests: number;
  failed: number;
  /** Tests not asked of it. */
  na?: number;
}

export function targetResults(b: Pick<Benchmark, 'spec' | 'copies' | 'execs'>, rows = testRows(b)): TargetResult[] {
  const targets = benchTargets(b);
  // Totals compare only over tests every dataset finished: a dataset whose slow search failed must not read as faster.
  const shared = rows.filter((r) => targets.every((t) => r.cells.find((c) => c.target === t.key)?.runMs !== undefined));
  return targets.map((target) => {
    const cells = rows.map((r) => r.cells.find((c) => c.target === target.key)!).filter(Boolean);
    const ok = cells.filter((c) => c.runMs !== undefined);
    return {
      target,
      speedup: target.key === 'source' ? 1 : geoMean(ok.map((c) => c.speedup ?? NaN)),
      totalMs: ok.length ? ok.reduce((a, c) => a + c.runMs!, 0) : undefined,
      ...(shared.length ? { sharedMs: shared.reduce((a, r) => a + r.cells.find((c) => c.target === target.key)!.runMs!, 0), sharedTests: shared.length } : {}),
      wins: rows.filter((r) => r.fastest === target.key).length,
      tests: ok.length,
      failed: cells.filter((c) => c.failed > 0 && c.runMs === undefined).length,
      ...(cells.some((c) => c.na) ? { na: cells.filter((c) => c.na).length } : {}),
    };
  });
}
