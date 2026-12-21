// 1.3.130 Chunk Breaker (replaces 1.3.125's Chunk Catcher): a breakout wall built from the run's own
// chunks, in time order, left to right and top to bottom. The wall follows the run while you play: a
// chunk that finishes turns gold and drops a power-up, one that fails gets armour, a halved chunk splits.
// Levels ask for a number of bricks; the ball gets faster and the bricks tougher. The game only watches
// the run (pure state + draw; the page feeds it arcadeChunks and chunkChanges).
import type { ArcadeChange, ArcadeChunk, ArcadeStatus } from '../../../shared/arcade';
import { brickKind, brickPlan, brickPoints, levelTarget, type BrickKind } from '../../../shared/arcadeBricks';
import type { VizColors } from '../viz/vizTheme';
import { ageFloaters, drawFloaters, drawOverlay, label, rr, type Floater, type Game, type GamePhase } from './canvasGame';

interface Brick { key: string; ids: string[]; kind: BrickKind; hp: number; max: number; events: number; broken: boolean; flash: number; shake: number }
interface Ball { x: number; y: number; vx: number; vy: number; held: boolean; trail: Array<[number, number]> }
type PowerKind = 'wide' | 'multi' | 'slow';
interface Power { x: number; y: number; kind: PowerKind }

const POWER_TEXT: Record<PowerKind, string> = { wide: 'W', multi: 'M', slow: 'S' };
const POWER_NAME: Record<PowerKind, string> = { wide: 'Wide paddle', multi: 'Multi-ball', slow: 'Slow ball' };
const START_BALLS = 3;
const MAX_BALLS = 5;

export interface Bricks extends Game {
  /** The run's chunks as this page last read them. */
  chunks(list: ArcadeChunk[]): void;
}

export function createBricks(): Bricks {
  let phase: GamePhase = 'ready';
  let level = 1, score = 0, balls = START_BALLS, combo = 0, bestCombo = 0;
  let list: ArcadeChunk[] = [];
  let wall: Brick[] = [];
  let cols = 12;
  let target = 1, brokenNow = 0;
  let ballsInPlay: Ball[] = [];
  let powers: Power[] = [];
  let fl: Floater[] = [];
  let paddle = 0.5, dir = 0, aim: number | undefined;
  let wideFor = 0, slowFor = 0, t = 0, levelBonus = 0;
  let st: ArcadeStatus | undefined;
  const g = { w: 1000, h: 420 };

  // Wall geometry, in pixels.
  const top = () => 46;
  const brickH = () => Math.max(14, Math.min(24, g.h * 0.05));
  const gap = 3;
  const rows = () => Math.ceil(wall.length / cols);
  const brickRect = (i: number): [number, number, number, number] => {
    const bw = (g.w - 24 - gap * (cols - 1)) / cols;
    const c = i % cols, r = Math.floor(i / cols);
    return [12 + c * (bw + gap), top() + r * (brickH() + gap), bw, brickH()];
  };
  const padW = () => g.w * (wideFor > 0 ? 0.22 : 0.14);
  const padY = () => g.h - 26;
  const speed = () => Math.min(g.w, g.h * 1.6) * 0.75 * (1 + 0.1 * (level - 1)) * (slowFor > 0 ? 0.65 : 1);

  /** Builds the level's wall from the chunks as they are now. */
  const build = () => {
    const plan = brickPlan(list, level);
    cols = plan.cols;
    wall = plan.bricks.map((b) => ({ ...b, broken: false, flash: 0, shake: 0 }));
    target = levelTarget(wall.length, level);
    brokenNow = 0;
  };
  const newBall = (): Ball => ({ x: paddle * g.w, y: padY() - 12, vx: 0, vy: 0, held: true, trail: [] });
  const launch = (b: Ball) => {
    if (!b.held) return;
    const a = (-Math.PI / 2) + (Math.random() - 0.5) * 0.6;
    b.held = false;
    b.vx = Math.cos(a) * speed();
    b.vy = Math.sin(a) * speed();
  };
  const startLevel = () => {
    build();
    ballsInPlay = [newBall()];
    powers = [];
    wideFor = 0;
    slowFor = 0;
    combo = 0;
    phase = 'playing';
  };
  const newGame = () => {
    level = 1;
    score = 0;
    balls = START_BALLS;
    bestCombo = 0;
    startLevel();
  };

  /** Keeps unbroken bricks in step with the run: states change, a halved chunk becomes two bricks. */
  const sync = () => {
    if (phase !== 'playing') return;
    const byId = new Map(list.map((c) => [c.id, c]));
    for (const b of wall) {
      if (b.broken) continue;
      const cs = b.ids.map((id) => byId.get(id)).filter((c): c is ArcadeChunk => !!c);
      if (!cs.length) continue;
      const kind: BrickKind = brickKind(cs);
      if (kind !== b.kind) {
        b.kind = kind;
        b.flash = 1;
        if (kind === 'armour') b.hp = b.max = 3;
      }
      b.events = cs.reduce((n, c) => n + (c.events ?? 0), 0);
    }
  };

  const breakBrick = (b: Brick, i: number) => {
    b.broken = true;
    brokenNow++;
    combo++;
    bestCombo = Math.max(bestCombo, combo);
    const p = Math.round(brickPoints(b.kind, b.events) * Math.min(5, 1 + combo * 0.25));
    score += p;
    const [x, y, w, h] = brickRect(i);
    fl.push({ x: x + w / 2, y: y + h / 2, text: `+${p}`, color: b.kind === 'armour' ? 'failed' : b.kind === 'gold' ? 'done' : 'text', age: 0 });
    if (b.kind === 'gold' && Math.random() < 0.25) dropPower(x + w / 2, y + h / 2);
  };
  const dropPower = (x: number, y: number, kind?: PowerKind) => {
    const k = kind ?? (['wide', 'multi', 'slow'] as const)[Math.floor(Math.random() * 3)]!;
    powers.push({ x, y, kind: k });
  };
  const catchPower = (p: Power) => {
    fl.push({ x: p.x, y: padY() - 20, text: POWER_NAME[p.kind], color: 'info', age: 0 });
    if (p.kind === 'wide') wideFor = 12;
    if (p.kind === 'slow') slowFor = 8;
    if (p.kind === 'multi') {
      const from = ballsInPlay.find((b) => !b.held) ?? ballsInPlay[0];
      if (!from) return;
      for (const a of [-0.5, 0.5]) {
        const ang = Math.atan2(from.vy || -1, from.vx) + a;
        ballsInPlay.push({ x: from.x, y: from.y, vx: Math.cos(ang) * speed(), vy: Math.sin(ang) * speed(), held: false, trail: [] });
      }
    }
  };

  const moveBall = (b: Ball, dt: number) => {
    if (b.held) {
      b.x = paddle * g.w;
      b.y = padY() - 12;
      return true;
    }
    const sp = Math.hypot(b.vx, b.vy) || 1;
    const want = speed();
    b.vx *= want / sp;
    b.vy *= want / sp;
    const n = Math.max(1, Math.ceil((want * dt) / 5));
    const r = 7;
    for (let k = 0; k < n; k++) {
      b.x += (b.vx * dt) / n;
      b.y += (b.vy * dt) / n;
      if (b.x < r) { b.x = r; b.vx = Math.abs(b.vx); }
      if (b.x > g.w - r) { b.x = g.w - r; b.vx = -Math.abs(b.vx); }
      if (b.y < top() - 18 + r) { b.y = top() - 18 + r; b.vy = Math.abs(b.vy); }
      // Paddle: the hit point sets the angle (edges send it wide).
      const px = paddle * g.w, pw = padW(), py = padY();
      if (b.vy > 0 && b.y + r >= py - 6 && b.y + r <= py + 8 && Math.abs(b.x - px) <= pw / 2 + r) {
        const off = Math.max(-1, Math.min(1, (b.x - px) / (pw / 2)));
        const a = -Math.PI / 2 + off * (Math.PI / 3);
        b.vx = Math.cos(a) * want;
        b.vy = Math.sin(a) * want;
        b.y = py - 6 - r;
        combo = 0;
      }
      // Bricks.
      for (let i = 0; i < wall.length; i++) {
        const br = wall[i]!;
        if (br.broken) continue;
        const [x, y, w, h] = brickRect(i);
        const cx = Math.max(x, Math.min(b.x, x + w)), cy = Math.max(y, Math.min(b.y, y + h));
        if ((b.x - cx) ** 2 + (b.y - cy) ** 2 > r * r) continue;
        const ox = Math.min(b.x + r - x, x + w - (b.x - r)), oy = Math.min(b.y + r - y, y + h - (b.y - r));
        if (ox < oy) b.vx = b.x < x + w / 2 ? -Math.abs(b.vx) : Math.abs(b.vx);
        else b.vy = b.y < y + h / 2 ? -Math.abs(b.vy) : Math.abs(b.vy);
        br.hp -= 1;
        br.shake = 0.25;
        if (br.hp <= 0) breakBrick(br, i);
        break;
      }
      if (b.y > g.h + r) return false;
    }
    b.trail.push([b.x, b.y]);
    if (b.trail.length > 6) b.trail.shift();
    return true;
  };

  return {
    phase: () => phase,
    round: () => ({ level, goal: `Break ${target} of ${wall.length || '…'} bricks`, progress: `${brokenNow} of ${target} broken · ${balls} ${balls === 1 ? 'ball' : 'balls'} left` }),
    points: () => score,
    start() {
      if (phase === 'ready' || phase === 'over') newGame();
      else if (phase === 'between') {
        level++;
        startLevel();
      }
    },
    chunks(next) {
      list = next;
      if (!wall.length && phase === 'playing') build();
      sync();
    },
    feed(changes: ArcadeChange[]) {
      if (phase !== 'playing') return;
      for (const ch of changes) {
        const i = wall.findIndex((b) => !b.broken && b.ids.includes(ch.id));
        if (i < 0) continue;
        const [x, y, w, h] = brickRect(i);
        if (ch.kind === 'done') {
          // The run hands you a power-up when one of its chunks really finishes.
          dropPower(x + w / 2, y + h / 2);
          fl.push({ x: x + w / 2, y: y + h + 10, text: `${ch.id} done`, color: 'done', age: 0 });
        } else if (ch.kind === 'fail') fl.push({ x: x + w / 2, y: y + h + 10, text: `${ch.id} failed: armour`, color: 'failed', age: 0 });
        else if (ch.kind === 'retry') wall[i]!.shake = 0.6;
        else if (ch.kind === 'split') {
          // A halved chunk: rebuild the wall's layout from the new chunk list, keeping what's broken.
          const broken = new Set(wall.filter((b) => b.broken).map((b) => b.key));
          const plan = brickPlan(list, level);
          cols = plan.cols;
          wall = plan.bricks.map((b) => ({ ...b, broken: broken.has(b.key), flash: b.ids.includes(ch.id) ? 1 : 0, shake: 0 }));
          target = Math.min(levelTarget(wall.length, level), wall.length);
        }
      }
    },
    status(s) { st = s; },
    key(code, down) {
      if (code === 'ArrowLeft' || code === 'KeyA') dir = down ? -1 : dir === -1 ? 0 : dir;
      if (code === 'ArrowRight' || code === 'KeyD') dir = down ? 1 : dir === 1 ? 0 : dir;
      if (down && (code === 'Space' || code === 'ArrowUp' || code === 'KeyW')) ballsInPlay.forEach(launch);
      aim = undefined;
    },
    pointer(x, _y, kind) {
      if (kind === 'down') ballsInPlay.forEach(launch);
      if (kind !== 'up') aim = x;
    },
    step(dt) {
      t += dt;
      for (const b of wall) {
        b.flash = Math.max(0, b.flash - dt * 1.5);
        b.shake = Math.max(0, b.shake - dt);
      }
      fl = ageFloaters(fl, dt);
      if (phase !== 'playing') return;
      wideFor = Math.max(0, wideFor - dt);
      slowFor = Math.max(0, slowFor - dt);
      const half = padW() / 2 / g.w;
      paddle = aim !== undefined ? Math.min(1 - half, Math.max(half, aim / g.w)) : Math.min(1 - half, Math.max(half, paddle + dir * dt * 1.3));
      ballsInPlay = ballsInPlay.filter((b) => moveBall(b, dt));
      for (const p of powers) p.y += dt * 120;
      powers = powers.filter((p) => {
        if (p.y >= padY() - 8 && p.y <= padY() + 10 && Math.abs(p.x - paddle * g.w) < padW() / 2 + 10) { catchPower(p); return false; }
        return p.y < g.h + 12;
      });
      if (wall.length && brokenNow >= target) {
        levelBonus = 200 * level + 100 * balls;
        score += levelBonus;
        balls = Math.min(MAX_BALLS, balls + 1);
        phase = 'between';
        return;
      }
      if (!ballsInPlay.length) {
        balls--;
        combo = 0;
        if (balls <= 0) phase = 'over';
        else ballsInPlay = [newBall()];
      }
    },
    draw(ctx, w, h, c: VizColors) {
      g.w = w;
      g.h = h;
      ctx.clearRect(0, 0, w, h);
      // HUD.
      label(ctx, `Level ${level}`, 12, 16, c.text, 14, 'left', 700);
      label(ctx, `${score.toLocaleString('en-US')} points`, 90, 16, c.text, 14, 'left', 600);
      label(ctx, `${brokenNow} of ${target} bricks${combo > 1 ? ` · ×${Math.min(5, 1 + combo * 0.25).toFixed(2).replace(/\.?0+$/, '')}` : ''}`, w / 2, 16, c.subtle, 13, 'center', 600);
      for (let i = 0; i < balls; i++) {
        ctx.fillStyle = c.text;
        ctx.beginPath();
        ctx.arc(w - 16 - i * 16, 16, 5, 0, Math.PI * 2);
        ctx.fill();
      }
      const effects = [wideFor > 0 ? `Wide ${Math.ceil(wideFor)} s` : '', slowFor > 0 ? `Slow ${Math.ceil(slowFor)} s` : ''].filter(Boolean).join(' · ');
      if (effects) label(ctx, effects, w - 16 - balls * 16 - 8, 16, c.info, 12, 'right', 600);
      if (wall.length) {
        label(ctx, 'earliest', 12, top() - 9, c.subtle, 10);
        label(ctx, 'latest →', w - 12, top() + rows() * (brickH() + gap) + 6, c.subtle, 10, 'right');
      }
      // The wall.
      for (let i = 0; i < wall.length; i++) {
        const b = wall[i]!;
        if (b.broken) continue;
        let [x, y, bw, bh] = brickRect(i);
        if (b.shake > 0) x += Math.sin(t * 60) * 2 * Math.min(1, b.shake * 4);
        const col = b.kind === 'gold' ? c.done : b.kind === 'running' ? c.running : b.kind === 'armour' ? c.failed : c.waiting;
        ctx.globalAlpha = b.kind === 'waiting' ? 0.55 + 0.45 * (b.hp / b.max) : 1;
        ctx.fillStyle = col;
        rr(ctx, x, y, bw, bh, 4);
        ctx.fill();
        ctx.globalAlpha = 1;
        // A highlight along the top edge, and the running glow.
        ctx.globalAlpha = 0.35;
        ctx.fillStyle = c.surface;
        rr(ctx, x + 3, y + 2, bw - 6, Math.max(2, bh * 0.22), 2);
        ctx.fill();
        ctx.globalAlpha = 1;
        if (b.kind === 'running') {
          ctx.globalAlpha = 0.35 + 0.35 * Math.sin(t * 5 + i);
          ctx.strokeStyle = c.running;
          ctx.lineWidth = 3;
          rr(ctx, x - 2, y - 2, bw + 4, bh + 4, 6);
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
        if (b.kind === 'armour') {
          ctx.strokeStyle = c.surface;
          ctx.lineWidth = 1.5;
          for (const fx of [0.2, 0.8]) {
            ctx.beginPath();
            ctx.arc(x + bw * fx, y + bh / 2, 2, 0, Math.PI * 2);
            ctx.stroke();
          }
          for (let k = 0; k < b.max - b.hp; k++) {
            ctx.beginPath();
            ctx.moveTo(x + bw * (0.35 + k * 0.15), y + 2);
            ctx.lineTo(x + bw * (0.42 + k * 0.15), y + bh / 2);
            ctx.lineTo(x + bw * (0.36 + k * 0.15), y + bh - 2);
            ctx.stroke();
          }
        }
        if (b.flash > 0) {
          ctx.globalAlpha = b.flash * 0.7;
          ctx.fillStyle = c.surface;
          rr(ctx, x, y, bw, bh, 4);
          ctx.fill();
          ctx.globalAlpha = 1;
        }
        if (bw > 46) {
          const text = b.kind === 'gold' && b.events ? (b.events >= 1000 ? `${Math.round(b.events / 1000)}k` : String(b.events)) : b.ids[0]!.replace(/^c/, '#');
          label(ctx, text, x + bw / 2, y + bh / 2 + 1, c.surface, 10, 'center', 700);
        }
      }
      // Power-ups.
      for (const p of powers) {
        ctx.fillStyle = c.info;
        rr(ctx, p.x - 14, p.y - 8, 28, 16, 8);
        ctx.fill();
        label(ctx, POWER_TEXT[p.kind], p.x, p.y + 1, c.surface, 11, 'center', 800);
      }
      // Paddle and balls.
      const px = paddle * w, pw = padW(), py = padY();
      ctx.fillStyle = c.text;
      rr(ctx, px - pw / 2, py - 6, pw, 12, 6);
      ctx.fill();
      ctx.globalAlpha = 0.3;
      ctx.fillStyle = c.surface;
      rr(ctx, px - pw / 2 + 4, py - 4, pw - 8, 3, 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      for (const b of ballsInPlay) {
        b.trail.forEach(([tx, ty], k) => {
          ctx.globalAlpha = (k + 1) / (b.trail.length + 1) * 0.35;
          ctx.fillStyle = c.info;
          ctx.beginPath();
          ctx.arc(tx, ty, 6, 0, Math.PI * 2);
          ctx.fill();
        });
        ctx.globalAlpha = 1;
        ctx.fillStyle = c.text;
        ctx.beginPath();
        ctx.arc(b.x, b.y, 7, 0, Math.PI * 2);
        ctx.fill();
        if (b.held && phase === 'playing') label(ctx, 'Space or click to launch', px, py + 15, c.subtle, 11, 'center');
      }
      drawFloaters(ctx, fl, c);
      if (st?.storm && phase === 'playing') label(ctx, 'Storm: the run is slowing itself down', w / 2, h - 8, c.warning, 11, 'center', 600);
      if (!list.length) label(ctx, 'Reading the run…', w / 2, h / 2, c.subtle, 14, 'center');
      else if (phase === 'ready') {
        drawOverlay(ctx, w, h, c, {
          title: 'Chunk Breaker',
          lines: [`The wall is this run's ${list.length.toLocaleString('en-US')} chunks, in time order.`, 'Gold: finished · glowing: running · grey: waiting · red: failed (armour).', 'Paddle: arrow keys, A/D or the pointer. Catch the W, M and S power-ups.', `Level 1: break ${levelTarget(brickPlan(list, 1).bricks.length, 1)} bricks with ${START_BALLS} balls.`],
          cta: 'Press Space or click to start',
        });
      } else if (phase === 'between') {
        drawOverlay(ctx, w, h, c, {
          title: `Level ${level} cleared`,
          lines: [`+${levelBonus.toLocaleString('en-US')} level bonus · ${score.toLocaleString('en-US')} points · best run of hits ${bestCombo}`, `${balls} balls (one extra for clearing).`, `Level ${level + 1}: break ${levelTarget(brickPlan(list, level + 1).bricks.length, level + 1)} bricks. The ball is faster and the bricks tougher.`],
          cta: `Press Space or click for level ${level + 1}`,
          accent: 'done',
        });
      } else if (phase === 'over') {
        drawOverlay(ctx, w, h, c, {
          title: 'Game over',
          lines: [`${score.toLocaleString('en-US')} points · level ${level} · best run of hits ${bestCombo}`, 'Out of balls. A high score goes on the table below.'],
          cta: 'Press Space or click to play again',
          accent: 'failed',
        });
      }
    },
    score: () => `Level ${level} · ${score.toLocaleString('en-US')} points · ${brokenNow} of ${target} bricks · ${balls} balls${bestCombo > 1 ? ` · best run of hits ${bestCombo}` : ''}`,
  };
}
