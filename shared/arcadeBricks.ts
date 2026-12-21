// 1.3.130: Chunk Breaker's wall (src/components/arcade/bricks.ts), pure so it can be tested. The bricks
// are the run's chunks in time order. A long run groups neighbouring chunks into one brick (at most
// MAX_BRICKS); a short run gives each chunk several bricks (at least MIN_BRICKS), so every wall is worth
// playing. Levels ask for a growing share of the wall, and waiting bricks get tougher.
import type { ArcadeChunk } from './arcade.js';

export type BrickKind = 'gold' | 'running' | 'waiting' | 'armour';

export interface BrickSpec {
  key: string;
  ids: string[];
  kind: BrickKind;
  hp: number;
  max: number;
  events: number;
}

export const BRICK_COLS = 12;
export const MAX_BRICKS = 72;
export const MIN_BRICKS = 24;

export function brickKind(cs: Array<Pick<ArcadeChunk, 'status'>>): BrickKind {
  if (cs.some((c) => c.status === 'failed')) return 'armour';
  if (cs.some((c) => c.status === 'running' || c.status === 'launching')) return 'running';
  if (cs.length && cs.every((c) => c.status === 'completed')) return 'gold';
  return 'waiting';
}

const hpFor = (kind: BrickKind, level: number) => (kind === 'armour' ? 3 : kind === 'waiting' && level >= 3 ? 2 : 1);

export function brickPlan(list: ArcadeChunk[], level: number): { cols: number; bricks: BrickSpec[] } {
  const cs = [...list].sort((a, b) => a.earliest - b.earliest || a.id.localeCompare(b.id));
  const out: BrickSpec[] = [];
  const add = (group: ArcadeChunk[], rep = 0) => {
    const kind = brickKind(group);
    const hp = hpFor(kind, level);
    out.push({ key: group.map((c) => c.id).join('+') + (rep ? `#${rep}` : ''), ids: group.map((c) => c.id), kind, hp, max: hp, events: group.reduce((n, c) => n + (c.events ?? 0), 0) });
  };
  if (!cs.length) return { cols: BRICK_COLS, bricks: [] };
  if (cs.length >= MIN_BRICKS) {
    const size = Math.ceil(cs.length / MAX_BRICKS);
    for (let i = 0; i < cs.length; i += size) add(cs.slice(i, i + size));
  } else {
    const k = Math.ceil(MIN_BRICKS / cs.length);
    for (const c of cs) for (let r = 0; r < k; r++) add([c], r);
  }
  return { cols: BRICK_COLS, bricks: out };
}

/** Bricks to break for the level: half the wall at level 1, 15% more each level, at most all of it. */
export function levelTarget(total: number, level: number): number {
  if (total <= 0) return 1;
  return Math.max(1, Math.min(total, Math.ceil(total * Math.min(1, 0.5 + 0.15 * (level - 1)))));
}

/** Points for a broken brick, before the hit-run multiplier. */
export function brickPoints(kind: BrickKind, events: number): number {
  if (kind === 'gold') return 30 + Math.min(70, Math.round(Math.log10(Math.max(0, events) + 1) * 10));
  return kind === 'armour' ? 50 : kind === 'running' ? 20 : 10;
}
