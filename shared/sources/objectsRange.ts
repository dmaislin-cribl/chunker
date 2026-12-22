// Where a bucket's objects are (1.3.69): fit the run's time range to the objects in an S3, Azure Blob,
// Google Cloud Storage or Amazon Security Lake bucket. `.show objects` lists the objects Cribl would read
// for a time range (it filters them by the dataset's path, so a range with nothing stored lists nothing)
// without reading them. Each object has `lastModified`, when it was written (live 2026-12-17: epoch
// seconds; `_time` is the listing's own time). Events are written shortly after they happen, so the
// oldest and newest `lastModified`, with a day's margin before, bracket the data. Cribl Lake is left out:
// its objects are written when the data is exported to Lake, which can be long after the events.
// Pure, for tests (tests/objectsRange.test.ts).

import { kqlString } from '../plan/query.js';
import type { ObjectsSummary } from './objects.js';
import { numText } from '../text.js';

/** Dataset types whose objects sit in a bucket written as the data arrives. */
export const BUCKET_TYPES = ['s3', 'azure_blob', 'gcs', 'amazon_security_lake'] as const;

/** Whether the run's datasets can be checked: bucket datasets, or Dataset views (Cribl lists the bucket behind them). */
export const bucketCheckable = (types: (string | undefined)[]) =>
  types.length > 0 && types.every((t) => !!t && ((BUCKET_TYPES as readonly string[]).includes(t) || t === 'dataset_view'));

/** Counts the bucket objects for the searched range, with the oldest and newest written. */
export function objectsExtentQuery(datasetIds: string[]): string {
  return `.show objects(${datasetIds.map(kqlString).join(', ')}) | where success != false and datasetType in (${BUCKET_TYPES.map((t) => `"${t}"`).join(', ')})`
    + ' | summarize objects=count(), first=min(lastModified), last=max(lastModified)';
}

export interface ObjectsExtent {
  objects: number;
  /** Oldest and newest lastModified, epoch seconds. */
  first?: number;
  last?: number;
}

const num = (v: unknown) => {
  const n = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) ? n : undefined;
};

export function parseExtent(row: Record<string, unknown> | undefined): ObjectsExtent {
  const objects = num(row?.objects) ?? 0;
  const first = num(row?.first);
  const last = num(row?.last);
  // lastModified in ms on some providers: bring it to seconds.
  const sec = (t: number | undefined) => (t === undefined ? undefined : t > 1e11 ? t / 1000 : t);
  return { objects, ...(objects && first !== undefined ? { first: sec(first) } : {}), ...(objects && last !== undefined ? { last: sec(last) } : {}) };
}

/** The bucket objects in the estimate's listing (shared/sources/objects.ts), combined across datasets. */
export function extentOf(s: ObjectsSummary): ObjectsExtent {
  const b = s.datasets.filter((d) => d.type && (BUCKET_TYPES as readonly string[]).includes(d.type) && d.objects > 0);
  const objects = b.reduce((a, d) => a + d.objects, 0);
  const firsts = b.map((d) => d.first).filter((t): t is number => t !== undefined);
  const lasts = b.map((d) => d.last).filter((t): t is number => t !== undefined);
  return { objects, ...(firsts.length ? { first: Math.min(...firsts) } : {}), ...(lasts.length ? { last: Math.max(...lasts) } : {}) };
}

export interface RangeAdvice {
  /** empty: no objects in the range; narrower: the objects cover much less than the range; none: the bucket is empty. */
  kind: 'empty' | 'narrower' | 'none';
  earliest?: number;
  latest?: number;
  /** Oldest and newest object written, for the words. */
  first?: number;
  last?: number;
  objects: number;
}

const DAY = 86_400;
const HOUR = 3600;

/**
 * Whether to offer a better range. `inRange` is the listing over the selected range; `allTime` the
 * listing over all time, read only when the range has none. The suggestion starts a day before the
 * oldest object's day (events come before their file) and ends at the end of the newest object's hour,
 * never after `nowSec`. It is offered only when it trims at least a day and a tenth of the range.
 */
export function rangeAdvice(inRange: ObjectsExtent, allTime: ObjectsExtent | undefined, earliest: number, latest: number, nowSec: number,
  /** The start of the day a time falls in, in the run's zone (default UTC). */
  dayStart: (sec: number) => number = (sec) => Math.floor(sec / DAY) * DAY,
  /** The range may end no later than this many seconds before now (quick ranges' settle time). */
  settle = 300): RangeAdvice | undefined {
  const fit = (x: ObjectsExtent) => ({
    earliest: dayStart(x.first! - DAY),
    latest: Math.min(Math.ceil(x.last! / HOUR) * HOUR + HOUR, Math.floor((nowSec - settle) / 60) * 60),
  });
  if (!inRange.objects) {
    if (!allTime) return undefined;
    if (!allTime.objects || allTime.first === undefined || allTime.last === undefined) return { kind: 'none', objects: 0 };
    return { kind: 'empty', ...fit(allTime), first: allTime.first, last: allTime.last, objects: allTime.objects };
  }
  if (inRange.first === undefined || inRange.last === undefined) return undefined;
  const f = fit(inRange);
  const e = Math.max(earliest, f.earliest);
  const l = Math.min(latest, Math.max(f.latest, e + HOUR));
  const trimmed = (e - earliest) + (latest - l);
  if (trimmed < DAY || trimmed < (latest - earliest) * 0.1) return undefined;
  return { kind: 'narrower', earliest: e, latest: l, first: inRange.first, last: inRange.last, objects: inRange.objects };
}

/** The part of [earliest, latest) where the objects are: a day before the oldest to an hour after the newest. */
export function objectsWindow(x: ObjectsExtent, earliest: number, latest: number): { earliest: number; latest: number } | undefined {
  if (x.first === undefined || x.last === undefined) return undefined;
  const e = Math.max(earliest, Math.floor(x.first) - DAY);
  const l = Math.min(latest, Math.ceil(x.last) + HOUR);
  return l > e ? { earliest: e, latest: l } : undefined;
}

/** Plain words for the advice; `fmt` writes a time in the run's zone. */
export function rangeAdviceText(a: RangeAdvice, fmt: (sec: number) => string): { title: string; text: string } {
  const n = numText(a.objects);
  if (a.kind === 'none') return { title: 'The bucket has no objects', text: 'Cribl lists no stored objects for this dataset at all, so the run would find nothing. Check the dataset\'s bucket and path.' };
  const written = `written between ${fmt(a.first!)} and ${fmt(a.last!)}`;
  const use = `${fmt(a.earliest!)} to ${fmt(a.latest!)}`;
  if (a.kind === 'empty') {
    return {
      title: 'No objects in the bucket for this time range',
      text: `The run would search it and find nothing. The bucket holds ${n} objects, ${written}. Use ${use} instead (a day before the oldest, so its first events are included)?`,
    };
  }
  return {
    title: 'The bucket\'s objects cover only part of this range',
    text: `The ${n} objects Cribl lists for this range were ${written}, so the rest of the range would be searched for nothing. Use ${use} instead (a day before the oldest, so its first events are included)?`,
  };
}
