// 1.3.131 arcade kit: the intermission between levels (first made for Chunkalicious): Chunk bounces in
// with the Goat behind, does a happy dance under the spotlight with notes floating up, then they hop off.
// The game plays MELODY under it (Synth.note every 0.22 s) and lets a click or Space skip it after 1.5 s.
import { drawChunk, drawGoat, ellipse } from './figures';
import type { Icons } from './icons';

export const INTERMISSION_SECONDS = 5.5;
export const SKIP_AFTER = 1.5;

export interface IntermissionText {
  /** Small line on top ("★ LEVEL 1 CLEAR! ★"). */
  kicker: string;
  title: string;
  /** Flashing under the dance ("HAPPY DANCE!! +200 BONUS!"). */
  dance: string;
  /** Once they hop off ("GET READY FOR LEVEL 2!"). */
  next: string;
}

export function drawIntermission(ctx: CanvasRenderingContext2D, W: number, H: number, icons: Icons, t: number, dur: number, text: IntermissionText) {
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, W, H);
  ctx.textBaseline = 'alphabetic';

  let trackTop = H * 0.25;
  let trackBottom = H * 0.8;
  ctx.strokeStyle = '#2563eb';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(24, trackTop);
  ctx.lineTo(W - 24, trackTop);
  ctx.moveTo(24, trackBottom);
  ctx.lineTo(W - 24, trackBottom);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.font = '800 15px "Courier New", monospace';
  ctx.fillStyle = '#38bdf8';
  ctx.fillText(text.kicker, W * 0.5, trackTop - 44);
  ctx.font = '900 34px Impact, "Arial Black", sans-serif';
  ctx.fillStyle = '#fbbf24';
  ctx.fillText(text.title, W * 0.5, trackTop - 12);

  // Three phases over 5.5 s: Chunk bounces in with the Goat behind, dances under the spotlight, then they hop off.
  let centerX = W * 0.5;
  let floor = trackBottom - 14;
  let k = Math.max(0.5, Math.min(0.8, H / 900));
  let gs = Math.max(3.2, Math.min(4.6, H / 140));
  let chunkX = centerX;
  let dancing = false;
  if (t < 1.35) chunkX = -90 + (centerX + 90) * (t / 1.35);
  else if (t < 4.15) dancing = true;
  else chunkX = centerX + (W + 200 - centerX) * ((t - 4.15) / (dur - 4.15));
  let goatX = chunkX - 200 * k - 6 * gs + (dancing ? Math.sin(t * 6) * 10 : 0);

  if (dancing) {
    let spotGrad = ctx.createRadialGradient(centerX, floor - 90 * k, 12, centerX, floor - 60 * k, 190);
    spotGrad.addColorStop(0, 'rgba(250, 204, 21, 0.30)');
    spotGrad.addColorStop(0.65, 'rgba(56, 189, 248, 0.10)');
    spotGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = spotGrad;
    ellipse(ctx, centerX, floor - 60 * k, 190, 190);
    ctx.fill();
  }

  let bounce = dancing ? Math.abs(Math.sin(t * 9)) * 22 * k : Math.abs(Math.sin(t * 14)) * 10 * k;
  let sway = dancing ? Math.sin(t * 9) * 12 * k : 0;
  // Chunk's feet sit 80 units below the mouth, so the mouth goes at floor - 80k.
  drawChunk(ctx, chunkX + sway, floor - 80 * k - bounce, k, dancing ? 0.8 : 0.3, dancing ? 'cheer' : 'idle', t);
  drawGoat(ctx, icons, goatX, floor, gs, dancing ? Math.sin(t * 9) * 0.08 : 0, Math.abs(Math.sin(t * 9 + 1)) * (dancing ? 14 : 8));

  ctx.textAlign = 'center';
  if (dancing) {
    let flash = Math.floor(t * 8) % 2 === 0;
    ctx.font = '900 32px Impact, "Arial Black", sans-serif';
    ctx.fillStyle = flash ? '#f43f5e' : '#facc15';
    ctx.fillText(text.dance, W * 0.5, trackBottom + 36);
    ctx.font = '900 24px Arial, sans-serif';
    ctx.fillStyle = '#38bdf8';
    ctx.fillText('♪', chunkX - 110 * k - Math.sin(t * 7) * 14, floor - 190 * k - ((t * 35) % 25));
    ctx.fillStyle = '#4ade80';
    ctx.fillText('♫', chunkX + 110 * k + Math.cos(t * 7) * 14, floor - 200 * k - ((t * 42) % 25));
  } else if (t >= 4.15) {
    ctx.font = '900 28px Impact, "Arial Black", sans-serif';
    ctx.fillStyle = '#4ade80';
    ctx.fillText(text.next, W * 0.5, trackBottom + 36);
  }

  if (t >= 1.5) {
    ctx.font = '700 11px "Courier New", monospace';
    ctx.fillStyle = '#71717a';
    ctx.fillText('[ CLICK OR PRESS SPACE TO SKIP ]', W * 0.5, H - 14);
  }
}

