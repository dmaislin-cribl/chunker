// The run page's summary (1.3.97): Source → Time range → Destination, in full.
import { describe, expect, it } from 'vitest';
import { runSummary, spanWords } from '../shared/run/runSummary.ts';
import { createRun } from '../shared/run/runs.ts';
import { config } from './helpers.ts';

const fmt = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 19).replace('T', ' ');
const H = 3600;

describe('the run summary', () => {
  it('an export to a Lake dataset: the dataset, the whole range with its zone, and the dataset written to, untruncated', () => {
    const earliest = Date.UTC(2026, 3, 11, 22) / 1000;
    const latest = Date.UTC(2026, 11, 19, 10) / 1000;
    const run = createRun(config({
      query: 'dataset="CloudTrail_V2"', earliest, latest, chunkSeconds: 12 * H, chunkLabel: '12 hours', timeZone: 'utc',
      delivery: 'export', export: { kind: 'lake', datasetId: 'CloudTrailProdRun_NoBreaking_2026121915', lakeId: 'default', tag: true },
    }), 'backend', 'r1', 0);
    const s = runSummary(run, fmt);
    expect(s.source).toEqual({ names: ['CloudTrail_V2'], note: 'Cribl Search dataset' });
    expect(s.range).toEqual({ from: '2026-04-11 22:00:00', to: '2026-12-19 10:00:00', tz: 'UTC', span: '252 days', chunks: '503 chunks of 12 hours' });
    expect(s.destination.items).toEqual([{ label: 'Lake: CloudTrailProdRun_NoBreaking_2026121915', kind: 'lake' }]);
    expect(s.destination.note).toBe('written to the Lake dataset as each chunk finishes (Lake default)');
  });

  it('shows the query when it does more than name the dataset; search runs stay in history', () => {
    const run = createRun(config({ query: 'dataset="fw" | where action="deny"', earliest: 0, latest: 36 * H, chunkSeconds: H, chunkLabel: '1 hour', timeZone: 'local' }), 'backend', 'r2', 0);
    const s = runSummary(run, fmt);
    expect(s.source.query).toBe('dataset="fw" | where action="deny"');
    expect(s.source.note).toBe('Cribl Search dataset, with this query');
    expect(s.range.tz).toBe('Local');
    expect(s.range.span).toBe('36 hours');
    expect(s.destination.items[0]).toMatchObject({ kind: 'history' });
  });

  it('says how long a range is', () => {
    expect(spanWords(45 * 60)).toBe('45 minutes');
    expect(spanWords(3 * 86_400 + 5 * H)).toBe('3 days 5 hours');
    expect(spanWords(252 * 86_400)).toBe('252 days');
  });
});
