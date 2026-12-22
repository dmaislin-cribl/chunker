// 1.3.125: Run Arcade model: status strip, what changed between reads, waits, storms and the quiz.
import { describe, expect, it } from 'vitest';
import { arcadeChunks, arcadeStatus, chunkChanges, GAMES, replayQuiz, rng, stormOf, waitKind } from '../shared/arcade/arcade.ts';
import { createRun } from '../shared/run/runs.ts';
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
    expect(GAMES.map((g) => g.id)).toEqual(['chunkalicious', 'bricks', 'chunkman', 'chunkeroids', 'chunkaga', 'replay']);
    for (const g of GAMES) expect(g.how.length && g.scoring.length && g.levels && g.summary).toBeTruthy();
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

  it('seeds its random choices', () => {
    const a = rng(5), b = rng(5);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });
});
