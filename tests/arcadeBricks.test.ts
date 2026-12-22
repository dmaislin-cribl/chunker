import { describe, expect, it } from 'vitest';
import type { ArcadeChunk } from '../shared/arcade/arcade';
import { brickKind, brickPlan, brickPoints, levelTarget, MAX_BRICKS, MIN_BRICKS } from '../shared/arcade/arcadeBricks';
import { addScore, cleanInitials, initialsFrom, qualifies, tidy, TOP_N, type HighScore } from '../shared/arcade/arcadeScores';

const chunk = (i: number, status: ArcadeChunk['status'] = 'pending', events?: number): ArcadeChunk => ({ id: `c${i}`, earliest: 1000 + i * 60, latest: 1060 + i * 60, status, attempts: 1, ...(events !== undefined ? { events } : {}) });

describe('Chunk Breaker wall', () => {
  it('lays out the chunks in time order, one brick each for a medium run', () => {
    const list = Array.from({ length: 40 }, (_, i) => chunk(39 - i, i % 2 ? 'completed' : 'pending', 500));
    const p = brickPlan(list, 1);
    expect(p.bricks).toHaveLength(40);
    expect(p.bricks[0]!.ids).toEqual(['c0']);
    expect(p.bricks[39]!.ids).toEqual(['c39']);
  });
  it('groups a long run into at most MAX_BRICKS bricks, and repeats a short one up to MIN_BRICKS', () => {
    const long = brickPlan(Array.from({ length: 500 }, (_, i) => chunk(i)), 1).bricks;
    expect(long.length).toBeLessThanOrEqual(MAX_BRICKS);
    expect(long.flatMap((b) => b.ids)).toHaveLength(500);
    const short = brickPlan([chunk(0), chunk(1), chunk(2)], 1).bricks;
    expect(short.length).toBeGreaterThanOrEqual(MIN_BRICKS);
    expect(new Set(short.map((b) => b.key)).size).toBe(short.length);
  });
  it('colours a brick by its chunks and makes failed ones armoured', () => {
    expect(brickKind([{ status: 'completed' }, { status: 'completed' }])).toBe('gold');
    expect(brickKind([{ status: 'completed' }, { status: 'running' }])).toBe('running');
    expect(brickKind([{ status: 'completed' }, { status: 'failed' }])).toBe('armour');
    expect(brickKind([{ status: 'pending' }])).toBe('waiting');
    const p = brickPlan(Array.from({ length: 30 }, (_, i) => chunk(i, i === 3 ? 'failed' : 'pending')), 3).bricks;
    expect(p[3]).toMatchObject({ kind: 'armour', hp: 3 });
    expect(p[0]).toMatchObject({ kind: 'waiting', hp: 2 });
    expect(brickPlan([chunk(0)], 1).bricks[0]!.hp).toBe(1);
  });
  it('asks for more of the wall each level, and scores gold by its events', () => {
    expect(levelTarget(40, 1)).toBe(20);
    expect(levelTarget(40, 2)).toBe(26);
    expect(levelTarget(40, 9)).toBe(40);
    expect(levelTarget(0, 1)).toBe(1);
    expect(brickPoints('gold', 0)).toBe(30);
    expect(brickPoints('gold', 1_000_000)).toBe(90);
    expect(brickPoints('armour', 0)).toBeGreaterThan(brickPoints('running', 0));
  });
});

describe('high scores', () => {
  const s = (initials: string, score: number, at = score): HighScore => ({ initials, score, level: 1, at });
  it('takes three letters or digits, upper case', () => {
    expect(cleanInitials('a.b-c d')).toBe('ABC');
    expect(cleanInitials('zz9top')).toBe('ZZ9');
    expect(initialsFrom('Ada Lovelace')).toBe('AL');
    expect(initialsFrom('grace.hopper@example.com')).toBe('GH');
    expect(initialsFrom('linus')).toBe('LIN');
    expect(initialsFrom(undefined)).toBe('');
  });
  it('keeps the ten best, best first, earlier first on a tie', () => {
    let list: HighScore[] = [];
    for (let i = 1; i <= 12; i++) list = addScore(list, s('AAA', i * 10, i)).list;
    expect(list).toHaveLength(TOP_N);
    expect(list[0]!.score).toBe(120);
    expect(list.at(-1)!.score).toBe(30);
    expect(qualifies(list, 30)).toBe(false);
    expect(qualifies(list, 31)).toBe(true);
    expect(qualifies([], 0)).toBe(false);
    const tie = addScore([s('OLD', 50, 1)], s('NEW', 50, 2));
    expect(tie.list.map((x) => x.initials)).toEqual(['OLD', 'NEW']);
    expect(tie.rank).toBe(2);
    expect(addScore(list, s('LOW', 1, 99)).rank).toBe(0);
  });
  it('drops bad entries from the store', () => {
    expect(tidy('nope')).toEqual([]);
    expect(tidy([{ initials: 'x', score: 'a' }, { initials: 'ab', score: 5, level: 1, at: 1 }, null])).toEqual([{ initials: 'AB', score: 5, level: 1, at: 1 }]);
  });
});
