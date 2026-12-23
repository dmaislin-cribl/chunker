// Where benchmarks live in the app's KV store (1.3.117):
//   bench/doc/<id>          the document (gzipped and split like a run when big, shared/run/runDoc.ts)
//   bench/part/<id>/<gen>/n its other parts
//   bench/sum/<id>          the row for the Benchmarks list
//   bench/active/<id>       present while the engine has work (copy, wait, verify, search)
//   bench/cmd/<id>/<ms>     commands from the UI for an active benchmark
// Only the engine writes an active benchmark's document; the UI queues commands. A benchmark that is
// done or stopped is written by the UI directly (Run the searches again, rename).
import { benchSummary, type BenchPhase, type BenchSummary, type BenchTestId, type Benchmark, type LibSearch } from './benchmark.js';
import { PackedDocs } from '../store/packedDocs.js';
import { CommandQueue } from '../store/commandQueue.js';
import type { KvStore } from '../store.js';
import { quiet } from '../app/bestEffort.js';

export const BENCH_DOC = 'bench/doc/';
export const BENCH_SUM = 'bench/sum/';
export const BENCH_ACTIVE = 'bench/active/';
export const BENCH_CMD = 'bench/cmd/';
const partPrefix = (id: string) => `bench/part/${id}/`;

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
  /** 1.3.146: the documents (bench/doc, bench/part; read again when a save swaps the parts mid-read) and the command queue. */
  private readonly docs: PackedDocs<Benchmark>;
  private readonly commands: CommandQueue<BenchCommand>;
  constructor(kv: KvStore) {
    this.kv = kv;
    this.docs = new PackedDocs<Benchmark>(kv, { doc: (id) => `${BENCH_DOC}${id}`, parts: partPrefix }, 'Benchmark', 'list');
    this.commands = new CommandQueue<BenchCommand>(kv, (id) => `${BENCH_CMD}${id}/`, 'benchStore');
  }

  get(id: string): Promise<Benchmark | undefined> {
    return this.docs.read(id);
  }

  /** Writes the document, its row and its active marker (marker first when it becomes active, deleted last). */
  async save(b: Benchmark): Promise<void> {
    if (benchActive(b)) await this.kv.put(`${BENCH_ACTIVE}${b.id}`, b.updatedAt);
    await this.docs.write(b.id, b);
    await this.kv.put(`${BENCH_SUM}${b.id}`, benchSummary(b));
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
    await this.docs.remove(id);
    await this.commands.clear(id);
  }

  async queueCommand(id: string, cmd: BenchCommand): Promise<void> {
    await this.commands.put(id, `${cmd.at}${Math.random().toString(36).slice(2, 5)}`, cmd);
  }

  /** Commands waiting for the benchmark, oldest first, with their keys (shared/store/commandQueue.ts: an unread one stays queued). */
  async peekCommands(id: string): Promise<{ commands: BenchCommand[]; keys: string[]; byKey: Map<string, BenchCommand> }> {
    const { commands, keys } = await this.commands.peek(id);
    return { commands: commands.map((c) => c.command), keys, byKey: new Map(commands.map((c) => [c.key, c.command])) };
  }

  async ackCommands(keys: string[]): Promise<void> {
    await this.commands.ack(keys);
  }

}
