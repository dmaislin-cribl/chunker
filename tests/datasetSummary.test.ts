import { describe, expect, it } from 'vitest';
import type { SearchDataset } from '../shared/api';
import { baseSummary, countQuery, figures, summaryCsv, summaryObjectsQuery, totals, withCount, withObjects } from '../shared/sources/datasetSummary';

const ds = (d: Partial<SearchDataset> & { id: string }): SearchDataset => ({ lakehouse: false, migratable: false, ...d });
const H = 3600;
const T0 = Date.UTC(2026, 10, 1) / 1000;

describe('dataset summary', () => {
  const lake = ds({ id: 'fw', type: 'cribl_lake', searchVersion: 'v2' });
  const s3 = ds({ id: 'ct', type: 's3', bucket: 'acme-trail', path: '/AWSLogs/${accountId}/CloudTrail/${region}/${year}/${month}/${day}' });
  const lh = ds({ id: 'lh', type: 'cribl_search', lakehouse: true, engine: 'e1', retentionDays: 30, minEventTime: T0 * 1000, maxEventTime: (T0 + 10 * 86_400) * 1000, totalEventCount: 5_000_000 });
  const view = ds({ id: 'v', type: 'dataset_view', view: true, query: 'dataset="ct" | mv-expand Records' });
  const http = ds({ id: 'api', type: 'api_http', provider: 'p1' });

  it('takes the free facts from the dataset list, and Lakehouse its own figures', () => {
    const [a, b, c, d, e] = [lake, s3, lh, view, http].map((x) => baseSummary(x, { fw: 365 }));
    expect(a).toMatchObject({ kind: 'Cribl Lake', retentionDays: 365, searchVersion: 'v2', listable: true, countable: true });
    expect(b).toMatchObject({ location: 's3://acme-trail/AWSLogs/${accountId}/CloudTrail/${region}/${year}/${month}/${day}', listable: true });
    expect(b!.partitions).toBeTruthy();
    expect(c).toMatchObject({ location: 'Engine e1', retentionDays: 30, first: T0, last: T0 + 10 * 86_400, timeFrom: 'stats', events: 5_000_000, eventsFrom: 'stats', listable: false, countable: false });
    expect(d).toMatchObject({ kind: 'Dataset view', location: 'dataset="ct" | mv-expand Records', listable: true, countable: true });
    expect(e).toMatchObject({ listable: false, countable: false });
    expect(e!.notes.join(' ')).toMatch(/calls an API/);
  });

  it('lists every listable dataset in one search, per dataset, with Lake event hours', () => {
    const q = summaryObjectsQuery(['fw', 'ct']);
    expect(q).toMatch(/^\.show objects\("fw", "ct"\) \| extend k=/);
    expect(q).toMatch(/firstHour=min\(k\), lastHour=max\(k\) by dataset, datasetType$/);
    expect(countQuery('ct')).toBe('dataset="ct" | summarize first=min(_time), last=max(_time), events=count()');
  });

  it('reads the listing: Lake times from the paths, buckets from write times, nothing listed = empty', () => {
    const base = [lake, s3, view].map((x) => baseSummary(x));
    const rows = [
      { dataset: 'fw', datasetType: 'cribl_lake', objects: 96, failed: 0, bytes: 9_600_000, largest: 200_000, firstWrite: T0 + 600, lastWrite: T0 + 2 * 86_400, firstHour: 2026110100, lastHour: 2026110223 },
      { dataset: 'ct', datasetType: 's3', objects: 1000, failed: 0, bytes: 18_000_000, largest: 60_000, firstWrite: (T0 + 290) * 1000, lastWrite: T0 + 86_400 },
    ];
    const [a, b, c] = withObjects(base, rows, ['fw', 'ct', 'v']);
    expect(a).toMatchObject({ objects: 96, bytes: 9_600_000, first: T0, last: Date.UTC(2026, 10, 2, 23) / 1000 + H, timeFrom: 'paths', lastWrite: T0 + 2 * 86_400 });
    expect(b).toMatchObject({ objects: 1000, first: T0 + 290, last: T0 + 86_400, timeFrom: 'objects' });
    expect(c).toMatchObject({ objects: 0, bytes: 0, empty: true });
    const f = figures(a!, T0 + 3 * 86_400);
    expect(f.avgObject).toBe(100_000);
    expect(f.days).toBeCloseTo(2, 5);
    expect(f.bytesPerDay).toBeCloseTo(4_800_000, 0);
    expect(f.ageSeconds).toBe(86_400);
  });

  it('an exact count wins over the listing and makes the totals whole', () => {
    let list = withObjects([lake, lh].map((x) => baseSummary(x)), [{ dataset: 'fw', objects: 4, failed: 0, bytes: 400, firstHour: 2026110100, lastHour: 2026110100 }], ['fw']);
    expect(totals(list).events).toBeUndefined();
    list = [withCount(list[0]!, { first: (T0 + 5) * 1000, last: T0 + 50, events: 1234 }), list[1]!];
    expect(list[0]).toMatchObject({ events: 1234, eventsFrom: 'search', first: T0 + 5, last: T0 + 51, timeFrom: 'search' });
    const t = totals(list);
    expect(t).toMatchObject({ datasets: 2, events: 5_001_234, objects: 4, bytes: 400, first: T0, last: T0 + 10 * 86_400 });
    expect(withCount(list[0]!, { events: 0 })).toMatchObject({ empty: true, events: 0 });
    expect(figures(list[0]!, T0).bytesPerEvent).toBeCloseTo(400 / 1234);
  });

  it('a Lakehouse row in the listing (success=false) leaves it unlisted', () => {
    const [x] = withObjects([baseSummary(view)], [{ dataset: 'v', objects: 0, failed: 3 }], ['v']);
    expect(x).toMatchObject({ listable: false });
    expect(x!.notes.join(' ')).toMatch(/couldn't list/);
  });

  it('CSV: one row per dataset, the totals, UTC times, and safe cells', () => {
    const list = [baseSummary(lh), baseSummary(ds({ id: 'x', type: 'cribl_lake', description: '=HYPERLINK("bad")' }))];
    const csv = summaryCsv(list, T0).split('\r\n');
    expect(csv[0]).toMatch(/^dataset,kind,type,first_event,last_event/);
    expect(csv[1]).toContain('2026-11-01T00:00:00.000Z');
    expect(csv[2]).toContain(`"'=HYPERLINK(""bad"")"`);
    expect(csv[3]).toMatch(/^Total,2 datasets/);
  });
});
