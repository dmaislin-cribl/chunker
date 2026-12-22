// 1.3.133 Chunkeroids and Chunkaga (shared/arcade/arcadeSpace.ts).
import { describe, expect, it } from 'vitest';
import type { ArcadeChunk } from '../shared/arcade/arcade.ts';
import { diversAtOnce, flyerPoints, formationPlan, formationSize, rockCount, rockPlan, rockPoints, splitRock, waveChunks } from '../shared/arcade/arcadeSpace.ts';

const chunk = (i: number, status: ArcadeChunk['status'] = 'pending'): ArcadeChunk => ({ id: `c${i}`, earliest: i * 60, latest: i * 60 + 60, status, attempts: 0 });
const run = (n: number) => Array.from({ length: n }, (_, i) => chunk(i + 1, i % 4 === 0 ? 'completed' : i % 4 === 1 ? 'running' : i % 4 === 2 ? 'failed' : 'pending'));

describe('waves of the run\'s chunks', () => {
  it('spread over the run, in time order, moving on each level', () => {
    const list = run(40);
    const w1 = waveChunks(list, 4, 1).map((c) => c.id);
    expect(w1).toEqual(['c1', 'c11', 'c21', 'c31']);
    expect(waveChunks(list, 4, 2).map((c) => c.id)).not.toEqual(w1);
    expect(waveChunks(run(2), 5, 1).map((c) => c.id)).toEqual(['c1', 'c2', 'c1', 'c2', 'c1']);
    expect(waveChunks([], 5, 1)).toEqual([]);
  });
});

describe('Chunkeroids', () => {
  it('one more big rock each wave, coloured by the chunk', () => {
    expect(rockCount(1)).toBe(4);
    expect(rockCount(30)).toBe(11);
    const rocks = rockPlan(run(8), 1);
    expect(rocks.map((r) => r.kind)).toEqual(['gold', 'armour', 'gold', 'armour']);
    expect(rocks.every((r) => r.size === 3)).toBe(true);
    expect(rocks.find((r) => r.kind === 'armour')!.hp).toBe(2);
  });
  it('splits a rock the way the app halves a chunk', () => {
    const [a, b] = splitRock({ id: 'c4#0', label: 'c4', kind: 'waiting', size: 3, hp: 1, events: 0 });
    expect([a!.label, b!.label]).toEqual(['c4a', 'c4b']);
    expect(a!.size).toBe(2);
    expect(splitRock({ ...a!, size: 1 })).toEqual([]);
  });
  it('scores smaller and finished rocks higher', () => {
    expect(rockPoints({ size: 1, kind: 'waiting', events: 0 })).toBeGreaterThan(rockPoints({ size: 3, kind: 'waiting', events: 0 }));
    expect(rockPoints({ size: 3, kind: 'gold', events: 0 })).toBe(60);
    expect(rockPoints({ size: 3, kind: 'gold', events: 1_000_000 })).toBeGreaterThan(60);
  });
});

describe('Chunkaga', () => {
  it('grows the formation and fills it from the run', () => {
    expect(formationSize(1)).toEqual({ rows: 3, cols: 6 });
    expect(formationSize(9)).toEqual({ rows: 5, cols: 8 });
    const f = formationPlan(run(30), 1);
    expect(f).toHaveLength(18);
    expect(f[7]).toMatchObject({ row: 1, col: 1 });
  });
  it('pays double for divers and sends more in a storm', () => {
    expect(flyerPoints('waiting', true)).toBe(2 * flyerPoints('waiting', false));
    expect(diversAtOnce(1, true)).toBe(diversAtOnce(1, false) + 1);
  });
});
