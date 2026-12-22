// New run's estimate of the data (counts or samples, and the storage listing beside them); pure of
// React: the page passes its state setters and its staleness check (sizeGen) in as callbacks.
import { objectsQuery, parseObjects, type ObjectsSummary } from '../../../shared/sources/objects';
import { extentOf, objectsWindow } from '../../../shared/sources/objectsRange';
import { datasetsInQuery } from '../../../shared/plan/query';
import type { SplunkConfig } from '../../../shared/sources/splunk';
import { FULL_COUNT_MAX_SECONDS, NO_OBJECTS_NOTE, estimateFromSamples, fromWindowSamples, looksSparse, objectsWindowNote, sampleWindows, type Estimate, type Sample } from '../../../shared/plan/suggest';
import { errMsg } from '../../../shared/text';
import type { TimeZoneMode } from '../../../shared/types';
import { api } from '../clients';
import { fmtTime } from '../format';
import { recheckSparse } from '../measure';
import { noteQuiet } from '../../../shared/app/bestEffort';

/** The storage listing for one query and range (`key`). */
export interface StorageListing { key: string; s?: ObjectsSummary; error?: string }
/** What the count or the samples found. */
export interface EstimateResult { est?: Estimate; note?: string; sampled: boolean; key: string }

export interface ListingInputs {
  query: string;
  earliest: number;
  latest: number;
  key: string;
  splunkCfg: SplunkConfig | undefined;
  vendorOn: boolean;
  signal: AbortSignal;
  /** False once a newer estimate replaced this one: nothing is reported then. */
  isCurrent: () => boolean;
  onStorage: (s: StorageListing | undefined) => void;
}

/** Starts the storage listing (or reports none) and returns it as a promise. */
export function startListing(i: ListingInputs): Promise<ObjectsSummary | undefined> {
  const { query, earliest, latest, key, splunkCfg, vendorOn, signal, isCurrent, onStorage } = i;
  // Storage objects (Lake, S3 and other object stores): a listing, no data read, so run it alongside.
  const dsIds = splunkCfg || vendorOn ? [] : datasetsInQuery(query).filter((d) => !d.includes('*'));
  // The listing is kept as a promise: sparse samples on a bucket use it instead of counting the whole range.
  let listing: Promise<ObjectsSummary | undefined> = Promise.resolve(undefined);
  if (dsIds.length) {
    onStorage({ key });
    listing = api
      .runAndWait(objectsQuery(dsIds), earliest, latest, 100, 300_000, 1000, signal) // a bucket of a million objects takes about two minutes to list
      .then((r) => { const s = parseObjects(r.rows, dsIds); if (isCurrent()) onStorage({ key, s }); return s; })
      .catch((e: unknown) => { if (isCurrent()) onStorage({ key, error: errMsg(e) }); return undefined; });
  } else onStorage(undefined);
  return listing;
}

export interface EstimateInputs {
  query: string;
  earliest: number;
  latest: number;
  key: string;
  splunkCfg: SplunkConfig | undefined;
  /** The datasets are buckets whose listing can stand in for a whole-range count. */
  bucketOk: boolean;
  tz: TimeZoneMode;
  /** From startListing. */
  listing: Promise<ObjectsSummary | undefined>;
  /** False once a newer estimate replaced this one: it stops and reports nothing. */
  isCurrent: () => boolean;
  /** Counts one window. */
  measure: (earliest: number, latest: number) => Promise<Sample>;
  onEstimate: (e: EstimateResult) => void;
}

/** Counts or samples the range and reports the estimate, unless a newer one replaced it first. */
export async function estimateRange(i: EstimateInputs): Promise<void> {
  const { query, earliest, latest, key, splunkCfg, bucketOk, tz, listing, isCurrent, measure, onEstimate } = i;
  const range = latest - earliest;
  const sampled = range > FULL_COUNT_MAX_SECONDS;
  const windows = sampled ? sampleWindows(earliest, latest) : [{ earliest, latest }];
  const samples: Sample[] = [];
  const errors: string[] = [];
  const queue = [...windows];
  await Promise.all(
    Array.from({ length: Math.min(3, queue.length) }, async () => {
      for (let w = queue.shift(); w; w = queue.shift()) {
        try {
          samples.push(await measure(w.earliest, w.latest));
        } catch (e) {
          errors.push(errMsg(e));
        }
      }
    }),
  );
  if (!isCurrent()) return;
  const enough = sampled ? samples.length >= 2 : samples.length === 1;
  let est = enough ? estimateFromSamples(samples, range) : undefined;
  // Every sample empty (1.3.62): count the whole selected range, so the estimate always reflects it,
  // sparse or not. If the count can't finish, one search that stops at the first event says whether
  // there is anything; if that fails too, the estimate is dropped (sized by time), never "no events".
  let emptyNote: string | undefined;
  // Sparse samples (all or most empty): count the whole selected range instead (1.3.62).
  // On a bucket (S3, Azure Blob, GCS, Security Lake; 1.3.70) the object listing says where the data
  // can be, so the whole range is never counted: a count over months of a Dataset view with mv-expand
  // can take thousands of CPU seconds and still fail. No objects: nothing to count. Objects in part
  // of the range: six samples again, only there.
  let bucketDone = false;
  if (sampled && est && looksSparse(samples) && !splunkCfg && bucketOk) {
    const listed = await listing;
    if (!isCurrent()) return;
    const x = listed ? extentOf(listed) : undefined;
    const w = x ? objectsWindow(x, earliest, latest) : undefined;
    if (x && !x.objects) {
      est = { ...est, events: 0, rate: 0, bytes: 0, peak: 1, coverage: 1 };
      emptyNote = NO_OBJECTS_NOTE;
      bucketDone = true;
    } else if (w) {
      const again: Sample[] = [];
      const q2 = sampleWindows(w.earliest, w.latest);
      await Promise.all(Array.from({ length: 3 }, async () => {
        for (let s2 = q2.shift(); s2; s2 = q2.shift()) {
          try { again.push(await measure(s2.earliest, s2.latest)); } catch (quietErr) {
            noteQuiet('estimate', quietErr); /* a failed sample is left out */ }
        }
      }));
      if (!isCurrent()) return;
      const e2 = again.length >= 2 ? fromWindowSamples(again, w.latest - w.earliest, range) : undefined;
      if (e2) {
        est = e2;
        emptyNote = objectsWindowNote(e2.events, fmtTime(w.earliest, tz).slice(0, 16), fmtTime(w.latest, tz).slice(0, 16));
        bucketDone = true;
      }
    }
  }
  if (sampled && est && looksSparse(samples) && !splunkCfg && !bucketDone) {
    const r = await recheckSparse(api, query, earliest, latest, est, isCurrent);
    if (!isCurrent()) return;
    est = r.est;
    emptyNote = r.note;
  }
  onEstimate({
    est,
    sampled,
    key,
    note: emptyNote ?? (est
      ? errors.length ? `${errors.length} of ${windows.length} samples failed, so the estimate is less certain.` : undefined
      : `Couldn't count events (${errors[0] ?? 'no result'}), so this is based on the time range only.`),
  });
}
