// 1.3.102: the run page's chunk filters can be combined (Waiting and Running together, say). A chunk
// shows when it matches any chosen filter; none chosen, or All chunks, shows every chunk.

export type ChunkFilterId = 'all' | 'active' | 'failed' | 'waiting' | 'done' | 'limit' | 'retried' | 'mismatch';

/** Press a filter pill: All clears the rest; any other one turns on or off. */
export function toggleChunkFilter(on: ReadonlySet<ChunkFilterId>, id: ChunkFilterId): Set<ChunkFilterId> {
  if (id === 'all') return new Set();
  const next = new Set(on);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** Does a row pass the chosen filters? Each test is one filter's; none chosen passes all. */
export function passesChunkFilters<R>(row: R, on: ReadonlySet<ChunkFilterId>, tests: Record<ChunkFilterId, (r: R) => boolean>): boolean {
  if (!on.size) return true;
  for (const id of on) if (tests[id](row)) return true;
  return false;
}

/** 1.3.103: what the chunk table shows until you press a pill: Running and Waiting while the run goes
 * (what is happening now), every chunk once it has ended (nothing runs or waits any more). */
export function defaultChunkFilters(status: string): Set<ChunkFilterId> {
  return status === 'running' || status === 'paused' ? new Set<ChunkFilterId>(['active', 'waiting']) : new Set();
}
