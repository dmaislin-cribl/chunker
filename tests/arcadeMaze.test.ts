// 1.3.133 Chunkman's mazes and bugs (shared/arcade/arcadeMaze.ts).
import { describe, expect, it } from 'vitest';
import { bugTarget, canGo, chooseDir, exits, fixPoints, fixSeconds, MAZES, mazeFor, parseMaze, reachable, speeds, stepCell } from '../shared/arcade/arcadeMaze.ts';

describe('Chunkman mazes', () => {
  for (const def of MAZES) {
    it(`${def.name}: square, symmetric, connected, no dead ends`, () => {
      expect(new Set(def.rows.map((r) => r.length)).size).toBe(1);
      for (const row of def.rows) expect(row).toBe([...row].reverse().join(''));
      const m = parseMaze(def);
      const seen = reachable(m);
      m.cells.forEach((row, y) => row.forEach((c, x) => {
        if (c === 'wall' || c === 'bay' || c === 'door') return;
        expect(seen.has(`${x},${y}`), `${x},${y} reachable`).toBe(true);
        expect(exits(m, x, y).length, `${x},${y} not a dead end`).toBeGreaterThanOrEqual(2);
      }));
      expect(m.dots).toBeGreaterThan(150);
      expect(m.bay.length).toBe(3);
      expect(m.tunnels.length).toBe(1);
    });
  }
  it('takes turns between the mazes', () => {
    expect(mazeFor(1).name).toBe(MAZES[0]!.name);
    expect(mazeFor(2).name).toBe(MAZES[1]!.name);
    expect(mazeFor(3).name).toBe(MAZES[0]!.name);
  });
  it('wraps through the tunnel and keeps Chunk out of the bay', () => {
    const m = mazeFor(1);
    const y = m.tunnels[0]!;
    expect(stepCell(m, 0, y, 'left')).toEqual([m.cols - 1, y]);
    expect(canGo(m, m.door[0], m.door[1] - 1, 'down')).toBe(false);
    expect(canGo(m, m.door[0], m.door[1] - 1, 'down', true)).toBe(true);
  });
});

describe('the bugs', () => {
  const m = mazeFor(1);
  it('hunt each in their own way', () => {
    const chunk: [number, number] = [10, 14];
    expect(bugTarget('timeout', [1, 1], chunk, 'left', [5, 5], false, [1, 1], [3, 3])).toEqual(chunk);
    expect(bugTarget('throttle', [1, 1], chunk, 'left', [5, 5], false, [1, 1], [3, 3])).toEqual([7, 14]);
    expect(bugTarget('oom', [1, 1], chunk, 'left', [5, 5], false, [1, 1], [3, 3])).toEqual([5, 5]);
    expect(bugTarget('retry', [1, 1], chunk, 'left', [5, 5], false, [1, 1], [3, 3])).toEqual([3, 3]);
    expect(bugTarget('retry', [9, 13], chunk, 'left', [5, 5], false, [1, 1], [3, 3])).toEqual(chunk);
    expect(bugTarget('timeout', [1, 1], chunk, 'left', [5, 5], true, [19, 18], [3, 3])).toEqual([19, 18]);
  });
  it('never turn straight back while another way is open', () => {
    // From the start heading left, a bug chasing something to its right still may not reverse.
    const d = chooseDir(m, m.start[0], m.start[1], 'left', [20, m.start[1]], false, 0);
    expect(d).not.toBe('right');
  });
  it('score more in a row, and golden chunks get shorter', () => {
    expect([1, 2, 3, 4, 5].map(fixPoints)).toEqual([200, 400, 800, 1600, 1600]);
    expect(fixSeconds(1)).toBe(8);
    expect(fixSeconds(20)).toBe(3);
    expect(speeds(1, true).bug).toBeGreaterThan(speeds(1, false).bug);
  });
});
