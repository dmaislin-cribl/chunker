// 1.3.73: a tagged export that fails part-way resumes (writes only the missing events), and export
// runs can wait for each chunk plus a pause.
import { describe, expect, it } from 'vitest';
import { CriblApi } from '../shared/api.ts';
import { compareCounts, chunkCountQuery } from '../shared/run/countCheck.ts';
import { driveRun } from '../shared/app/driver.ts';
import { applyCommand } from '../shared/engine.ts';
import { isDropped } from '../shared/engine/chunks.ts';
import { chunkQuery } from '../shared/plan/query.ts';
import { pauseAfterEach, waitsForEach } from '../shared/plan/pacing.ts';
import {
  RESUME_RIGHT_MAX, canResume, chunkTags, partLabel, partitionChunk, partsFor, resumeCountQuery, resumeStages, suggestKeyField, validateKeyField,
} from '../shared/run/resume.ts';
import { createRun } from '../shared/run/runs.ts';
import { KvStore, RunStore } from '../shared/store.ts';
import { suggestChunking } from '../shared/plan/suggest.ts';
import type { Chunk, Run, RunConfig } from '../shared/types.ts';
import { FakeCribl } from './fakeCribl.ts';
import { config } from './helpers.ts';

const exportTo = { kind: 'lake' as const, datasetId: 'target_ds', lakeId: 'default', tag: true, keyField: 'eventID' };
const DAY = 86_400;

function setup(cfg: Partial<RunConfig> = {}) {
  const cribl = new FakeCribl();
  cribl.datasets.set('target_ds', { id: 'target_ds', rows: new Map() });
  const f = (u: string, i?: RequestInit) => cribl.fetch(u, i);
  const api = new CriblApi(f, '/api/v1');
  const store = new RunStore(new KvStore(f, '/api/v1'));
  let clock = 1_700_000_000_000;
  const now = () => clock;
  const advance = (ms: number) => (clock += ms);
  const run = createRun(config({ delivery: 'export', export: exportTo, latest: 1_000 + DAY, concurrency: 1, retries: 1, ...cfg }), 'backend', 'r1', clock);
  const drive = () => driveRun('r1', { api, store, engine: 'backend', now });
  const until = async (pred: (r: Run) => boolean, stepMs = 5_000, max = 400) => {
    let r: Run | undefined;
    for (let i = 0; i < max; i++) {
      r = await drive();
      if (r && pred(r)) return r;
      advance(stepMs);
    }
    throw new Error(`condition not met; last status ${r?.status}`);
  };
  return { cribl, store, run, drive, until, advance, now };
}

/** The export fails once after writing `wrote` events; count searches report what the fake holds. */
function failOnceAfter(t: ReturnType<typeof setup>, wrote: number) {
  const queries: string[] = [];
  let failed = false;
  t.cribl.planner = (j) => {
    queries.push(j.query);
    if (/summarize n=count\(\)$/.test(j.query)) {
      const tags = [...(j.query.match(/sc_try in \(([^)]*)\)/)?.[1] ?? '').matchAll(/"([^"]+)"/g)].map((x) => x[1]);
      const ds = t.cribl.datasets.get('target_ds')!;
      return { final: 'completed', rows: [{ n: tags.reduce((s, x) => s + (ds.rows.get(x) ?? 0), 0) }] };
    }
    if (/export to /.test(j.query) && !failed) {
      failed = true;
      return { final: 'failed', reason: 'Error running search: Unable to connect to host', partial: wrote };
    }
    return { final: 'completed', count: 10 };
  };
  return queries;
}

describe('resume query building', () => {
  const c = { earliest: 1_000, latest: 1_000 + DAY, skipTags: ['r1_c1_a1'] };
  it('anti-joins against what the earlier attempts wrote, a day either side', () => {
    expect(resumeStages({ export: exportTo }, 'r1', c)).toBe(
      ` | join kind=leftanti (dataset="target_ds" earliest=${1_000 - DAY} latest=${1_000 + 2 * DAY} | where sc_run == "r1" and sc_try in ("r1_c1_a1") | project eventID) on eventID`,
    );
    expect(resumeCountQuery({ export: exportTo }, 'r1', c)).toMatch(/sc_try in \("r1_c1_a1"\) \| summarize n=count\(\)$/);
  });
  it('a partition filters both sides by hash', () => {
    const s = resumeStages({ export: exportTo }, 'r1', { ...c, part: { mod: 4, rem: 2 } });
    expect(s.startsWith(" | where hash(tostring(['eventID']), 4) == 2 | join kind=leftanti")).toBe(true);
    expect(s).toMatch(/sc_try in \("r1_c1_a1"\) \| where hash\(tostring\(\['eventID'\]\), 4\) == 2 \| project eventID\) on eventID$/);
  });
  it('nothing to skip, no stages; the join goes before the tags in the export', () => {
    expect(resumeStages({ export: exportTo }, 'r1', { earliest: 0, latest: 1 })).toBe('');
    const q = chunkQuery(config({ delivery: 'export', export: exportTo }), 'r1', 'r1_c1_a2', { earliest: 1_000, latest: 1_000 + DAY, skipTags: ['r1_c1_a1'] });
    expect(q.indexOf('join kind=leftanti')).toBeGreaterThan(0);
    expect(q.indexOf('join kind=leftanti')).toBeLessThan(q.indexOf('sc_try="r1_c1_a2"'));
  });
  it('sizes partitions under the join limit and picks a key field', () => {
    expect(partsFor(0)).toBe(1);
    expect(partsFor(RESUME_RIGHT_MAX)).toBe(1);
    expect(partsFor(RESUME_RIGHT_MAX + 1)).toBe(2);
    expect(partsFor(1e9)).toBe(64);
    expect(suggestKeyField(['_time', 'id', 'eventID'])).toBe('eventID');
    expect(suggestKeyField(['_time'])).toBeUndefined();
    expect(validateKeyField('eventID')).toBeUndefined();
    expect(validateKeyField('a.b')).toMatch(/can't be used/);
    expect(canResume({ delivery: 'export', export: exportTo })).toBe(true);
    expect(canResume({ delivery: 'export', export: { ...exportTo, tag: false } })).toBe(false);
    expect(canResume({ delivery: 'export', export: { ...exportTo, keyField: undefined } })).toBe(false);
  });
  it('partitions cover the chunk once; the first keeps the earlier attempts for the count', () => {
    const base: Chunk = { id: 'c1', earliest: 0, latest: 10, status: 'pending', attempts: 2, skipTags: ['a1'], keptTags: ['a1'] };
    const parts = partitionChunk(base, 3);
    expect(parts.map((p) => p.part)).toEqual([{ mod: 3, rem: 0 }, { mod: 3, rem: 1 }, { mod: 3, rem: 2 }]);
    expect(parts.map((p) => p.keptTags)).toEqual([['a1'], undefined, undefined]);
    expect(parts.every((p) => p.partOf === 'c1' && p.skipTags?.[0] === 'a1' && p.attempts === 0)).toBe(true);
    // Splitting part 2 of 3 again: mod 6, remainders 1 and 4 (hash(x,6)%3 == hash(x,3)).
    expect(partitionChunk(parts[1], 2).map((p) => p.part)).toEqual([{ mod: 6, rem: 1 }, { mod: 6, rem: 4 }]);
    expect(partLabel(parts[2])).toBe('part 3 of 3');
    expect(chunkTags({ keptTags: ['a1'], cacheTag: 'a2' })).toEqual(['a1', 'a2']);
  });
  it('counts and compares partitions as one chunk', () => {
    const cfg = config({ delivery: 'export', export: exportTo });
    const parts = partitionChunk({ id: 'c1', earliest: 0, latest: 10, status: 'pending', attempts: 1 }, 2);
    expect(chunkCountQuery(cfg, parts[1])).toMatch(/where hash\(tostring\(\['eventID'\]\), 2\) == 1/);
    // Part 1 holds the failed attempt's events for both parts: 7 + 3 written, 5 + 5 in the source.
    const done = parts.map((p, i) => ({ ...p, status: 'completed' as const, eventCount: i ? 3 : 7, check: { source: 5 } } as Chunk));
    expect(compareCounts({ config: cfg }, done)).toMatchObject({ checked: 2, matched: 2, mismatched: [] });
  });
  it('recognises a dropped search', () => {
    expect(isDropped('Error running search: Unable to connect to host')).toBe(true);
    expect(isDropped('Search failed: syntax error')).toBe(false);
  });
});

describe('a tagged export that fails part-way', () => {
  it('nothing written: the next attempt writes the whole chunk, with no join', async () => {
    const t = setup();
    const queries = failOnceAfter(t, 0);
    await t.store.saveRun(t.run);
    const done = await t.until((r) => r.status !== 'running');
    expect(done.status).toBe('completed');
    const exports = queries.filter((q) => /export to /.test(q));
    expect(exports).toHaveLength(2);
    expect(exports[1]).not.toMatch(/leftanti/);
    expect(done.log.some((l) => /wrote nothing/.test(l.message))).toBe(true);
  });

  it('some written: counts until two counts agree, then writes only the rest', async () => {
    const t = setup();
    const queries = failOnceAfter(t, 1_234);
    await t.store.saveRun(t.run);
    const done = await t.until((r) => r.status !== 'running');
    expect(done.status).toBe('completed');
    expect(queries.filter((q) => /summarize n=count\(\)$/.test(q)).length).toBeGreaterThanOrEqual(2);
    const exports = queries.filter((q) => /export to /.test(q));
    expect(exports).toHaveLength(2);
    expect(exports[1]).toMatch(/join kind=leftanti .*sc_try in \("[^"]+"\)/);
    const c = done.chunks[0];
    expect(c.keptTags).toHaveLength(1);
    expect(chunkTags(c)).toHaveLength(2);
    expect(done.log.some((l) => /wrote 1,234 of this chunk's events/.test(l.message))).toBe(true);
  });

  it('more than one join can read: splits into partitions by event ID', async () => {
    const t = setup();
    const queries = failOnceAfter(t, 100_000);
    await t.store.saveRun(t.run);
    const done = await t.until((r) => r.status !== 'running');
    expect(done.status).toBe('completed');
    const parts = done.chunks.filter((c) => c.part);
    expect(parts).toHaveLength(3);
    expect(parts.every((c) => c.status === 'completed' && c.partOf === done.chunks[0].id)).toBe(true);
    const resumed = queries.filter((q) => /export to /.test(q) && /leftanti/.test(q));
    expect(resumed).toHaveLength(3);
    expect(resumed.every((q) => /where hash\(tostring\(\['eventID'\]\), 3\) == \d/.test(q))).toBe(true);
  });

  it('without an event ID field, the old rule: not retried, so nothing is written twice', async () => {
    const t = setup({ export: { ...exportTo, tag: false, keyField: undefined } });
    failOnceAfter(t, 50);
    await t.store.saveRun(t.run);
    const done = await t.until((r) => r.status !== 'running');
    expect(done.chunks[0].status).toBe('failed');
    expect(done.chunks[0].error).toMatch(/not run again automatically/);
  });
});

describe('wait for each chunk, then pause', () => {
  it('starts one chunk at a time and waits the pause after each', async () => {
    const t = setup({ latest: 1_000 + 3 * DAY, concurrency: 3, waitForEach: true, pauseSeconds: 60 });
    const starts: number[] = [];
    t.cribl.planner = (j) => {
      if (/export to /.test(j.query)) starts.push(t.now());
      return { polls: 1, final: 'completed', count: 10 };
    };
    await t.store.saveRun(t.run);
    let maxRunning = 0;
    const done = await t.until((r) => {
      maxRunning = Math.max(maxRunning, r.chunks.filter((c) => c.status === 'running').length);
      return r.status !== 'running';
    });
    expect(done.status).toBe('completed');
    expect(maxRunning).toBe(1);
    expect(starts).toHaveLength(3);
    for (let i = 1; i < starts.length; i++) expect(starts[i] - starts[i - 1]).toBeGreaterThanOrEqual(60_000);
  });

  it('the Pacing command turns waiting on or off and sets the pause, while running', async () => {
    const t = setup({ latest: 1_000 + 3 * DAY });
    t.cribl.planner = () => ({ polls: 50, final: 'completed', count: 10 });
    await t.store.saveRun(t.run);
    let r = (await t.drive())!;
    const deps = { api: undefined as never, store: t.store, engine: 'backend', now: t.now } as never;
    // 1.3.75: an export with no setting already waits for each chunk (shared/plan/pacing.ts).
    expect(waitsForEach(r.config)).toBe(true);
    expect(pauseAfterEach(r.config)).toBe(10);
    r = await applyCommand(r, { id: 'p0', runId: 'r1', type: 'resize', at: t.now(), waitForEach: false }, deps);
    expect(r.config.waitForEach).toBe(false);
    expect(waitsForEach(r.config)).toBe(false);
    r = await applyCommand(r, { id: 'p1', runId: 'r1', type: 'resize', at: t.now(), waitForEach: true, pauseSeconds: 120 }, deps);
    expect(r.config).toMatchObject({ waitForEach: true, pauseSeconds: 120 });
  });
});

describe('the most events per export chunk (Settings)', () => {
  it('caps the suggested chunk size', () => {
    const input = { earliest: 0, latest: 30 * DAY, estimatedEvents: 30_000_000, rowLimit: 0, maxChunks: 10_000, maxConcurrency: 5 };
    const free = suggestChunking(input)!;
    const capped = suggestChunking({ ...input, maxEvents: 500_000 })!;
    expect(capped.seconds).toBeLessThan(free.seconds);
    expect((30_000_000 * capped.seconds) / (30 * DAY)).toBeLessThanOrEqual(500_000);
  });
});

describe('1.3.75: exports run one at a time and retry on their own', () => {
  it('an export with no pacing setting (Run again of an older run) runs one chunk at a time, 10 s apart (60 s before 1.3.80)', async () => {
    const t = setup({ latest: 1_000 + 3 * DAY, concurrency: 3 });
    const starts: number[] = [];
    t.cribl.planner = (j) => {
      if (/export to /.test(j.query)) starts.push(t.now());
      return { polls: 1, final: 'completed', count: 10 };
    };
    await t.store.saveRun(t.run);
    let most = 0;
    const done = await t.until((r) => {
      most = Math.max(most, r.chunks.filter((c) => c.status === 'running' || c.status === 'launching').length);
      return r.status !== 'running';
    });
    expect(done.status).toBe('completed');
    expect(most).toBe(1);
    for (let i = 1; i < starts.length; i++) expect(starts[i] - starts[i - 1]).toBeGreaterThanOrEqual(10_000);
  });

  it('without an event ID field, finds one in what the failed attempt wrote and writes only the rest', async () => {
    const t = setup({ export: { ...exportTo, keyField: undefined } });
    t.cribl.writtenFields = { eventID: 'e1', eventName: 'AssumeRole' };
    const queries = failOnceAfter(t, 500);
    await t.store.saveRun(t.run);
    const done = await t.until((r) => r.status !== 'running');
    expect(done.status).toBe('completed');
    expect(done.config.export?.keyField).toBe('eventID');
    expect(done.log.some((l) => /Found eventID in the events the failed attempt wrote/.test(l.message))).toBe(true);
    const exports = queries.filter((q) => /export to /.test(q));
    expect(exports.at(-1)).toMatch(/join kind=leftanti .* on eventID/);
  });

  it('when no event ID field can be found, writes the chunk again and reports the duplicates', async () => {
    const t = setup({ export: { ...exportTo, keyField: undefined } });
    t.cribl.writtenFields = { message: 'no id here' };
    const queries = failOnceAfter(t, 500);
    await t.store.saveRun(t.run);
    const done = await t.until((r) => r.status !== 'running');
    expect(done.log.some((l) => /No field unique per event was found/.test(l.message))).toBe(true);
    expect(queries.filter((q) => /export to /.test(q)).at(-1)).not.toMatch(/leftanti/);
    expect(done.chunks[0].keptTags).toBeUndefined();
    expect(done.cache?.superseded).toBe(500);
  });

  it('a chunk that times out twice is halved in time before its next attempt', async () => {
    const t = setup({ retries: 3 });
    let n = 0;
    t.cribl.planner = (j) => {
      if (/summarize n=count\(\)$/.test(j.query)) return { final: 'completed', rows: [{ n: 0 }] };
      if (/export to /.test(j.query) && n++ < 2) return { final: 'failed', reason: 'Search job timed out' };
      return { final: 'completed', count: 10 };
    };
    await t.store.saveRun(t.run);
    const done = await t.until((r) => r.status !== 'running');
    expect(done.status).toBe('completed');
    expect(done.chunks[0]).toMatchObject({ status: 'split', heavy: 2 });
    expect(done.chunks.filter((c) => c.splitFrom === done.chunks[0].id)).toHaveLength(2);
    expect(done.log.some((l) => /split in half by time/.test(l.message))).toBe(true);
  });
});
