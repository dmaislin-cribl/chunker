// 1.3.125 Pipeline Tycoon. The run as a factory: the source on the left, its destinations on the right,
// belts between. Little dots run at the run's real events a minute; each chunk that really finishes rolls
// a crate along and pays coins for its events (shared/arcade.ts tycoonCoins). Click a crate on the belt
// for a bonus. Coins buy looks, never speed: the run is as fast as it is. A storm comes while something
// slows the run down by itself (Stream backing up, throttling, sharing).
import { TYCOON_UPGRADES, tycoonCoins, type ArcadeChange, type ArcadeStatus } from '../../../shared/arcade';
import type { VizColors } from '../viz/vizTheme';
import { ageFloaters, drawFloaters, drawOverlay, label, rr, type Floater, type Game, type GamePhase } from './canvasGame';

interface Crate { lane: number; x: number; events?: number; fail?: boolean; clicked?: boolean }

/** 1.3.130: crates to grab off the belt to finish level k: 3, 4, 5… (skill, not the run's size). */
export const tycoonTarget = (k: number) => k + 2;

export interface Tycoon extends Game {
  /** Cash out: the game ends and its score may go on the table. */
  end(): void;
  coins(): number;
  owned(): Set<string>;
  buy(id: string): boolean;
}

export function createTycoon(source: string, dests: string[]): Tycoon {
  const lanes = Math.max(1, Math.min(4, dests.length || 1));
  let crates: Crate[] = [];
  let dots: Array<{ lane: number; x: number }> = [];
  let fl: Floater[] = [];
  let coins = 0, delivered = 0, events = 0, read = 0, t = 0, dotDebt = 0;
  // 1.3.130: levels. The factory plays from the start (it follows the run); Cash out ends the game.
  let phase: GamePhase = 'playing', level = 1, earned = 0, grabbed = 0;
  const earn = (k: number) => {
    coins += k;
    earned += k;
  };
  const grab = () => {
    grabbed++;
    if (grabbed >= tycoonTarget(level)) {
      grabbed = 0;
      level++;
      fl.push({ x: geo.w / 2, y: geo.h * 0.24, text: `Level ${level}!`, color: 'done', age: 0 });
    }
  };
  const owned = new Set<string>();
  let st: ArcadeStatus | undefined;
  let rain: Array<{ x: number; y: number }> = [];
  let fireworks: Array<{ x: number; y: number; age: number; hue: number }> = [];
  const geo = { w: 1, h: 1 };
  const laneY = (i: number) => geo.h * (0.3 + (0.55 * (i + 0.5)) / lanes);
  const belt0 = () => geo.w * 0.2, belt1 = () => geo.w * 0.8;

  return {
    phase: () => phase,
    round: () => ({ level, goal: `Grab ${tycoonTarget(level)} crates off the belt`, progress: `${grabbed} of ${tycoonTarget(level)} grabbed · ${earned.toLocaleString('en-US')} coins earned · ${coins.toLocaleString('en-US')} to spend` }),
    points: () => (earned > 0 ? earned + 100 * level : 0),
    end() { if (phase === 'playing') phase = 'over'; },
    start() {
      if (phase !== 'over') return;
      coins = 0; earned = 0; level = 1; grabbed = 0; delivered = 0; events = 0; read = 0;
      owned.clear();
      phase = 'playing';
    },
    coins: () => coins,
    owned: () => owned,
    buy(id) {
      const u = TYCOON_UPGRADES.find((x) => x.id === id);
      if (!u || owned.has(id) || coins < u.cost) return false;
      coins -= u.cost;
      owned.add(id);
      return true;
    },
    feed(changes: ArcadeChange[]) {
      for (const ch of changes) {
        if (ch.kind === 'done' || ch.kind === 'fail') {
          for (let i = 0; i < lanes; i++) crates.push({ lane: i, x: 0, events: ch.events, fail: ch.kind === 'fail' });
        }
      }
    },
    status(s) { st = s; },
    flow(n) {
      const k = Math.min(15, Math.max(1, Math.round(Math.log10(n + 1) * 4)));
      for (let i = 0; i < k; i++) dots.push({ lane: Math.floor(Math.random() * lanes), x: -i * 0.03 });
      read += n;
    },
    pointer(x, y, kind) {
      if (kind !== 'down') return;
      for (const c of crates) {
        const cx = belt0() + (belt1() - belt0()) * c.x;
        if (!c.clicked && !c.fail && Math.abs(cx - x) < 18 && Math.abs(laneY(c.lane) - y) < 18) {
          c.clicked = true;
          const k = st?.storm ? 10 : 5;
          earn(k);
          if (phase === 'playing') grab();
          fl.push({ x: cx, y: laneY(c.lane) - 10, text: `+${k} bonus`, color: 'warning', age: 0 });
        }
      }
    },
    step(dt) {
      t += dt;
      const storm = !!st?.storm;
      const speed = storm ? 0.06 : 0.14;
      if (st?.live && st.perMinute) {
        dotDebt += dt * Math.min(6, Math.max(0.5, Math.log10(st.perMinute + 1)));
        while (dotDebt >= 1) {
          dotDebt -= 1;
          dots.push({ lane: Math.floor(Math.random() * lanes), x: 0 });
        }
      }
      dots = dots.filter((d) => (d.x += dt * speed * 2.2) < 1);
      const keep: Crate[] = [];
      for (const c of crates) {
        c.x += dt * speed;
        if (c.x >= 1) {
          if (!c.fail && c.lane === 0) {
            const k = tycoonCoins(c.events);
            earn(k);
            delivered++;
            events += c.events ?? 0;
            fl.push({ x: belt1() + 30, y: laneY(0) - 14, text: `+${k}`, color: 'done', age: 0 });
            if (owned.has('fireworks')) fireworks.push({ x: belt1(), y: laneY(0) - 40, age: 0, hue: delivered });
          }
          continue;
        }
        keep.push(c);
      }
      crates = keep;
      fl = ageFloaters(fl, dt);
      fireworks = fireworks.filter((f) => (f.age += dt) < 1.2);
      if (storm) {
        while (rain.length < 80) rain.push({ x: Math.random(), y: Math.random() });
        for (const r of rain) { r.y += dt * 0.9; if (r.y > 1) { r.y = 0; r.x = Math.random(); } }
      } else rain = [];
    },
    draw(ctx, w, h, c: VizColors) {
      geo.w = w; geo.h = h;
      ctx.clearRect(0, 0, w, h);
      const b0 = belt0(), b1 = belt1();
      // Source and destinations.
      ctx.fillStyle = c.info;
      rr(ctx, 12, h * 0.3, b0 - 30, h * 0.55, 10);
      ctx.fill();
      label(ctx, 'Source', (12 + b0 - 18) / 2, h * 0.3 + 16, c.surface, 12, 'center', 700);
      label(ctx, source.slice(0, 18), (12 + b0 - 18) / 2, h * 0.3 + 34, c.surface, 11, 'center');
      for (let i = 0; i < lanes; i++) {
        const y = laneY(i);
        // Belt.
        ctx.fillStyle = c.line;
        rr(ctx, b0, y - 7, b1 - b0, 14, 7);
        ctx.fill();
        if (owned.has('belt')) {
          ctx.strokeStyle = c.subtle;
          ctx.lineWidth = 2;
          for (let k = 0; k < 20; k++) {
            const x = b0 + (((k / 20) + t * 0.1) % 1) * (b1 - b0);
            ctx.beginPath();
            ctx.moveTo(x, y - 6);
            ctx.lineTo(x + 6, y + 6);
            ctx.stroke();
          }
        }
        if (owned.has('lamps')) {
          for (let k = 0; k < 6; k++) {
            ctx.fillStyle = c.warning;
            ctx.globalAlpha = 0.6 + 0.4 * Math.sin(t * 3 + k);
            ctx.beginPath();
            ctx.arc(b0 + ((k + 0.5) / 6) * (b1 - b0), y - 16, 3, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.globalAlpha = 1;
        }
        ctx.fillStyle = c.done;
        rr(ctx, b1 + 10, y - 18, w - b1 - 22, 36, 8);
        ctx.fill();
        label(ctx, (dests[i] ?? 'Destination').slice(0, 20), (b1 + w - 12) / 2, y, c.surface, 11, 'center', 600);
      }
      for (const d of dots) {
        ctx.fillStyle = c.info;
        ctx.beginPath();
        ctx.arc(b0 + d.x * (b1 - b0), laneY(d.lane), 3, 0, Math.PI * 2);
        ctx.fill();
      }
      for (const cr of crates) {
        const x = b0 + cr.x * (b1 - b0), y = laneY(cr.lane);
        ctx.fillStyle = cr.fail ? c.failed : cr.clicked ? c.warning : c.series[1] ?? c.running;
        rr(ctx, x - 13, y - 13, 26, 26, 4);
        ctx.fill();
        ctx.strokeStyle = c.surface;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      if (owned.has('crane')) {
        const stack = Math.min(12, delivered);
        for (let k = 0; k < stack; k++) {
          ctx.fillStyle = c.series[k % c.series.length] ?? c.done;
          rr(ctx, w - 30, h - 16 - k * 9, 18, 8, 2);
          ctx.fill();
        }
      }
      if (owned.has('goat')) {
        const gx = b0 + ((Math.sin(t * 0.4) + 1) / 2) * (b1 - b0);
        label(ctx, '🐐', gx, h * 0.24, c.text, 22, 'center');
      }
      for (const f of fireworks) {
        for (let k = 0; k < 10; k++) {
          const a = (k / 10) * Math.PI * 2;
          ctx.fillStyle = c.series[(f.hue + k) % c.series.length] ?? c.done;
          ctx.globalAlpha = 1 - f.age / 1.2;
          ctx.beginPath();
          ctx.arc(f.x + Math.cos(a) * f.age * 60, f.y + Math.sin(a) * f.age * 60, 3, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }
      if (rain.length) {
        ctx.strokeStyle = c.subtle;
        ctx.lineWidth = 1;
        for (const r of rain) {
          ctx.beginPath();
          ctx.moveTo(r.x * w, r.y * h);
          ctx.lineTo(r.x * w - 3, r.y * h + 9);
          ctx.stroke();
        }
        label(ctx, `Storm: ${st?.storm ?? ''}`.slice(0, 110), w / 2, h * 0.12, c.warning, 13, 'center', 600);
      } else {
        label(ctx, `${coins} coins · ${delivered} crates · ${events.toLocaleString('en-US')} events delivered${read ? ` · ${read.toLocaleString('en-US')} read by running chunks` : ''}`, w / 2, h * 0.12, c.text, 13, 'center', 600);
      }
      drawFloaters(ctx, fl, c);
      if (!st?.live) label(ctx, st ? 'The run has ended: the factory is closed for the day. Cash out to save your score.' : 'Reading the run…', w / 2, h * 0.2, c.subtle, 13, 'center');
      if (phase === 'over') {
        drawOverlay(ctx, w, h, c, {
          title: 'Cashed out',
          lines: [`${(earned > 0 ? earned + 100 * level : 0).toLocaleString('en-US')} points: ${earned.toLocaleString('en-US')} coins earned, level ${level}.`, `${delivered} crates delivered · ${owned.size} of ${TYCOON_UPGRADES.length} upgrades bought.`],
          cta: 'Press Space or click to open a new factory',
          accent: 'done',
        });
      }
    },
    score: () => `${coins} coins · ${delivered} crates delivered · ${owned.size} of ${TYCOON_UPGRADES.length} upgrades`,
  };
}
