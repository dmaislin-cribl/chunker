// Copying the source and checking the copies hold what it holds.
// Split out of shared/bench/benchmark.ts (1.3.145), which re-exports every module.
import { kqlString, eventTimeValue } from '../plan/query.js';
import { numText } from '../text.js';
import type { Benchmark, BenchShape, BenchSource, BenchTarget, CountCheck, RecordArray } from './benchModel.js';
import { copyLabel, otherLabel } from './benchNames.js';
import { arrayLengthStage, ref } from './benchTests.js';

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
    // 1.3.150: the assignment form; `extend` then `mv-expand` left real events whole (see unrollStage).
    `mv-expand _bench_r=_bench_o.${ref(a.field)}`,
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

export const num = (v: unknown): number | undefined => {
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
