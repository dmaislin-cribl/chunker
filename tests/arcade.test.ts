// 1.3.125: Run Arcade model: status strip, what changed between reads, waits, storms, quiz and puzzles.
import { describe, expect, it } from 'vitest';
import { arcadeChunks, arcadeStatus, breakerRound, chunkChanges, enemyFor, fieldRound, GAMES, replayQuiz, rng, sampleCloudTrail, sampleEvents, stamperRound, stormOf, tycoonCoins, waitKind } from '../shared/arcade.ts';
import { createRun } from '../shared/runs.ts';
import type { Run } from '../shared/types.ts';
import { config } from './helpers.ts';

const NOW = Date.UTC(2026, 11, 21, 12);
const E0 = Math.floor(NOW / 1000) - 4 * 3600;
const mk = (): Run => {
  const r = createRun(config({ earliest: E0, latest: E0 + 4 * 3600, chunkSeconds: 3600, concurrency: 2 }), 'backend', 'arc1', NOW);
  r.status = 'running';
  return r;
};

describe('Run Arcade', () => {
  it('lists every game', () => {
    expect(GAMES.map((g) => g.id)).toEqual(['bricks', 'tycoon', 'defend', 'waits', 'replay']);
  });

  it('reports what changed between two reads, nothing on the first', () => {
    const r = mk();
    const range = { earliest: r.config.earliest, latest: r.config.latest };
    const a = arcadeChunks(r);
    expect(chunkChanges(undefined, a, range)).toEqual([]);
    r.chunks[0].status = 'running';
    r.chunks[0].attempts = 1;
    const b = arcadeChunks(r);
    expect(chunkChanges(a, b, range).map((c) => c.kind)).toEqual(['start']);
    r.chunks[0].status = 'completed';
    r.chunks[0].eventCount = 4200;
    r.chunks[1].status = 'failed';
    r.chunks[1].error = 'boom';
    const c = arcadeChunks(r);
    const ch = chunkChanges(b, c, range);
    expect(ch.find((x) => x.kind === 'done')).toMatchObject({ id: r.chunks[0].id, events: 4200 });
    expect(ch.find((x) => x.kind === 'fail')).toMatchObject({ error: 'boom' });
    expect(ch[0].pos).toBeGreaterThanOrEqual(0);
    expect(ch[0].pos).toBeLessThanOrEqual(1);
  });

  it('builds the status strip and names waits and storms', () => {
    const r = mk();
    r.chunks[0].status = 'completed';
    r.chunks[0].eventCount = 10;
    const s = arcadeStatus(r, NOW);
    expect(s).toMatchObject({ live: true, done: 1, total: 4, percent: 25 });
    expect(s.now.length).toBeGreaterThan(5);
    r.status = 'paused';
    expect(waitKind(r, NOW)).toBe('paused');
    r.status = 'running';
    r.throttle = { limit: 1, since: NOW } as never;
    expect(stormOf(r)).toMatch(/Throttled: 1 of 2/);
    expect(waitKind(r, NOW)).toBe('throttle');
  });

  it('scores coins and enemies sensibly', () => {
    expect(tycoonCoins(500)).toBe(1);
    expect(tycoonCoins(25_000)).toBe(25);
    expect(enemyFor({ kind: 'fail', id: 'c1', pos: 0 })?.kind).toBe('boss');
    expect(enemyFor({ kind: 'done', id: 'c1', pos: 0 })).toBeUndefined();
  });

  it('asks quiz questions whose answers are the run\'s own', () => {
    const r = mk();
    r.chunks.forEach((c, i) => {
      c.status = 'completed';
      c.eventCount = (i + 1) * 100;
      c.startedAt = NOW - 100_000;
      c.completedAt = NOW - 100_000 + (i + 1) * 1000;
      c.attempts = i === 2 ? 2 : 1;
    });
    const qs = replayQuiz(r, 7, (c) => c.id);
    const byId = Object.fromEntries(qs.map((q) => [q.id, q]));
    expect(byId.busiest.options[byId.busiest.answer]).toBe(r.chunks[3].id);
    expect(byId.quietest.options[byId.quietest.answer]).toBe(r.chunks[0].id);
    expect(byId.slowest.options[byId.slowest.answer]).toBe(r.chunks[3].id);
    expect(byId.total.options[byId.total.answer]).toBe('1,000');
    expect(byId.retries.options[byId.retries.answer]).toBe('1');
    expect(byId.chunks.options[byId.chunks.answer]).toBe('4');
    for (const q of qs) expect(new Set(q.options).size).toBe(q.options.length);
    expect(replayQuiz(r, 7, (c) => c.id)).toEqual(qs);
  });

  it('makes a Breaker Puzzle from a CloudTrail file', () => {
    const b = breakerRound(sampleCloudTrail(3), 3)!;
    expect(b.answer).toBe('Records');
    expect(b.fields).toContain('Records');
    expect(b.time).toBe('eventTime');
    expect(b.timeFields).toContain('eventTime');
    expect(breakerRound('{"a":1}', 1)).toBeUndefined();
  });

  it('makes Field Hunter and Time Stamper rounds', () => {
    const f = fieldRound([
      { name: 'host', distinct: 4, coverage: 1, present: 50 },
      { name: 'ip', distinct: 40, coverage: 1, present: 50 },
      { name: 'action', distinct: 2, coverage: 1, present: 50 },
      { name: '_time', distinct: 50, coverage: 1, present: 50 },
    ] as never, 1)!;
    expect(f.answer).toBe('ip');
    expect(f.options).not.toContain('_time');
    const chunks = arcadeChunks(mk());
    const st = stamperRound(sampleEvents(chunks, 2), chunks, 2)!;
    expect(st.items.length).toBeGreaterThanOrEqual(3);
    for (const it of st.items) {
      const lane = st.lanes.find((l) => l.id === it.lane)!;
      expect(it.time).toBeGreaterThanOrEqual(lane.earliest);
      expect(it.time).toBeLessThan(lane.latest);
    }
  });

  it('seeds its random choices', () => {
    const a = rng(5), b = rng(5);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });
});

describe('Run Arcade games', () => {
  const st = (over = {}) => ({ name: 'r', status: 'running', live: true, ended: false, percent: 0, done: 0, total: 4, running: 1, waiting: 3, failed: 0, retried: 0, elapsedMs: 0, now: '', ...over }) as never;
  it('Chunk Breaker builds its wall from the run, starts on demand and scores broken bricks', async () => {
    const { createBricks } = await import('../src/components/arcade/bricks.ts');
    const g = createBricks();
    const r = mk();
    r.chunks[0].status = 'completed';
    r.chunks[0].eventCount = 5000;
    r.chunks[1].status = 'failed';
    g.status(st());
    g.chunks(arcadeChunks(r));
    const ctx = new Proxy({}, { get: () => () => ({ width: 10 }), set: () => true }) as unknown as CanvasRenderingContext2D;
    const colors = { done: '', running: '', failed: '', warning: '', waiting: '', info: '', text: '', subtle: '', surface: '', line: '', series: [], ramp: [], dark: false };
    g.draw(ctx, 1000, 420, colors);
    expect(g.phase!()).toBe('ready');
    g.start!();
    expect(g.phase!()).toBe('playing');
    expect(g.round!()).toMatchObject({ level: 1, goal: 'Break 12 of 24 bricks' });
    g.pointer!(500, 400, 'down');
    for (let i = 0; i < 400 && g.points!() === 0; i++) g.step(0.02);
    expect(g.points!()).toBeGreaterThan(0);
    expect(g.round!().progress).toMatch(/^[1-9]\d* of 12 broken/);
  });
  it('Pipeline Tycoon pays for delivered crates and sells only what you can afford', async () => {
    const { createTycoon } = await import('../src/components/arcade/tycoon.ts');
    const g = createTycoon('src', ['dst']);
    g.status(st({ live: false }));
    expect(g.buy('lamps')).toBe(false);
    g.feed([{ kind: 'done', id: 'c1', pos: 0.5, events: 30_000 }]);
    for (let i = 0; i < 300; i++) g.step(0.05);
    expect(g.coins()).toBe(30);
    expect(g.buy('lamps')).toBe(true);
    expect(g.coins()).toBe(10);
    expect(g.buy('lamps')).toBe(false);
  });
});
