// 1.3.125 Defend the Pipe. The run's chunks march along the pipe as friendly packets while they run.
// The run's real trouble comes as enemies (shared/arcade.ts enemyFor): a failed chunk is a boss, a retry
// and a halved chunk are smaller ones. Small gremlins come now and then so there is always something to
// do; they are only for fun. Click the grass to place a tower (coins from finished chunks); towers shoot
// what comes near. An enemy that gets through costs a life; the run itself is never touched.
import { enemyFor, TOWER_COST, tycoonCoins, type ArcadeChange, type ArcadeStatus } from '../../../shared/arcade';
import type { VizColors } from '../viz/vizTheme';
import { ageFloaters, drawFloaters, label, type Floater, type Game } from './canvasGame';

interface Foe { d: number; hp: number; max: number; kind: 'bug' | 'retry' | 'split' | 'boss'; label?: string; speed: number }
interface Tower { x: number; y: number; cool: number }
interface Shot { x: number; y: number; tx: number; ty: number; age: number }

// The pipe, in 0-1 space: a snake from top left to bottom right.
const PATH: Array<[number, number]> = [[0, 0.2], [0.3, 0.2], [0.3, 0.55], [0.65, 0.55], [0.65, 0.25], [0.85, 0.25], [0.85, 0.8], [1, 0.8]];
const SEG = PATH.slice(1).map((p, i) => Math.hypot(p[0] - PATH[i]![0], p[1] - PATH[i]![1]));
const LEN = SEG.reduce((a, b) => a + b, 0);
function along(d: number): [number, number] {
  let r = Math.min(LEN, Math.max(0, d) * LEN);
  for (let i = 0; i < SEG.length; i++) {
    if (r <= SEG[i]!) {
      const f = r / SEG[i]!;
      return [PATH[i]![0] + (PATH[i + 1]![0] - PATH[i]![0]) * f, PATH[i]![1] + (PATH[i + 1]![1] - PATH[i]![1]) * f];
    }
    r -= SEG[i]!;
  }
  return PATH[PATH.length - 1]!;
}

export interface Defend extends Game { coins(): number }

export function createDefend(): Defend {
  let foes: Foe[] = [];
  let towers: Tower[] = [];
  let shots: Shot[] = [];
  let packets: number[] = [];
  let fl: Floater[] = [];
  let coins = TOWER_COST * 2, lives = 20, beaten = 0, leaked = 0, bossesBeaten = 0, t = 0, nextBug = 4;
  let st: ArcadeStatus | undefined;
  const geo = { w: 1, h: 1 };
  const nearPipe = (x: number, y: number) => {
    for (let d = 0; d <= 1; d += 0.01) {
      const [px, py] = along(d);
      if (Math.hypot(px * geo.w - x, py * geo.h - y) < 26) return true;
    }
    return false;
  };

  return {
    coins: () => coins,
    feed(changes: ArcadeChange[]) {
      for (const ch of changes) {
        const e = enemyFor(ch);
        if (e) foes.push({ d: 0, hp: e.hp, max: e.hp, kind: e.kind, label: e.label, speed: e.kind === 'boss' ? 0.025 : 0.04 });
        if (ch.kind === 'start') packets.push(0);
        if (ch.kind === 'done') {
          const k = 3 + Math.min(20, tycoonCoins(ch.events));
          coins += k;
          fl.push({ x: geo.w - 40, y: 0.8 * geo.h - 20, text: `+${k} coins`, color: 'done', age: 0 });
        }
      }
    },
    status(s) { st = s; },
    flow(n) {
      // Events read while a chunk runs pay a little, so towers can be built before the first chunk ends.
      const k = Math.max(1, Math.round(Math.log10(n + 1)));
      coins += k;
      packets.push(0);
    },
    pointer(x, y, kind) {
      if (kind !== 'down') return;
      if (coins < TOWER_COST) {
        fl.push({ x, y, text: `needs ${TOWER_COST} coins`, color: 'subtle', age: 0 });
        return;
      }
      if (nearPipe(x, y) || towers.some((tw) => Math.hypot(tw.x * geo.w - x, tw.y * geo.h - y) < 30)) return;
      coins -= TOWER_COST;
      towers.push({ x: x / geo.w, y: y / geo.h, cool: 0 });
    },
    step(dt) {
      t += dt;
      const fast = st?.storm ? 1.6 : 1;
      if (st?.live) {
        nextBug -= dt;
        if (nextBug <= 0) {
          foes.push({ d: 0, hp: 1, max: 1, kind: 'bug', speed: 0.06 });
          nextBug = 3 + Math.random() * 4;
        }
        if (!packets.length && (st.running ?? 0) > 0 && Math.random() < dt * 0.5) packets.push(0);
      }
      packets = packets.map((p) => p + dt * 0.08).filter((p) => p < 1);
      for (const f of foes) f.d += dt * f.speed * fast;
      for (const tw of towers) {
        tw.cool -= dt;
        if (tw.cool > 0) continue;
        const tx = tw.x * geo.w, ty = tw.y * geo.h;
        const target = foes.filter((f) => f.hp > 0).map((f) => ({ f, p: along(f.d) })).find(({ p }) => Math.hypot(p[0] * geo.w - tx, p[1] * geo.h - ty) < 110);
        if (target) {
          target.f.hp -= 1;
          tw.cool = 0.6;
          shots.push({ x: tx, y: ty, tx: target.p[0] * geo.w, ty: target.p[1] * geo.h, age: 0 });
        }
      }
      const keep: Foe[] = [];
      for (const f of foes) {
        if (f.hp <= 0) {
          beaten++;
          if (f.kind === 'boss') bossesBeaten++;
          const [x, y] = along(f.d);
          const k = f.kind === 'bug' ? 1 : f.max;
          coins += k;
          fl.push({ x: x * geo.w, y: y * geo.h, text: f.kind === 'boss' ? `boss down +${k}` : `+${k}`, color: f.kind === 'boss' ? 'warning' : 'done', age: 0 });
          continue;
        }
        if (f.d >= 1) {
          leaked++;
          lives = Math.max(0, lives - (f.kind === 'boss' ? 3 : 1));
          continue;
        }
        keep.push(f);
      }
      foes = keep;
      shots = shots.filter((s) => (s.age += dt) < 0.15);
      fl = ageFloaters(fl, dt);
    },
    draw(ctx, w, h, c: VizColors) {
      geo.w = w; geo.h = h;
      ctx.clearRect(0, 0, w, h);
      ctx.strokeStyle = c.line;
      ctx.lineWidth = 26;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      PATH.forEach(([x, y], i) => (i ? ctx.lineTo(x * w, y * h) : ctx.moveTo(x * w, y * h)));
      ctx.stroke();
      label(ctx, 'Source', 8, PATH[0]![1] * h - 22, c.subtle, 11);
      label(ctx, 'Destination', w - 8, PATH[PATH.length - 1]![1] * h - 22, c.subtle, 11, 'right');
      for (const p of packets) {
        const [x, y] = along(p);
        ctx.fillStyle = c.running;
        ctx.beginPath();
        ctx.arc(x * w, y * h, 6, 0, Math.PI * 2);
        ctx.fill();
      }
      for (const tw of towers) {
        ctx.fillStyle = c.text;
        ctx.beginPath();
        ctx.arc(tw.x * w, tw.y * h, 11, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = c.line;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(tw.x * w, tw.y * h, 110, 0, Math.PI * 2);
        ctx.stroke();
      }
      for (const s of shots) {
        ctx.strokeStyle = c.warning;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(s.tx, s.ty);
        ctx.stroke();
      }
      for (const f of foes) {
        const [x, y] = along(f.d);
        const r = f.kind === 'boss' ? 14 : f.kind === 'bug' ? 6 : 9;
        ctx.fillStyle = f.kind === 'boss' ? c.failed : f.kind === 'retry' ? c.warning : f.kind === 'split' ? c.series[3] ?? c.info : c.subtle;
        ctx.beginPath();
        ctx.arc(x * w, y * h, r, 0, Math.PI * 2);
        ctx.fill();
        if (f.max > 1) {
          ctx.fillStyle = c.done;
          ctx.fillRect(x * w - r, y * h - r - 6, (2 * r * f.hp) / f.max, 3);
        }
        if (f.label) label(ctx, f.label, x * w, y * h + r + 9, c.text, 10, 'center');
      }
      label(ctx, `${coins} coins · ${lives} lives · tower ${TOWER_COST}`, 8, 14, c.text, 13, 'left', 600);
      if (st?.storm) label(ctx, 'Storm: enemies move faster while the run slows down', w - 8, 14, c.warning, 12, 'right', 600);
      drawFloaters(ctx, fl, c);
      if (!towers.length) label(ctx, 'Click the grass to build a tower', w / 2, h * 0.92, c.subtle, 13, 'center');
      if (!st?.live) label(ctx, st ? 'The run has ended: the pipe is quiet.' : 'Reading the run…', w / 2, h / 2, c.subtle, 14, 'center');
    },
    score: () => `${beaten} beaten (${bossesBeaten} bosses) · ${leaked} got through · ${lives} lives · ${coins} coins`,
  };
}
