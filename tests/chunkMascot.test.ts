// 1.3.72: the chunk table lists running chunks first, then the run's order; Chunk's pose per state.
import { describe, expect, it } from 'vitest';
import { inTableOrder } from '../shared/chunking.ts';
import { poseOf } from '../src/components/ChunkMascot.tsx';

const c = (earliest: number, status: string) => ({ earliest, status });
const chunks = [c(1, 'completed'), c(2, 'completed'), c(3, 'running'), c(4, 'launching'), c(5, 'pending')];

describe('inTableOrder', () => {
  it('puts running and launching chunks first, oldest to newest', () => {
    expect(inTableOrder(chunks, 'oldest').map((x) => x.earliest)).toEqual([3, 4, 1, 2, 5]);
  });
  it('puts running and launching chunks first, newest to oldest', () => {
    expect(inTableOrder(chunks, 'newest').map((x) => x.earliest)).toEqual([4, 3, 5, 2, 1]);
  });
  it('defaults to oldest first and leaves the input alone', () => {
    const copy = [...chunks];
    expect(inTableOrder(chunks, undefined)[0].earliest).toBe(3);
    expect(chunks).toEqual(copy);
  });
});

describe('poseOf', () => {
  it('maps states to poses', () => {
    expect(poseOf('completed')).toBe('done');
    expect(poseOf('running')).toBe('running');
    expect(poseOf('retry')).toBe('running');
    expect(poseOf('failed')).toBe('failed');
    expect(poseOf('canceled')).toBe('failed');
    expect(poseOf('pending')).toBe('hello');
    expect(poseOf(undefined)).toBe('hello');
  });
});
