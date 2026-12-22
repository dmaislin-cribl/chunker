// 1.3.108: running chunks show about how far they've got, from this run's finished chunks.
import { describe, expect, it } from 'vitest';
import { MAX_PERCENT, chunkPercent, percentText, typicalChunkMs } from '../shared/run/chunkProgress.ts';

const done = (span: number, ms: number) => ({ status: 'completed' as const, earliest: 0, latest: span, criblMs: ms });

describe('chunk progress', () => {
  it('takes the median time of finished chunks the same length', () => {
    expect(typicalChunkMs([done(3600, 8000), done(3600, 10_000), done(3600, 30_000), done(1800, 1)], 3600)).toBe(10_000);
  });
  it('scales by length when too few match (split halves), and needs a few samples', () => {
    expect(typicalChunkMs([done(3600, 8000), done(3600, 8000), done(3600, 8000)], 1800)).toBe(4000);
    expect(typicalChunkMs([done(3600, 8000), done(3600, 8000)], 3600)).toBeUndefined();
    expect(typicalChunkMs([{ status: 'running', earliest: 0, latest: 3600 }, done(3600, 8000)] as never, 3600)).toBeUndefined();
  });
  it('never says done while running, and says when it runs long', () => {
    expect(chunkPercent(5000, 10_000)).toEqual({ percent: 50, slow: false, typicalMs: 10_000 });
    expect(chunkPercent(9900, 10_000)!.percent).toBe(MAX_PERCENT);
    expect(chunkPercent(0, 10_000)!.percent).toBe(1);
    const slow = chunkPercent(25_000, 10_000)!;
    expect(slow.slow).toBe(true);
    expect(percentText(slow, (ms) => `${ms / 1000}s`)).toBe('longer than usual (about 10s)');
    expect(percentText(chunkPercent(5000, 10_000)!, String)).toBe('about 50%');
    expect(chunkPercent(5000, undefined)).toBeUndefined();
  });
});
