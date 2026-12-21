// 1.3.125 Chunk Catcher. Along the top: the run's time range, its running chunks glowing where they sit.
// When a chunk really finishes it drops from its place in the range, as big as its events; catch it in
// the bin (arrow keys, A/D or the pointer). Failed chunks drop red: catching them puts them in the fix-me
// tally (the page's Retry is right there). Between chunks, sparks fall at the run's real events a minute.
import { catchPoints, chunkSize, type ArcadeChange, type ArcadeStatus } from '../../../shared/arcade';
import type { VizColors } from '../viz/vizTheme';
import { ageFloaters, drawFloaters, label, rr, type Floater, type Game } from './canvasGame';

interface Drop { x: number; y: number; vy: number; s: number; kind: 'done' | 'fail' | 'retry' | 'spark'; id?: string; events?: number }

export function createCatcher(): Game & { running: (pos: number[]) => void } {
  let bin = 0.5, dir = 0, target: number | undefined;
  let drops: Drop[] = [];
  let fl: Floater[] = [];
  let score = 0, caught = 0, missed = 0, fixMe = 0, combo = 0, best = 0, biggest = 1;
  let st: ArcadeStatus | undefined;
  let running: number[] = [];
  let sparkDebt = 0, t = 0, gw = 1;

  return {
    running(pos) { running = pos; },
    flow(events, pos) {
      // A burst at the running chunk's place: more sparks for more events (log), at most 12.
      const n = Math.min(12, Math.max(1, Math.round(Math.log10(events + 1) * 3)));
      for (let i = 0; i < n; i++) drops.push({ x: Math.min(0.97, Math.max(0.03, pos + (Math.random() - 0.5) * 0.06)), y: 0.08 - i * 0.02, vy: 0.28 + Math.random() * 0.12, s: 0.15, kind: 'spark' });
      fl.push({ x: pos, y: 0.12, text: `+${events.toLocaleString('en-US')} read`, color: 'info', age: 0 });
    },
    feed(changes: ArcadeChange[]) {
      for (const ch of changes) {
        if (ch.kind === 'done') {
          biggest = Math.max(biggest, ch.events ?? 0);
          drops.push({ x: ch.pos, y: 0.08, vy: 0.18, s: chunkSize(ch.events, biggest), kind: 'done', id: ch.id, events: ch.events });
        } else if (ch.kind === 'fail') drops.push({ x: ch.pos, y: 0.08, vy: 0.22, s: 0.9, kind: 'fail', id: ch.id });
        else if (ch.kind === 'retry') drops.push({ x: ch.pos, y: 0.08, vy: 0.26, s: 0.6, kind: 'retry', id: ch.id });
      }
    },
    status(s) { st = s; },
    key(code, down) {
      if (code === 'ArrowLeft' || code === 'KeyA') dir = down ? -1 : dir === -1 ? 0 : dir;
      if (code === 'ArrowRight' || code === 'KeyD') dir = down ? 1 : dir === 1 ? 0 : dir;
      target = undefined;
    },
    pointer(x, _y, kind) {
      if (kind !== 'up') target = x;
    },
    step(dt) {
      t += dt;
      bin = target !== undefined ? Math.min(0.95, Math.max(0.05, target / gw)) : Math.min(0.95, Math.max(0.05, bin + dir * dt * 0.9));
      // Sparks: more for a faster run (log of its real events a minute), 0.3 to 3 a second.
      if (st?.live && st.perMinute) {
        sparkDebt += dt * Math.min(3, Math.max(0.3, Math.log10(st.perMinute + 1) / 2));
        while (sparkDebt >= 1) {
          sparkDebt -= 1;
          const at = running.length ? running[Math.floor(Math.random() * running.length)]! : Math.random();
          drops.push({ x: Math.min(0.97, Math.max(0.03, at + (Math.random() - 0.5) * 0.05)), y: 0.1, vy: 0.3 + Math.random() * 0.1, s: 0.15, kind: 'spark' });
        }
      }
      const keep: Drop[] = [];
      for (const d of drops) {
        d.y += d.vy * dt;
        if (d.y >= 0.86 && d.y < 0.93 && Math.abs(d.x - bin) < 0.07 + d.s * 0.03) {
          if (d.kind === 'done') {
            const p = catchPoints(d.events) * (1 + Math.min(4, combo) * 0.25);
            score += Math.round(p);
            caught++;
            combo++;
            best = Math.max(best, combo);
            fl.push({ x: d.x, y: d.y, text: `+${Math.round(p)}`, color: 'done', age: 0 });
          } else if (d.kind === 'fail') {
            fixMe++;
            fl.push({ x: d.x, y: d.y, text: `${d.id} to fix`, color: 'failed', age: 0 });
          } else if (d.kind === 'retry') {
            score += 25;
            fl.push({ x: d.x, y: d.y, text: 'retry +25', color: 'warning', age: 0 });
          } else score += 1;
          continue;
        }
        if (d.y > 1.02) {
          if (d.kind === 'done') { missed++; combo = 0; }
          continue;
        }
        keep.push(d);
      }
      drops = keep;
      fl = ageFloaters(fl, dt);
    },
    draw(ctx, w, h, c: VizColors) {
      gw = w;
      ctx.clearRect(0, 0, w, h);
      // The time range bar.
      ctx.fillStyle = c.line;
      rr(ctx, 12, 10, w - 24, 14, 7);
      ctx.fill();
      const pct = (st?.percent ?? 0) / 100;
      ctx.fillStyle = c.done;
      rr(ctx, 12, 10, Math.max(14, (w - 24) * pct), 14, 7);
      ctx.fill();
      for (const p of running) {
        ctx.globalAlpha = 0.5 + 0.5 * Math.sin(t * 5);
        ctx.fillStyle = c.running;
        ctx.beginPath();
        ctx.arc(12 + p * (w - 24), 17, 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      // Drops.
      for (const d of drops) {
        const x = d.x * w, y = d.y * h;
        const s = d.kind === 'spark' ? 4 : 14 + d.s * 22;
        ctx.fillStyle = d.kind === 'done' ? c.done : d.kind === 'fail' ? c.failed : d.kind === 'retry' ? c.warning : c.info;
        if (d.kind === 'spark') {
          ctx.beginPath();
          ctx.arc(x, y, s, 0, Math.PI * 2);
          ctx.fill();
        } else {
          rr(ctx, x - s / 2, y - s / 2, s, s, 4);
          ctx.fill();
          ctx.strokeStyle = c.surface;
          ctx.lineWidth = 2;
          ctx.stroke();
          if (d.events !== undefined && s > 26) label(ctx, d.events >= 1000 ? `${Math.round(d.events / 1000)}k` : String(d.events), x, y, c.surface, 11, 'center', 700);
        }
      }
      // The bin.
      const bx = bin * w, by = 0.9 * h;
      ctx.fillStyle = c.text;
      rr(ctx, bx - 0.07 * w, by - 8, 0.14 * w, 16, 6);
      ctx.fill();
      label(ctx, combo > 1 ? `combo ×${combo}` : 'catch', bx, by, c.surface, 11, 'center', 600);
      drawFloaters(ctx, fl.map((f) => ({ ...f, x: f.x * w, y: f.y * h })), c);
      if (!st?.live) label(ctx, st ? 'The run has ended. Your score stays below; try the Replay challenge.' : 'Reading the run…', w / 2, h / 2, c.subtle, 14, 'center');
      else if (!drops.length && !running.length) label(ctx, 'Waiting for chunks to start or finish…', w / 2, h / 2, c.subtle, 14, 'center');
    },
    score: () => `${score} points · ${caught} caught · ${missed} missed · best combo ${best}${fixMe ? ` · ${fixMe} to fix` : ''}`,
  };
}
