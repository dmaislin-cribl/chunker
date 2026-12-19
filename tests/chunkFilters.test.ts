// 1.3.102: the run page's chunk filters combine (shown: chunks matching any chosen filter).
import { describe, expect, it } from 'vitest';
import { defaultChunkFilters, passesChunkFilters, toggleChunkFilter, type ChunkFilterId } from '../src/lib/chunkFilters.ts';

type Row = { status: string; attempts: number };
const tests: Record<ChunkFilterId, (r: Row) => boolean> = {
  all: () => true,
  active: (r) => r.status === 'running',
  failed: (r) => r.status === 'failed',
  waiting: (r) => r.status === 'pending',
  done: (r) => r.status === 'completed',
  limit: () => false,
  retried: (r) => r.attempts > 1,
  mismatch: () => false,
};
const rows: Row[] = [
  { status: 'running', attempts: 1 }, { status: 'pending', attempts: 1 }, { status: 'completed', attempts: 2 }, { status: 'failed', attempts: 3 },
];

describe('chunk filters', () => {
  it('Waiting and Running together show both; pressing one again takes it off; All clears them', () => {
    let on = toggleChunkFilter(new Set(), 'waiting');
    on = toggleChunkFilter(on, 'active');
    expect(rows.filter((r) => passesChunkFilters(r, on, tests)).map((r) => r.status)).toEqual(['running', 'pending']);
    on = toggleChunkFilter(on, 'active');
    expect([...on]).toEqual(['waiting']);
    expect(toggleChunkFilter(on, 'all').size).toBe(0);
    expect(rows.filter((r) => passesChunkFilters(r, new Set(), tests))).toHaveLength(4);
    expect(rows.filter((r) => passesChunkFilters(r, new Set<ChunkFilterId>(['done', 'retried']), tests)).map((r) => r.status)).toEqual(['completed', 'failed']);
  });
  it('shows Running and Waiting by default while the run goes, every chunk once it ended', () => {
    expect([...defaultChunkFilters('running')]).toEqual(['active', 'waiting']);
    expect([...defaultChunkFilters('paused')]).toEqual(['active', 'waiting']);
    expect(defaultChunkFilters('completed').size).toBe(0);
    expect(defaultChunkFilters('failed').size).toBe(0);
  });
});
