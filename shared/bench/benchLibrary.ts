// 1.3.128: the library of performance searches, in the app's KV store:
//   bench/lib/<id>   one LibSearch (shared/bench/benchmark.ts): title, what it shows, KQL with {{dataset}}
// New benchmark offers every one beside the built-in searches; an edited copy of a built-in one
// (`basedOn`) is offered in its place. A benchmark keeps its own copy of each search it runs (spec
// `searches`), so editing or deleting one here never changes a report.
import { LIB_ID, validateLibSearch, type BuiltinTestId, type LibSearch } from './benchmark.js';
import type { KvStore } from '../store.js';
import { quiet } from '../app/bestEffort.js';

export const BENCH_LIB = 'bench/lib/';

/** A library id from a title: lowercase words joined by -, made unique against the ids taken. */
export function libIdFor(title: string, taken: Iterable<string>): string {
  const base = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'search';
  const used = new Set(taken);
  if (!used.has(base) && LIB_ID.test(base)) return base;
  for (let i = 2; ; i++) {
    const id = `${base.slice(0, 44)}-${i}`;
    if (!used.has(id)) return id;
  }
}

/** The library's searches that stand in for a built-in one (newest first). */
export function editsOf(lib: LibSearch[], test: BuiltinTestId): LibSearch[] {
  return lib.filter((l) => l.basedOn === test).sort((a, z) => z.updatedAt - a.updatedAt);
}

export class BenchLibrary {
  readonly kv: KvStore;
  constructor(kv: KvStore) {
    this.kv = kv;
  }

  async list(): Promise<LibSearch[]> {
    const keys = await this.kv.keys(BENCH_LIB);
    const out: LibSearch[] = [];
    for (const k of keys) {
      const v = await this.kv.get<LibSearch>(k).catch(quiet('benchLibrary'));
      if (v && typeof v.query === 'string') out.push(v);
    }
    return out.sort((a, z) => a.title.localeCompare(z.title));
  }

  get(id: string): Promise<LibSearch | undefined> {
    return this.kv.get<LibSearch>(`${BENCH_LIB}${id}`);
  }

  async save(s: LibSearch): Promise<void> {
    const problems = validateLibSearch(s);
    if (problems.length) throw new Error(problems.join(' '));
    await this.kv.put(`${BENCH_LIB}${s.id}`, s);
  }

  delete(id: string): Promise<void> {
    return this.kv.delete(`${BENCH_LIB}${id}`);
  }
}
