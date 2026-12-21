// 1.3.125: the Run Arcade's canvas loop. A game is plain state plus draw(); the page feeds it what the
// run did (shared/arcade.ts chunkChanges) and the status. The loop takes requestAnimationFrame and
// ResizeObserver from the canvas's own window, so a game keeps running in a pop-out (as 1.3.124 does
// for RiverOfTime), and stops drawing while off screen or with reduced motion paused.
import type { ArcadeChange, ArcadeStatus } from '../../../shared/arcade';
import type { VizColors } from '../viz/vizTheme';

export interface Game {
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
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space', 'KeyA', 'KeyD'].includes(e.code)) return;
    e.preventDefault();
    game.key?.(e.code, down);
  };
  const kd = keyHandler(true), ku = keyHandler(false);
  const at = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };
  const pd = (e: PointerEvent) => game.pointer?.(...at(e), 'down');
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
