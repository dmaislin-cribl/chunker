// 1.3.125: the Run Arcade's canvas loop. A game is plain state plus draw(); the page feeds it what the
// run did (shared/arcade.ts chunkChanges) and the status. The loop takes requestAnimationFrame and
// ResizeObserver from the canvas's own window, so a game keeps running in a pop-out (as 1.3.124 does
// for RiverOfTime), and stops drawing while off screen or with reduced motion paused.
import type { ArcadeChange, ArcadeStatus } from '../../../shared/arcade';
import type { VizColors } from '../viz/vizTheme';

/**
 * 1.3.130: every canvas game has a start screen, levels with a goal each, and a game over (its score
 * may go on the high-score table). The loop starts the game on Space, Enter or a click while it isn't
 * playing, so a game never needs its own start handling.
 */
export type GamePhase = 'ready' | 'playing' | 'between' | 'over';
export interface GameRound {
  level: number;
  /** What this level asks for, in a few words. */
  goal: string;
  /** How far along the goal is ("12 of 30 bricks"). */
  progress?: string;
}

export interface Game {
  phase?(): GamePhase;
  round?(): GameRound;
  /** ready → level 1; between → next level; over → a new game. */
  start?(): void;
  /** The score for the high-score table. */
  points?(): number;
  /** Something happened in the run. */
  feed(changes: ArcadeChange[]): void;
  status(s: ArcadeStatus): void;
  /** Events a running chunk read since the last look (live numbers), at its place in the range (0-1). */
  flow?(events: number, pos: number): void;
  step(dt: number): void;
  draw(ctx: CanvasRenderingContext2D, w: number, h: number, c: VizColors): void;
  key?(code: string, down: boolean): void;
  pointer?(x: number, y: number, kind: 'down' | 'move' | 'up'): void;
  /** The score line read out to screen readers and shown under the canvas. */
  score(): string;
}

export function mountGame(canvas: HTMLCanvasElement, game: Game, colors: () => VizColors, paused: () => boolean): () => void {
  const view = (canvas.ownerDocument.defaultView ?? window) as Window & typeof globalThis;
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => undefined;
  let w = 0, h = 0, raf = 0, last = 0, visible = true;
  const size = () => {
    const r = canvas.getBoundingClientRect();
    const dpr = view.devicePixelRatio || 1;
    w = Math.max(1, r.width);
    h = Math.max(1, r.height);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  size();
  const ro = new view.ResizeObserver(size);
  ro.observe(canvas);
  const io = new view.IntersectionObserver(([en]) => (visible = !!en?.isIntersecting));
  io.observe(canvas);
  const tick = (t: number) => {
    const dt = last ? Math.min(0.05, (t - last) / 1000) : 0;
    last = t;
    if (visible) {
      if (!paused()) game.step(dt);
      game.draw(ctx, w, h, colors());
    }
    raf = view.requestAnimationFrame(tick);
  };
  raf = view.requestAnimationFrame(tick);
  const keyHandler = (down: boolean) => (e: KeyboardEvent) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space', 'Enter', 'KeyA', 'KeyD', 'KeyW', 'KeyS', 'KeyU', 'KeyX', 'KeyN', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5'].includes(e.code)) return;
    e.preventDefault();
    if (down && (e.code === 'Space' || e.code === 'Enter') && game.phase && game.phase() !== 'playing' && !paused()) {
      game.start?.();
      return;
    }
    game.key?.(e.code, down);
  };
  const kd = keyHandler(true), ku = keyHandler(false);
  const at = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };
  const pd = (e: PointerEvent) => {
    canvas.focus();
    if (game.phase && game.phase() !== 'playing') {
      if (!paused()) game.start?.();
      return;
    }
    game.pointer?.(...at(e), 'down');
  };
  const pm = (e: PointerEvent) => game.pointer?.(...at(e), 'move');
  const pu = (e: PointerEvent) => game.pointer?.(...at(e), 'up');
  canvas.addEventListener('keydown', kd);
  canvas.addEventListener('keyup', ku);
  canvas.addEventListener('pointerdown', pd);
  canvas.addEventListener('pointermove', pm);
  canvas.addEventListener('pointerup', pu);
  return () => {
    view.cancelAnimationFrame(raf);
    ro.disconnect();
    io.disconnect();
    canvas.removeEventListener('keydown', kd);
    canvas.removeEventListener('keyup', ku);
    canvas.removeEventListener('pointerdown', pd);
    canvas.removeEventListener('pointermove', pm);
    canvas.removeEventListener('pointerup', pu);
  };
}

/** Rounded rectangle path. */
export function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const k = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + k, y);
  ctx.arcTo(x + w, y, x + w, y + h, k);
  ctx.arcTo(x + w, y + h, x, y + h, k);
  ctx.arcTo(x, y + h, x, y, k);
  ctx.arcTo(x, y, x + w, y, k);
  ctx.closePath();
}

export function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, size = 12, align: CanvasTextAlign = 'left', weight = 400) {
  ctx.fillStyle = color;
  ctx.font = `${weight} ${size}px system-ui, sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y);
}

/** A short-lived text that floats up (+points, "retried"). */
export interface Floater { x: number; y: number; text: string; color: keyof VizColors; age: number }
export function drawFloaters(ctx: CanvasRenderingContext2D, fl: Floater[], c: VizColors) {
  for (const f of fl) {
    ctx.globalAlpha = Math.max(0, 1 - f.age / 1.4);
    label(ctx, f.text, f.x, f.y - f.age * 30, c[f.color] as string, 13, 'center', 600);
  }
  ctx.globalAlpha = 1;
}
export function ageFloaters(fl: Floater[], dt: number): Floater[] {
  for (const f of fl) f.age += dt;
  return fl.filter((f) => f.age < 1.4);
}

/**
 * A screen over the game: the start, between levels and game over. Dims the game behind it and centres
 * a panel with a title, a few lines and what to press.
 */
export function drawOverlay(ctx: CanvasRenderingContext2D, w: number, h: number, c: VizColors, o: { title: string; lines: string[]; cta: string; accent?: keyof VizColors }) {
  ctx.globalAlpha = 0.82;
  ctx.fillStyle = c.surface;
  ctx.fillRect(0, 0, w, h);
  ctx.globalAlpha = 1;
  const pw = Math.min(w - 32, 560);
  const ph = 92 + o.lines.length * 22;
  const px = (w - pw) / 2, py = Math.max(8, (h - ph) / 2);
  ctx.fillStyle = c.surface;
  rr(ctx, px, py, pw, ph, 12);
  ctx.fill();
  ctx.strokeStyle = c[o.accent ?? 'info'] as string;
  ctx.lineWidth = 2;
  ctx.stroke();
  label(ctx, o.title, w / 2, py + 28, c.text, 20, 'center', 700);
  o.lines.forEach((l, i) => label(ctx, l, w / 2, py + 58 + i * 22, c.subtle, 13, 'center'));
  const bw = Math.min(pw - 40, ctx.measureText(o.cta).width + 120);
  ctx.fillStyle = c[o.accent ?? 'info'] as string;
  rr(ctx, w / 2 - bw / 2, py + ph - 36, bw, 26, 13);
  ctx.fill();
  label(ctx, o.cta, w / 2, py + ph - 23, c.surface, 13, 'center', 700);
}

/** A little heart for lives, a coin, a star: drawn, not emoji, so they take the theme's colours. */
export function heart(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y + r * 0.9);
  ctx.bezierCurveTo(x - r * 1.4, y - r * 0.1, x - r * 0.6, y - r * 1.2, x, y - r * 0.35);
  ctx.bezierCurveTo(x + r * 0.6, y - r * 1.2, x + r * 1.4, y - r * 0.1, x, y + r * 0.9);
  ctx.fill();
}
