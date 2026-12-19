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
