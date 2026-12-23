// Words: times, speedups, the headline, phase text and the checks before Start.
// Split out of shared/bench/benchmark.ts (1.3.145), which re-exports every module.
import { durationText } from '../text.js';
import { BENCH_MAX_DATASETS, type Benchmark, type BenchmarkSpec, type BenchPhase, type BenchSummary, MAX_TIMEOUT_MINUTES } from './benchModel.js';
import { sameWindow } from './benchNames.js';
import { unusableFields } from './benchSource.js';
import { isRecordSearch, testOf, testWindow, windowText } from './benchTests.js';
import { targetResults } from './benchScore.js';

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

export function recordMethod(s: BenchmarkSpec): string {
  const a = s.source.array!;
  if (s.sameSearch) return `The same search on every dataset: each query is written once and only the dataset changes. Datasets that hold whole events read each event with its ${a.field} array (about ${a.perEvent} records in each sampled event) as it is stored; datasets that hold one record per event read records. Counts and answers differ between the two by design, so answers are compared only among datasets that store the data the same way.`;
  const modes = s.arrayModes ?? ['expand'];
  if (!modes.includes('expand')) return `Record questions (marked) are asked of every dataset. Datasets holding whole events read ${a.field} as it is (array_length to count, a term match to find a value), never mv-expand; questions that need one row per record are asked only of datasets that hold records.`;
  return modes.includes('arrays')
    ? `Record questions (marked) are asked of every dataset; datasets holding whole events are searched both ways: ${a.field} as it is, and unrolled with mv-expand.`
    : `Record questions (marked) are asked of every dataset: datasets holding whole events unroll ${a.field} at search time first (mv-expand).`;
}

export function windowsMethod(s: BenchmarkSpec): string[] {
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
  const odd = unusableFields(s.fields, s.source.array);
  if (odd.length) out.push(`${odd.join(', ')} ${odd.length === 1 ? 'isn\'t a field' : 'aren\'t fields'} the copies can search: the records' fields are lifted only when their names are letters, digits and _. Pick another field.`);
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
