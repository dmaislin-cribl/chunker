// Dataset summary (1.3.137): what several datasets hold, side by side, read as cheaply as Cribl allows.
//  - Free: what the dataset list already says (kind, location, engine, retention, search version,
//    partitions, Dataset Intelligence) and, for Lakehouse, its first and last event and event count.
//  - One `.show objects(...)` over all time for every dataset that keeps files (Cribl Lake, S3, Azure
//    Blob, GCS, Amazon Security Lake, and Dataset views over them): objects, bytes as stored, largest,
//    oldest and newest object written, and for Lake the event hours in the object paths. It lists files
//    without reading them (about 2 minutes per million objects). Lakehouse answers success=false.
//  - Only when asked: an exact count over all time (`summarize min(_time), max(_time), count()`),
//    which reads every event. Never for Generic HTTP API datasets (it would ask the API for everything).
// Pure; the page (src/pages/DatasetSummaryPage.tsx) runs the searches. Tests: tests/datasetSummary.test.ts.

import type { SearchDataset } from '../api.js';
import { kqlString } from '../plan/query.js';
import { csvCell } from '../run/resultsExport.js';
import { hourKeySeconds, LAKE_HOUR_RE, searchExtentQuery } from './dataExtent.js';
import { datasetSource } from './datasetKinds.js';
import { BUCKET_TYPES } from './objectsRange.js';
import { partitionAdvice, partitionLabel } from './partitions.js';

/** Most datasets one summary takes (one listing search for all of them). */
export const MAX_SUMMARY = 25;

/** How the first and last event were found. */
export type TimeFrom = 'stats' | 'paths' | 'objects' | 'search';

export const TIME_FROM_TEXT: Record<TimeFrom, string> = {
  stats: 'Lakehouse statistics',
  paths: 'event hours in the Lake object paths',
  objects: 'object write times (about)',
  search: 'a count of every event',
};

/** The same, short enough for a table cell. */
export const TIME_FROM_SHORT: Record<TimeFrom, string> = {
  stats: 'Lakehouse stats',
  paths: 'Lake paths',
  objects: 'file times, about',
  search: 'counted',
};

export interface DatasetSummary {
  id: string;
  kind: string;
  type?: string;
  view?: boolean;
  description?: string;
  /** Where it lives: s3://bucket/path, the Lakehouse engine, or the view's query. */
  location?: string;
  retentionDays?: number;
  searchVersion?: string;
  partitions?: string;
  intelligence?: boolean;
  /** Cribl lists files for it (`.show objects`). */
  listable: boolean;
  /** An exact count over all time can be run on it. */
  countable: boolean;
  objects?: number;
  bytes?: number;
  largest?: number;
  /** Oldest and newest object written (epoch seconds). */
  firstWrite?: number;
  lastWrite?: number;
  /** First and last event (epoch seconds) and how they were found. */
  first?: number;
  last?: number;
  timeFrom?: TimeFrom;
  events?: number;
  eventsFrom?: 'stats' | 'search';
  /** The listing said it holds nothing. */
  empty?: boolean;
  notes: string[];
}

const LISTABLE = new Set<string>(['cribl_lake', ...BUCKET_TYPES]);
const LAKEHOUSE = /^(cribl_search|cribl_local)$/;

/** What the dataset list says, before any search. `lakeRetention`: Cribl Lake's days kept, by id. */
export function baseSummary(d: SearchDataset, lakeRetention: Record<string, number | undefined> = {}): DatasetSummary {
  const t = d.type ?? '';
  const lakehouse = d.lakehouse || LAKEHOUSE.test(t);
  const s: DatasetSummary = {
    id: d.id,
    kind: datasetSource(d),
    ...(d.type ? { type: d.type } : {}),
    ...(d.view ? { view: true } : {}),
    ...(d.description ? { description: d.description } : {}),
    listable: !!d.view || LISTABLE.has(t),
    countable: t !== 'api_http' && !lakehouse,
    notes: [],
  };
  const loc = d.view ? (d.query || undefined) : lakehouse ? (d.engine ? `Engine ${d.engine}` : undefined) : d.bucket ? `${/^(s3|amazon_security_lake)$/.test(t) ? 's3://' : ''}${d.bucket}${d.path ?? ''}` : d.path;
  if (loc) s.location = loc;
  const retention = t === 'cribl_lake' ? lakeRetention[d.id] : d.retentionDays;
  if (retention !== undefined) s.retentionDays = retention;
  if (d.searchVersion) s.searchVersion = d.searchVersion;
  if (!d.view && !lakehouse) {
    const p = partitionLabel(partitionAdvice(d));
    if (p) s.partitions = p;
  }
  if (d.intelligenceEnabled !== undefined) s.intelligence = d.intelligenceEnabled;
  if (lakehouse) {
    if (d.totalEventCount !== undefined) { s.events = d.totalEventCount; s.eventsFrom = 'stats'; }
    if (d.totalEventCount === 0) s.empty = true;
    else if (d.minEventTime !== undefined) {
      s.first = Math.floor(d.minEventTime / 1000);
      if (d.maxEventTime !== undefined) s.last = Math.ceil(d.maxEventTime / 1000);
      s.timeFrom = 'stats';
    }
    s.notes.push('Lakehouse doesn\'t list its storage as files, so objects and size aren\'t shown.');
  } else if (t === 'api_http') {
    s.notes.push('A Generic HTTP API dataset calls an API: nothing is stored in Cribl to list or count.');
  } else if (!s.listable) {
    s.notes.push('Cribl doesn\'t list files for this kind. Count events finds its first and last event.');
  }
  return s;
}

/** One listing for every listable dataset: objects, size and write times, and Lake's event hours, per dataset. */
export function summaryObjectsQuery(ids: string[]): string {
  const part = (n: number) => `toint(extract(${kqlString(LAKE_HOUR_RE)}, ${n}, name))`;
  return `.show objects(${ids.map(kqlString).join(', ')})`
    + ` | extend k=${part(1)}*1000000 + ${part(2)}*10000 + ${part(3)}*100 + ${part(4)}`
    + ' | summarize objects=countif(success != false), failed=countif(success == false), bytes=sum(size), largest=max(size),'
    + ' firstWrite=min(lastModified), lastWrite=max(lastModified), firstHour=min(k), lastHour=max(k) by dataset, datasetType';
}

const num = (v: unknown): number | undefined => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
};
const sec = (t: number | undefined) => (t === undefined ? undefined : t > 1e11 ? Math.floor(t / 1000) : t);

/** Adds the listing's rows to the summaries (a new list; datasets the listing left out had no files). */
export function withObjects(list: DatasetSummary[], rows: Record<string, unknown>[], asked: string[]): DatasetSummary[] {
  const by = new Map(rows.map((r) => [String(r.dataset ?? ''), r]));
  return list.map((s) => {
    if (!asked.includes(s.id)) return s;
    const r = by.get(s.id);
    const objects = num(r?.objects) ?? 0;
    if (!r || (objects === 0 && (num(r.failed) ?? 0) === 0)) return { ...s, objects: 0, bytes: 0, empty: s.events ? s.empty : true };
    if (objects === 0) return { ...s, listable: false, notes: [...s.notes, 'Cribl couldn\'t list its files.'] };
    const out: DatasetSummary = { ...s, objects, bytes: num(r.bytes) ?? 0, largest: num(r.largest) ?? 0, empty: false };
    const fw = sec(num(r.firstWrite)), lw = sec(num(r.lastWrite));
    if (fw) out.firstWrite = fw;
    if (lw) out.lastWrite = lw;
    if (out.timeFrom === 'search') return out;
    const fh = hourKeySeconds(num(r.firstHour) ?? NaN), lh = hourKeySeconds(num(r.lastHour) ?? NaN);
    const type = String(r.datasetType ?? s.type ?? '');
    if (fh !== undefined && lh !== undefined) Object.assign(out, { first: fh, last: lh + 3600, timeFrom: 'paths' });
    else if (type !== 'cribl_lake' && fw && lw) Object.assign(out, { first: fw, last: lw, timeFrom: 'objects' });
    return out;
  });
}

/** The exact count over all time (reads every event). */
export function countQuery(id: string): string {
  return searchExtentQuery(`dataset=${kqlString(id)}`);
}

/** Adds an exact count's answer (first and last event, events), which wins over the listing's times. */
export function withCount(s: DatasetSummary, row: Record<string, unknown> | undefined): DatasetSummary {
  const events = num(row?.events) ?? 0;
  if (!events) return { ...s, events: 0, eventsFrom: 'search', empty: true, first: undefined, last: undefined, timeFrom: undefined };
  const f = sec(num(row?.first)), l = sec(num(row?.last));
  return { ...s, events, eventsFrom: 'search', empty: false, ...(f !== undefined ? { first: f } : {}), ...(l !== undefined ? { last: l + 1 } : {}), timeFrom: 'search' };
}

/** Days between the first and last event (or object written), when both are known. */
export function spanDays(s: Pick<DatasetSummary, 'first' | 'last' | 'firstWrite' | 'lastWrite'>): number | undefined {
  const a = s.first ?? s.firstWrite, b = s.last ?? s.lastWrite;
  return a !== undefined && b !== undefined && b > a ? (b - a) / 86_400 : undefined;
}

export interface SummaryFigures {
  days?: number;
  bytesPerDay?: number;
  eventsPerDay?: number;
  /** Bytes as stored per event (compressed, usually). */
  bytesPerEvent?: number;
  avgObject?: number;
  /** Seconds since the newest object was written (or the last event). */
  ageSeconds?: number;
}

export function figures(s: DatasetSummary, nowSec: number): SummaryFigures {
  const days = spanDays(s);
  const out: SummaryFigures = {};
  if (days !== undefined) out.days = days;
  if (days && days >= 1 / 24) {
    if (s.bytes) out.bytesPerDay = s.bytes / days;
    if (s.events) out.eventsPerDay = s.events / days;
  }
  if (s.bytes && s.events) out.bytesPerEvent = s.bytes / s.events;
  if (s.bytes && s.objects) out.avgObject = s.bytes / s.objects;
  const newest = s.lastWrite ?? s.last;
  if (newest !== undefined && newest <= nowSec) out.ageSeconds = nowSec - newest;
  return out;
}

export interface SummaryTotals {
  datasets: number;
  objects?: number;
  bytes?: number;
  first?: number;
  last?: number;
  /** Only when every dataset's events are known. */
  events?: number;
  empty: number;
}

export function totals(list: DatasetSummary[]): SummaryTotals {
  const sum = (k: 'objects' | 'bytes') => (list.some((s) => s[k] !== undefined) ? list.reduce((a, s) => a + (s[k] ?? 0), 0) : undefined);
  const firsts = list.map((s) => s.first).filter((t): t is number => t !== undefined);
  const lasts = list.map((s) => s.last).filter((t): t is number => t !== undefined);
  return {
    datasets: list.length,
    ...(sum('objects') !== undefined ? { objects: sum('objects') } : {}),
    ...(sum('bytes') !== undefined ? { bytes: sum('bytes') } : {}),
    ...(firsts.length ? { first: Math.min(...firsts) } : {}),
    ...(lasts.length ? { last: Math.max(...lasts) } : {}),
    ...(list.length && list.every((s) => s.events !== undefined) ? { events: list.reduce((a, s) => a + (s.events ?? 0), 0) } : {}),
    empty: list.filter((s) => s.empty).length,
  };
}

const iso = (t?: number) => (t === undefined ? '' : new Date(t * 1000).toISOString());

/** One row per dataset, then the totals; times in UTC ISO, sizes in bytes. */
export function summaryCsv(list: DatasetSummary[], nowSec: number): string {
  const head = ['dataset', 'kind', 'type', 'first_event', 'last_event', 'time_from', 'events', 'events_from', 'objects', 'bytes', 'largest_object', 'avg_object', 'oldest_object_written', 'newest_object_written', 'span_days', 'bytes_per_day', 'events_per_day', 'retention_days', 'search_version', 'partitions', 'location', 'description'];
  const row = (s: DatasetSummary) => {
    const f = figures(s, nowSec);
    return [s.id, s.kind, s.type, iso(s.first), iso(s.last), s.timeFrom, s.events, s.eventsFrom, s.objects, s.bytes, s.largest, f.avgObject && Math.round(f.avgObject), iso(s.firstWrite), iso(s.lastWrite),
      f.days !== undefined ? f.days.toFixed(2) : undefined, f.bytesPerDay && Math.round(f.bytesPerDay), f.eventsPerDay && Math.round(f.eventsPerDay), s.retentionDays, s.searchVersion, s.partitions, s.location, s.description];
  };
  const t = totals(list);
  const total = ['Total', `${t.datasets} datasets`, '', iso(t.first), iso(t.last), '', t.events, '', t.objects, t.bytes];
  return [head, ...list.map(row), total].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
