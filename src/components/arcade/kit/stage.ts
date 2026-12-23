// 1.3.131 arcade kit: the arcade screen around a game (first built for Chunkalicious). A header with
// the level badge, the title, HUD boxes (score and best, a streak or lives row, extra stats, a bonus
// badge), mute and New game; the stage with the canvas, the start card (also the game-over card), the
// celebration banner and a hint; a footer with the controls and a ticker. Styles are stage.css, all
// scoped to .cg-root. mountStage takes requestAnimationFrame, ResizeObserver and AudioContext from the
// root's own window, so a game keeps playing in a pop-out. Everything it adds is removed by destroy().
import { Synth } from './synth';
import './stage.css';

export interface HudField { id: string; label: string; value: string; gold?: boolean }
export interface StageSpec {
  title: string;
  /** The start card: a small kicker, the big title, a subtitle, the instructions (may hold <kbd>/<strong>), the button. */
  kicker: string;
  subtitle: string;
  instructions: string;
  startLabel?: string;
  /** HUD boxes in the header; fields in one box get a divider between them. */
  boxes: HudField[][];
  /** A row of pips: a streak (◆) or lives (♥). */
  pips?: { id: string; label: string; count: number; glyph: string; lives?: boolean };
  bonus?: { title: string; hint: string };
  banner: { headline: string; sub: string };
  hint?: string;
  controls: string;
  ticker: string;
  ariaLabel: string;
}

export interface CardSpec { kicker: string; title: string; subtitle: string; lines: string[]; button: string }

export interface Stage {
  root: HTMLElement;
  view: Window & typeof globalThis;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  audio: Synth;
  W: number;
  H: number;
  set(id: string, text: string): void;
  level(text: string): void;
  pips(n: number, label: string): void;
  bonus(on: boolean, icon: string, text: string): void;
  ticker(text: string): void;
  banner(show: boolean, headline?: string, sub?: string): void;
  hint(show: boolean): void;
  /** The start card back on screen, with its own text (game over), or the first one. */
  card(c?: CardSpec): void;
  hideCard(): void;
  cardShown(): boolean;
  onStart(fn: () => void): void;
  onNewGame(fn: () => void): void;
  listen<K extends keyof HTMLElementEventMap>(target: EventTarget, type: K | string, fn: (e: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions): void;
  /** Runs update(dt) and draw() every frame until destroy; update is skipped while paused() says so. */
  loop(update: (dt: number) => void, draw: () => void, paused?: () => boolean): void;
  destroy(): void;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
export const pad4 = (n: number) => String(Math.max(0, Math.floor(n))).padStart(4, '0');

function markup(s: StageSpec) {
  const boxes = s.boxes.map((box) => `<div class="hud-box">${box.map((f, i) => `<div${i ? ' class="hud-divider"' : ''}><div class="hud-label font-mono-retro">${esc(f.label)}</div><div data-cg="${f.id}" class="hud-value${f.gold ? ' gold' : ''} font-mono-retro">${esc(f.value)}</div></div>`).join('')}</div>`).join('');
  const pips = s.pips ? `<div class="hud-box streak-box${s.pips.lives ? ' lives-box' : ''}"><div class="hud-label font-mono-retro"><span data-cg="pipsLabel">${esc(s.pips.label)}</span></div><div class="streak-pips">${`<span class="streak-pip">${s.pips.glyph}</span>`.repeat(s.pips.count)}</div></div>` : '';
  const bonus = s.bonus ? `<div data-cg="bonusBadge" class="bonus-badge font-mono-retro" title="${esc(s.bonus.hint)}"><span data-cg="bonusIcon" aria-hidden="true">☆</span><span data-cg="bonusTitle">${esc(s.bonus.title)}</span></div>` : '';
  return `
  <header>
    <div class="header-left">
      <span data-cg="levelBadge" class="tag-level font-mono-retro">LVL 1</span>
      <h1 class="game-title font-comic">${esc(s.title)}</h1>
    </div>
    <div class="header-center">${boxes}${pips}${bonus}</div>
    <div class="header-right">
      <button type="button" data-cg="muteBtn" class="btn-icon" title="Toggle sound (M)" aria-label="Toggle sound"><span data-cg="muteIcon">🔊</span></button>
      <button type="button" data-cg="resetBtn" class="btn-reset font-mono-retro" title="Start a new game">NEW GAME</button>
    </div>
  </header>
  <div data-cg="canvasContainer" class="cg-stage">
    <canvas data-cg="gameCanvas" aria-label="${esc(s.ariaLabel)}"></canvas>
    <div data-cg="startScreen" class="cg-start">
      <div class="start-card" data-cg="card"></div>
    </div>
    <div data-cg="celebrationBanner" class="cg-banner">
      <div class="banner-card">
        <div data-cg="bannerHeadline" class="banner-headline font-comic">${esc(s.banner.headline)}</div>
        <div data-cg="bannerSub" class="banner-sub font-mono-retro">${esc(s.banner.sub)}</div>
      </div>
    </div>
    ${s.hint ? `<div data-cg="readyBanner" class="cg-ready">${esc(s.hint)}</div>` : ''}
  </div>
  <footer>
    <div class="controls-hint">${s.controls}</div>
    <div data-cg="statusTicker" class="cg-ticker" aria-live="polite">${esc(s.ticker)}</div>
  </footer>`;
}

function cardHtml(c: { kicker: string; title: string; subtitle: string; body: string; button: string }) {
  return `<div class="start-kicker font-mono-retro">${esc(c.kicker)}</div>
    <h2 class="start-logo font-comic">${esc(c.title)}</h2>
    <div class="start-subtitle font-mono-retro">${esc(c.subtitle)}</div>
    <div class="start-instructions">${c.body}</div>
    <button type="button" data-cg="startGameBtn" class="btn-start-game font-comic">▶ ${esc(c.button)}</button>
    <div class="start-press-hint font-mono-retro">OR PRESS ENTER / SPACE</div>`;
}

export function mountStage(root: HTMLElement, spec: StageSpec): Stage {
  const view = (root.ownerDocument.defaultView ?? window) as Window & typeof globalThis;
  root.classList.add('cg-root');
  root.innerHTML = markup(spec);
  root.tabIndex = 0;
  const $ = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>(`[data-cg="${id}"]`);
  const cleanups: Array<() => void> = [];
  let stopped = false;
  let raf = 0;
  const listen: Stage['listen'] = (target, type, fn, opts) => {
    target.addEventListener(type, fn as EventListener, opts);
    cleanups.push(() => target.removeEventListener(type, fn as EventListener, opts));
  };
  const container = $('canvasContainer')!;
  const canvas = $<HTMLCanvasElement>('gameCanvas')!;
  const ctx = canvas.getContext('2d')!;
  const startScreen = $('startScreen')!;
  const cardEl = $('card')!;
  const banner = $('celebrationBanner')!;
  const ticker = $('statusTicker')!;
  const ready = $('readyBanner');
  const pipEls = root.querySelectorAll<HTMLElement>('.streak-pip');
  const audio = new Synth(view);
  let startFn: () => void = () => undefined;
  let newGameFn: () => void = () => undefined;

  const stage: Stage = {
    root, view, canvas, ctx, audio, W: 960, H: 540,
    set(id, text) { const el = $(id); if (el && el.textContent !== text) el.textContent = text; },
    level(text) { stage.set('levelBadge', text); },
    pips(n, label) {
      pipEls.forEach((p, i) => p.classList.toggle('active', i < n));
      stage.set('pipsLabel', label);
    },
    bonus(on, icon, text) {
      $('bonusBadge')?.classList.toggle('unlocked', on);
      stage.set('bonusIcon', icon);
      stage.set('bonusTitle', text);
    },
    ticker(text) { if (ticker.textContent !== text) ticker.textContent = text; },
    banner(show, headline, sub) {
      if (headline) stage.set('bannerHeadline', headline);
      if (sub) stage.set('bannerSub', sub);
      banner.classList.toggle('visible', show);
    },
    hint(show) { if (ready) ready.style.opacity = show ? '1' : '0'; },
    card(c) {
      cardEl.innerHTML = c
        ? cardHtml({ ...c, body: c.lines.map(esc).join('<br>') })
        : cardHtml({ kicker: spec.kicker, title: spec.title, subtitle: spec.subtitle, body: spec.instructions, button: spec.startLabel ?? 'START GAME' });
      const btn = $('startGameBtn');
      btn?.addEventListener('click', (e) => { e.stopPropagation(); startFn(); });
      startScreen.classList.remove('hidden');
    },
    hideCard() { startScreen.classList.add('hidden'); },
    cardShown: () => !startScreen.classList.contains('hidden'),
    onStart(fn) { startFn = fn; },
    onNewGame(fn) { newGameFn = fn; },
    listen,
    loop(update, draw, paused) {
      let last = 0;
      const tick = (ts: number) => {
        if (stopped) return;
        const dt = last ? Math.min((ts - last) / 1000, 0.05) : 0;
        last = ts;
        if (!paused?.()) update(dt);
        ctx.clearRect(0, 0, stage.W, stage.H);
        draw();
        raf = view.requestAnimationFrame(tick);
      };
      raf = view.requestAnimationFrame(tick);
    },
    destroy() {
      stopped = true;
      view.cancelAnimationFrame(raf);
      for (const off of cleanups) off();
      audio.close();
      root.innerHTML = '';
      root.classList.remove('cg-root');
    },
  };

  const resize = () => {
    const rect = container.getBoundingClientRect();
    const w = container.clientWidth || Math.floor(rect.width) || 960;
    const h = container.clientHeight || Math.floor(rect.height) || 540;
    if (w <= 0 || h <= 0) return;
    stage.W = w;
    stage.H = h;
    const dpr = Math.min(view.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  if (typeof view.ResizeObserver !== 'undefined') {
    const ro = new view.ResizeObserver(resize);
    ro.observe(container);
    cleanups.push(() => ro.disconnect());
  }
  listen(view, 'resize', resize);
  resize();

  const setMute = (muted: boolean) => stage.set('muteIcon', muted ? '🔇' : '🔊');
  listen($('muteBtn')!, 'click', () => { setMute(audio.toggleMute()); root.focus({ preventScroll: true }); });
  listen($('resetBtn')!, 'click', () => { audio.wake(); newGameFn(); root.focus({ preventScroll: true }); });
  listen(root, 'keydown', (e: KeyboardEvent) => {
    if (e.code === 'KeyM' && !e.repeat && !(e.target as HTMLElement).closest?.('input,textarea')) setMute(audio.toggleMute());
  });
  stage.card();
  return stage;
}

/**
 * 1.3.142: a button in a mounted game's header, before mute (the Arcade page's Pop out / Back). Goes with
 * the game: destroy() clears the screen.
 */
export function addHeaderButton(root: HTMLElement, o: { text: string; title: string; onClick: () => void; data?: string }): void {
  const right = root.querySelector('.header-right');
  if (!right) return;
  const b = root.ownerDocument.createElement('button');
  b.type = 'button';
  b.className = 'btn-icon btn-pop font-mono-retro';
  b.title = o.title;
  // 1.3.147: the name starts with the words shown (POP OUT, BACK), so speech input matches what is seen.
  const shown = o.text.replace(/^[^\p{L}\p{N}]+/u, '').toLowerCase();
  b.setAttribute('aria-label', shown ? `${shown.charAt(0).toUpperCase()}${shown.slice(1)}: ${o.title}` : o.title);
  if (o.data) b.setAttribute('data-cg-pop', o.data);
  b.textContent = o.text;
  b.addEventListener('click', (e) => { e.stopPropagation(); o.onClick(); });
  right.prepend(b);
}
