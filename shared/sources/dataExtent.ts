// Where a dataset's data starts and ends (1.3.83), so "All time" can mean the data's own range and a
// run doesn't search years of empty windows. The cheapest way per kind, all checked live 2026-12-18:
//  - Lakehouse (cribl_search): the dataset list already carries minEventTime / maxEventTime (ms) and
//    totalEventCount. Free.
//  - Cribl Lake: `.show objects('<id>')` lists the objects without reading them, and each object's path
//    holds its event hour, as `…-2026/ab-12/bd-18/bd-10/…` (year, month, day, hour, each segment after a
//    two-letter prefix). Live: 96 objects, hours 2026-12-17 11 … 2026-12-18 10, and the dataset's true
//    min(_time) was 2026-12-17T11:00:00Z. 1.5 s.
//  - Buckets (S3, Azure Blob, GCS, Amazon Security Lake): the oldest and newest object written
//    (shared/sources/objectsRange.ts), less a day before, since objects are written shortly after the events.
//  - Anything else Cribl stores: `summarize min(_time), max(_time)` over all time (live: 2.7M Lake
//    events in 3 s). Used only when asked, never automatically, because it reads every event.
// Splunk, other tools, Generic HTTP API datasets and Edge sources have no All time: their data isn't
// Cribl's to list, and an all-time search would ask the remote side for everything.
// Pure apart from the `CriblApi` calls in `findExtent`.

import type { CriblApi, SearchDataset } from '../api.js';
import { BUCKET_TYPES, objectsExtentQuery, parseExtent } from './objectsRange.js';
import { kqlString } from '../plan/query.js';

export type ExtentMethod = 'lakehouse' | 'lake' | 'bucket' | 'search' | 'collector';

export interface DataExtent {
  /** Epoch seconds of the first and last event (bucket: first object written, less a day). */
  first?: number;
  last?: number;
  /** Events, when the source says (Lakehouse, a search). */
  events?: number;
  method: ExtentMethod;
  /** Nothing stored at all. */
  empty?: boolean;
}

const LAKEHOUSE = /^(cribl_search|cribl_local)$/;

/** How to find a dataset's extent, or undefined when All time isn't offered for it. */
export function extentMethod(ds: Pick<SearchDataset, 'type' | 'view'> & { minEventTime?: number }): ExtentMethod | undefined {
  const t = ds.type ?? '';
  if (LAKEHOUSE.test(t)) return ds.minEventTime !== undefined ? 'lakehouse' : 'search';
  if (t === 'cribl_lake') return 'lake';
  if ((BUCKET_TYPES as readonly string[]).includes(t)) return 'bucket';
  return undefined;
}

/** Why All time isn't offered for these datasets, or undefined when it is. */
export function allTimeBlocked(datasets: Array<Pick<SearchDataset, 'id' | 'type' | 'view'> & { minEventTime?: number }>): string | undefined {
  if (!datasets.length) return 'Pick a dataset first.';
  const no = datasets.filter((d) => !extentMethod(d));
  if (!no.length) return undefined;
  return `All time is for Cribl Lake, Lakehouse and bucket datasets (S3, Azure Blob, GCS), where the app can find the first event without reading everything; ${no.map((d) => d.id).join(', ')} ${no.length === 1 ? 'isn\'t one' : 'aren\'t'}.`;
}

/** Lake objects by event hour: the earliest and latest hour key (yyyymmddhh) in the object paths. */
/** A Lake object path's event hour: year, month, day, hour, each segment after a two-letter prefix. */
export const LAKE_HOUR_RE = '-([0-9]{4})/[a-z]+-([0-9]{2})/[a-z]+-([0-9]{2})/[a-z]+-([0-9]{2})/';

export function lakeExtentQuery(datasetIds: string[]): string {
  const part = (n: number) => `toint(extract(${kqlString(LAKE_HOUR_RE)}, ${n}, name))`;
  return `.show objects(${datasetIds.map(kqlString).join(', ')}) | where success != false`
    + ` | extend k=${part(1)}*1000000 + ${part(2)}*10000 + ${part(3)}*100 + ${part(4)}`
    + ' | summarize objects=count(), first=min(k), last=max(k)';
}

/** An hour key (yyyymmddhh, UTC) as epoch seconds. */
export function hourKeySeconds(k: number): number | undefined {
  if (!Number.isFinite(k) || k < 1970010100) return undefined;
  const y = Math.floor(k / 1e6), m = Math.floor(k / 1e4) % 100, d = Math.floor(k / 100) % 100, h = k % 100;
  if (m < 1 || m > 12 || d < 1 || d > 31 || h > 23) return undefined;
  return Date.UTC(y, m - 1, d, h) / 1000;
}

export function parseLakeExtent(row: Record<string, unknown> | undefined): DataExtent {
  const n = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v ? Number(v) : NaN);
  const objects = n(row?.objects);
  const first = hourKeySeconds(n(row?.first));
  const last = hourKeySeconds(n(row?.last));
  if (!objects) return { method: 'lake', empty: true };
  return { method: 'lake', ...(first !== undefined ? { first } : {}), ...(last !== undefined ? { last: last + 3600 } : {}) };
}

/** A min/max over all time: the fallback, and the check for kinds with no listing. */
export function searchExtentQuery(query: string): string {
  return `${query.trim()} | summarize first=min(_time), last=max(_time), events=count()`;
}

export function parseSearchExtent(row: Record<string, unknown> | undefined, method: ExtentMethod = 'search'): DataExtent {
  const n = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v ? Number(v) : NaN);
  const events = n(row?.events);
  if (!events) return { method, empty: true, events: 0 };
  const sec = (t: number) => (t > 1e11 ? t / 1000 : t);
  const first = n(row?.first), last = n(row?.last);
  return { method, events, ...(Number.isFinite(first) ? { first: sec(first) } : {}), ...(Number.isFinite(last) ? { last: sec(last) + 1 } : {}) };
}

/** The extents of several datasets together: the earliest first and the latest last. */
export function combineExtents(list: DataExtent[]): DataExtent | undefined {
  if (!list.length) return undefined;
  const full = list.filter((x) => !x.empty);
  const firsts = full.map((x) => x.first).filter((t): t is number => t !== undefined);
  const lasts = full.map((x) => x.last).filter((t): t is number => t !== undefined);
  const events = list.every((x) => x.events !== undefined) ? list.reduce((a, x) => a + (x.events ?? 0), 0) : undefined;
  const method = list.length === 1 ? list[0]!.method : list.every((x) => x.method === list[0]!.method) ? list[0]!.method : 'search';
  if (!full.length) return { method, empty: true, ...(events !== undefined ? { events } : {}) };
  return { method, ...(firsts.length ? { first: Math.min(...firsts) } : {}), ...(lasts.length ? { last: Math.max(...lasts) } : {}), ...(events !== undefined ? { events } : {}) };
}

/**
 * Each dataset's extent the cheapest way (see the top). `search` runs only when `allowSearch` (it reads
 * every event); without it such a dataset makes the whole answer undefined.
 */
export async function findExtent(api: Pick<CriblApi, 'runAndWait'>, datasets: SearchDataset[], opts: { allowSearch?: boolean; nowSec?: number; timeoutMs?: number; signal?: AbortSignal } = {}): Promise<DataExtent | undefined> {
  const now = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const timeout = opts.timeoutMs ?? 180_000;
  const out: DataExtent[] = [];
  const lake = datasets.filter((d) => extentMethod(d) === 'lake').map((d) => d.id);
  const bucket = datasets.filter((d) => extentMethod(d) === 'bucket').map((d) => d.id);
  for (const d of datasets) {
    const m = extentMethod(d);
    if (!m) return undefined;
    if (m === 'lakehouse') {
      const ev = d.totalEventCount;
      if (ev === 0) out.push({ method: 'lakehouse', empty: true, events: 0 });
      else out.push({ method: 'lakehouse', first: Math.floor(d.minEventTime! / 1000), ...(d.maxEventTime !== undefined ? { last: Math.ceil(d.maxEventTime / 1000) } : {}), ...(ev !== undefined ? { events: ev } : {}) });
    } else if (m === 'search') {
      if (!opts.allowSearch) return undefined;
      const r = await api.runAndWait(searchExtentQuery(`dataset=${kqlString(d.id)}`), 0, now, 1, timeout, undefined, opts.signal);
      out.push(parseSearchExtent(r.rows[0]));
    }
  }
  if (lake.length) {
    const r = await api.runAndWait(lakeExtentQuery(lake), 0, now, 1, timeout, undefined, opts.signal);
    const x = parseLakeExtent(r.rows[0]);
    // Objects whose paths carry no hour (a custom partition): count the events instead, if allowed.
    if (!x.empty && x.first === undefined) {
      if (!opts.allowSearch) return undefined;
      const q = lake.length === 1 ? `dataset=${kqlString(lake[0]!)}` : `(${lake.map((id) => `dataset=${kqlString(id)}`).join(' or ')})`;
      out.push(parseSearchExtent((await api.runAndWait(searchExtentQuery(q), 0, now, 1, timeout, undefined, opts.signal)).rows[0]));
    } else out.push(x);
  }
  if (bucket.length) {
    const r = await api.runAndWait(objectsExtentQuery(bucket), 0, now, 1, timeout, undefined, opts.signal);
    const x = parseExtent(r.rows[0]);
    out.push(x.objects ? { method: 'bucket', ...(x.first !== undefined ? { first: x.first - 86_400 } : {}), ...(x.last !== undefined ? { last: x.last } : {}) } : { method: 'bucket', empty: true });
  }
  return combineExtents(out);
}

/** All time as a run range: the first event's hour through `end` (now, settled, from the page). */
export function allTimeRange(x: DataExtent, end: number): { earliest: number; latest: number } | undefined {
  if (x.empty || x.first === undefined) return undefined;
  const earliest = Math.floor(x.first / 3600) * 3600;
  return earliest < end ? { earliest, latest: end } : undefined;
}

/**
 * A range that starts well before the data (more than a day, or more than a tenth of the range):
 * where to start instead (the first event's hour). Undefined when the range is fine.
 */
export function trimStart(x: DataExtent | undefined, earliest: number, latest: number): number | undefined {
  if (!x || x.empty || x.first === undefined) return undefined;
  const start = Math.floor(x.first / 3600) * 3600;
  if (start <= earliest || start >= latest) return undefined;
  const lead = start - earliest;
  return lead > 86_400 || lead > (latest - earliest) / 10 ? start : undefined;
}

export const METHOD_TEXT: Record<ExtentMethod, string> = {
  lakehouse: 'from the Lakehouse dataset\'s own statistics',
  lake: 'from the Lake objects\' hours, without reading them',
  bucket: 'from the oldest object in the bucket, less a day',
  search: 'from a search over all time',
  collector: 'from the oldest folder the Collector lists, without reading the files',
};

/** What finding the first event does for these datasets, while it runs (1.3.87). */
export function findingText(datasets: Array<Pick<SearchDataset, 'type' | 'view'> & { minEventTime?: number }>): string {
  const m = new Set(datasets.map((d) => extentMethod(d)));
  const parts: string[] = [];
  if (m.has('lake')) parts.push('listing the Lake objects and reading the hour in each path (no events are read; about a minute per 500,000 objects)');
  if (m.has('bucket')) parts.push('listing the bucket for its oldest object (no events are read; about 2 minutes per million objects)');
  if (m.has('lakehouse')) parts.push('reading the Lakehouse dataset\'s own statistics');
  if (m.has('search')) parts.push('searching every event\'s time once');
  return parts.join('; ');
}
