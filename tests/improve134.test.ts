// 1.3.134 shared pieces: one duration formatter, chunkTries, the typed-delete match, and the KV bulk
// scan (with its key-by-key fallback) behind RunStore.summaries.
import { describe, expect, it } from 'vitest';
import { durationText } from '../shared/text';
import { chunkTries } from '../shared/run/chunking';
import { NEW_RUN_SECTION_IDS, SECTIONS } from '../shared/app/sectionModes';
import { KvStore, RunStore } from '../shared/store';
import { FakeCribl } from './fakeCribl';

describe('durationText', () => {
  it('keeps each style the old formatters had', () => {
    expect(durationText(undefined)).toBe('—');
    expect(durationText(-1)).toBe('—');
    expect(durationText(9_000)).toBe('9s');
    expect(durationText(242_000)).toBe('4m 2s');
    expect(durationText(3_900_000)).toBe('1h 5m');
    expect(durationText(45_000, 'units')).toBe('45 s');
    expect(durationText(720_000, 'units')).toBe('12 min');
    expect(durationText(9_000_000, 'units')).toBe('2.5 h');
    expect(durationText(1_000, 'words')).toBe('1 second');
    expect(durationText(720_000, 'words')).toBe('12 minutes');
    expect(durationText(12_600_000, 'words')).toBe('3.5 hours');
    expect(durationText(4 * 86_400_000, 'words')).toBe('4 days');
    expect(durationText(250, 'precise')).toBe('250 ms');
    expect(durationText(1_250, 'precise')).toBe('1.25 s');
    expect(durationText(125_000, 'precise')).toBe('2 min 5 s');
  });
});

describe('chunkTries', () => {
  it('takes the larger of tries and attempts', () => {
    expect(chunkTries({ attempts: 2 })).toBe(2);
    expect(chunkTries({ attempts: 1, tries: 3 })).toBe(3);
  });
});

describe('dialog sections', () => {
  it('keeps New run\'s All sections switch to its own sections', () => {
    for (const id of ['copy', 'schedule', 'benchmark'] as const) {
      expect(SECTIONS.find((s) => s.id === id)?.step).toBe(3);
      expect(NEW_RUN_SECTION_IDS).not.toContain(id);
    }
  });
});

describe('KV scan', () => {
  const seed = async (kv: KvStore, n: number) => {
    for (let i = 0; i < n; i++) await kv.put(`runs/sum/r${String(i).padStart(4, '0')}`, { id: `r${i}`, name: `run ${i}`, createdAt: i, status: 'completed' });
    await kv.put('runs/doc/x', { not: 'a summary' });
  };

  it('reads every page, following nextCursor', async () => {
    const c = new FakeCribl();
    const kv = new KvStore(c.fetch, '/api/v1');
    await seed(kv, 2500);
    c.calls.length = 0;
    const got = await kv.scan<{ id: string }>('runs/sum/');
    expect(got).toHaveLength(2500);
    expect(c.calls.filter((x) => x.startsWith('POST /kvstore/scan'))).toHaveLength(3);
    expect(c.calls.some((x) => x.startsWith('GET /kvstore/'))).toBe(false);
  });

  it('summaries come from the scan, newest first, and fall back to key by key', async () => {
    for (const noScan of [false, true]) {
      const c = new FakeCribl();
      c.noKvScan = noScan;
      const store = new RunStore(new KvStore(c.fetch, '/api/v1'));
      await seed(store.kv, 12);
      c.calls.length = 0;
      const sums = await store.summaries();
      expect(sums.map((s) => s.createdAt)).toEqual([11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0]);
      const gets = c.calls.filter((x) => x.startsWith('GET /kvstore/runs/sum/')).length;
      expect(gets).toBe(noScan ? 12 : 0);
    }
  });
});
