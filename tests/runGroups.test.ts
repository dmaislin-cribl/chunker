// 1.3.89: the Runs page folds a Continuous Copy's or a repeating schedule's runs into one row.
import { describe, expect, it } from 'vitest';
import { config } from './helpers.ts';
import { countStatuses, groupKey, groupRuns, recentStatuses } from '../shared/run/runGroups.ts';
import { firstCopyAt, newCopySpec } from '../shared/schedule/copies.ts';
import type { Schedule } from '../shared/schedule/schedules.ts';
import type { RunStatus, RunSummary } from '../shared/types.ts';

const T0 = Date.UTC(2026, 11, 1) / 1000;
const run = (id: string, status: RunStatus, updatedAt: number, over: Partial<RunSummary> = {}) =>
  ({ id, name: `run ${id}`, status, updatedAt, earliest: T0, latest: T0 + 3600, done: 1, total: 1, failed: 0, engine: 'backend', delivery: 'export', ...over }) as unknown as RunSummary;
const sched = (id: string, runIds: string[], over: Partial<Schedule> = {}) =>
  ({ id, name: `sched ${id}`, enabled: true, mode: 'repeat', config: config({ query: 'dataset="x"' }), startAt: T0, runIds, createdAt: 1, updatedAt: 1, ...over }) as Schedule;

describe('groupRuns', () => {
  it('keeps unrelated runs ungrouped', () => {
    const { singles, groups } = groupRuns([run('a', 'completed', 1), run('b', 'failed', 2)], []);
    expect(singles.map((r) => r.id)).toEqual(['a', 'b']);
    expect(groups).toEqual([]);
  });

  it('always groups a copy, even with one run, and names it from the run when the copy is gone', () => {
    const { singles, groups } = groupRuns([run('c1', 'completed', 5, { copyId: 'cp', name: 'Firewall copy · 09:00 → 10:00', events: 10 })], []);
    expect(singles).toEqual([]);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ key: groupKey('copy', 'cp'), kind: 'copy', name: 'Firewall copy', events: 10 });
    expect(groups[0]!.schedule).toBeUndefined();
  });

  it('groups a schedule from two runs and counts each status', () => {
    const runs = [run('r1', 'completed', 1, { events: 3 }), run('r2', 'failed', 3, { events: 4 }), run('r3', 'running', 2), run('x', 'completed', 9)];
    const { singles, groups } = groupRuns(runs, [sched('s1', ['r1', 'r2', 'r3'])]);
    expect(singles.map((r) => r.id)).toEqual(['x']);
    const g = groups[0]!;
    expect(g.kind).toBe('schedule');
    expect(g.name).toBe('sched s1');
    expect(g.query).toBe('dataset="x"');
    expect(g.runs.map((r) => r.id)).toEqual(['r2', 'r3', 'r1']);
    expect(g.counts).toEqual({ running: 1, completed: 1, failed: 1, canceled: 0, other: 0, total: 3 });
    expect(g.events).toBe(7);
    expect(g.updatedAt).toBe(3);
  });

  it('leaves a schedule with a single run ungrouped', () => {
    const { singles, groups } = groupRuns([run('r1', 'completed', 1)], [sched('s1', ['r1'])]);
    expect(singles.map((r) => r.id)).toEqual(['r1']);
    expect(groups).toEqual([]);
  });

  it('gives a copy its copied-up-to mark and the windows waiting', () => {
    const spec = { ...newCopySpec({ start: 'now', nowSec: T0 }), windowSeconds: 3600, copiedUntil: T0 };
    const cp = sched('cp', [], { copy: spec, nextAt: firstCopyAt(spec, T0) });
    const { groups } = groupRuns([run('c1', 'completed', 1, { copyId: 'cp' })], [cp], T0 + 5 * 3600);
    expect(groups[0]!.copiedUntil).toBe(T0);
    expect(groups[0]!.waiting).toBeGreaterThanOrEqual(4);
    expect(groups[0]!.schedule).toBe(cp);
  });

  it('orders groups by their newest update', () => {
    const { groups } = groupRuns([run('a', 'completed', 1, { copyId: 'old' }), run('b', 'completed', 8, { copyId: 'new' })], []);
    expect(groups.map((g) => g.id)).toEqual(['new', 'old']);
  });
});

describe('countStatuses and recentStatuses', () => {
  it('treats finished-with-errors as failed and waiting as other', () => {
    expect(countStatuses([{ status: 'completed_with_errors' }, { status: 'canceled' }, { status: 'waiting_to_send' }])).toEqual({ running: 0, completed: 0, failed: 1, canceled: 1, other: 1, total: 3 });
  });
  it('returns the newest n results, oldest first', () => {
    const runs = [run('3', 'failed', 3), run('2', 'running', 2), run('1', 'completed', 1)];
    expect(recentStatuses({ runs }, 2)).toEqual(['running', 'failed']);
  });
});
