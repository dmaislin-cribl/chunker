// Looking at the source: arrays of records, field cardinality and the suggested fields.
// Split out of shared/bench/benchmark.ts (1.3.145), which re-exports every module.
import type { FieldProfile } from '../sources/schema.js';
import type { BenchFields, RecordArray } from './benchModel.js';

// ---- Looking at the source -----------------------------------------------------------------------

const RECORD_KEYS_MAX = 40;
const TIME_FIELDS = ['eventTime', 'timestamp', '@timestamp', 'time', 'Time', 'TimeGenerated', 'date', 'ts'];
export const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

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

/**
 * 1.3.152: the record fields a benchmark can use when the source holds an array. The split copy lifts
 * only the records' identifier-like keys (`keys`, at most RECORD_KEYS_MAX), and the unroll stage reads
 * `_bench_r.<key>`; a name like `user-agent` would need `_bench_r.['user-agent']`, which hasn't been
 * run on Cribl. So such a field isn't offered: the copy wouldn't hold it and answers would differ.
 * Without an array (or an older array with no keys) every field can be used.
 */
export function usableField(name: string, array?: RecordArray): boolean {
  if (!array?.keys.length) return true;
  return name === '_time' || array.keys.includes(name);
}

/** The picked fields a copy with this array can't answer for (see usableField). */
export function unusableFields(fields: BenchFields, array?: RecordArray): string[] {
  const names = [fields.groupBy, fields.timeBy, fields.needle?.field, fields.filter?.field, ...(fields.project ?? [])].filter((x): x is string => !!x);
  return [...new Set(names.filter((n) => !usableField(n, array)))];
}
