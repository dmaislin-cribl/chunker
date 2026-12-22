// 1.3.133 arcade kit: one game's session, shared by every kit game. The phase (title card, playing,
// Chunk's happy dance between levels, game over), the score and the best, lives, the level, the
// intermission and its tune, the game-over card and the keys that start, skip or restart. Each game
// keeps only what is its own: its level, its sprites, its rules. Chunk Breaker, Chunkman, Chunkeroids and
// Chunkaga share this one; Chunkalicious keeps its own (it also runs endless, as Welcome's Easter egg).
import type { ArcadeChange, ArcadeChunk, ArcadeStatus } from '../../../../shared/arcade/arcade';
import type { Icons } from './icons';
import { drawIntermission, INTERMISSION_SECONDS, SKIP_AFTER, type IntermissionText } from './intermission';
import { pad4, type Stage } from './stage';
import { fmtNum } from '../../../lib/format';

export type Phase = 'ready' | 'playing' | 'dance' | 'over';

/** What every kit game hands the Arcade page. */
export interface ArcadeHandle {
  chunks(list: ArcadeChunk[]): void;
  feed(changes: ArcadeChange[]): void;
  status(s: ArcadeStatus): void;
  setBest(n: number): void;
  stop(): void;
}

/** What the page tells a kit game. */
export interface ArcadeOpts {
  best?: number;
  onOver?: (score: number, level: number) => void;
}

export interface SessionSpec {
  title: string;
  lives: number;
  maxLives: number;
  /** The HUD's lives label ("SHIPS", "LIVES"). */
  livesLabel: string;
  /** Points for an extra life (0 = none). */
  extraLifeEvery?: number;
  /** Build level `level` (the game's own state). */
  startLevel: (level: number) => void;
  /** Reset the game's own state for a new game, before level 1. */
  newGame?: () => void;
  /** The intermission's text after clearing `level` with `bonus` points. */
  intermission: (level: number, bonus: number) => IntermissionText;
  /** Extra lines on the game-over card. */
  overLines?: () => string[];
}

export class Session {
  phase: Phase = 'ready';
  level = 1;
  score = 0;
  best: number;
  lives: number;
  danceT = 0;
  bonus = 0;
  private music = 0;
  private note = 0;
  private nextLife: number;
  private readonly stage: Stage;
  private readonly spec: SessionSpec;
  private readonly opts: ArcadeOpts;

  constructor(stage: Stage, spec: SessionSpec, opts: ArcadeOpts) {
    this.stage = stage;
    this.spec = spec;
    this.opts = opts;
    this.best = opts.best ?? 0;
    this.lives = spec.lives;
    this.nextLife = spec.extraLifeEvery ?? 0;
    stage.onStart(() => this.start());
    stage.onNewGame(() => this.newGame());
  }

  get playing() { return this.phase === 'playing'; }

  add(n: number) {
    this.score += Math.round(n);
    if (this.score > this.best) this.best = this.score;
    const every = this.spec.extraLifeEvery ?? 0;
    if (every && this.score >= this.nextLife) {
      this.nextLife += every;
      if (this.lives < this.spec.maxLives) {
        this.lives++;
        this.stage.audio.power();
        this.stage.ticker(`${fmtNum(every)} points: an extra life!`);
      }
    }
  }

  setBest(n: number) { if (n > this.best) this.best = n; }

  /** The start button, Enter or Space on the title or game-over card. */
  start() {
    this.stage.audio.wake();
    if (this.phase === 'ready' || this.phase === 'over') this.newGame();
    this.stage.root.focus({ preventScroll: true });
  }

  newGame() {
    this.level = 1;
    this.score = 0;
    this.lives = this.spec.lives;
    this.nextLife = this.spec.extraLifeEvery ?? 0;
    this.spec.newGame?.();
    this.begin();
  }

  private begin() {
    this.spec.startLevel(this.level);
    this.phase = 'playing';
    this.stage.hideCard();
    this.stage.banner(false);
  }

  /** The level is cleared: bonus points, maybe an extra life, then Chunk's happy dance. */
  clear(bonus: number, extraLife = true) {
    this.bonus = Math.round(bonus);
    this.add(this.bonus);
    if (extraLife) this.lives = Math.min(this.spec.maxLives, this.lives + 1);
    this.phase = 'dance';
    this.danceT = 0;
    this.music = 0;
    this.note = 0;
    this.stage.banner(false);
    this.stage.audio.note(0);
  }

  /** A life lost. True when that was the last one (the game-over card is up). */
  lose(): boolean {
    this.lives--;
    this.stage.audio.lose();
    if (this.lives > 0) return false;
    this.phase = 'over';
    this.stage.audio.gameOver();
    const best = this.score > 0 && this.score >= this.best;
    this.stage.card({
      kicker: 'GAME OVER', title: this.spec.title, subtitle: `${fmtNum(this.score)} POINTS · LEVEL ${this.level}`,
      lines: [...(this.spec.overLines?.() ?? []), best ? 'A new best! Put your initials on the table below.' : 'A high score goes on the table below.'],
      button: 'PLAY AGAIN',
    });
    this.opts.onOver?.(this.score, this.level);
    return true;
  }

  /** Runs the dance and its tune; at its end the next level starts. Call every frame. */
  step(dt: number) {
    if (this.phase !== 'dance') return;
    this.danceT += dt;
    this.music += dt;
    if (this.music >= 0.22) { this.music -= 0.22; this.stage.audio.note(++this.note); }
    if (this.danceT >= INTERMISSION_SECONDS) this.next();
  }

  private next() {
    this.level++;
    this.begin();
  }

  /** Space, Enter or a click during the dance skips it (after a moment). */
  skip() { if (this.phase === 'dance' && this.danceT >= SKIP_AFTER) this.next(); }

  /** Draws the dance when it's on; true if it drew. */
  drawDance(ctx: CanvasRenderingContext2D, icons: Icons) {
    if (this.phase !== 'dance') return false;
    drawIntermission(ctx, this.stage.W, this.stage.H, icons, this.danceT, INTERMISSION_SECONDS, this.spec.intermission(this.level, this.bonus));
    return true;
  }

  /** The keys every game shares. True when the key was the session's (the game ignores it). */
  key(e: KeyboardEvent): boolean {
    const go = (e.code === 'Space' || e.code === 'Enter') && !e.repeat;
    if (this.phase === 'ready' || this.phase === 'over') { if (go) this.start(); return true; }
    if (this.phase === 'dance') { if (go) this.skip(); return true; }
    return false;
  }

  /** Score, best and lives in the header. */
  hud() {
    this.stage.set('score', pad4(this.score));
    this.stage.set('best', pad4(this.best));
    this.stage.pips(this.lives, `${this.spec.livesLabel} (${this.lives})`);
  }
}

/** Keys held down, for steering: cleared when the game loses focus. Keys typed into a button or field are ignored. */
export function heldKeys(stage: Stage, onDown?: (e: KeyboardEvent) => void) {
  const held = new Set<string>();
  const GAME_KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space', 'Enter', 'ShiftLeft', 'ShiftRight'];
  stage.listen(stage.root, 'keydown', (e: KeyboardEvent) => {
    const tg = e.target as HTMLElement;
    if (tg !== stage.root && tg.closest?.('button,input,textarea')) return;
    if (GAME_KEYS.includes(e.code)) e.preventDefault();
    stage.audio.wake();
    held.add(e.code);
    onDown?.(e);
  });
  stage.listen(stage.root, 'keyup', (e: KeyboardEvent) => { held.delete(e.code); });
  stage.listen(stage.root, 'blur', () => held.clear());
  return {
    has: (...codes: string[]) => codes.some((c) => held.has(c)),
    clear: () => held.clear(),
  };
}

/** Small retro text on the canvas. */
export function drawLabel(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, align: CanvasTextAlign = 'left', size = 10) {
  ctx.font = `700 ${size}px "Courier New", monospace`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

/** "READING THE RUN…" while the page hasn't handed the game any chunks yet. */
export function drawWaiting(ctx: CanvasRenderingContext2D, W: number, H: number) {
  ctx.font = '800 14px "Courier New", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#7dd3fc';
  ctx.fillText('READING THE RUN…', W / 2, H * 0.3);
}

/** A run chunk's id as a game labels it (upper case, at most 6 characters). */
export const chunkTag = (id: string) => id.toUpperCase().slice(0, 6);
