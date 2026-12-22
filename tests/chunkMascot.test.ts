// The chunk table lists chunks in the run's order, running ones in place (1.3.75); Chunk's pose per state.
import { describe, expect, it } from 'vitest';
import { inTableOrder } from '../shared/run/chunking.ts';
import { poseOf } from '../src/components/ChunkMascot.tsx';

const c = (earliest: number, status: string) => ({ earliest, status });
const chunks = [c(1, 'completed'), c(2, 'completed'), c(3, 'running'), c(4, 'launching'), c(5, 'pending')];

describe('inTableOrder', () => {
  it('keeps running and launching chunks in place, oldest to newest', () => {
    expect(inTableOrder(chunks, 'oldest').map((x) => x.earliest)).toEqual([1, 2, 3, 4, 5]);
  });
  it('keeps running and launching chunks in place, newest to oldest', () => {
    expect(inTableOrder(chunks, 'newest').map((x) => x.earliest)).toEqual([5, 4, 3, 2, 1]);
  });
  it('defaults to oldest first and leaves the input alone', () => {
    const copy = [...chunks];
    expect(inTableOrder([...chunks].reverse(), undefined)[0].earliest).toBe(1);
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
