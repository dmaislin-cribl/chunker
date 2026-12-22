// 1.3.88: Continuous copy (Keep a copy): windows, the copied-up-to mark, catch-up, backfill, one run
// at a time, behind alerts, Skip this window and pruning old runs.
import { describe, expect, it } from 'vitest';
import { FakeCribl } from './fakeCribl.ts';
import { config } from './helpers.ts';
import { KvStore, RunStore } from '../shared/store.ts';
import { fireDueSchedules } from '../shared/schedule/scheduler.ts';
import { canSkip, copyConfig, copyStep, copyTarget, firstCopyAt, KEEP_COPY_RUNS, newCopySpec, nextWindowAt, skipWindow, validateCopy, type CopySpec } from '../shared/schedule/copies.ts';
import { createRun as createRunSync } from '../shared/run/runs.ts';
import type { Schedule } from '../shared/schedule/schedules.ts';
import type { Run, RunConfig } from '../shared/types.ts';

const H = 3600;
const createRunId = (c: RunConfig) => createRunSync(c, 'backend', 'x', Date.UTC(2026, 11, 2, 9)).config.export?.datasetId;
const T0 = Date.UTC(2026, 11, 1) / 1000; // 2026-12-01 00:00 UTC
const exportCfg = (over: Partial<RunConfig> = {}) => config({ delivery: 'export', export: { kind: 'lake', datasetId: 'copy_ds', lakeId: 'default', tag: true }, chunkSeconds: 6 * H, ...over });

function copy(spec: Partial<CopySpec> = {}, over: Partial<Schedule> = {}): Schedule & { copy: CopySpec } {
  const c = { ...newCopySpec({ start: 'now', nowSec: T0 }), ...spec };
  return { id: 'cp1', name: 'Firewall copy', enabled: true, mode: 'repeat', config: exportCfg(), startAt: T0, nextAt: firstCopyAt(c, T0), runIds: [], createdAt: 1, updatedAt: 1, copy: c, ...over } as Schedule & { copy: CopySpec };
}

const finished = (s: Schedule & { copy: CopySpec }, status: Run['status'], range: { earliest: number; latest: number }, done = Infinity): Run => {
  const chunks = [];
  for (let t = range.earliest, i = 0; t < range.latest; t += H, i++) chunks.push({ id: `c${i}`, earliest: t, latest: t + H, status: i < done ? 'completed' : 'failed', attempts: 1, eventCount: 10 });
  return { id: s.copy.runId!, status, config: { ...s.config, earliest: range.earliest, latest: range.latest }, chunks } as unknown as Run;
};

describe('copy windows', () => {
  it('copies a window once it ended 10 minutes ago, and checks again when the next one is complete', () => {
    const spec = newCopySpec({ start: 'now', nowSec: T0 + 25 * 60 });
    expect(copyTarget(spec, T0 + 25 * 60)).toBe(T0);
    expect(copyTarget(spec, T0 + 9 * 60)).toBe(T0 - H);
    expect(nextWindowAt(spec, T0 + 25 * 60)).toBe(T0 + H + 600);
    expect(spec).toMatchObject({ windowSeconds: H, settleSeconds: 600, catchUpWindows: 4, copiedUntil: T0, backfill: false });
  });

  it('a copy from the first event starts at its hour and backfills', () => {
    const spec = newCopySpec({ start: 'first', from: T0 - 30 * 86_400 + 1234, nowSec: T0 });
    expect(spec.copiedUntil).toBe(T0 - 30 * 86_400);
    expect(spec.backfill).toBe(true);
    expect(firstCopyAt(spec, T0)).toBe(T0);
  });

  it('fixes the new dataset\'s name once, so every window writes to the same dataset, and tags exports', () => {
    const c = copyConfig(exportCfg({ export: { kind: 'lake', datasetId: 'fw', lakeId: 'default', tag: false, create: { retentionDays: 30, suffix: true } } }), Date.UTC(2026, 11, 1, 5) );
    expect(c.export).toMatchObject({ datasetId: 'fw_2026120105', tag: true, create: { suffix: false, baseId: 'fw' } });
    expect(createRunId(c)).toBe('fw_2026120105');
  });

  it('only exports to a dataset', () => {
    expect(validateCopy(newCopySpec({ start: 'now', nowSec: T0 }), config({ delivery: 'direct' })).join(' ')).toMatch(/Export to Lake/);
    expect(validateCopy(newCopySpec({ start: 'now', nowSec: T0 }), exportCfg())).toEqual([]);
  });
});

describe('a copy check', () => {
  it('starts one run over the new window, one chunk per window', () => {
    const s = copy({ copiedUntil: T0 - H });
    const step = copyStep(s, T0 + 11 * 60, undefined, 1);
    expect(step.range).toEqual({ earliest: T0 - H, latest: T0, backfill: false });
    expect(step.spec.runId).toBeDefined();
    expect(step.nextAt).toBe(T0 + 12 * 60); // checks again in a minute while the run is in flight
  });

  it('catches up 4 windows per run and checks again a minute later', () => {
    const s = copy({ copiedUntil: T0 - 3 * H });
    const step = copyStep(s, T0 + 11 * 60 + 3 * H, undefined, 1); // 6 windows waiting
    expect(step.range?.latest).toBe(T0 + H);
    expect(step.behind).toBe(2);
    expect(step.nextAt).toBe(T0 + 11 * 60 + 3 * H + 60);
  });

  it('waits for the run in flight, then moves the mark only as far as its completed chunks reach', () => {
    let s = copy({ copiedUntil: T0 - 2 * H });
    const a = copyStep(s, T0 + 11 * 60, undefined, 1);
    s = { ...s, copy: a.spec };
    const running = { ...finished(s, 'running', a.range!), status: 'running' } as Run;
    const wait = copyStep(s, T0 + 12 * 60, running, 2);
    expect(wait.range).toBeUndefined();
    expect(wait.nextAt).toBe(T0 + 13 * 60);
    // The first window completed, the second failed: copy again from the end of the first.
    const b = copyStep(s, T0 + H + 11 * 60, finished(s, 'completed_with_errors', a.range!, 1), 3);
    expect(b.spec.copiedUntil).toBe(T0 - H);
    expect(b.range).toEqual({ earliest: T0 - H, latest: T0 + H, backfill: false });
    expect(b.note).toMatch(/copies again from there/);
    expect(b.spec.history.find((h) => h.runId === a.spec.runId)?.status).toBe('completed_with_errors');
  });

  it('a long gap is one backfill run at the copy\'s own chunk size, capped by the chunk limit', () => {
    const s = copy({ copiedUntil: T0 - 10 * 86_400 });
    const step = copyStep(s, T0 + 11 * 60, undefined, 1, { maxBackfillSeconds: 7 * 86_400 });
    expect(step.range).toEqual({ earliest: T0 - 10 * 86_400, latest: T0 - 3 * 86_400, backfill: true });
    expect(step.alertBehind).toBe(false); // a new copy copying its past doesn't alert
  });

  it('alerts once when it falls more than 3 windows behind after keeping up', () => {
    const kept = [{ earliest: T0 - 6 * H, latest: T0 - 5 * H, status: 'completed' as const, at: 1 }];
    const s = copy({ copiedUntil: T0 - 5 * H, history: kept });
    const a = copyStep(s, T0 + 11 * 60, undefined, 1);
    expect(a.alertBehind).toBe(true);
    const b = copyStep({ ...s, copy: { ...a.spec, runId: undefined } }, T0 + 12 * 60, undefined, 2);
    expect(b.alertBehind).toBe(false); // not again within 6 hours
  });

  it('Skip this window moves the mark past one window, only with nothing in flight', () => {
    const s = copy({ copiedUntil: T0 - H, runId: 'r9' });
    expect(canSkip(s, { id: 'r9', status: 'running' })).toBe(false);
    expect(canSkip(s, { id: 'r9', status: 'completed' })).toBe(true);
    const k = skipWindow(s, 5, 'me');
    expect(k.copy.copiedUntil).toBe(T0);
    expect(k.copy.history[0]).toMatchObject({ status: 'skipped', earliest: T0 - H, latest: T0, by: 'me' });
  });
});

describe('copies on the engine\'s schedule check', () => {
  it('starts the window\'s run with one chunk per window, named after the copy, and saves the mark', async () => {
    const store = new RunStore(new KvStore(new FakeCribl().fetch, '/api/v1'));
    const s = copy({ copiedUntil: T0 - 2 * H }, { nextAt: T0 + 11 * 60 });
    await store.saveSchedule(s);
    const r = await fireDueSchedules(store, { now: (T0 + 11 * 60) * 1000, holder: 'h', leaseMs: 60_000, canSpend: () => true });
    expect(r.errors).toEqual([]);
    expect(r.started).toHaveLength(1);
    const run = (await store.getRun(r.started[0]!))!;
    expect(run.config).toMatchObject({ copyId: 'cp1', earliest: T0 - 2 * H, latest: T0, chunkSeconds: H, order: 'oldest' });
    expect(run.chunks).toHaveLength(2);
    expect(run.config.name).toMatch(/^Firewall copy · 2026-11-30 22:00 to 2026-12-01 00:00 UTC$/);
    const saved = (await store.getSchedule('cp1'))!;
    expect(saved.copy?.runId).toBe(run.id);
    expect(saved.nextAt).toBe(T0 + 12 * 60);
    // Once the run has finished and nothing waits, the next check is the next window's end plus the wait.
    const done = { ...run, status: 'completed' as const, chunks: run.chunks.map((c) => ({ ...c, status: 'completed' as const })) };
    await store.saveRun(done);
    await fireDueSchedules(store, { now: (T0 + 12 * 60) * 1000, holder: 'h', leaseMs: 60_000, canSpend: () => true });
    const after = (await store.getSchedule('cp1'))!;
    expect(after.copy).toMatchObject({ copiedUntil: T0 });
    expect(after.nextAt).toBe(T0 + H + 600);
    expect(after.copy?.history[0]?.status).toBe('completed');
    expect((await store.summaries())[0]?.copyId).toBe('cp1');
  });

  it('deletes finished runs beyond the newest 48 (the runs only)', async () => {
    const store = new RunStore(new KvStore(new FakeCribl().fetch, '/api/v1'));
    const old = Array.from({ length: KEEP_COPY_RUNS + 1 }, (_, i) => `old${i}`);
    const s = copy({ copiedUntil: T0 - H }, { nextAt: T0 + 11 * 60, runIds: old });
    await store.saveSchedule(s);
    const { createRun } = await import('../shared/run/runs.ts');
    for (const id of old.slice(-2)) { const r = createRun(exportCfg(), 'backend', id, 1); r.status = 'completed'; await store.saveRun(r); }
    await fireDueSchedules(store, { now: (T0 + 11 * 60) * 1000, holder: 'h', leaseMs: 60_000, canSpend: () => true });
    expect(await store.getRun(old.at(-1)!)).toBeUndefined();
    const saved = (await store.getSchedule('cp1'))!;
    expect(saved.runIds).not.toContain(old.at(-1));
  });
});
