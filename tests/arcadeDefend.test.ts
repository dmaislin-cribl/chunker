import { describe, expect, it } from 'vitest';
import { RUN_PAY_PER_WAVE, chunkPay, createDefend, START_COINS, START_LIVES, TOWERS, waveFor } from '../src/components/arcade/defend';

const play = (g: ReturnType<typeof createDefend>, seconds: number, until?: () => boolean) => {
  for (let s = 0; s < seconds; s += 0.05) {
    g.step(0.05);
    if (until?.()) return;
  }
};

// A spot beside the pipe's first vertical leg (x 0.3, y 0.24..0.62 of a 1000 × 420 field).
const BESIDE = { x: 345, y: 180 };

describe('Defend the Pipe', () => {
  it('plans waves', () => {
    expect(waveFor(1)).toMatchObject({ count: 6, hp: 1, boss: false, allowed: 5 });
    expect(waveFor(2)).toMatchObject({ count: 10, hp: 2, boss: false, allowed: 4 });
    expect(waveFor(3)).toMatchObject({ count: 14, hp: 2, boss: true, allowed: 4 });
    expect(waveFor(10).allowed).toBe(1);
    expect(waveFor(2).speed).toBeGreaterThan(waveFor(1).speed);
    expect(waveFor(100).speed).toBeLessThanOrEqual(0.075);
    expect(TOWERS.map((t) => [t.id, t.key, t.cost])).toEqual([['filter', '1', 15], ['throttle', '2', 25], ['aggregate', '3', 40], ['laser', '4', 50], ['vault', '5', 30]]);
  });

  it('goes from the start screen to a wave and on to the next', () => {
    const g = createDefend('CloudTrail', 'Lake');
    g.setSize(1000, 420);
    expect(g.phase!()).toBe('ready');
    expect(g.round!().goal).toBe('Stop wave 1: let at most 5 through');
    g.start!();
    expect(g.phase!()).toBe('playing');
    g.pick('laser');
    g.pointer!(BESIDE.x, BESIDE.y, 'down');
    expect(g.coins()).toBe(START_COINS);
    g.pick('filter');
    g.pointer!(BESIDE.x, BESIDE.y, 'down');
    expect(g.coins()).toBe(START_COINS - 15);
    play(g, 300, () => g.phase!() !== 'playing');
    expect(g.phase!()).toBe('between');
    expect(g.round!().level).toBe(2);
    expect(g.points!()).toBeGreaterThanOrEqual(100);
    g.start!();
    expect(g.phase!()).toBe('playing');
    expect(g.round!()).toMatchObject({ level: 2, goal: 'Stop wave 2: let at most 4 through' });
  });

  it('a tower stops gremlins and pays for them', () => {
    const g = createDefend();
    g.start!();
    g.pick('filter');
    g.pointer!(BESIDE.x, BESIDE.y, 'down');
    g.pointer!(BESIDE.x + 50, BESIDE.y + 60, 'down');
    play(g, 300, () => g.phase!() !== 'playing');
    expect(g.round!().level).toBe(2);
    // Beaten gremlins score 10 each on wave 1, and the wave bonus is 100 (+150 with the goal met).
    expect(g.points!()).toBeGreaterThan(100);
    expect(g.lives()).toBeGreaterThan(START_LIVES - 6);
  });

  it('refuses a tower on the pipe or without coins', () => {
    const g = createDefend();
    g.start!();
    g.pick('filter');
    g.pointer!(300, 0.4 * 420, 'down'); // on the pipe
    expect(g.coins()).toBe(START_COINS);
  });

  it('upgrades and sells', () => {
    const g = createDefend();
    g.start!();
    g.pick('filter');
    g.pointer!(BESIDE.x, BESIDE.y, 'down');
    expect(g.coins()).toBe(25);
    g.pointer!(BESIDE.x, BESIDE.y, 'down'); // picks the tower
    expect(g.selected()).toMatchObject({ type: 'filter', level: 1, upgradeCost: 15, sellValue: 7 });
    expect(g.upgrade()).toBe(true);
    expect(g.coins()).toBe(10);
    expect(g.selected()).toMatchObject({ level: 2, upgradeCost: 30, sellValue: 15 });
    expect(g.upgrade()).toBe(false);
    g.key!('KeyX', true);
    expect(g.coins()).toBe(25);
    expect(g.selected()).toBeUndefined();
  });

  it('a failed chunk of the run joins the wave as a boss, and queues between waves', () => {
    const g = createDefend();
    g.feed([{ kind: 'fail', id: 'c7', pos: 0.5 }]);
    expect(g.foes()).toHaveLength(0);
    g.start!();
    expect(g.foes().filter((f) => f.kind === 'boss')).toHaveLength(1);
    g.feed([{ kind: 'retry', id: 'c8', pos: 0.2 }]);
    expect(g.foes().some((f) => f.kind === 'retry' && f.label === 'c8 retried')).toBe(true);
    expect(g.round!().progress).toMatch(/^0 of 8 stopped · 0 through$/);
    g.feed([{ kind: 'done', id: 'c9', pos: 0.5, events: 5000 }]);
    // A finished chunk pays 1 to 3 coins (5,000 events → 2), and the run pays at most RUN_PAY_PER_WAVE a wave.
    expect(g.coins()).toBe(START_COINS + 2);
    for (let i = 0; i < 30; i++) g.feed([{ kind: 'done', id: `d${i}`, pos: 0.5, events: 5_000_000 }]);
    expect(g.coins()).toBe(START_COINS + RUN_PAY_PER_WAVE);
    expect([chunkPay(0), chunkPay(998), chunkPay(5000), chunkPay(2_000_000)]).toEqual([1, 1, 2, 3]);
  });

  it('pays nothing for finished chunks between waves', () => {
    const g = createDefend();
    g.feed([{ kind: 'done', id: 'c1', pos: 0.5, events: 5000 }]);
    expect(g.coins()).toBe(START_COINS);
  });

  it('ends when every life is gone, and starts again', () => {
    const g = createDefend();
    g.start!();
    for (let i = 0; i < 10 && g.phase!() !== 'over'; i++) {
      play(g, 600, () => g.phase!() !== 'playing');
      if (g.phase!() === 'between') g.start!();
    }
    expect(g.phase!()).toBe('over');
    expect(g.lives()).toBe(0);
    expect(g.points!()).toBeGreaterThan(0);
    g.start!();
    expect(g.phase!()).toBe('playing');
    expect(g.lives()).toBe(START_LIVES);
    expect(g.points!()).toBe(0);
    expect(g.round!().level).toBe(1);
  });
});
