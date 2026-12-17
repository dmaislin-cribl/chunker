// Fitting the run's range to a bucket's objects (1.3.69).
import { describe, expect, it } from 'vitest';
import { bucketCheckable, extentOf, objectsExtentQuery, parseExtent, rangeAdvice, rangeAdviceText } from '../shared/objectsRange.ts';
import { parseObjects } from '../shared/objects.ts';

const DAY = 86_400;
const apr13 = 1_776_046_920; // 2026-04-13 02:22 UTC, the oldest CloudTrail object live
const dec17 = 1_797_530_000;
const iso = (s: number) => new Date(s * 1000).toISOString().slice(0, 16).replace('T', ' ');

describe('objects range', () => {
  it('only checks bucket datasets and Dataset views', () => {
    expect(bucketCheckable(['s3'])).toBe(true);
    expect(bucketCheckable(['dataset_view', 'gcs', 'azure_blob', 'amazon_security_lake'])).toBe(true);
    expect(bucketCheckable(['cribl_lake'])).toBe(false);
    expect(bucketCheckable(['s3', 'cribl_search'])).toBe(false);
    expect(bucketCheckable([undefined])).toBe(false);
    expect(bucketCheckable([])).toBe(false);
  });
  it('lists bucket objects only and reads the oldest and newest written', () => {
    expect(objectsExtentQuery(['CloudTrail_Expanded'])).toBe('.show objects("CloudTrail_Expanded") | where success != false and datasetType in ("s3", "azure_blob", "gcs", "amazon_security_lake") | summarize objects=count(), first=min(lastModified), last=max(lastModified)');
    expect(parseExtent({ objects: 3, first: apr13, last: dec17 })).toEqual({ objects: 3, first: apr13, last: dec17 });
    expect(parseExtent({ objects: 3, first: apr13 * 1000, last: dec17 * 1000 })).toEqual({ objects: 3, first: apr13, last: dec17 });
    expect(parseExtent({ objects: 0 })).toEqual({ objects: 0 });
    const s = parseObjects([{ dataset: 'CloudTrail_Expanded', datasetType: 's3', objects: 5, bytes: 9, largest: 3, failed: 0, first: apr13, last: dec17 }, { dataset: 'lake', datasetType: 'cribl_lake', objects: 9, first: 1, last: 2 }], ['CloudTrail_Expanded', 'lake']);
    expect(extentOf(s)).toEqual({ objects: 5, first: apr13, last: dec17 });
  });
  it('offers the bucket\'s range when the selected one has no objects', () => {
    const a = rangeAdvice({ objects: 0 }, { objects: 1_060_380, first: apr13, last: dec17 }, 1_734_393_600, 1_765_929_600, dec17 + 60)!;
    expect(a.kind).toBe('empty');
    expect(iso(a.earliest!)).toBe('2026-04-12 00:00');
    expect(a.latest!).toBeLessThanOrEqual(dec17 + 60);
    expect(rangeAdviceText(a, iso).text).toMatch(/holds 1,060,380 objects, written between 2026-04-13 02:22 and .*Use 2026-04-12 00:00 to/);
    expect(rangeAdvice({ objects: 0 }, undefined, 0, DAY, DAY)).toBeUndefined();
    expect(rangeAdvice({ objects: 0 }, { objects: 0 }, 0, DAY, DAY)?.kind).toBe('none');
  });
  it('trims a range much wider than its objects, and leaves a close one alone', () => {
    const a = rangeAdvice({ objects: 9, first: apr13, last: dec17 }, undefined, 1_734_393_600, dec17 + 3600, dec17 + 3600)!;
    expect(a.kind).toBe('narrower');
    expect(iso(a.earliest!)).toBe('2026-04-12 00:00');
    expect(rangeAdvice({ objects: 9, first: apr13, last: dec17 }, undefined, apr13 - 2 * 3600, dec17 + 3600, dec17 + 3600)).toBeUndefined();
  });
});
