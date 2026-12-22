// 1.3.108: about how far a running chunk's search has got. Cribl Search reports no percentage for a
// running job: its objectFilterMetrics and taskMetrics totals grow as it lists more files (live, demo
// 2026-12-19: 300, 2,204, 10,730 … 34,964 files while one search ran), so done/total stays near 100%
// and says nothing. The time this run's finished chunks took is a fair guide instead: the elapsed time
// against their median, never 100% until the chunk ends, and "longer than usual" past it.
import type { Chunk } from '../types.js';

/** Finished chunks needed before a typical time is worth showing. */
export const MIN_SAMPLES = 3;
/** The most recent finished chunks the typical time is taken from. */
const SAMPLES = 25;
/** The highest percentage a running chunk shows. */
export const MAX_PERCENT = 95;

const spanOf = (c: Pick<Chunk, 'earliest' | 'latest'>) => c.latest - c.earliest;
const tookMs = (c: Pick<Chunk, 'criblMs' | 'startedAt' | 'completedAt'>) => c.criblMs ?? (c.startedAt !== undefined && c.completedAt !== undefined ? c.completedAt - c.startedAt : undefined);

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** The usual search time of a chunk this long: the median over the latest completed chunks with the
 * same window length, or over all completed ones scaled by length when too few match. */
export function typicalChunkMs(chunks: Pick<Chunk, 'status' | 'earliest' | 'latest' | 'criblMs' | 'startedAt' | 'completedAt'>[], span: number): number | undefined {
  const done = chunks.filter((c) => c.status === 'completed' && (tookMs(c) ?? 0) > 0 && spanOf(c) > 0);
  const same = done.filter((c) => spanOf(c) === span).slice(-SAMPLES);
  if (same.length >= MIN_SAMPLES) return median(same.map((c) => tookMs(c)!));
  const any = done.slice(-SAMPLES);
  if (any.length < MIN_SAMPLES || span <= 0) return undefined;
  return median(any.map((c) => (tookMs(c)! / spanOf(c)) * span));
}

export interface ChunkPercent {
  /** 1 to MAX_PERCENT. */
  percent: number;
  /** Running past the typical time. */
  slow: boolean;
  typicalMs: number;
}

export function chunkPercent(elapsedMs: number, typicalMs: number | undefined): ChunkPercent | undefined {
  if (!typicalMs || typicalMs <= 0 || elapsedMs < 0) return undefined;
  const ratio = elapsedMs / typicalMs;
  return { percent: Math.max(1, Math.min(MAX_PERCENT, Math.round(ratio * 100))), slow: ratio > 1, typicalMs };
}

/** Short text for a chunk table cell or the job dialog. */
export function percentText(p: ChunkPercent, fmt: (ms: number) => string): string {
  return p.slow ? `longer than usual (about ${fmt(p.typicalMs)})` : `about ${p.percent}%`;
}
