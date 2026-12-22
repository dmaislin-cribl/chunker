// 1.3.134 Compare runs: rows per measure and setting, what differs, the best speed, and the headline.
import { describe, expect, it } from 'vitest';
import { compareHeadline, compareRuns } from '../shared/run/compareRuns';
import { createRun } from '../shared/run/runs';
import type { Run } from '../shared/types';
import { config } from './helpers';

const done = (id: string, name: string, chunkMs: number, over = {}): Run => {
  const r = createRun(config({ name, ...over }), 'backend', id, 0);
  r.status = 'completed';
  r.startedAt = 0;
  r.finishedAt = chunkMs * r.chunks.length;
  r.chunks = r.chunks.map((c, i) => ({ ...c, status: 'completed', attempts: 1, startedAt: i * chunkMs, completedAt: (i + 1) * chunkMs, eventCount: 1000 }));
  return r;
};

describe('compareRuns', () => {
  it('marks what differs and the best speed', () => {
    const a = done('a', 'slow', 600_000);
    const b = done('b', 'fast', 60_000, { concurrency: 6 });
    const rows = compareRuns([a, b], 10_000_000);
    const took = rows.find((r) => r.label === 'Took')!;
    expect(took.differs).toBe(true);
    expect(took.best).toBe(1);
    expect(rows.find((r) => r.label === 'Parallel searches')!.values).toEqual(['2', '6']);
    expect(rows.find((r) => r.label === 'Query')!.differs).toBe(false);
    expect(rows.find((r) => r.label === 'Events found')!.values).toEqual(['3,000', '3,000']);
    const h = compareHeadline([a, b], rows, 10_000_000);
    expect(h).toContain('"fast" was fastest, 10.0× faster');
    expect(h).toContain('parallel searches');
  });
});
