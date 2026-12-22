// 1.3.133 Chunkeroids and Chunkaga, pure so they can be tested: which of the run's chunks come in each
// wave, how they look, what they are worth, and how a rock splits. Both games draw the run's own chunks,
// in time order, with the colours Chunk Breaker uses (shared/arcade/arcadeBricks.ts brickKind): gold = finished,
// glowing = running, grey = waiting, red = failed (armoured).
import type { ArcadeChunk } from './arcade.js';
import { brickKind, type BrickKind } from './arcadeBricks.js';

const inTimeOrder = (list: ArcadeChunk[]) => [...list].sort((a, b) => a.earliest - b.earliest || a.id.localeCompare(b.id));

/** `n` of the run's chunks for a wave, in time order: spread over the whole run, the wave moving on each level. */
export function waveChunks(list: ArcadeChunk[], n: number, level: number): ArcadeChunk[] {
  const cs = inTimeOrder(list);
  if (!cs.length || n <= 0) return [];
  if (cs.length <= n) return Array.from({ length: n }, (_, i) => cs[i % cs.length]!);
  const start = ((level - 1) * n) % cs.length;
  return Array.from({ length: n }, (_, i) => cs[(start + Math.floor((i * cs.length) / n)) % cs.length]!);
}

// ------------------------------------------------------------------ Chunkeroids

export type RockSize = 3 | 2 | 1;
export interface RockSpec { id: string; label: string; kind: BrickKind; size: RockSize; hp: number; events: number }

/** Big rocks in a wave: 4 at level 1, one more each level, at most 11. */
export const rockCount = (level: number) => Math.min(11, 3 + level);

export function rockPlan(list: ArcadeChunk[], level: number): RockSpec[] {
  return waveChunks(list, rockCount(level), level).map((c, i) => {
    const kind = brickKind([c]);
    return { id: `${c.id}#${i}`, label: c.id, kind, size: 3, hp: kind === 'armour' ? 2 : 1, events: c.events ?? 0 };
  });
}

/** A rock hit hard enough splits in two, the way the app halves a chunk: c4 → c4a and c4b. The smallest just breaks. */
export function splitRock(r: RockSpec): RockSpec[] {
  if (r.size === 1) return [];
  const size = (r.size - 1) as RockSize;
  return (['a', 'b'] as const).map((h) => ({ ...r, id: `${r.id}${h}`, label: `${r.label}${h}`.slice(-6), size, hp: r.kind === 'armour' ? 2 : 1 }));
}

/** Points for a broken rock: smaller ones are harder to hit. Gold ×3 (more for busy chunks), armour ×2, running ×1.5. */
export function rockPoints(r: Pick<RockSpec, 'size' | 'kind' | 'events'>): number {
  const base = r.size === 3 ? 20 : r.size === 2 ? 50 : 100;
  const k = r.kind === 'gold' ? 3 : r.kind === 'armour' ? 2 : r.kind === 'running' ? 1.5 : 1;
  const busy = r.kind === 'gold' ? Math.min(50, Math.round(Math.log10(Math.max(0, r.events) + 1) * 5)) : 0;
  return Math.round(base * k + busy);
}

/** Rock radius in pixels for a screen whose shorter side is `short`. */
export const rockRadius = (size: RockSize, short: number) => Math.max(10, short * (size === 3 ? 0.075 : size === 2 ? 0.045 : 0.026));
export const SAUCER_POINTS = 500;

// ------------------------------------------------------------------ Chunkaga

export interface FlyerSpec { id: string; label: string; kind: BrickKind; row: number; col: number; hp: number; events: number }

/** Formation size: 3 rows of 6 at level 1, growing to 5 rows of 8. */
export function formationSize(level: number): { rows: number; cols: number } {
  return { rows: Math.min(5, 2 + level), cols: Math.min(8, 5 + level) };
}

export function formationPlan(list: ArcadeChunk[], level: number): FlyerSpec[] {
  const { rows, cols } = formationSize(level);
  return waveChunks(list, rows * cols, level).map((c, i) => {
    const kind = brickKind([c]);
    return { id: `${c.id}#${i}`, label: c.id, kind, row: Math.floor(i / cols), col: i % cols, hp: kind === 'armour' ? 2 : 1, events: c.events ?? 0 };
  });
}

/** Points for a flyer: more while it dives at Chunk. */
export function flyerPoints(kind: BrickKind, diving: boolean): number {
  const base = kind === 'gold' ? 150 : kind === 'armour' ? 200 : kind === 'running' ? 80 : 50;
  return diving ? base * 2 : base;
}

/** Flyers diving at once: 1 at level 1, up to 4; a storm in the run sends one more. */
export const diversAtOnce = (level: number, storm: boolean) => Math.min(4, 1 + Math.floor(level / 2)) + (storm ? 1 : 0);
/** Seconds between dives. */
export const diveGap = (level: number) => Math.max(0.9, 2.6 - level * 0.2);
