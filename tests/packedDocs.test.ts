// 1.3.146: the shared document store (shared/store/packedDocs.ts) and command queue
// (shared/store/commandQueue.ts) that runs, archived runs and benchmarks all use.
import { describe, expect, it } from 'vitest';
import { PackedDocs } from '../shared/store/packedDocs.ts';
import { CommandQueue } from '../shared/store/commandQueue.ts';
import { KvStore } from '../shared/store.ts';
import { FakeCribl } from './fakeCribl.ts';

interface Doc { id: string; blob: string }
/** Random text doesn't compress, so this many characters is split into parts. */
const noise = (n: number) => Array.from({ length: n / 8 }, () => Math.random().toString(36).slice(2, 10).padEnd(8, 'x')).join('');
const keys = { doc: (id: string) => `t/doc/${id}`, parts: (id: string) => `t/part/${id}/` };
const partsOf = (cribl: FakeCribl, id: string) => [...cribl.kv.keys()].filter((k) => k.startsWith(keys.parts(id)));

class FlakyKv extends KvStore {
  failReads = new Set<string>();
  override async get<T>(key: string): Promise<T | undefined> {
    if (this.failReads.has(key)) { this.failReads.delete(key); throw new Error('KV read failed'); }
    return super.get<T>(key);
  }
}

describe('packed documents', () => {
  for (const mode of ['tracked', 'list'] as const) {
    it(`writes, reads back and replaces a split document without leaving old parts (${mode})`, async () => {
      const cribl = new FakeCribl();
      const docs = new PackedDocs<Doc>(new KvStore(cribl.fetch, '/api/v1'), keys, 'Doc', mode);
      const one = { id: 'd1', blob: noise(400_000) };
      await docs.write('d1', one);
      expect(partsOf(cribl, 'd1').length).toBeGreaterThan(1);
      expect(await docs.read('d1')).toEqual(one);
      const two = { id: 'd1', blob: noise(400_000) };
      await docs.write('d1', two);
      expect(await docs.read('d1')).toEqual(two);
      const gens = new Set(partsOf(cribl, 'd1').map((k) => k.split('/')[3]));
      expect(gens.size).toBe(1);
      await docs.remove('d1');
      expect(partsOf(cribl, 'd1')).toEqual([]);
      expect(await docs.read('d1')).toBeUndefined();
    });
  }

  it('reads again when a save replaced the parts while it read', async () => {
    const cribl = new FakeCribl();
    const kv = new KvStore(cribl.fetch, '/api/v1');
    const writer = new PackedDocs<Doc>(kv, keys, 'Doc', 'list');
    await writer.write('d2', { id: 'd2', blob: noise(400_000) });
    const head = cribl.kv.get(keys.doc('d2'))!;
    const fresh = { id: 'd2', blob: noise(400_000) };
    await writer.write('d2', fresh);
    // A reader that saw the old envelope finds its parts gone, and reads the new save instead.
    const stale = new (class extends KvStore {
      first = true;
      override async get<T>(key: string): Promise<T | undefined> {
        if (key === keys.doc('d2') && this.first) { this.first = false; return JSON.parse(head) as T; }
        return super.get<T>(key);
      }
    })(cribl.fetch, '/api/v1');
    expect(await new PackedDocs<Doc>(stale, keys, 'Doc', 'list').read('d2')).toEqual(fresh);
  });

  it('a small document stays plain JSON', async () => {
    const cribl = new FakeCribl();
    const docs = new PackedDocs<Doc>(new KvStore(cribl.fetch, '/api/v1'), keys, 'Doc', 'tracked');
    await docs.write('d3', { id: 'd3', blob: 'small' });
    expect(JSON.parse(cribl.kv.get(keys.doc('d3'))!)).toEqual({ id: 'd3', blob: 'small' });
  });
});

describe('command queue', () => {
  it('returns commands oldest first, keeps one it could not read, and removes empty keys', async () => {
    const cribl = new FakeCribl();
    const kv = new FlakyKv(cribl.fetch, '/api/v1');
    const q = new CommandQueue<{ at: number; n: number }>(kv, (o) => `q/${o}/`, 'test');
    await q.put('o', 'b', { at: 2, n: 2 });
    await q.put('o', 'a', { at: 3, n: 3 });
    await q.put('o', 'c', { at: 1, n: 1 });
    kv.failReads.add('q/o/a');
    const first = await q.peek('o');
    expect(first.commands.map((c) => c.command.n)).toEqual([1, 2]);
    expect(first.keys.sort()).toEqual(['q/o/b', 'q/o/c']);
    await q.ack(first.keys);
    const second = await q.peek('o');
    expect(second.commands.map((c) => c.command.n)).toEqual([3]);
    await q.clear('o');
    expect((await q.peek('o')).keys).toEqual([]);
  });
});
