// 1.3.131 arcade kit: the data centre the games are played in (first drawn for Chunkalicious): a
// night-blue room with cables along the ceiling, server racks with blinking lights, a perspective floor,
// the Cribl logo glowing in the corner, data bits drifting with the wind and two pipeline columns.
import { ellipse, rrect } from './figures';
import type { Icons } from './icons';

interface Cable { x1: number; x2: number; sag: number; hue: string }
interface Bit { xNorm: number; yNorm: number; size: number; speed: number }

export class Scenery {
  cables: Cable[] = [];
  racks: Array<{ xNorm: number }> = [{ xNorm: 0.05 }, { xNorm: 0.95 }];
  bits: Bit[] = [];
  constructor() {
    for (let i = 0; i < 7; i++) this.cables.push({ x1: (i * 0.17) % 1, x2: ((i * 0.17) % 1) + 0.12 + (i % 3) * 0.05, sag: 26 + ((i * 23) % 40), hue: ['#1e3a5f', '#26406b', '#1f2f4d'][i % 3]! });
    for (let d = 0; d < 24; d++) this.bits.push({ xNorm: Math.random(), yNorm: Math.random() * 0.78, size: 1.5 + Math.random() * 2.5, speed: 0.015 + Math.random() * 0.025 });
  }

  /** The bits drift with the wind (-12..12). */
  step(dt: number, wind = 0) {
    for (const bit of this.bits) {
      bit.xNorm += (wind * 0.002 + bit.speed * 0.25) * dt;
      if (bit.xNorm > 1) bit.xNorm -= 1;
      if (bit.xNorm < 0) bit.xNorm += 1;
    }
  }

  draw(ctx: CanvasRenderingContext2D, W: number, H: number, t: number, icons: Icons, o: { pipes?: boolean } = {}) {
    let bgGrad = ctx.createLinearGradient(0, 0, 0, H);
    bgGrad.addColorStop(0, '#060912');
    bgGrad.addColorStop(0.5, '#0d1628');
    bgGrad.addColorStop(1, '#14203a');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    // Cable bundles along the ceiling
    ctx.lineWidth = 5;
    for (let i = 0; i < this.cables.length; i++) {
      let cb = this.cables[i];
      ctx.strokeStyle = cb.hue;
      ctx.beginPath();
      ctx.moveTo(cb.x1 * W, 0);
      ctx.quadraticCurveTo(((cb.x1 + cb.x2) / 2) * W, cb.sag * 2, cb.x2 * W, 0);
      ctx.stroke();
    }

    // Floor with faint perspective lines
    let floorY = H * 0.66;
    let floorGrad = ctx.createLinearGradient(0, floorY, 0, H);
    floorGrad.addColorStop(0, '#111c33');
    floorGrad.addColorStop(1, '#070b16');
    ctx.fillStyle = floorGrad;
    ctx.fillRect(0, floorY, W, H - floorY);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.08)';
    ctx.lineWidth = 1;
    for (let gx = -6; gx <= 6; gx++) {
      ctx.beginPath();
      ctx.moveTo(W * 0.5 + gx * W * 0.03, floorY);
      ctx.lineTo(W * 0.5 + gx * W * 0.16, H);
      ctx.stroke();
    }

    // The Cribl logo (Capra's CriblOutlined, filled) as a glowing sign in the corner
    let logo = icons.CriblOutlined;
    if (logo) {
      let ls = Math.max(44, Math.min(70, H * 0.11));
      let pulse = 0.75 + Math.sin(t * 1.6) * 0.25;
      ctx.save();
      ctx.translate(W * 0.86, floorY + (H - floorY) * 0.42);
      let glow = ctx.createRadialGradient(0, 0, 4, 0, 0, ls * 1.3);
      glow.addColorStop(0, 'rgba(45, 212, 191, ' + 0.3 * pulse + ')');
      glow.addColorStop(1, 'rgba(45, 212, 191, 0)');
      ctx.fillStyle = glow;
      ellipse(ctx, 0, 0, ls * 1.3, ls * 1.3);
      ctx.fill();
      ctx.scale(ls / logo.w, ls / logo.h);
      ctx.translate(-logo.x - logo.w / 2, -logo.y - logo.h / 2);
      ctx.shadowColor = 'rgba(45, 212, 191, 0.9)';
      ctx.shadowBlur = 18 * pulse;
      ctx.fillStyle = '#ccfbf1';
      ctx.fill(logo.path, logo.rule);
      ctx.restore();
    }

    // Server racks with blinking lights
    for (let r = 0; r < this.racks.length; r++) {
      let rx = this.racks[r].xNorm * W;
      let rw = Math.max(40, W * 0.07);
      let top = H * 0.16;
      ctx.fillStyle = '#0f172a';
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 2;
      rrect(ctx, rx - rw / 2, top, rw, floorY - top + 10, 4);
      ctx.fill();
      ctx.stroke();
      for (let u = 0; u < 10; u++) {
        let uy = top + 8 + u * ((floorY - top) / 10);
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(rx - rw / 2 + 5, uy, rw - 10, (floorY - top) / 10 - 5);
        let on = Math.sin(t * (2 + ((u * 7 + r * 3) % 5)) + u) > 0;
        ctx.fillStyle = on ? (u % 3 === 0 ? '#38bdf8' : '#4ade80') : '#14532d';
        ctx.fillRect(rx + rw / 2 - 12, uy + 3, 4, 4);
      }
    }

    // Floating bits
    ctx.fillStyle = 'rgba(148, 197, 255, 0.35)';
    for (let b = 0; b < this.bits.length; b++) {
      let bit = this.bits[b];
      ctx.fillRect(bit.xNorm * W, bit.yNorm * H, bit.size, bit.size);
    }

    if (o.pipes !== false) {
      drawPipe(ctx, H, t, W * 0.2, floorY);
      drawPipe(ctx, H, t, W * 0.8, floorY);
    }
  }

}

/** A pipeline column with data flowing up it. */
function drawPipe(ctx: CanvasRenderingContext2D, H: number, t: number, px: number, floorY: number) {
  let top = H * 0.12;
  ctx.save();
  let pg = ctx.createLinearGradient(px - 18, 0, px + 18, 0);
  pg.addColorStop(0, '#1e293b');
  pg.addColorStop(0.5, '#334155');
  pg.addColorStop(1, '#1e293b');
  ctx.fillStyle = pg;
  ctx.strokeStyle = '#0b0814';
  ctx.lineWidth = 3;
  rrect(ctx, px - 18, top, 36, floorY - top + 12, 8);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = 'rgba(56, 189, 248, 0.85)';
  let span = floorY - top;
  for (let i = 0; i < 6; i++) {
    let fy = floorY - ((t * 60 + i * (span / 6)) % span);
    ctx.fillRect(px - 4, fy, 8, 8);
  }
  ctx.restore();
}

