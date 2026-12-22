// 1.3.131: Chunkalicious fed by the run: what the Goat tosses, points, the queue and the drift.
import { describe, expect, it } from 'vitest';
import type { ArcadeChunk } from '../shared/arcade/arcade.ts';
import { rng } from '../shared/arcade/arcade.ts';
import { catchPoints, FAILED_POINTS, GOLDEN_POINTS, CATCH_POINTS, nextToss, QUEUE_MAX, queueChanges, tossOf, windAmplitude } from '../shared/arcade/arcadeChunkalicious.ts';

const ck = (id: string, status: ArcadeChunk['status'], events?: number): ArcadeChunk => ({ id, earliest: 0, latest: 60, status, attempts: 1, ...(events !== undefined ? { events } : {}) });
const ds = () => 'CloudTrail_V2';

describe('Chunkalicious in the Run Arcade', () => {
  it('labels a toss with the chunk and its dataset; finished chunks are golden, failed ones red', () => {
    expect(tossOf(ck('c3', 'completed', 4200), 'okta')).toEqual({ id: 'c3', label: 'C3 · OKTA', dataset: 'okta', golden: true, failed: false, events: 4200 });
    expect(tossOf(ck('c4', 'failed'), 'okta')).toMatchObject({ golden: false, failed: true });
    expect(tossOf(ck('c5', 'running'), 'okta')).toMatchObject({ golden: false, failed: false });
  });

  it('puts just-finished and failed chunks at the front of the queue, once, capped', () => {
    let q = queueChanges([], [{ kind: 'start', id: 'c1', pos: 0 }, { kind: 'done', id: 'c2', pos: 0 }, { kind: 'fail', id: 'c3', pos: 0 }]);
    expect(q).toEqual(['c2', 'c3']);
    q = queueChanges(q, [{ kind: 'done', id: 'c2', pos: 0 }]);
    expect(q).toEqual(['c2', 'c3']);
    q = queueChanges([], Array.from({ length: 10 }, (_, i) => ({ kind: 'done' as const, id: `c${i}`, pos: 0 })));
    expect(q).toHaveLength(QUEUE_MAX);
    expect(q[QUEUE_MAX - 1]).toBe('c9');
  });

  it('tosses the queue first, then any chunk, never the same twice in a row when it can', () => {
    const list = [ck('c1', 'pending'), ck('c2', 'completed', 10), ck('c3', 'running')];
    const first = nextToss(['c2', 'gone'], list, ds, rng(1));
    expect(first.toss).toMatchObject({ id: 'c2', golden: true, label: 'C2 · CLOUDTRAIL_V2' });
    expect(first.queue).toEqual(['gone']);
    const r = rng(9);
    let last: string | undefined;
    for (let i = 0; i < 30; i++) {
      const n = nextToss([], list, ds, r, last);
      expect(n.toss!.id).not.toBe(last);
      last = n.toss!.id;
    }
    expect(nextToss(['gone'], [], ds, r)).toEqual({ queue: [] });
  });

  it('scores catches: golden 150, failed 75, else 100; the golden bonus makes every catch 150', () => {
    expect(catchPoints({ golden: true, failed: false }, false)).toBe(GOLDEN_POINTS);
    expect(catchPoints({ golden: false, failed: true }, false)).toBe(FAILED_POINTS);
    expect(catchPoints({ golden: false, failed: false }, false)).toBe(CATCH_POINTS);
    expect(catchPoints({ golden: false, failed: true }, true)).toBe(GOLDEN_POINTS);
  });

  it('blows the drift harder in a storm, within limits', () => {
    expect(windAmplitude(1, false)).toBe(8.5);
    expect(windAmplitude(1, true)).toBe(12.5);
    expect(windAmplitude(10, false)).toBe(12);
    expect(windAmplitude(10, true)).toBe(16);
  });
});
