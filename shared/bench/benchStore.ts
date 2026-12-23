// Where benchmarks live in the app's KV store (1.3.117):
//   bench/doc/<id>          the document (gzipped and split like a run when big, shared/run/runDoc.ts)
//   bench/part/<id>/<gen>/n its other parts
//   bench/sum/<id>          the row for the Benchmarks list
//   bench/active/<id>       present while the engine has work (copy, wait, verify, search)
//   bench/cmd/<id>/<ms>     commands from the UI for an active benchmark
// Only the engine writes an active benchmark's document; the UI queues commands. A benchmark that is
// done or stopped is written by the UI directly (Run the searches again, rename).
import { benchSummary, type BenchPhase, type BenchSummary, type BenchTestId, type Benchmark, type LibSearch } from './benchmark.js';
import { isPacked, packDoc, unpackDoc } from '../run/runDoc.js';
import type { KvStore } from '../store.js';
import { noteQuiet, quiet } from '../app/bestEffort.js';

export const BENCH_DOC = 'bench/doc/';
export const BENCH_SUM = 'bench/sum/';
export const BENCH_ACTIVE = 'bench/active/';
export const BENCH_CMD = 'bench/cmd/';
const partPrefix = (id: string) => `bench/part/${id}/`;
const partKey = (id: string, gen: string, n: number) => `${partPrefix(id)}${gen}/${n}`;

const ACTIVE = new Set<BenchPhase>(['copy', 'wait', 'verify', 'search']);
export const benchActive = (b: Pick<Benchmark, 'phase'>) => ACTIVE.has(b.phase);

export type BenchCommand =
  | { kind: 'stop'; at: number; by?: string }
  | { kind: 'searchAnyway'; at: number; by?: string }
  | { kind: 'rerun'; at: number; by?: string; repeats?: number }
  // 1.3.128: fill the empty cells, and run the failed or timed-out searches again.
  | { kind: 'runMissing'; at: number; by?: string; test?: BenchTestId; target?: string }
  | { kind: 'retryFailed'; at: number; by?: string }
  /** 1.3.128: a longer (or shorter) timeout per search and per count; a count that didn't finish counts again. */
  | { kind: 'timeout'; at: number; by?: string; minutes: number }
  /** 1.3.130: rename the benchmark and its datasets (an empty name goes back to the built one). */
  | { kind: 'rename'; at: number; by?: string; name?: string; labels?: Record<string, string> }
  /** 1.3.130: more searches for an existing benchmark, run on the same datasets. */
  | { kind: 'addTests'; at: number; by?: string; tests: BenchTestId[]; searches?: LibSearch[] }
  /** 1.3.138: a stopped benchmark goes on where it stopped. */
  | { kind: 'resume'; at: number; by?: string }
  /** 1.3.139: the executive summary someone wrote (empty removes it). */
  | { kind: 'note'; at: number; by?: string; text: string; from?: 'ai' | 'numbers'; basis?: string }
  /** 1.3.143: a comment on one test's results (empty removes it). */
  | { kind: 'testNote'; at: number; by?: string; test: BenchTestId; text: string }
  /** 1.3.144: drop the canceled jobs from Search jobs. */
  | { kind: 'removeCanceledJobs'; at: number; by?: string }
  /** 1.3.143: drop the canceled searches from the results. */
  | { kind: 'removeCanceled'; at: number; by?: string };

export class BenchStore {
  readonly kv: KvStore;
  constructor(kv: KvStore) {
    this.kv = kv;
  }

  async get(id: string): Promise<Benchmark | undefined> {
    const head = await this.kv.get<unknown>(`${BENCH_DOC}${id}`);
    if (!isPacked(head)) return head as Benchmark | undefined;
    const rest: string[] = [];
    if (head.parts > 1 && head.gen) {
      for (let n = 1; n < head.parts; n++) {
        const part = await this.kv.get<string>(partKey(id, head.gen, n));
        if (typeof part !== 'string') throw new Error(`Benchmark "${id}" is stored in parts and part ${n} is missing.`);
        rest.push(part);
      }
    }
    return unpackDoc<Benchmark>(head, rest);
  }

  /** Writes the document, its row and its active marker (marker first when it becomes active, deleted last). */
  async save(b: Benchmark): Promise<void> {
    const gen = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const { head, parts } = packDoc(b, gen);
    const old = parts.length || isPacked(head) ? await this.kv.keys(partPrefix(b.id)).catch(quiet('benchStore', [] as string[])) : [];
    if (benchActive(b)) await this.kv.put(`${BENCH_ACTIVE}${b.id}`, b.updatedAt);
    for (const [i, part] of parts.entries()) await this.kv.put(partKey(b.id, gen, i + 1), part);
    await this.kv.put(`${BENCH_DOC}${b.id}`, head);
    await this.kv.put(`${BENCH_SUM}${b.id}`, benchSummary(b));
    for (const k of old) if (!k.startsWith(`${partPrefix(b.id)}${gen}/`)) await this.kv.delete(k).catch(quiet('benchStore'));
    if (!benchActive(b)) await this.kv.delete(`${BENCH_ACTIVE}${b.id}`).catch(quiet('benchStore'));
  }

  async list(): Promise<BenchSummary[]> {
    const keys = await this.kv.keys(BENCH_SUM);
    const rows = await Promise.all(keys.map((k) => this.kv.get<BenchSummary>(k).catch(quiet('benchStore'))));
    return rows.filter((r): r is BenchSummary => !!r).sort((a, b) => b.createdAt - a.createdAt);
  }

  async activeIds(): Promise<string[]> {
    return (await this.kv.keys(BENCH_ACTIVE)).map((k) => k.slice(BENCH_ACTIVE.length));
  }

  /** Deletes the benchmark's record only: its copies (datasets) and copy runs stay. */
  async delete(id: string): Promise<void> {
    await this.kv.delete(`${BENCH_ACTIVE}${id}`).catch(quiet('benchStore'));
    await this.kv.delete(`${BENCH_SUM}${id}`);
    await this.kv.delete(`${BENCH_DOC}${id}`);
    for (const k of await this.kv.keys(partPrefix(id)).catch(quiet('benchStore', [] as string[]))) await this.kv.delete(k).catch(quiet('benchStore'));
    for (const k of await this.kv.keys(`${BENCH_CMD}${id}/`).catch(quiet('benchStore', [] as string[]))) await this.kv.delete(k).catch(quiet('benchStore'));
  }

  async queueCommand(id: string, cmd: BenchCommand): Promise<void> {
    await this.kv.put(`${BENCH_CMD}${id}/${cmd.at}${Math.random().toString(36).slice(2, 5)}`, cmd);
  }

  /**
   * Commands waiting for the benchmark, oldest first, with their keys (deleted once applied and saved).
   * 1.3.145: a command that could not be read stays queued for the next pass (its key isn't returned,
   * so it is never acknowledged unread); a key that reads as nothing is returned so it is removed.
   */
  async peekCommands(id: string): Promise<{ commands: BenchCommand[]; keys: string[]; byKey: Map<string, BenchCommand> }> {
    const keys = (await this.kv.keys(`${BENCH_CMD}${id}/`)).sort();
    const commands: BenchCommand[] = [];
    const kept: string[] = [];
    const byKey = new Map<string, BenchCommand>();
    for (const k of keys) {
      let c: BenchCommand | undefined;
      try {
        c = await this.kv.get<BenchCommand>(k);
      } catch (e) {
        noteQuiet('benchStore', e);
        continue;
      }
      kept.push(k);
      if (c) { commands.push(c); byKey.set(k, c); }
    }
    return { commands, keys: kept, byKey };
  }

  async ackCommands(keys: string[]): Promise<void> {
    for (const k of keys) await this.kv.delete(k).catch(quiet('benchStore'));
  }
}
