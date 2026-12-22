// 1.3.82: a run bigger than Cribl's 100 KiB app-store value is gzipped, and split into parts when
// still too big, so it always saves (live: a 731-chunk run failed every save with HTTP 413).
import { describe, expect, it } from 'vitest';
import { createRun } from '../shared/run/runs.ts';
import { DOC_LIMIT_BYTES, isPacked, packDoc, partPrefix, unpackDoc } from '../shared/run/runDoc.ts';
import { KvStore, RunStore } from '../shared/store.ts';
import type { Run } from '../shared/types.ts';
import { FakeCribl } from './fakeCribl.ts';
import { config } from './helpers.ts';

const NOW = Date.UTC(2026, 11, 18);

function bigRun(chunks: number, noise = false): Run {
  const run = createRun(config({ earliest: (NOW - chunks * 3600_000) / 1000, latest: NOW / 1000, chunkSeconds: 3600 } as never), 'backend', 'rbig', NOW);
  run.chunks.forEach((c, i) => Object.assign(c, {
    status: 'completed', attempts: 1, tries: 1, startedAt: NOW + i, completedAt: NOW + i + 8000, eventCount: 1000 + i, sentCount: 1000 + i,
    jobId: noise ? `${NOW + i * 7919}.${Math.random().toString(36).slice(2, 8)}` : `${NOW + i}.job`, cacheTag: noise ? Math.random().toString(36).slice(2, 12) : `t${i}`,
  }));
  return run;
}

function store(cribl: FakeCribl) {
  return new RunStore(new KvStore(cribl.fetch, '/api/v1'));
}

describe('run documents over 100 KiB (1.3.82)', () => {
  it('a small run is stored as plain JSON, as before', () => {
    const run = bigRun(5);
    expect(packDoc(run, 'g').head).toBe(run);
  });

  it('a 731-chunk run saves gzipped in one value and reads back the same', async () => {
    const cribl = new FakeCribl();
    const s = store(cribl);
    const run = bigRun(731);
    expect(JSON.stringify(run).length).toBeGreaterThan(100 * 1024);
    await s.saveRun(run);
    const raw = JSON.parse(cribl.kv.get('runs/doc/rbig')!);
    expect(isPacked(raw)).toBe(true);
    expect(raw.parts).toBe(1);
    expect(await s.getRun('rbig')).toEqual(run);
  });

  it('a run too big even gzipped is split into parts; a later smaller save removes the old parts', async () => {
    const cribl = new FakeCribl();
    const s = store(cribl);
    const run = bigRun(5000, true);
    await s.saveRun(run);
    const head = JSON.parse(cribl.kv.get('runs/doc/rbig')!);
    expect(head.parts).toBeGreaterThan(1);
    expect([...cribl.kv.keys()].filter((k) => k.startsWith(partPrefix('rbig'))).length).toBe(head.parts - 1);
    for (const v of cribl.kv.values()) expect(new TextEncoder().encode(v).length).toBeLessThanOrEqual(100 * 1024);
    const fresh = store(cribl);
    expect(await fresh.getRun('rbig')).toEqual(run);
    // shrink: the next save fits in one value and the earlier parts go
    const small = { ...run, chunks: run.chunks.slice(0, 10) };
    await fresh.saveRun(small);
    expect([...cribl.kv.keys()].filter((k) => k.startsWith(partPrefix('rbig')))).toEqual([]);
    expect((await store(cribl).getRun('rbig'))?.chunks.length).toBe(10);
    await fresh.deleteRun('rbig');
    // 1.3.111: only the run archive's copy is left (tests/archive.test.ts).
    expect([...cribl.kv.keys()].filter((k) => k.includes('rbig') && !k.startsWith('archive/'))).toEqual([]);
    expect((await fresh.getArchived('rbig'))?.chunks.length).toBe(10);
  });

  it('refuses a plain value over 100 KiB with a clear message, without calling the store', async () => {
    const cribl = new FakeCribl();
    await expect(store(cribl).kv.put('x', 'y'.repeat(110 * 1024))).rejects.toThrow(/over Cribl's 100 KB limit/);
  });

  it('packs round-trip', () => {
    const run = bigRun(2000, true);
    const { head, parts } = packDoc(run, 'g1');
    expect(JSON.stringify(head).length).toBeLessThan(DOC_LIMIT_BYTES + 100);
    expect(unpackDoc(head as never, parts)).toEqual(run);
  });
});
