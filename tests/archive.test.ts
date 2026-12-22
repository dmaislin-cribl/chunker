// 1.3.111: the run archive. A deleted run leaves a copy that can be listed, read whole (packed and
// split as runs are), restored (ended, needing no engine), exported and imported, within the limits.
import { describe, expect, it } from 'vitest';
import { DEFAULT_ARCHIVE_DAYS, DEFAULT_ARCHIVE_KEEP, archiveSettings, exportArchive, parseArchiveFile, prunable, restoredRun } from '../shared/run/archive.ts';
import { createRun } from '../shared/run/runs.ts';
import { KvStore, RunStore, needsEngine } from '../shared/store.ts';
import { DEFAULT_SETTINGS, type Run } from '../shared/types.ts';
import { FakeCribl } from './fakeCribl.ts';
import { config } from './helpers.ts';

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;

function setup() {
  const cribl = new FakeCribl();
  const f = (u: string, i?: RequestInit) => cribl.fetch(u, i);
  return { cribl, store: new RunStore(new KvStore(f, '/api/v1')) };
}

function ended(id: string, over: Partial<Run> = {}, chunks = 3): Run {
  const run = createRun(config({ name: `test ${id}`, chunkSeconds: Math.max(1, Math.floor((3 * 86_400) / chunks)) }), 'backend', id, NOW - DAY);
  return {
    ...run,
    status: 'completed',
    finishedAt: NOW - DAY / 2,
    chunks: run.chunks.map((c, i) => ({ ...c, status: 'completed' as const, eventCount: 10 + i, jobId: `job${i}` })),
    ...over,
  };
}

describe('archive settings', () => {
  it('defaults match DEFAULT_SETTINGS: on, newest 500, 90 days', () => {
    expect(archiveSettings({})).toEqual({ enabled: true, keep: DEFAULT_ARCHIVE_KEEP, days: DEFAULT_ARCHIVE_DAYS });
    expect(archiveSettings(DEFAULT_SETTINGS)).toEqual(archiveSettings({}));
    expect(archiveSettings({ archiveRuns: false, archiveKeep: 0, archiveDays: 99_999 })).toEqual({ enabled: false, keep: 1, days: 3650 });
  });

  it('prunes past the newest N and past the days', () => {
    const rows = [0, 1, 2, 3].map((i) => ({ id: `r${i}`, archivedAt: NOW - i * DAY }));
    expect(prunable(rows, NOW, { keep: 2, days: 90 })).toEqual(['r2', 'r3']);
    expect(prunable(rows, NOW, { keep: 10, days: 1.5 })).toEqual(['r2', 'r3']);
    expect(prunable(rows, NOW, { keep: 10, days: 90 })).toEqual([]);
  });
});

describe('deleting a run keeps a copy', () => {
  it('lists it, reads it whole, and the run is gone from Runs', async () => {
    const { store } = setup();
    const run = ended('arch1');
    await store.saveRun(run);
    expect(await store.deleteRun(run.id, { by: 'ana', now: NOW })).toEqual({ archived: true });
    expect(await store.getRun(run.id)).toBeUndefined();
    expect((await store.summaries()).map((s) => s.id)).not.toContain(run.id);
    const [row] = await store.archived();
    expect(row).toMatchObject({ id: run.id, name: 'test arch1', status: 'completed', archivedAt: NOW, archivedBy: 'ana', why: 'deleted', chunks: run.chunks.length });
    const copy = await store.getArchived(run.id);
    expect(copy?.config).toEqual(run.config);
    expect(copy?.chunks.map((c) => c.jobId)).toEqual(run.chunks.map((c) => c.jobId));
  });

  it('a run too big for one value is packed and split, and reads back the same', async () => {
    const { store } = setup();
    const run = ended('big1', { log: Array.from({ length: 6000 }, (_, i) => ({ at: NOW - i, level: 'info' as const, message: `${i} ${Array.from({ length: 4 }, () => Math.random().toString(36).slice(2)).join('')}` })) }, 800);
    await store.saveRun(run);
    await store.deleteRun(run.id, { now: NOW });
    expect((await store.kv.keys(`archive/part/${run.id}/`)).length).toBeGreaterThan(0);
    const copy = await store.getArchived(run.id);
    expect(copy?.chunks.length).toBe(run.chunks.length);
    expect(copy?.log).toEqual(run.log);
    await store.deleteArchived(run.id);
    expect(await store.kv.keys(`archive/part/${run.id}/`)).toEqual([]);
    expect(await store.getArchived(run.id)).toBeUndefined();
  });

  it('runs a schedule prunes are not archived, nor anything while the archive is off', async () => {
    const { store } = setup();
    await store.saveRun(ended('sch1'));
    await store.deleteRun('sch1', { archive: false });
    await store.saveSettings({ ...(await store.settings()), archiveRuns: false });
    await store.saveRun(ended('off1'));
    expect(await store.deleteRun('off1')).toEqual({ archived: false });
    expect(await store.archived()).toEqual([]);
  });

  it('deletes nothing when the copy can\'t be written', async () => {
    const { store } = setup();
    await store.saveRun(ended('fail1'));
    const put = store.kv.put.bind(store.kv);
    store.kv.put = (async (k: string, v: unknown) => {
      if (k.startsWith('archive/')) throw new Error('HTTP 413');
      return put(k, v);
    }) as typeof store.kv.put;
    await expect(store.deleteRun('fail1')).rejects.toThrow(/Could not keep a copy of "test fail1".*HTTP 413.*not deleted/);
    expect(await store.getRun('fail1')).toBeDefined();
  });

  it('keeps only the newest copies (Settings > Run archive)', async () => {
    const { store } = setup();
    await store.saveSettings({ ...(await store.settings()), archiveKeep: 2 });
    for (const [i, id] of ['k1', 'k2', 'k3'].entries()) {
      await store.saveRun(ended(id));
      await store.deleteRun(id, { now: NOW + i * 1000 });
    }
    expect((await store.archived()).map((r) => r.id)).toEqual(['k3', 'k2']);
    expect(await store.getArchived('k1')).toBeUndefined();
  });
});

describe('restore', () => {
  it('puts the run back ended, with no engine work, and takes it out of the archive', async () => {
    const { store } = setup();
    const run = ended('res1');
    await store.saveRun(run);
    await store.deleteRun(run.id, { now: NOW });
    const back = await store.restoreArchived(run.id, { by: 'ana', now: NOW + 1 });
    expect(back.status).toBe('completed');
    expect(back.log.at(-1)?.message).toMatch(/^Restored from the archive by ana\.$/);
    expect((await store.summaries()).map((s) => s.id)).toContain(run.id);
    expect(await store.kv.keys('active/')).toEqual([]);
    expect(await store.archived()).toEqual([]);
    await expect(store.restoreArchived(run.id)).rejects.toThrow(/no longer in the archive/);
  });

  it('refuses when the run is already on the Runs page', async () => {
    const { store } = setup();
    const run = ended('dup1');
    await store.archiveRun(run, { now: NOW });
    await store.saveRun(run);
    await expect(store.restoreArchived(run.id)).rejects.toThrow(/already on the Runs page/);
  });

  it('a run deleted while going comes back canceled; owed Stream cleanup and checks never start by themselves', () => {
    const base = ended('go1');
    const going: Run = {
      ...base,
      status: 'running',
      chunks: base.chunks.map((c, i) => ({ ...c, status: i === 0 ? 'completed' : i === 1 ? 'running' : 'pending' })),
      pendingCancels: ['job1'],
      alertResend: { at: NOW },
      streamSetup: [{ group: 'default', routeId: 'chunker_r', cleanup: 'pending', cleanupWatchUntil: NOW + DAY } as unknown as NonNullable<Run['streamSetup']>[number]],
    };
    expect(needsEngine(going)).toBe(true);
    const back = restoredRun(going, NOW, 'ana');
    expect(needsEngine(back)).toBe(false);
    expect(back.status).toBe('canceled');
    expect(back.chunks.map((c) => c.status)).toEqual(['completed', 'canceled', 'canceled']);
    expect(back.streamSetup?.[0]).toMatchObject({ cleanup: 'failed', cleanupWatchUntil: undefined });
    expect(back.log.at(-1)?.message).toMatch(/was running when it was deleted, so it is back as canceled\. Stream cleanup of Route chunker_r in default was not finished/);
    expect(restoredRun({ ...base, status: 'waiting_to_send' }, NOW).status).toBe('waiting_to_send');
  });
});

describe('export and import', () => {
  it('round-trips, and import replaces a copy with the same id', async () => {
    const { store } = setup();
    const a = ended('ex1');
    const text = JSON.stringify(exportArchive([a, ended('ex2')], NOW));
    const parsed = parseArchiveFile(text);
    expect(parsed.problems).toEqual([]);
    expect(parsed.runs.map((r) => r.id)).toEqual(['ex1', 'ex2']);
    for (const r of parsed.runs) await store.archiveRun(r, { why: 'imported', now: NOW });
    await store.archiveRun({ ...a, config: { ...a.config, name: 'renamed' } }, { why: 'imported', now: NOW + 1 });
    const rows = await store.archived();
    expect(rows.map((r) => [r.id, r.name, r.why])).toEqual([['ex1', 'renamed', 'imported'], ['ex2', 'test ex2', 'imported']]);
  });

  it('takes one run\'s JSON too, and says what it skipped', () => {
    const a = ended('one1');
    expect(parseArchiveFile(JSON.stringify(a)).runs.map((r) => r.id)).toEqual(['one1']);
    expect(parseArchiveFile('nope').problems).toEqual(['The file is not JSON.']);
    expect(parseArchiveFile('{"kind":"chunker-templates","templates":[]}').problems[0]).toMatch(/No runs in it/);
    expect(parseArchiveFile(JSON.stringify({ ...exportArchive([a], NOW), v: 9 })).problems[0]).toMatch(/newer Chunker/);
    const bad = parseArchiveFile(JSON.stringify(exportArchive([a, a, { ...a, id: 'bad id!' }, { x: 1 } as unknown as Run], NOW)));
    expect(bad.runs.map((r) => r.id)).toEqual(['one1']);
    expect(bad.problems).toEqual(['Run one1 is in the file twice.', 'Entry 3 is not a run.', 'Entry 4 is not a run.']);
  });
});
