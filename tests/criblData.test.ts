// The shared Cribl lists (src/lib/criblData.ts): one read within the cache window, failures not kept,
// any write clears them.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls = { n: 0, fail: false };
vi.mock('../src/lib/clients', () => {
  const onCriblWrite = new Set<() => void>();
  return {
    onCriblWrite,
    api: {
      searchDatasets: async () => { calls.n += 1; if (calls.fail) throw new Error('down'); return [{ id: `d${calls.n}` }]; },
    },
  };
});

const { reads, invalidate } = await import('../src/lib/criblData');
const { onCriblWrite } = await import('../src/lib/clients');

describe('criblData reads', () => {
  beforeEach(() => { invalidate(); calls.n = 0; calls.fail = false; });

  it('shares one read', async () => {
    const [a, b] = await Promise.all([reads.searchDatasets(), reads.searchDatasets()]);
    expect(a).toBe(b);
    expect(calls.n).toBe(1);
    await reads.searchDatasets(true);
    expect(calls.n).toBe(2);
  });

  it('does not keep a failed read', async () => {
    calls.fail = true;
    await expect(reads.searchDatasets()).rejects.toThrow('down');
    calls.fail = false;
    expect(await reads.searchDatasets()).toEqual([{ id: 'd2' }]);
  });

  it('a write to Cribl clears the lists', async () => {
    await reads.searchDatasets();
    for (const fn of onCriblWrite) fn();
    await reads.searchDatasets();
    expect(calls.n).toBe(2);
  });
});
