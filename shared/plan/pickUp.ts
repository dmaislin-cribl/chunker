// Where a paused or stopped run picks up (1.3.80). Pure, for the run page, Validation and tests.
//
// Pause lets the running searches finish and starts no new ones, so Resume always carries on at a
// chunk boundary: the next waiting chunk, with nothing searched twice or skipped. Stop cancels the
// running searches part-way; what Retry does with those chunks depends on the delivery:
//  - exact:      a tagged export. Stop keeps the canceled attempt's tag (like a failure does), so
//                Retry counts what it wrote and writes only the rest (shared/run/resume.ts).
//  - clean:      nothing is written while the run goes (Lake cache, Stream Replay's cache): only the
//                newest attempt of each chunk is counted and sent, so a re-run can't duplicate.
//  - duplicates: Direct to Stream, untagged exports, Stream Replay: what the canceled search already
//                delivered can't be told apart, so running the chunk again may deliver it twice.
import { leafChunks } from '../run/chunking.js';
import { chunkEvents } from '../run/stats.js';
import { retrySafe } from './limits.js';
import { pauseAfterEach, waitsForEach } from './pacing.js';
import { resumable } from '../run/resume.js';
import type { Chunk, Run } from '../types.js';

export type PickUp = 'exact' | 'clean' | 'duplicates';

/** Chunks Stop cut off mid-search that haven't been run again yet. */
export function stoppedChunks(run: Pick<Run, 'chunks'>): Chunk[] {
  return leafChunks(run.chunks).filter((c) => c.status === 'canceled' && c.stoppedMidway !== undefined);
}

/** What running a stopped chunk again does (see the top of this file). */
export function stopPickUp(run: Pick<Run, 'config' | 'chunks'>): PickUp {
  if (resumable(run.config)) return 'exact';
  return retrySafe(run) ? 'clean' : 'duplicates';
}

/** The chunks still to run, in time order: where Resume or Retry carries on. */
export function waitingChunks(run: Pick<Run, 'chunks'>): Chunk[] {
  return leafChunks(run.chunks).filter((c) => c.status === 'pending').sort((a, b) => a.earliest - b.earliest);
}

export interface PickUpPoint {
  /** The first waiting chunk, where the run carries on. */
  next?: Chunk;
  done: number;
  total: number;
  /** Events the finished chunks found or delivered; undefined when none reported a count yet (an export counts later). */
  events?: number;
  /** Chunks still running (a pause lets them finish first). */
  running: number;
}

export function pickUpPoint(run: Pick<Run, 'chunks'>): PickUpPoint {
  const leaves = leafChunks(run.chunks);
  const done = leaves.filter((c) => c.status === 'completed');
  return {
    next: waitingChunks(run)[0],
    done: done.length,
    total: leaves.length,
    events: done.reduce<number | undefined>((s, c) => { const n = chunkEvents(c); return n === undefined ? s : (s ?? 0) + n; }, undefined),
    running: leaves.filter((c) => c.status === 'running' || c.status === 'launching').length,
  };
}

/**
 * When the next chunk starts, while a run that waits for each chunk is in its pause after one
 * (the engine's own rule in launchChunks: lastFinishedAt + the pause). Undefined when nothing waits.
 */
export function nextStartAt(run: Pick<Run, 'status' | 'config' | 'chunks' | 'lastFinishedAt' | 'startNow'>, now: number): number | undefined {
  if (run.status !== 'running' || run.startNow || !waitsForEach(run.config) || run.lastFinishedAt === undefined) return undefined;
  const pause = pauseAfterEach(run.config);
  if (pause <= 0) return undefined;
  const leaves = leafChunks(run.chunks);
  if (leaves.some((c) => c.status === 'running' || c.status === 'launching' || c.resume)) return undefined;
  if (!leaves.some((c) => c.status === 'pending')) return undefined;
  const at = run.lastFinishedAt + pause * 1000;
  return at > now ? at : undefined;
}

/** "0:07" or "1:05": the stopwatch digits. */
export function clockText(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Validation's line for runs that were paused: each resume carried on at the next chunk. */
export function pausesNote(run: Pick<Run, 'pauses'>): string | undefined {
  const resumed = (run.pauses ?? []).filter((p) => p.resumedAt !== undefined);
  if (!resumed.length) return undefined;
  const at = resumed.map((p) => p.nextChunk).filter(Boolean);
  return `Paused and resumed ${resumed.length === 1 ? 'once' : `${resumed.length} times`}; each Resume carried on at the next waiting chunk${at.length ? ` (${at.join(', ')})` : ''}, so nothing was searched twice or skipped.`;
}
