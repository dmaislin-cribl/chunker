// Looking at a benchmark's source and building its spec (1.3.117): one implementation for New benchmark
// and for Ask Chunker's `benchmarks {action: plan}`, so both suggest the same array, fields and tests.
import type { CriblApi } from '../api.js';
import {
  benchCopies, checkQuery, recordTotal, defaultTests, findRecordArray, newBenchId, pickFields, readCheck, sampleRecords, schedule, usableField,
  type BenchDest, type BenchFields, type BenchShape, type BenchTestId, type Benchmark, type BenchmarkSpec, type CountCheck, type RecordArray,
} from './benchmark.js';
import { profileFields, type FieldProfile } from '../sources/schema.js';
import { errMsg } from '../text.js';
import type { TimeZoneMode } from '../types.js';

export const BENCH_SAMPLE = 200;

export interface SourceLook {
  rows: number;
  array?: RecordArray;
  /** Fields of the records (with an array) or of the events, `_` fields left out except `_raw`. */
  profiles: FieldProfile[];
  /** Suggested from the profiles. */
  fields: BenchFields;
  tests: BenchTestId[];
  count?: CountCheck;
  countError?: string;
}

const quote = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/**
 * Samples the window (200 events), finds an array of records, profiles the fields and counts the
 * window's events (its records are about: events × records per sampled event). `onSample` sees the look before the count, which can take longer.
 */
export async function inspectSource(api: CriblApi, datasetId: string, earliest: number, latest: number, opts: { signal?: AbortSignal; onSample?: (l: SourceLook) => void } = {}): Promise<SourceLook> {
  const sample = await api.runAndWait(`dataset=${quote(datasetId)} | limit ${BENCH_SAMPLE}`, earliest, latest, BENCH_SAMPLE, 180_000, 1000, opts.signal);
  const array = findRecordArray(sample.rows);
  const profiles = profileFields(array ? sampleRecords(sample.rows, array.field) : sample.rows).filter((p) => !p.name.startsWith('_') || p.name === '_raw');
  const fields = pickFields(profiles.filter((p) => usableField(p.name, array)));
  const look: SourceLook = { rows: sample.rows.length, ...(array ? { array } : {}), profiles, fields, tests: defaultTests(array, fields) };
  opts.onSample?.(look);
  if (!sample.rows.length) return look;
  try {
    // 1.3.138: a plain count; the records are worked out from the sample (parsing every event runs out of memory).
    const c = await api.runAndWait(checkQuery({ datasetId, stored: array ? 'whole' : 'flat' }, array), earliest, latest, 5, 300_000, 1000, opts.signal);
    const count = readCheck('source', c.rows);
    const records = array ? recordTotal(count, array) : undefined;
    return { ...look, count: records !== undefined ? { ...count, records, recordsAbout: true } : count };
  } catch (e) {
    if (opts.signal?.aborted) throw e;
    return { ...look, countError: errMsg(e) };
  }
}

export interface SpecInput {
  datasetId: string;
  earliest: number;
  latest: number;
  name?: string;
  timeZone?: TimeZoneMode;
  /** With an array; left out: both. */
  shapes?: BenchShape[];
  dests: BenchDest[];
  lakeId: string;
  lakeFormat?: 'json' | 'parquet';
  engineId?: string;
  tests?: BenchTestId[];
  fields?: Partial<BenchFields>;
  n?: number;
  repeats?: number;
  timeoutMinutes?: number;
  custom?: string;
  /** The source dataset's kind and type, when known. */
  kind?: string;
  type?: string;
}

export function buildSpec(look: SourceLook, i: SpecInput): BenchmarkSpec {
  const custom = i.custom?.trim();
  return {
    name: i.name?.trim() || `${i.datasetId} ${new Date(i.earliest * 1000).toISOString().slice(0, 16).replace('T', ' ')}`,
    source: { datasetId: i.datasetId, ...(i.kind ? { kind: i.kind } : {}), ...(i.type ? { type: i.type } : {}), ...(look.array ? { array: look.array } : {}) },
    earliest: i.earliest,
    latest: i.latest,
    timeZone: i.timeZone ?? 'utc',
    shapes: look.array ? (i.shapes?.length ? i.shapes : ['whole', 'split']) : ['whole'],
    dests: i.dests,
    lake: { lakeId: i.lakeId, format: i.lakeFormat ?? 'json', searchVersion: 'v2' },
    ...(i.engineId ? { lakehouse: { engineId: i.engineId } } : {}),
    retentionDays: 7,
    tests: (i.tests ?? look.tests).filter((t) => t !== 'custom' || custom),
    fields: { ...look.fields, ...i.fields },
    n: i.n ?? 100,
    repeats: i.repeats ?? 1,
    timeoutMinutes: i.timeoutMinutes ?? 10,
    ...(custom ? { custom } : {}),
  };
}

/** A new benchmark from a spec, ready to save (the engine starts it from `copy`). */
export function newBenchmark(spec: BenchmarkSpec, now: number, by?: string, id = newBenchId()): Benchmark {
  return { v: 1, id, name: spec.name, createdAt: now, ...(by ? { createdBy: by } : {}), updatedAt: now, phase: 'copy', spec, copies: benchCopies(id, spec), checks: [], execs: [], env: {}, log: [] };
}

/** What Start would write, in plain lines (the wizard's Review and Chunker's approval card). */
export function startLines(b: Benchmark): string[] {
  const s = b.spec;
  const n = schedule(b).length;
  return [
    `Benchmark "${b.name}": ${s.others?.length ? 'baseline ' : ''}${s.source.datasetId}, ${new Date(s.earliest * 1000).toISOString()} to ${new Date(s.latest * 1000).toISOString()}.`,
    ...(s.others ?? []).map((o) => `Also searched as it is: ${o.datasetId}${o.earliest !== undefined ? ` (its own window, ${new Date(o.earliest * 1000).toISOString()} to ${new Date(o.latest! * 1000).toISOString()})` : ''}.`),
    ...b.copies.map((c) => `New ${c.dest === 'lake' ? `Lake dataset (${(s.lake?.format ?? 'json').toUpperCase()})` : `Lakehouse dataset on engine ${s.lakehouse?.engineId}`} ${c.datasetId}, kept 7 days, filled by its own copy run.`),
    b.copies.length ? `Then a check that each copy holds what the source holds, and ${n} searches, one at a time.` : `${n} searches, one at a time (a search that spins up compute is started again, so spin-up isn't timed). It only reads.`,
    ...(b.copies.length ? ['Nothing is deleted by itself.'] : []),
  ];
}

