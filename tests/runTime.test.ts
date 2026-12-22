// Runs page "Run time" (1.3.57): the real start-to-finish time, not the searches' time added up.
import { describe, expect, it } from 'vitest';
import { totals, unionMs, type SummaryStats } from '../shared/run/runStats';

const MIN = 60_000;
const stats = (p: Partial<SummaryStats>): SummaryStats => ({ chunks: 60, done: 60, failed: 0, measured: 0, searchMs: 0, windowSec: 3600, reruns: 0, ...p });
const sum = (id: string, createdAt: number, finishedAt: number | undefined, st: Partial<SummaryStats>, status = 'completed') =>
  ({ id, name: id, createdAt, finishedAt, status, delivery: 'search', stats: stats(st) }) as never;

describe('run time', () => {
  it('counts overlapping time once', () => {
    expect(unionMs([[0, 10], [5, 20], [30, 40]])).toBe(30);
    expect(unionMs([])).toBe(0);
  });

  it('reports 32m for a run whose 60 parallel searches added up to 1h 10m', () => {
    const t = totals([sum('a', 0, 32 * MIN, { searchMs: 70 * MIN, startedAt: 0, elapsedMs: 32 * MIN })], 'all', 40 * MIN);
    expect(t.wallMs).toBe(32 * MIN);
    expect(t.searchMs).toBe(70 * MIN);
    expect(t.longest).toEqual({ id: 'a', name: 'a', ms: 32 * MIN });
  });

  it('adds runs one after another, overlaps once, and a running run up to now', () => {
    const t = totals([
      sum('a', 0, 10 * MIN, {}),
      sum('b', 5 * MIN, 20 * MIN, {}),
      sum('c', 30 * MIN, undefined, {}, 'running'),
      sum('d', 0, undefined, {}, 'waiting_to_start'),
    ], 'all', 35 * MIN);
    expect(t.wallMs).toBe(25 * MIN);
    expect(t.timed).toBe(3);
    expect(t.longest?.id).toBe('b');
  });
});
