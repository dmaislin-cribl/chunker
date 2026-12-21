// 1.3.130: what a run really did, in a few facts: the busiest, quietest and slowest chunks, the
// retries and failures, the events moved and where they went. Pure. The run page's summary shows them
// (RunSummaryStrip) and the Replay challenge asks about them (shared/arcade.ts replayQuiz), so the
// answers to the quiz are always on the run's own page too, and (1.3.132) in the Arcade under the run's status.
import { leafChunks } from './chunking.js';
import { flowLabels, modelFromRun } from './flowModel.js';
import type { Chunk, Run } from './types.js';

export interface ChunkFact {
  id: string;
  earliest: number;
  latest: number;
  /** Events for busiest/quietest, milliseconds for slowest. */
  value: number;
}

export interface DestFact {
  label: string;
  kind: string;
  /** Events written or sent there, when the run knows. */
  events?: number;
  /** How the number was found, said beside it. */
  how: string;
}

export interface RunHighlights {
  /** Chunks finished with a count. */
  finished: number;
  total: number;
  events: number;
  busiest?: ChunkFact;
  quietest?: ChunkFact;
  slowest?: ChunkFact;
  /** Chunks that needed more than one try. */
  retried: number;
  failed: number;
  /** Chunks halved because they were too big or too heavy. */
  halved: number;
  dests: DestFact[];
}

const tries = (c: Chunk) => Math.max(c.tries ?? 0, c.attempts);

export function runHighlights(run: Run): RunHighlights {
  const leaves = leafChunks(run.chunks);
  const done = leaves.filter((c) => c.status === 'completed' && c.eventCount !== undefined);
  const fact = (c: Chunk, value: number): ChunkFact => ({ id: c.id, earliest: c.earliest, latest: c.latest, value });
  const h: RunHighlights = {
    finished: done.length,
    total: leaves.length,
    events: done.reduce((n, c) => n + (c.eventCount ?? 0), 0),
    retried: leaves.filter((c) => tries(c) > 1).length,
    failed: leaves.filter((c) => c.status === 'failed').length,
    halved: run.chunks.filter((c) => c.status === 'split').length,
    dests: [],
  };
  if (done.length) {
    const busy = done.reduce((a, b) => ((b.eventCount ?? 0) > (a.eventCount ?? 0) ? b : a));
    h.busiest = fact(busy, busy.eventCount ?? 0);
    if (done.length >= 2) {
      const quiet = done.reduce((a, b) => ((b.eventCount ?? 0) < (a.eventCount ?? 0) ? b : a));
      if (quiet.id !== busy.id) h.quietest = fact(quiet, quiet.eventCount ?? 0);
    }
  }
  const timed = leaves.filter((c) => c.status === 'completed' && c.startedAt && c.completedAt);
  if (timed.length) {
    const slow = timed.reduce((a, b) => (b.completedAt! - b.startedAt! > a.completedAt! - a.startedAt! ? b : a));
    h.slowest = fact(slow, slow.completedAt! - slow.startedAt!);
  }
  h.dests = destinations(run, done, h.events);
  return h;
}

function destinations(run: Run, done: Chunk[], events: number): DestFact[] {
  const model = modelFromRun(run, flowLabels(run.config));
  const all = model.allDestinations ?? [];
  const batches = run.cache?.deliveries;
  if (batches?.length) {
    // A Lake cache delivers to each destination in batches; each batch reports its own count.
    const ids = [...new Set(batches.map((b) => b.dest))];
    return ids.map((id, i) => {
      const mine = batches.filter((b) => b.dest === id);
      const counted = mine.filter((b) => b.status === 'completed' && b.events !== undefined);
      const d = all[i] ?? { label: id, kind: 'stream' };
      const f: DestFact = { label: d.label, kind: d.kind, how: `${counted.length} of ${mine.length} batches delivered` };
      if (counted.length) f.events = counted.reduce((n, b) => n + (b.events ?? 0), 0);
      return f;
    });
  }
  const written = done.reduce((n, c) => n + (c.writtenCount ?? c.eventCount ?? 0), 0);
  const delivery = run.config.delivery;
  const how = run.config.export ? 'written by the finished chunks'
    : delivery === 'search' ? 'kept in Search history by the finished chunks'
      : delivery === 'collect' ? 'sent on by Stream from the finished Collector runs'
        : delivery === 'direct' ? 'sent to Stream by the finished chunks'
          : run.cache?.sendEvents !== undefined ? 'sent on from the Lake cache' : 'held in the Lake cache so far';
  const n = delivery === 'lake' && run.cache?.sendEvents !== undefined ? run.cache.sendEvents : written || events;
  return all.map((d) => ({ label: d.label, kind: d.kind, how, ...(done.length ? { events: n } : {}) }));
}
