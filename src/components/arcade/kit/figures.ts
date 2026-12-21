// 1.3.131 arcade kit: the characters, drawn on a canvas. Chunk (the app's mascot, the same shapes as
// ChunkMascot.tsx), the Cribl Goat (Capra's GoatSolid icon) and a dataset as a food tile. First drawn
// for Chunkalicious; every arcade game uses them. The colours are the mascot's own, not theme tokens:
// the games are dark arcade screens in both themes.
import type { Food, Icons } from './icons';

export type ChunkMood = 'idle' | 'chew' | 'cheer' | 'oops';

export const EDGE = '#FFE9C7'; // Chunk's outline on dark pages (App.css body.dark .chunk)
export const INK = '#2B1A0E'; // face details on the orange body
export const ORANGE = '#F59A1B';
export const ORANGE_LIGHT = '#FFC24D';

// Chunk's block, with the bite out of its corner (src/components/ChunkMascot.tsx). Made on first use (no Path2D at import time in tests).
let body: Path2D | undefined;
const chunkBody = () => (body ??= new Path2D('M -62 -70 H 22 A 22 22 0 0 0 44 -48 A 20 20 0 0 0 70 -30 V 52 A 18 18 0 0 1 52 70 H -52 A 18 18 0 0 1 -70 52 V -52 A 18 18 0 0 1 -62 -70 Z'));

export function rrect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

export function ellipse(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number) {
  ctx.beginPath();
  ctx.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), 0, 0, Math.PI * 2);
}

/** One of Chunk's arms: an outline stroke under an orange one, with a round hand. */
function chunkArm(ctx: CanvasRenderingContext2D, d: string, hand: [number, number]) {
  let p = new Path2D(d);
  ctx.lineCap = 'round';
  ctx.strokeStyle = EDGE;
  ctx.lineWidth = 16;
  ctx.stroke(p);
  ctx.strokeStyle = '#F59A1B';
  ctx.lineWidth = 9;
  ctx.stroke(p);
  ellipse(ctx, hand[0], hand[1], 11, 11);
  ctx.fillStyle = '#FFC24D';
  ctx.fill();
  ctx.lineWidth = 4.5;
  ctx.strokeStyle = EDGE;
  ctx.stroke();
}

/**
 * Chunk, the app's mascot (the same shapes as ChunkMascot.tsx, on a 260 × 230 grid). `x`, `mouthY` is where
 * the middle of the mouth lands; `k` is the scale. `mouth` 0..1 opens it; `mood` is idle, chew, cheer or oops.
 */
export function drawChunk(ctx: CanvasRenderingContext2D, x: number, mouthY: number, k: number, mouth: number, mood: ChunkMood, t: number) {
  ctx.save();
  ctx.translate(x, mouthY);
  ctx.scale(k, k);
  ctx.translate(0, -16);
  ctx.lineJoin = 'round';

  ellipse(ctx, 0, 104, 70, 10);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.fill();

  // Arms behind the block: ready to catch (out wide when the mouth is open), up for a cheer, a sheepish one for a bonk.
  if (mood === 'cheer') {
    chunkArm(ctx, 'M -66 0 Q -92 -30 -86 -62', [-85, -66]);
    chunkArm(ctx, 'M 66 0 Q 92 -30 86 -62', [85, -66]);
  } else if (mood === 'oops') {
    chunkArm(ctx, 'M 66 -6 Q 96 -30 74 -64', [70, -68]);
    chunkArm(ctx, 'M -66 12 Q -88 30 -86 54', [-86, 58]);
  } else if (mood !== 'chew') {
    let wave = Math.sin(t * 6) * 6 * (1 - mouth);
    let lift = mouth * 18;
    chunkArm(ctx, 'M -66 4 Q -' + (96 + lift) + ' ' + (-14 + wave) + ' -' + (100 + lift) + ' ' + (-44 + wave + lift * 0.6), [-(101 + lift), -48 + wave + lift * 0.6]);
    chunkArm(ctx, 'M 66 4 Q ' + (96 + lift) + ' ' + (-14 - wave) + ' ' + (100 + lift) + ' ' + (-44 - wave + lift * 0.6), [101 + lift, -48 - wave + lift * 0.6]);
  }

  // Legs, shoes and the block with the bite out of its corner
  ctx.lineWidth = 4.5;
  ctx.strokeStyle = EDGE;
  let step = mood === 'cheer' ? Math.sin(t * 18) * 4 : 0;
  rrect(ctx, -40, 66 + step, 22, 24, 10);
  ctx.fillStyle = '#4C6FFF';
  ctx.fill();
  ctx.stroke();
  rrect(ctx, 18, 66 - step, 22, 24, 10);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#FFFFFF';
  ctx.lineWidth = 4;
  rrect(ctx, -46, 84 + step, 32, 12, 6);
  ctx.fill();
  ctx.stroke();
  rrect(ctx, 14, 84 - step, 32, 12, 6);
  ctx.fill();
  ctx.stroke();

  let grad = ctx.createLinearGradient(0, -70, 0, 70);
  grad.addColorStop(0, '#FFC24D');
  grad.addColorStop(1, '#F59A1B');
  ctx.fillStyle = grad;
  ctx.fill(chunkBody());
  ctx.lineWidth = 5;
  ctx.strokeStyle = EDGE;
  ctx.stroke(chunkBody());
  ctx.fillStyle = 'rgba(255, 107, 107, 0.45)';
  ellipse(ctx, -42, -4, 11, 7);
  ctx.fill();
  ellipse(ctx, 42, -4, 11, 7);
  ctx.fill();

  // Eyes
  ctx.lineWidth = 4;
  ctx.strokeStyle = INK;
  if (mood === 'cheer') {
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-36, -24);
    ctx.quadraticCurveTo(-24, -38, -12, -24);
    ctx.moveTo(12, -24);
    ctx.quadraticCurveTo(24, -38, 36, -24);
    ctx.stroke();
  } else {
    let blink = mood === 'idle' && t % 4 < 0.12 ? 0.15 : 1;
    let look = mood === 'oops' ? -6 : 3;
    ctx.fillStyle = '#fff';
    ellipse(ctx, -24, -26, 14, 17 * blink);
    ctx.fill();
    ctx.stroke();
    ellipse(ctx, 24, -26, 14, 17 * blink);
    ctx.fill();
    ctx.stroke();
    if (blink === 1) {
      ctx.fillStyle = INK;
      ellipse(ctx, -24 + look, -22, 7, 7);
      ctx.fill();
      ellipse(ctx, 24 + look, -22, 7, 7);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ellipse(ctx, -21 + look, -26, 2.5, 2.5);
      ctx.fill();
      ellipse(ctx, 27 + look, -26, 2.5, 2.5);
      ctx.fill();
    }
    if (mood === 'oops') {
      ctx.lineWidth = 4.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-38, -46);
      ctx.lineTo(-12, -54);
      ctx.moveTo(38, -46);
      ctx.lineTo(12, -54);
      ctx.stroke();
    }
  }

  // Mouth: opens wide to catch, chews, or wobbles after a bonk
  ctx.lineWidth = 4;
  ctx.strokeStyle = INK;
  if (mood === 'chew') {
    let chew = Math.sin(t * 30) * 3;
    ctx.fillStyle = '#FFB347';
    ellipse(ctx, -44, 2, 13 + chew * 0.4, 11 + chew * 0.4);
    ctx.fill();
    ellipse(ctx, 44, 2, 13 + chew * 0.4, 11 + chew * 0.4);
    ctx.fill();
    ctx.lineWidth = 4.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-14, 12 + chew);
    ctx.quadraticCurveTo(-7, 6 + chew, 0, 12 + chew);
    ctx.quadraticCurveTo(7, 6 + chew, 14, 12 + chew);
    ctx.stroke();
  } else if (mood === 'oops') {
    ctx.lineWidth = 4.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-18, 16);
    ctx.quadraticCurveTo(-12, 10, -6, 16);
    ctx.quadraticCurveTo(0, 22, 6, 16);
    ctx.quadraticCurveTo(12, 10, 18, 16);
    ctx.stroke();
  } else if (mouth > 0.08 || mood === 'cheer') {
    let m = mood === 'cheer' ? 0.8 : mouth;
    let ry = 4 + 18 * m;
    ctx.fillStyle = '#7A1F1F';
    ellipse(ctx, 0, 12 + ry * 0.5, 16 + 10 * m, ry);
    ctx.fill();
    ctx.stroke();
    if (m > 0.35) {
      ctx.fillStyle = '#FF7A8A';
      ellipse(ctx, 0, 12 + ry * 1.05, 10 + 4 * m, 4 + 3 * m);
      ctx.fill();
    }
  } else {
    ctx.lineWidth = 4.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-16, 12);
    ctx.quadraticCurveTo(0, 20, 16, 12);
    ctx.stroke();
  }

  // Arms in front while chewing: hands on the belly
  if (mood === 'chew') {
    chunkArm(ctx, 'M -70 18 Q -60 44 -24 38', [-22, 38]);
    chunkArm(ctx, 'M 70 18 Q 60 44 24 38', [22, 38]);
  }
  ctx.restore();
}

/** The Cribl Goat (Capra's GoatSolid icon), standing at `x`, `baseY` (its hooves), `s` pixels per icon unit. */
export function drawGoat(ctx: CanvasRenderingContext2D, icons: Icons, x: number, baseY: number, s: number, lean: number, hop: number) {
  let g = icons.GoatSolid;
  ctx.save();
  ctx.translate(x, baseY - hop);
  ctx.rotate(lean);
  ellipse(ctx, 0, 0, 9 * s, 1.2 * s);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.fill();
  if (g) {
    ctx.scale(s, s);
    ctx.translate(-g.x - g.w / 2, -g.y - g.h * 0.9);
    ctx.shadowColor = 'rgba(56, 189, 248, 0.45)';
    ctx.shadowBlur = 14;
    ctx.fillStyle = '#eef2f7';
    ctx.fill(g.path, g.rule);
    ctx.shadowBlur = 0;
    ctx.lineWidth = 0.45;
    ctx.strokeStyle = '#0b0814';
    ctx.stroke(g.path);
  } else {
    ctx.fillStyle = '#eef2f7';
    ellipse(ctx, 0, -8 * s, 8 * s, 5 * s);
    ctx.fill();
  }
  ctx.restore();
}


/** A dataset as food: its icon on a coloured tile (gold during the bonus). */
export function drawFoodTile(ctx: CanvasRenderingContext2D, icons: Icons, item: Food, golden: boolean, size: number) {
  let half = size / 2;
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#09090b';
  rrect(ctx, -half, -half, size, size, size * 0.24);
  if (golden) {
    let gg = ctx.createLinearGradient(0, -half, 0, half);
    gg.addColorStop(0, '#fef08a');
    gg.addColorStop(1, '#f59e0b');
    ctx.fillStyle = gg;
    ctx.shadowColor = '#fbbf24';
    ctx.shadowBlur = 18;
  } else {
    ctx.fillStyle = item.color;
  }
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.stroke();
  rrect(ctx, -half + 3, -half + 3, size - 6, size * 0.32, size * 0.18);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
  ctx.fill();
  let ic = icons[item.icon];
  let px = size * 0.62;
  ctx.fillStyle = golden ? '#78350f' : '#ffffff';
  if (ic) {
    ctx.save();
    ctx.translate(-px / 2, -px / 2);
    ctx.scale(px / ic.w, px / ic.h);
    ctx.translate(-ic.x, -ic.y);
    ctx.fill(ic.path, ic.rule);
    ctx.restore();
  } else {
    ctx.font = '900 ' + Math.round(size * 0.3) + 'px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(item.label.slice(0, 2), 0, 1);
  }
}

