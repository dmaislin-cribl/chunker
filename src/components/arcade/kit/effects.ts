// 1.3.131 arcade kit: the juice. Pop-up words that float up and fade, bursts of confetti that fall
// with gravity, sparkle trails and screen shake. First written for Chunkalicious.
interface Popup { text: string; x: number; y: number; color: string; size: number; life: number; maxLife: number }
interface Particle { x: number; y: number; vx: number; vy: number; color: string; size: number; life: number; maxLife: number }

export const GOLD = ['#fef08a', '#fbbf24', '#f59e0b', '#ffffff'];
export const CONFETTI = ['#e2e8f0', '#fbbf24', '#38bdf8', '#f43f5e'];

export class Effects {
  popups: Popup[] = [];
  particles: Particle[] = [];
  private shakeFor = 0;
  private shakeAmp = 0;
  private t = 0;

  popup(text: string, x: number, y: number, color = '#fbbf24', size = 34) {
    this.popups.push({ text, x, y, color, size, life: 1.05, maxLife: 1.05 });
  }

  burst(x: number, y: number, colors: string[], count: number, speed = 1) {
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const v = (90 + Math.random() * 210) * speed;
      this.particles.push({ x, y, vx: Math.cos(angle) * v, vy: Math.sin(angle) * v - 60, color: colors[i % colors.length]!, size: 5 + Math.random() * 6, life: 0.75 + Math.random() * 0.4, maxLife: 1.15 });
    }
  }

  /** A short-lived spark behind something moving (a golden toss, the ball). */
  spark(x: number, y: number, colors: string[]) {
    this.particles.push({ x: x + (Math.random() - 0.5) * 14, y: y + (Math.random() - 0.5) * 10, vx: (Math.random() - 0.5) * 35, vy: -20 - Math.random() * 30, color: colors[Math.floor(Math.random() * colors.length)]!, size: 4 + Math.random() * 3, life: 0.35, maxLife: 0.35 });
  }

  shake(amp: number, secs: number) {
    this.shakeAmp = Math.max(this.shakeAmp, amp);
    this.shakeFor = Math.max(this.shakeFor, secs);
  }

  /** Where to translate the whole scene this frame. */
  offset(): [number, number] {
    if (this.shakeFor <= 0) return [0, 0];
    const k = Math.min(1, this.shakeFor * 4);
    return [Math.sin(this.t * 61) * this.shakeAmp * k, Math.cos(this.t * 47) * this.shakeAmp * k * 0.6];
  }

  clear() {
    this.popups = [];
    this.particles = [];
    this.shakeFor = 0;
  }

  step(dt: number) {
    this.t += dt;
    this.shakeFor = Math.max(0, this.shakeFor - dt);
    if (this.shakeFor === 0) this.shakeAmp = 0;
    for (let p = this.popups.length - 1; p >= 0; p--) {
      const pop = this.popups[p]!;
      pop.y -= 42 * dt;
      pop.life -= dt;
      if (pop.life <= 0) this.popups.splice(p, 1);
    }
    for (let k = this.particles.length - 1; k >= 0; k--) {
      const pt = this.particles[k]!;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vy += 460 * dt;
      pt.life -= dt;
      if (pt.life <= 0) this.particles.splice(k, 1);
    }
  }

  draw(ctx: CanvasRenderingContext2D) {
    ctx.textBaseline = 'alphabetic';
    for (const pt of this.particles) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
      ctx.fillStyle = pt.color;
      ctx.fillRect(pt.x - pt.size * 0.5, pt.y - pt.size * 0.5, pt.size, pt.size);
      ctx.restore();
    }
    for (const p of this.popups) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, (p.life / p.maxLife) * 1.4);
      ctx.font = `900 ${p.size}px Impact, "Arial Black", sans-serif`;
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#09090b';
      ctx.strokeText(p.text, p.x, p.y);
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, p.x, p.y);
      ctx.restore();
    }
  }
}

/** The level banner in the middle of the screen ("LEVEL 2: GO!!"), fading over its last 0.7 s. */
export function drawLevelBanner(ctx: CanvasRenderingContext2D, W: number, H: number, timer: number, title: string, sub: string) {
  if (timer <= 0) return;
  ctx.save();
  ctx.globalAlpha = Math.min(1, timer * 1.5);
  const boxW = Math.min(W * 0.86, 480);
  const boxH = 74;
  const bx = (W - boxW) * 0.5;
  const by = H * 0.46;
  ctx.fillStyle = 'rgba(9, 9, 11, 0.92)';
  ctx.strokeStyle = '#fbbf24';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(bx, by, boxW, boxH, 14);
  ctx.fill();
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.font = '900 30px Impact, "Arial Black", sans-serif';
  ctx.fillStyle = '#fbbf24';
  ctx.fillText(title, W * 0.5, by + 35);
  ctx.font = '700 12px "Courier New", monospace';
  ctx.fillStyle = '#38bdf8';
  ctx.fillText(sub, W * 0.5, by + 57);
  ctx.restore();
}
