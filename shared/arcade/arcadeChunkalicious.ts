// 1.3.131: Chunkalicious in the Run Arcade, fed by the run (src/components/arcade/chunkalicious.ts).
// Pure so it can be tested. The Goat tosses the run's own chunks, each labelled with its chunk id and
// the dataset it reads: a chunk that has just finished jumps the queue and comes golden, any finished
// chunk is golden, a failed one comes red. A storm in the run (Stream backing up, throttling) blows the
// drift harder. In the Arcade the game has lives, so it ends and the score can go on the table; the
// Welcome page's Easter egg stays endless.
import type { ArcadeChange, ArcadeChunk } from './arcade.js';

export const CHUNKALICIOUS_LIVES = 5;
export const POINTS_PER_LEVEL = 2000;
export const CATCH_POINTS = 100;
export const GOLDEN_POINTS = 150;
export const FAILED_POINTS = 75;
/** At most this many just-finished chunks wait in the queue (the oldest go first). */
export const QUEUE_MAX = 6;

export interface Toss {
  id: string;
  /** What the tile says: the chunk id and its dataset ("C12 · CLOUDTRAIL"). */
  label: string;
  dataset: string;
  golden: boolean;
  failed: boolean;
  events?: number;
}

export function tossOf(c: Pick<ArcadeChunk, 'id' | 'status' | 'events'>, dataset: string): Toss {
  const t: Toss = { id: c.id, label: `${c.id.toUpperCase()} · ${dataset.toUpperCase()}`.slice(0, 28), dataset, golden: c.status === 'completed', failed: c.status === 'failed' };
  if (c.events !== undefined) t.events = c.events;
  return t;
}

/** Just-finished chunks go to the front of the queue (newest last, capped); failures too, once. */
export function queueChanges(queue: string[], changes: ArcadeChange[]): string[] {
  const out = queue.slice();
  for (const ch of changes) {
    if (ch.kind !== 'done' && ch.kind !== 'fail') continue;
    if (!out.includes(ch.id)) out.push(ch.id);
  }
  return out.slice(-QUEUE_MAX);
}

/**
 * The next toss: the queue first (a chunk that just finished or failed), otherwise any chunk of the run,
 * never the same as the last one when there is a choice. Undefined while the run has no chunks yet.
 */
export function nextToss(queue: string[], chunks: ArcadeChunk[], dataset: (c: ArcadeChunk) => string, rnd: () => number, last?: string): { toss?: Toss; queue: string[] } {
  const byId = new Map(chunks.map((c) => [c.id, c]));
  const q = queue.slice();
  while (q.length) {
    const c = byId.get(q.shift()!);
    if (c) return { toss: tossOf(c, dataset(c)), queue: q };
  }
  if (!chunks.length) return { queue: q };
  let c = chunks[Math.floor(rnd() * chunks.length)]!;
  if (c.id === last && chunks.length > 1) c = chunks[(chunks.indexOf(c) + 1) % chunks.length]!;
  return { toss: tossOf(c, dataset(c)), queue: q };
}

/** Points for a catch: golden (a finished chunk, or during the golden bonus) 150, a failed chunk 75, else 100. */
export function catchPoints(t: Pick<Toss, 'golden' | 'failed'>, bonus: boolean): number {
  if (t.golden || bonus) return GOLDEN_POINTS;
  return t.failed ? FAILED_POINTS : CATCH_POINTS;
}

/** The drift's strength: it grows with the level, and a storm in the run adds 4 (at most 16). */
export function windAmplitude(level: number, storm: boolean): number {
  return Math.min(16, Math.min(12, 8.5 + (level - 1) * 1.1) + (storm ? 4 : 0));
}
