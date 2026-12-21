// Chunk Breaker (1.3.130; rebuilt on the arcade kit in 1.3.131): a breakout wall built from the run's own
// chunks, in time order, left to right and top to bottom (shared/arcadeBricks.ts). Chunk is the paddle:
// he carries a length of pipeline on his head, opens his mouth as the ball comes down, cheers a run of
// hits and winces when a ball gets past. The wall follows the run while you play: a chunk that finishes
// turns gold and drops a power-up, one that fails gets armour, a halved chunk splits. Each level asks for
// a number of bricks; clearing it brings Chunk's happy dance, and the ball gets faster and the bricks
// tougher. Five balls at most; at 0 the game is over and the score can go on the high-score table.
import type { ArcadeChange, ArcadeChunk, ArcadeStatus } from '../../../shared/arcade';
import { brickKind, brickPlan, brickPoints, levelTarget, type BrickKind } from '../../../shared/arcadeBricks';
import { CONFETTI, drawLevelBanner, Effects, GOLD } from './kit/effects';
import { drawChunk, drawGoat, ellipse, rrect, type ChunkMood } from './kit/figures';
import { pathIcons, type GameIcon } from './kit/icons';
import { drawIntermission, INTERMISSION_SECONDS, SKIP_AFTER } from './kit/intermission';
import { Scenery } from './kit/scenery';
import { mountStage, pad4 } from './kit/stage';

interface Brick { key: string; ids: string[]; kind: BrickKind; hp: number; max: number; events: number; broken: boolean; flash: number; shake: number }
interface Ball { x: number; y: number; vx: number; vy: number; held: boolean }
type PowerKind = 'wide' | 'multi' | 'slow';
interface Power { x: number; y: number; kind: PowerKind; spin: number }

const POWER_TEXT: Record<PowerKind, string> = { wide: 'W', multi: 'M', slow: 'S' };
const POWER_NAME: Record<PowerKind, string> = { wide: 'WIDE PIPE!', multi: 'MULTI-BALL!', slow: 'SLOW BALL!' };
const POWER_COLOR: Record<PowerKind, [string, string]> = { wide: ['#5eead4', '#0d9488'], multi: ['#c4b5fd', '#7c3aed'], slow: ['#7dd3fc', '#0284c7'] };
const BRICK_COLOR: Record<BrickKind, [string, string]> = { gold: ['#fef08a', '#f59e0b'], running: ['#7dd3fc', '#2563eb'], waiting: ['#94a3b8', '#475569'], armour: ['#fca5a5', '#b91c1c'] };
export const START_BALLS = 3;
export const MAX_BALLS = 5;
const R = 7;

export interface BreakerFeed {
  best?: number;
  onOver?: (score: number, level: number) => void;
}
export interface BreakerGame {
  chunks(list: ArcadeChunk[]): void;
  feed(changes: ArcadeChange[]): void;
  status(s: ArcadeStatus): void;
  setBest(n: number): void;
  stop(): void;
}

type Phase = 'ready' | 'playing' | 'dance' | 'over';

export function mountBreaker(root: HTMLElement, capraIcons: Record<string, GameIcon>, opts: BreakerFeed = {}, paused?: () => boolean): BreakerGame {
  const stage = mountStage(root, {
    title: 'CHUNK BREAKER',
    kicker: 'RUN ARCADE · THE WALL IS THIS RUN',
    subtitle: "EVERY BRICK IS ONE OF THE RUN'S CHUNKS",
    instructions: 'Move Chunk with the mouse or <kbd>◀</kbd> <kbd>▶</kbd> &bull; <kbd>SPACE</kbd> or click to launch<br><strong>Gold</strong>: finished &bull; glowing: running &bull; grey: waiting &bull; red: failed (armour). Catch the W, M and S power-ups.',
    boxes: [[{ id: 'score', label: 'SCORE', value: '0000' }, { id: 'best', label: 'BEST', value: pad4(opts.best ?? 0), gold: true }], [{ id: 'bricks', label: 'BRICKS', value: '—' }]],
    pips: { id: 'balls', label: 'BALLS', count: MAX_BALLS, glyph: '●', lives: true },
    bonus: { title: 'POWER', hint: 'Gold bricks and chunks that finish in the run drop power-ups.' },
    banner: { headline: 'ON FIRE!!', sub: '10 HITS IN A ROW!' },
    controls: '<strong>MOUSE:</strong> move Chunk &bull; click to launch &nbsp;|&nbsp; <strong>KEYBOARD:</strong> <kbd>◀</kbd> <kbd>▶</kbd> or <kbd>A</kbd> <kbd>D</kbd> move &bull; <kbd>SPACE</kbd> launch &bull; <kbd>M</kbd> sound',
    ticker: "The wall is this run's chunks in time order: earliest top left, latest bottom right.",
    ariaLabel: "Chunk Breaker: a breakout wall of this run's chunks",
  });
  const { ctx, canvas, audio } = stage;
  const icons = pathIcons(capraIcons);
  const fx = new Effects();
  const scenery = new Scenery();
  const W = () => stage.W;
  const H = () => stage.H;

  let phase: Phase = 'ready';
  let level = 1, score = 0, best = opts.best ?? 0, balls = START_BALLS, combo = 0, bestCombo = 0;
  let list: ArcadeChunk[] = [];
  let wall: Brick[] = [];
  let cols = 12, target = 1, brokenNow = 0;
  let inPlay: Ball[] = [];
  let powers: Power[] = [];
  let paddle = 0.5, dir = 0, aim: number | undefined;
  let wideFor = 0, slowFor = 0, t = 0, levelBonus = 0, danceT = 0, danceNote = 0, danceMusic = 0, bannerFor = 0, levelBannerFor = 0;
  let happyFor = 0, oopsFor = 0, bumpFor = 0, goatCheer = 0;
  let storm = false;

  // ---------------------------------------------------------------- geometry
  const top = () => 22;
  const gap = 4;
  const brickH = () => Math.max(16, Math.min(26, H() * 0.052));
  const brickRect = (i: number): [number, number, number, number] => {
    const bw = (W() - 28 - gap * (cols - 1)) / cols;
    const c = i % cols, r = Math.floor(i / cols);
    return [14 + c * (bw + gap), top() + r * (brickH() + gap), bw, brickH()];
  };
  const padW = () => Math.max(90, W() * (wideFor > 0 ? 0.22 : 0.14));
  const padY = () => H() - 88;
  const speed = () => Math.min(W(), H() * 1.6) * 0.72 * (1 + 0.1 * (level - 1)) * (slowFor > 0 ? 0.65 : 1);
  const chunkK = () => Math.max(0.34, Math.min(0.46, H() / 1300));

  // ---------------------------------------------------------------- the wall
  const build = () => {
    const plan = brickPlan(list, level);
    cols = plan.cols;
    wall = plan.bricks.map((b) => ({ ...b, broken: false, flash: 0, shake: 0 }));
    target = levelTarget(wall.length, level);
    brokenNow = 0;
  };
  const sync = () => {
    if (phase !== 'playing') return;
    const byId = new Map(list.map((c) => [c.id, c]));
    for (const b of wall) {
      if (b.broken) continue;
      const cs = b.ids.map((id) => byId.get(id)).filter((c): c is ArcadeChunk => !!c);
      if (!cs.length) continue;
      const kind = brickKind(cs);
      if (kind !== b.kind) {
        b.kind = kind;
        b.flash = 1;
        if (kind === 'armour') b.hp = b.max = 3;
      }
      b.events = cs.reduce((n, c) => n + (c.events ?? 0), 0);
    }
  };

  const newBall = (): Ball => ({ x: paddle * W(), y: padY() - R - 4, vx: 0, vy: 0, held: true });
  const launch = (b: Ball) => {
    if (!b.held) return;
    const a = -Math.PI / 2 + (Math.random() - 0.5) * 0.6;
    b.held = false;
    b.vx = Math.cos(a) * speed();
    b.vy = Math.sin(a) * speed();
    audio.paddle();
  };
  const startLevel = () => {
    build();
    inPlay = [newBall()];
    powers = [];
    wideFor = 0;
    slowFor = 0;
    combo = 0;
    phase = 'playing';
    levelBannerFor = 2.4;
    stage.hideCard();
    stage.ticker(`Level ${level}: break ${target} of ${wall.length} bricks.${level > 1 ? ' The ball is faster and the bricks tougher.' : ''}`);
  };
  const newGame = () => {
    level = 1;
    score = 0;
    balls = START_BALLS;
    bestCombo = 0;
    fx.clear();
    startLevel();
  };
  const start = () => {
    audio.wake();
    if (phase === 'ready' || phase === 'over') newGame();
    root.focus({ preventScroll: true });
  };
  const addScore = (n: number) => {
    score += n;
    if (score > best) best = score;
  };

  const dropPower = (x: number, y: number, kind?: PowerKind) => {
    powers.push({ x, y, kind: kind ?? (['wide', 'multi', 'slow'] as const)[Math.floor(Math.random() * 3)]!, spin: 0 });
  };
  const breakBrick = (b: Brick, i: number) => {
    b.broken = true;
    brokenNow++;
    combo++;
    bestCombo = Math.max(bestCombo, combo);
    const p = Math.round(brickPoints(b.kind, b.events) * Math.min(5, 1 + combo * 0.25));
    addScore(p);
    const [x, y, w, h] = brickRect(i);
    const [light, dark] = BRICK_COLOR[b.kind];
    fx.burst(x + w / 2, y + h / 2, b.kind === 'gold' ? GOLD : [light, dark, '#ffffff'], b.kind === 'armour' ? 22 : 14, 0.8);
    fx.popup(`+${p}`, x + w / 2, y + h + 18, b.kind === 'gold' ? '#fde047' : b.kind === 'armour' ? '#fca5a5' : '#e2e8f0', combo >= 5 ? 26 : 20);
    fx.shake(b.kind === 'armour' ? 5 : 2.5, 0.15);
    audio.brick(combo);
    if (combo === 5) { happyFor = 0.8; goatCheer = 0.9; }
    if (combo === 10) {
      bannerFor = 1.6;
      stage.banner(true, 'ON FIRE!!', '10 HITS IN A ROW!');
      audio.fanfare();
      fx.burst(W() / 2, H() / 2, CONFETTI, 30);
    }
    if (b.kind === 'gold' && Math.random() < 0.25) dropPower(x + w / 2, y + h / 2);
  };
  const catchPower = (p: Power) => {
    audio.power();
    fx.popup(POWER_NAME[p.kind], p.x, padY() - 24, POWER_COLOR[p.kind][0], 24);
    fx.burst(p.x, padY() - 6, [...POWER_COLOR[p.kind], '#ffffff'], 12, 0.6);
    happyFor = 0.6;
    if (p.kind === 'wide') wideFor = 12;
    if (p.kind === 'slow') slowFor = 8;
    if (p.kind === 'multi') {
      const from = inPlay.find((b) => !b.held) ?? inPlay[0];
      if (!from) return;
      for (const a of [-0.5, 0.5]) {
        const ang = Math.atan2(from.vy || -1, from.vx) + a;
        inPlay.push({ x: from.x, y: from.y, vx: Math.cos(ang) * speed(), vy: Math.sin(ang) * speed(), held: false });
      }
    }
  };

  const moveBall = (b: Ball, dt: number) => {
    if (b.held) {
      b.x = paddle * W();
      b.y = padY() - R - 4;
      return true;
    }
    const sp = Math.hypot(b.vx, b.vy) || 1;
    const want = speed();
    b.vx *= want / sp;
    b.vy *= want / sp;
    const n = Math.max(1, Math.ceil((want * dt) / 5));
    for (let k = 0; k < n; k++) {
      b.x += (b.vx * dt) / n;
      b.y += (b.vy * dt) / n;
      if (b.x < R) { b.x = R; b.vx = Math.abs(b.vx); audio.paddle(); }
      if (b.x > W() - R) { b.x = W() - R; b.vx = -Math.abs(b.vx); audio.paddle(); }
      if (b.y < R + 4) { b.y = R + 4; b.vy = Math.abs(b.vy); }
      // Chunk's pipe: the hit point sets the angle (the ends send it wide).
      const px = paddle * W(), pw = padW(), py = padY();
      if (b.vy > 0 && b.y + R >= py - 6 && b.y + R <= py + 10 && Math.abs(b.x - px) <= pw / 2 + R) {
        const off = Math.max(-1, Math.min(1, (b.x - px) / (pw / 2)));
        const a = -Math.PI / 2 + off * (Math.PI / 3);
        b.vx = Math.cos(a) * want;
        b.vy = Math.sin(a) * want;
        b.y = py - 6 - R;
        combo = 0;
        bumpFor = 0.18;
        audio.paddle();
        fx.burst(b.x, py - 6, ['#38bdf8', '#ffffff'], 6, 0.35);
      }
      for (let i = 0; i < wall.length; i++) {
        const br = wall[i]!;
        if (br.broken) continue;
        const [x, y, w, h] = brickRect(i);
        const cx = Math.max(x, Math.min(b.x, x + w)), cy = Math.max(y, Math.min(b.y, y + h));
        if ((b.x - cx) ** 2 + (b.y - cy) ** 2 > R * R) continue;
        const ox = Math.min(b.x + R - x, x + w - (b.x - R)), oy = Math.min(b.y + R - y, y + h - (b.y - R));
        if (ox < oy) b.vx = b.x < x + w / 2 ? -Math.abs(b.vx) : Math.abs(b.vx);
        else b.vy = b.y < y + h / 2 ? -Math.abs(b.vy) : Math.abs(b.vy);
        br.hp -= 1;
        br.shake = 0.25;
        br.flash = 0.6;
        if (br.hp <= 0) breakBrick(br, i);
        else {
          audio.clank();
          fx.burst(cx, cy, ['#fca5a5', '#e2e8f0'], 6, 0.4);
        }
        break;
      }
      if (b.y > H() + R) return false;
    }
    if (combo >= 5 && Math.random() < 0.6) fx.spark(b.x, b.y, ['#fde047', '#fbbf24']);
    return true;
  };

  // ---------------------------------------------------------------- step
  const update = (dt: number) => {
    t += dt;
    fx.step(dt);
    scenery.step(dt, storm ? 8 : 1);
    for (const b of wall) {
      b.flash = Math.max(0, b.flash - dt * 1.5);
      b.shake = Math.max(0, b.shake - dt);
    }
    const down = (v: number) => Math.max(0, v - dt);
    happyFor = down(happyFor);
    oopsFor = down(oopsFor);
    bumpFor = down(bumpFor);
    goatCheer = down(goatCheer);
    levelBannerFor = down(levelBannerFor);
    if (bannerFor > 0) {
      bannerFor = down(bannerFor);
      if (!bannerFor) stage.banner(false);
    }
    if (phase === 'dance') {
      danceT += dt;
      danceMusic += dt;
      if (danceMusic >= 0.22) { danceMusic -= 0.22; audio.note(++danceNote); }
      if (danceT >= INTERMISSION_SECONDS) { level++; startLevel(); }
      sync_hud();
      return;
    }
    if (phase !== 'playing') { sync_hud(); return; }
    wideFor = down(wideFor);
    slowFor = down(slowFor);
    const half = padW() / 2 / W();
    paddle = aim !== undefined ? Math.min(1 - half, Math.max(half, aim / W())) : Math.min(1 - half, Math.max(half, paddle + dir * dt * 1.3));
    inPlay = inPlay.filter((b) => moveBall(b, dt));
    for (const p of powers) { p.y += dt * 130; p.spin += dt * 4; }
    powers = powers.filter((p) => {
      if (p.y >= padY() - 10 && p.y <= padY() + 12 && Math.abs(p.x - paddle * W()) < padW() / 2 + 12) { catchPower(p); return false; }
      return p.y < H() + 14;
    });
    if (wall.length && brokenNow >= target) {
      levelBonus = 200 * level + 100 * balls;
      addScore(levelBonus);
      balls = Math.min(MAX_BALLS, balls + 1);
      phase = 'dance';
      danceT = 0;
      danceNote = 0;
      danceMusic = 0;
      stage.banner(false);
      audio.note(0);
      stage.ticker(`Level ${level} cleared! +${levelBonus.toLocaleString('en-US')} and an extra ball. Chunk's happy dance!`);
    } else if (!inPlay.length) {
      balls--;
      combo = 0;
      oopsFor = 0.9;
      fx.shake(9, 0.4);
      audio.lose();
      if (balls <= 0) {
        phase = 'over';
        audio.gameOver();
        stage.card({
          kicker: 'GAME OVER', title: 'CHUNK BREAKER', subtitle: `${score.toLocaleString('en-US')} POINTS · LEVEL ${level}`,
          lines: [`Best run of hits: ${bestCombo}.`, score > 0 && score >= best ? 'A new best! Put your initials on the table below.' : 'A high score goes on the table below.'],
          button: 'PLAY AGAIN',
        });
        opts.onOver?.(score, level);
      } else {
        inPlay = [newBall()];
        stage.ticker(`A ball got past Chunk! ${balls} ${balls === 1 ? 'ball' : 'balls'} left.`);
      }
    }
    sync_hud();
  };

  const sync_hud = () => {
    stage.set('score', pad4(score));
    stage.set('best', pad4(best));
    stage.set('bricks', wall.length ? `${brokenNow}/${target}` : '—');
    stage.level(`LVL ${level} • BREAK ${target}`);
    stage.pips(balls, `BALLS (${balls})`);
    const on = [wideFor > 0 ? `WIDE ${Math.ceil(wideFor)}s` : '', slowFor > 0 ? `SLOW ${Math.ceil(slowFor)}s` : '', combo > 1 ? `×${Math.min(5, 1 + combo * 0.25).toFixed(2).replace(/\.?0+$/, '')}` : ''].filter(Boolean);
    stage.bonus(on.length > 0, on.length ? '★' : '☆', on.length ? on.join(' · ') : 'POWER');
  };

  // ---------------------------------------------------------------- drawing
  const drawBrick = (b: Brick, i: number) => {
    let [x, y, bw, bh] = brickRect(i);
    if (b.shake > 0) x += Math.sin(t * 60) * 2.5 * Math.min(1, b.shake * 4);
    const [light, dark] = BRICK_COLOR[b.kind];
    const g = ctx.createLinearGradient(0, y, 0, y + bh);
    g.addColorStop(0, light);
    g.addColorStop(1, dark);
    ctx.save();
    if (b.kind === 'gold' || b.kind === 'running') {
      ctx.shadowColor = b.kind === 'gold' ? '#fbbf24' : '#38bdf8';
      ctx.shadowBlur = b.kind === 'running' ? 8 + 6 * Math.sin(t * 5 + i) : 10;
    }
    ctx.globalAlpha = b.kind === 'waiting' ? 0.6 + 0.4 * (b.hp / b.max) : 1;
    ctx.fillStyle = g;
    rrect(ctx, x, y, bw, bh, 6);
    ctx.fill();
    ctx.restore();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#09090b';
    rrect(ctx, x, y, bw, bh, 6);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
    rrect(ctx, x + 3, y + 2, bw - 6, Math.max(3, bh * 0.28), 3);
    ctx.fill();
    if (b.kind === 'armour') {
      ctx.fillStyle = '#fee2e2';
      for (const fx2 of [0.12, 0.88]) {
        ellipse(ctx, x + bw * fx2, y + bh / 2, 2.2, 2.2);
        ctx.fill();
      }
      ctx.strokeStyle = '#fff1f2';
      ctx.lineWidth = 1.5;
      for (let k = 0; k < b.max - b.hp; k++) {
        ctx.beginPath();
        ctx.moveTo(x + bw * (0.35 + k * 0.15), y + 2);
        ctx.lineTo(x + bw * (0.42 + k * 0.15), y + bh / 2);
        ctx.lineTo(x + bw * (0.36 + k * 0.15), y + bh - 2);
        ctx.stroke();
      }
    }
    if (b.flash > 0) {
      ctx.globalAlpha = b.flash * 0.75;
      ctx.fillStyle = '#ffffff';
      rrect(ctx, x, y, bw, bh, 6);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    if (bw > 44) {
      const text = b.kind === 'gold' && b.events ? (b.events >= 1000 ? `${Math.round(b.events / 1000)}k` : String(b.events)) : b.ids[0]!.toUpperCase();
      ctx.font = '800 10px "Courier New", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = b.kind === 'gold' ? '#78350f' : '#ffffff';
      ctx.fillText(text, x + bw / 2, y + bh / 2 + 1);
    }
  };

  const drawPaddle = () => {
    const px = paddle * W(), pw = padW(), py = padY();
    const bump = bumpFor > 0 ? Math.sin((bumpFor / 0.18) * Math.PI) * 4 : 0;
    // Chunk under his pipe: the mouth opens as the nearest ball comes down at him.
    const near = inPlay.filter((b) => !b.held && b.vy > 0).reduce((m, b) => Math.min(m, Math.abs(py - b.y)), Infinity);
    const mouth = phase === 'playing' && near < 220 ? Math.min(1, (220 - near) / 160) : 0.1;
    const mood: ChunkMood = oopsFor > 0 ? 'oops' : happyFor > 0 ? 'cheer' : 'idle';
    const k = chunkK();
    drawChunk(ctx, px, py + 10 + 86 * k + bump, k, mouth, mood, t);
    // The pipe he carries
    const g = ctx.createLinearGradient(0, py - 7, 0, py + 9);
    g.addColorStop(0, '#64748b');
    g.addColorStop(0.45, '#334155');
    g.addColorStop(1, '#1e293b');
    ctx.save();
    ctx.shadowColor = wideFor > 0 ? '#5eead4' : '#38bdf8';
    ctx.shadowBlur = 12;
    ctx.fillStyle = g;
    rrect(ctx, px - pw / 2, py - 7 + bump, pw, 16, 8);
    ctx.fill();
    ctx.restore();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#09090b';
    rrect(ctx, px - pw / 2, py - 7 + bump, pw, 16, 8);
    ctx.stroke();
    ctx.fillStyle = 'rgba(56, 189, 248, 0.85)';
    const n = Math.max(3, Math.floor(pw / 22));
    for (let i = 0; i < n; i++) ctx.fillRect(px - pw / 2 + 8 + ((t * 70 + i * ((pw - 22) / n)) % (pw - 22)), py - 2 + bump, 6, 5);
  };

  const drawBall = (b: Ball) => {
    const hot = combo >= 5;
    ctx.save();
    ctx.shadowColor = hot ? '#fbbf24' : '#38bdf8';
    ctx.shadowBlur = 16;
    const g = ctx.createRadialGradient(b.x - 2, b.y - 2, 1, b.x, b.y, R);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(1, hot ? '#f59e0b' : '#38bdf8');
    ctx.fillStyle = g;
    ellipse(ctx, b.x, b.y, R, R);
    ctx.fill();
    ctx.restore();
    if (!hot && !b.held) fx.spark(b.x, b.y, ['rgba(125, 211, 252, 0.7)']);
  };

  const drawPower = (p: Power) => {
    const [light, dark] = POWER_COLOR[p.kind];
    const w = 34 * Math.abs(Math.cos(p.spin)) + 6;
    ctx.save();
    ctx.shadowColor = light;
    ctx.shadowBlur = 14;
    const g = ctx.createLinearGradient(0, p.y - 10, 0, p.y + 10);
    g.addColorStop(0, light);
    g.addColorStop(1, dark);
    ctx.fillStyle = g;
    rrect(ctx, p.x - w / 2, p.y - 10, w, 20, 10);
    ctx.fill();
    ctx.restore();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#09090b';
    rrect(ctx, p.x - w / 2, p.y - 10, w, 20, 10);
    ctx.stroke();
    if (w > 18) {
      ctx.font = '900 13px Impact, "Arial Black", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#09090b';
      ctx.fillText(POWER_TEXT[p.kind], p.x, p.y + 1);
    }
  };

  const label = (text: string, x: number, y: number, color: string, align: CanvasTextAlign = 'left') => {
    ctx.font = '700 10px "Courier New", monospace';
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  };

  const draw = () => {
    if (phase === 'dance') {
      drawIntermission(ctx, W(), H(), icons, danceT, INTERMISSION_SECONDS, {
        kicker: `★ LEVEL ${level} CLEAR! ★`, title: "WALL DOWN! CHUNK'S HAPPY DANCE", dance: `+${levelBonus.toLocaleString('en-US')} LEVEL BONUS & AN EXTRA BALL!`, next: `GET READY FOR LEVEL ${level + 1}!`,
      });
      return;
    }
    const [ox, oy] = fx.offset();
    ctx.save();
    ctx.translate(ox, oy);
    scenery.draw(ctx, W(), H(), t, icons, { pipes: false });
    ctx.fillStyle = 'rgba(6, 9, 18, 0.45)';
    ctx.fillRect(0, 0, W(), H());
    if (wall.length) {
      label('EARLIEST', 14, top() - 10, '#7dd3fc');
      const rows = Math.ceil(wall.length / cols);
      label('LATEST →', W() - 14, top() + rows * (brickH() + gap) + 6, '#7dd3fc', 'right');
    }
    wall.forEach((b, i) => !b.broken && drawBrick(b, i));
    powers.forEach(drawPower);
    // The Goat watches from the corner and cheers a run of hits.
    drawGoat(ctx, icons, W() - 46, H() - 2, 2.6, 0, goatCheer > 0 ? Math.abs(Math.sin(t * 16)) * 8 : Math.abs(Math.sin(t * 3)) * 1.5);
    drawPaddle();
    inPlay.forEach(drawBall);
    fx.draw(ctx);
    if (phase === 'playing' && inPlay.some((b) => b.held)) label('SPACE OR CLICK TO LAUNCH', paddle * W(), padY() - 26, '#fcd34d', 'center');
    if (storm && phase === 'playing') label('STORM: THE RUN IS SLOWING ITSELF DOWN', W() - 14, top() - 10, '#fbbf24', 'right');
    if (!list.length) {
      ctx.font = '800 14px "Courier New", monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#7dd3fc';
      ctx.fillText('READING THE RUN…', W() / 2, H() * 0.3);
    }
    drawLevelBanner(ctx, W(), H(), levelBannerFor, `LEVEL ${level}: BREAK ${target}!`, level === 1 ? 'GOLD BRICKS ARE FINISHED CHUNKS' : 'FASTER BALL, TOUGHER BRICKS');
    ctx.restore();
  };

  // ---------------------------------------------------------------- input
  const keyDown = (e: KeyboardEvent) => {
    const tg = e.target as HTMLElement;
    if (tg !== root && tg.closest?.('button,input,textarea')) return;
    if (['ArrowLeft', 'ArrowRight', 'Space', 'Enter', 'ArrowUp'].includes(e.code)) e.preventDefault();
    audio.wake();
    const go = (e.code === 'Space' || e.code === 'Enter' || e.code === 'ArrowUp' || e.code === 'KeyW') && !e.repeat;
    if (phase === 'ready' || phase === 'over') { if (go && e.code !== 'ArrowUp' && e.code !== 'KeyW') start(); return; }
    if (phase === 'dance') { if (go && danceT >= SKIP_AFTER) { level++; startLevel(); } return; }
    if (e.code === 'ArrowLeft' || e.code === 'KeyA') dir = -1;
    if (e.code === 'ArrowRight' || e.code === 'KeyD') dir = 1;
    if (go) inPlay.forEach(launch);
    aim = undefined;
  };
  const keyUp = (e: KeyboardEvent) => {
    if ((e.code === 'ArrowLeft' || e.code === 'KeyA') && dir === -1) dir = 0;
    if ((e.code === 'ArrowRight' || e.code === 'KeyD') && dir === 1) dir = 0;
  };
  stage.listen(root, 'keydown', keyDown);
  stage.listen(root, 'keyup', keyUp);
  stage.listen(root, 'blur', () => { dir = 0; });
  stage.listen(canvas, 'mousemove', (e: MouseEvent) => {
    const r = canvas.getBoundingClientRect();
    aim = ((e.clientX - r.left) / Math.max(1, r.width)) * W();
  });
  stage.listen(canvas, 'mousedown', (e: MouseEvent) => {
    if (e.button !== 0) return;
    audio.wake();
    root.focus({ preventScroll: true });
    if (phase === 'dance') { if (danceT >= SKIP_AFTER) { level++; startLevel(); } return; }
    if (phase === 'playing') inPlay.forEach(launch);
  });
  stage.onStart(start);
  stage.onNewGame(() => { phase = 'ready'; newGame(); });

  sync_hud();
  stage.loop(update, draw, paused);

  return {
    chunks(next) {
      list = next;
      if (!wall.length && phase === 'playing') build();
      sync();
    },
    feed(changes) {
      if (phase !== 'playing') return;
      for (const ch of changes) {
        const i = wall.findIndex((b) => !b.broken && b.ids.includes(ch.id));
        if (i < 0) continue;
        const [x, y, w, h] = brickRect(i);
        if (ch.kind === 'done') {
          // The run hands you a power-up when one of its chunks really finishes.
          dropPower(x + w / 2, y + h / 2);
          fx.popup(`${ch.id.toUpperCase()} DONE!`, x + w / 2, y + h + 16, '#fde047', 18);
          stage.ticker(`${ch.id} finished in the run: its brick turns gold and drops a power-up!`);
        } else if (ch.kind === 'fail') {
          fx.popup(`${ch.id.toUpperCase()} FAILED: ARMOUR`, x + w / 2, y + h + 16, '#fca5a5', 18);
          stage.ticker(`${ch.id} failed in the run: its brick is armoured (3 hits).`);
        } else if (ch.kind === 'retry') wall[i]!.shake = 0.6;
        else if (ch.kind === 'split') {
          // A halved chunk: rebuild the wall's layout from the new chunk list, keeping what's broken.
          const broken = new Set(wall.filter((b) => b.broken).map((b) => b.key));
          const plan = brickPlan(list, level);
          cols = plan.cols;
          wall = plan.bricks.map((b) => ({ ...b, broken: broken.has(b.key), flash: b.ids.includes(ch.id) ? 1 : 0, shake: 0 }));
          target = Math.min(levelTarget(wall.length, level), wall.length);
          stage.ticker(`${ch.id} was halved in the run: its brick splits in two.`);
        }
      }
    },
    status(s) {
      const was = storm;
      storm = !!s.storm;
      if (storm && !was && phase === 'playing') stage.ticker('STORM in the run: Stream is backing up and the run slows itself down.');
    },
    setBest(n) { if (n > best) best = n; },
    stop: () => stage.destroy(),
  };
}
