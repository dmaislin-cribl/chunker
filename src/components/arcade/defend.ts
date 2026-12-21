// 1.3.130 Defend the Pipe (first 1.3.125). Waves of gremlins march down the pipe from the source to the
// destination; the run's real trouble joins them (shared/arcade.ts enemyFor): a failed chunk is a boss, a
// retry and a halved chunk are smaller foes. Five kinds of towers beside the pipe stop them: Filter
// (fast, close), Throttle (slows), Aggregate (shells that hit a group), Lookup laser (far and hard) and
// Lake vault (earns coins). Each level is a wave with a goal: let no more through than it allows. A
// finished chunk of the run pays coins. The run itself is never touched.
//
// The loop (canvasGame.ts) starts a wave on Space, Enter or a click whenever the game isn't playing.
// Everything moves with step(dt); colours come only from the theme's VizColors.
import { enemyFor, type ArcadeChange, type ArcadeStatus } from '../../../shared/arcade';
import type { VizColors } from '../viz/vizTheme';
import { ageFloaters, drawFloaters, drawOverlay, heart, label, rr, type Floater, type Game, type GamePhase, type GameRound } from './canvasGame';

export type TowerId = 'filter' | 'throttle' | 'aggregate' | 'laser' | 'vault';

export interface TowerType {
  id: TowerId;
  key: '1' | '2' | '3' | '4' | '5';
  title: string;
  cost: number;
  what: string;
}

export const TOWERS: TowerType[] = [
  { id: 'filter', key: '1', title: 'Filter', cost: 15, what: 'Shoots fast at close range.' },
  { id: 'throttle', key: '2', title: 'Throttle', cost: 25, what: 'Slows every foe near it to half speed.' },
  { id: 'aggregate', key: '3', title: 'Aggregate', cost: 40, what: 'Fires slow shells that hit a whole group.' },
  { id: 'laser', key: '4', title: 'Lookup laser', cost: 50, what: 'Hits hard from far away.' },
  { id: 'vault', key: '5', title: 'Lake vault', cost: 30, what: 'No attack: earns coins while a wave runs.' },
];

export const MAX_TOWER_LEVEL = 3;
export const START_COINS = 40;
/** The most coins the run itself (finished chunks and events read) pays in one wave. */
export const RUN_PAY_PER_WAVE = 20;
/** Coins for a finished chunk: 1, 2 from 1,000 events, 3 from 1,000,000. */
export const chunkPay = (events?: number) => 1 + Math.min(2, Math.floor(Math.log10((events ?? 0) + 1) / 3));
export const START_LIVES = 20;

/** Wave k (from 1): how many gremlins, how tough and fast, a big one every third wave, how many may get through. */
export function waveFor(k: number): { count: number; hp: number; speed: number; boss: boolean; allowed: number } {
  const n = Math.max(1, Math.floor(k));
  return {
    count: 6 + 4 * (n - 1),
    hp: 1 + Math.floor(n / 2),
    speed: Math.min(0.075, 0.035 + 0.003 * (n - 1)),
    boss: n % 3 === 0,
    allowed: Math.max(1, 5 - Math.floor(n / 2)),
  };
}

/** A tower's numbers at a level (1-3). Ranges are pixels on a 1000 × 420 field; they scale with it. */
export function towerStats(id: TowerId, level: number) {
  const l = Math.min(MAX_TOWER_LEVEL, Math.max(1, level)) - 1;
  switch (id) {
    case 'filter': return { range: [95, 110, 125][l]!, dmg: [1, 1.6, 2.4][l]!, cool: [0.35, 0.3, 0.24][l]!, slow: 1, splash: 0, coins: 0 };
    case 'throttle': return { range: [100, 120, 140][l]!, dmg: [0.2, 0.35, 0.5][l]!, cool: [0.6, 0.55, 0.5][l]!, slow: [0.5, 0.42, 0.34][l]!, splash: 0, coins: 0 };
    case 'aggregate': return { range: [140, 160, 180][l]!, dmg: [2, 3, 4.5][l]!, cool: [1.6, 1.4, 1.2][l]!, slow: 1, splash: [45, 55, 65][l]!, coins: 0 };
    case 'laser': return { range: [230, 260, 300][l]!, dmg: [4, 6, 9][l]!, cool: [1.4, 1.2, 1][l]!, slow: 1, splash: 0, coins: 0 };
    case 'vault': return { range: 0, dmg: 0, cool: 3, slow: 1, splash: 0, coins: [2, 3, 5][l]! };
  }
}

type FoeKind = 'bug' | 'retry' | 'split' | 'boss';
interface Foe { id: number; d: number; hp: number; max: number; kind: FoeKind; label?: string; speed: number; strength: number; slowFor: number; slowBy: number; flash: number; wob: number }
type FoeSpec = Omit<Foe, 'id' | 'd' | 'slowFor' | 'slowBy' | 'flash' | 'wob'>;
interface Tower { x: number; y: number; type: TowerId; level: number; spent: number; cool: number; angle: number; fired: number }
interface Bolt { x: number; y: number; tx: number; ty: number; age: number; kind: 'bolt' | 'beam' }
interface Shell { x: number; y: number; tx: number; ty: number; t: number; dur: number; dmg: number; splash: number }
interface Ring { x: number; y: number; r: number; age: number; life: number; color: keyof VizColors }
interface Spark { x: number; y: number; vx: number; vy: number; age: number; color: keyof VizColors }

// The pipe, in 0-1 space: a snake from the source tank (left) to the destination (right).
const PATH: Array<[number, number]> = [[0.07, 0.24], [0.3, 0.24], [0.3, 0.62], [0.6, 0.62], [0.6, 0.3], [0.82, 0.3], [0.82, 0.78], [0.93, 0.78]];

/** Grass tufts and pebbles, fixed so the ground doesn't shimmer. */
const TUFTS = Array.from({ length: 70 }, (_, i) => {
  const a = Math.sin(i * 12.9898) * 43758.5453;
  const b = Math.sin(i * 78.233) * 12345.678;
  return { x: a - Math.floor(a), y: 0.1 + (b - Math.floor(b)) * 0.88, k: i % 3 };
});

export interface Defend extends Game {
  coins(): number;
  buildType(): TowerId;
  pick(id: TowerId): void;
  selected(): { type: TowerId; title: string; level: number; upgradeCost?: number; sellValue: number } | undefined;
  upgrade(): boolean;
  sell(): boolean;
  /** The field's size in CSS pixels (draw sets it; tests set it before playing). */
  setSize(w: number, h: number): void;
  /** What is on the pipe (for tests and the score line). */
  foes(): Array<{ kind: FoeKind; hp: number; max: number; label?: string }>;
  lives(): number;
}

export function createDefend(sourceName = 'Source', destName = 'Destination'): Defend {
  const geo = { w: 1000, h: 420 };
  const scale = () => Math.max(0.55, Math.min(geo.w / 1000, geo.h / 420));
  const pipeW = () => 26 * scale();

  let phase: GamePhase = 'ready';
  let wave = 0;
  let foes: Foe[] = [];
  let towers: Tower[] = [];
  let bolts: Bolt[] = [];
  let shells: Shell[] = [];
  let rings: Ring[] = [];
  let sparks: Spark[] = [];
  let fl: Floater[] = [];
  let packets: number[] = [0.1, 0.4, 0.7];
  let coins = START_COINS, lives = START_LIVES, points = 0;
  let build: TowerId = 'filter';
  let sel: Tower | undefined;
  let hover: { x: number; y: number } | undefined;
  let toSpawn: FoeSpec[] = [];
  let queued: FoeSpec[] = [];
  let spawnIn = 0;
  let total = 0, stopped = 0, leaked = 0;
  let last: { wave: number; met: boolean; bonus: number; leaked: number; allowed: number } | undefined;
  let nextId = 1, t = 0, vaultCool = 0, lastFlowPay = -6, runPaid = 0;
  let st: ArcadeStatus | undefined;

  // ------------------------------------------------------------ geometry
  const segs = () => PATH.slice(1).map((p, i) => {
    const a = PATH[i]!;
    return { ax: a[0] * geo.w, ay: a[1] * geo.h, bx: p[0] * geo.w, by: p[1] * geo.h, len: Math.hypot((p[0] - a[0]) * geo.w, (p[1] - a[1]) * geo.h) };
  });
  const along = (d: number): [number, number] => {
    const ss = segs();
    const L = ss.reduce((n, s) => n + s.len, 0);
    let r = Math.min(L, Math.max(0, d) * L);
    for (const s of ss) {
      if (r <= s.len) {
        const f = s.len ? r / s.len : 0;
        return [s.ax + (s.bx - s.ax) * f, s.ay + (s.by - s.ay) * f];
      }
      r -= s.len;
    }
    const e = PATH[PATH.length - 1]!;
    return [e[0] * geo.w, e[1] * geo.h];
  };
  const pipeDist = (x: number, y: number) => {
    let best = Infinity;
    for (const s of segs()) {
      const dx = s.bx - s.ax, dy = s.by - s.ay;
      const f = s.len ? Math.max(0, Math.min(1, ((x - s.ax) * dx + (y - s.ay) * dy) / (s.len * s.len))) : 0;
      best = Math.min(best, Math.hypot(x - (s.ax + dx * f), y - (s.ay + dy * f)));
    }
    return best;
  };
  const towerAt = (x: number, y: number) => towers.find((tw) => Math.hypot(tw.x * geo.w - x, tw.y * geo.h - y) < 18 * scale());
  /** Why a tower can't go here, or undefined when it can. */
  const blocked = (x: number, y: number): string | undefined => {
    const s = scale();
    if (x < 16 || x > geo.w - 16 || y < 40 || y > geo.h - 14) return 'off the field';
    if (pipeDist(x, y) < pipeW() / 2 + 16 * s) return 'too close to the pipe';
    const [sx, sy] = [PATH[0]![0] * geo.w, PATH[0]![1] * geo.h];
    const [ex, ey] = [PATH[PATH.length - 1]![0] * geo.w, PATH[PATH.length - 1]![1] * geo.h];
    if (Math.hypot(x - sx, y - sy) < 50 * s || Math.hypot(x - ex, y - ey) < 50 * s) return 'on a tank';
    if (towers.some((tw) => Math.hypot(tw.x * geo.w - x, tw.y * geo.h - y) < 34 * s)) return 'on another tower';
    return undefined;
  };
  const typeOf = (id: TowerId) => TOWERS.find((x) => x.id === id)!;

  // ------------------------------------------------------------ waves
  const spec = (kind: FoeKind, hp: number, speed: number, lbl?: string, strength?: number): FoeSpec => ({ kind, hp, max: hp, speed, strength: strength ?? hp, ...(lbl ? { label: lbl } : {}) });
  const realFoe = (ch: ArcadeChange): FoeSpec | undefined => {
    const e = enemyFor(ch);
    if (!e) return undefined;
    const w = waveFor(Math.max(1, wave));
    return spec(e.kind, e.hp, w.speed * (e.kind === 'boss' ? 0.6 : 0.9), e.label, e.kind === 'boss' ? 20 : e.hp);
  };
  const beginWave = (k: number) => {
    wave = k;
    runPaid = 0;
    const w = waveFor(k);
    toSpawn = Array.from({ length: w.count }, () => spec('bug', w.hp, w.speed * (0.9 + Math.random() * 0.2)));
    if (w.boss) toSpawn.splice(Math.floor(w.count / 2), 0, spec('boss', 6 + 3 * k, w.speed * 0.6, `Wave ${k} boss`, 20));
    toSpawn.push(...queued);
    queued = [];
    total = toSpawn.length;
    stopped = 0;
    leaked = 0;
    spawnIn = 1.5;
    phase = 'playing';
  };
  const reset = () => {
    foes = []; towers = []; bolts = []; shells = []; rings = []; sparks = []; fl = []; queued = []; toSpawn = [];
    coins = START_COINS; lives = START_LIVES; points = 0; wave = 0; sel = undefined; last = undefined;
  };
  const burst = (x: number, y: number, color: keyof VizColors, n: number) => {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = 40 + Math.random() * 90;
      sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, age: 0, color });
    }
  };
  const hit = (f: Foe, dmg: number) => {
    if (f.hp <= 0) return;
    f.hp -= dmg;
    f.flash = 0.12;
  };

  // ------------------------------------------------------------ the game
  return {
    phase: () => phase,
    round(): GameRound {
      const k = Math.max(1, phase === 'between' ? wave + 1 : wave);
      if (phase === 'ready' || phase === 'between') return { level: k, goal: `Stop wave ${k}: let at most ${waveFor(k).allowed} through` };
      return { level: wave, goal: `Stop wave ${wave}: let at most ${waveFor(wave).allowed} through`, progress: `${stopped} of ${total} stopped · ${leaked} through` };
    },
    start() {
      if (phase === 'ready') beginWave(1);
      else if (phase === 'between') beginWave(wave + 1);
      else if (phase === 'over') { reset(); beginWave(1); }
    },
    points: () => points,
    coins: () => coins,
    lives: () => lives,
    buildType: () => build,
    pick(id) { build = id; sel = undefined; },
    selected() {
      if (!sel) return undefined;
      const ty = typeOf(sel.type);
      return { type: sel.type, title: ty.title, level: sel.level, ...(sel.level < MAX_TOWER_LEVEL ? { upgradeCost: ty.cost * sel.level } : {}), sellValue: Math.floor(sel.spent / 2) };
    },
    upgrade() {
      if (!sel || sel.level >= MAX_TOWER_LEVEL) return false;
      const cost = typeOf(sel.type).cost * sel.level;
      if (coins < cost) {
        fl.push({ x: sel.x * geo.w, y: sel.y * geo.h - 20, text: `needs ${cost} coins`, color: 'subtle', age: 0 });
        return false;
      }
      coins -= cost;
      sel.spent += cost;
      sel.level += 1;
      rings.push({ x: sel.x * geo.w, y: sel.y * geo.h, r: 30 * scale(), age: 0, life: 0.5, color: 'warning' });
      fl.push({ x: sel.x * geo.w, y: sel.y * geo.h - 20, text: `level ${sel.level}`, color: 'warning', age: 0 });
      return true;
    },
    sell() {
      if (!sel) return false;
      const back = Math.floor(sel.spent / 2);
      coins += back;
      fl.push({ x: sel.x * geo.w, y: sel.y * geo.h - 20, text: `+${back} coins`, color: 'done', age: 0 });
      towers = towers.filter((tw) => tw !== sel);
      sel = undefined;
      return true;
    },
    setSize(w, h) { geo.w = Math.max(1, w); geo.h = Math.max(1, h); },
    foes: () => [...foes.map((f) => ({ kind: f.kind, hp: f.hp, max: f.max, ...(f.label ? { label: f.label } : {}) })), ...toSpawn.map((f) => ({ kind: f.kind, hp: f.hp, max: f.max, ...(f.label ? { label: f.label } : {}) }))],

    feed(changes: ArcadeChange[]) {
      for (const ch of changes) {
        const e = realFoe(ch);
        if (e) {
          if (phase === 'playing') { toSpawn.unshift(e); total++; spawnIn = Math.min(spawnIn, 0.6); }
          else queued.push(e);
          const [x, y] = along(0);
          fl.push({ x: x + 20, y: y - 24, text: e.label ?? 'trouble', color: e.kind === 'boss' ? 'failed' : 'warning', age: 0 });
        }
        if (ch.kind === 'start') packets.push(0);
        if (ch.kind === 'done') {
          // A finished chunk pays 1 to 3 coins (more for more events), only during a wave and at most
          // RUN_PAY_PER_WAVE a wave, so a fast run (or the pretend run at 4×) doesn't make towers free.
          const k = phase === 'playing' ? Math.min(chunkPay(ch.events), RUN_PAY_PER_WAVE - runPaid) : 0;
          coins += k;
          runPaid += k;
          const [x, y] = along(1);
          fl.push({ x: x - 20, y: y - 30, text: k ? `${ch.id} done +${k}` : `${ch.id} done`, color: 'done', age: 0 });
          packets.push(0);
        }
      }
    },
    status(s) { st = s; },
    flow(n) {
      // Events read while a chunk runs pay a coin now and then (at most one every 3 s, during a wave).
      if (phase === 'playing' && n > 0 && t - lastFlowPay >= 6 && runPaid < RUN_PAY_PER_WAVE) {
        coins += 1;
        runPaid += 1;
        lastFlowPay = t;
      }
      packets.push(0);
    },
    key(code, down) {
      if (!down) return;
      const ty = TOWERS.find((x) => code === `Digit${x.key}`);
      if (ty) { build = ty.id; sel = undefined; }
      else if (code === 'KeyU') this.upgrade?.();
      else if (code === 'KeyX') this.sell?.();
    },
    pointer(x, y, kind) {
      if (kind === 'move') { hover = { x, y }; return; }
      if (kind !== 'down') return;
      const on = towerAt(x, y);
      if (on) { sel = on === sel ? undefined : on; return; }
      sel = undefined;
      const ty = typeOf(build);
      const why = blocked(x, y);
      if (why) { fl.push({ x, y, text: why, color: 'subtle', age: 0 }); return; }
      if (coins < ty.cost) { fl.push({ x, y, text: `${ty.title} needs ${ty.cost} coins`, color: 'subtle', age: 0 }); return; }
      coins -= ty.cost;
      towers.push({ x: x / geo.w, y: y / geo.h, type: build, level: 1, spent: ty.cost, cool: 0.2, angle: -Math.PI / 2, fired: 0 });
      rings.push({ x, y, r: 26 * scale(), age: 0, life: 0.4, color: 'done' });
    },

    step(dt) {
      t += dt;
      const s = scale();
      packets = packets.map((p) => p + dt * 0.06).filter((p) => p < 1);
      if (packets.length < 3 && Math.random() < dt * 0.6) packets.push(0);
      sparks = sparks.filter((p) => { p.age += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.92; p.vy *= 0.92; return p.age < 0.6; });
      rings = rings.filter((r) => (r.age += dt) < r.life);
      bolts = bolts.filter((b) => (b.age += dt) < (b.kind === 'beam' ? 0.18 : 0.12));
      fl = ageFloaters(fl, dt);
      for (const tw of towers) tw.fired = Math.max(0, tw.fired - dt);
      if (phase !== 'playing') return;

      // Spawning, spaced out.
      spawnIn -= dt;
      if (spawnIn <= 0 && toSpawn.length) {
        const f = toSpawn.shift()!;
        foes.push({ ...f, id: nextId++, d: 0, slowFor: 0, slowBy: 1, flash: 0, wob: Math.random() * 6 });
        spawnIn = f.kind === 'boss' ? 1.8 : 0.9 + Math.random() * 0.5;
      }
      // Movement (storms make everything faster).
      const fast = st?.storm ? 1.6 : 1;
      for (const f of foes) {
        if (f.slowFor > 0) f.slowFor -= dt; else f.slowBy = 1;
        f.flash = Math.max(0, f.flash - dt);
        f.d += dt * f.speed * fast * f.slowBy;
      }
      // Vaults earn while a wave runs.
      vaultCool -= dt;
      if (vaultCool <= 0) {
        vaultCool = 3;
        for (const tw of towers.filter((x) => x.type === 'vault')) {
          const k = towerStats('vault', tw.level).coins;
          coins += k;
          tw.fired = 0.4;
          fl.push({ x: tw.x * geo.w, y: tw.y * geo.h - 22, text: `+${k}`, color: 'done', age: 0 });
        }
      }
      // Towers.
      const live = foes.filter((f) => f.hp > 0);
      const pos = new Map(live.map((f) => [f.id, along(f.d)] as const));
      for (const tw of towers) {
        if (tw.type === 'vault') continue;
        tw.cool -= dt;
        const k = towerStats(tw.type, tw.level);
        const tx = tw.x * geo.w, ty = tw.y * geo.h, range = k.range * s;
        const inRange = live.filter((f) => { const p = pos.get(f.id)!; return Math.hypot(p[0] - tx, p[1] - ty) < range; });
        // Aim at the one furthest along.
        const target = inRange.reduce<Foe | undefined>((a, f) => (!a || f.d > a.d ? f : a), undefined);
        if (target) {
          const p = pos.get(target.id)!;
          const want = Math.atan2(p[1] - ty, p[0] - tx);
          let diff = want - tw.angle;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          tw.angle += diff * Math.min(1, dt * 12);
        }
        if (tw.cool > 0 || !target) continue;
        tw.cool = k.cool;
        tw.fired = 0.15;
        const p = pos.get(target.id)!;
        if (tw.type === 'filter') {
          hit(target, k.dmg);
          bolts.push({ x: tx + Math.cos(tw.angle) * 14 * s, y: ty + Math.sin(tw.angle) * 14 * s, tx: p[0], ty: p[1], age: 0, kind: 'bolt' });
        } else if (tw.type === 'laser') {
          hit(target, k.dmg);
          bolts.push({ x: tx, y: ty - 16 * s, tx: p[0], ty: p[1], age: 0, kind: 'beam' });
          burst(p[0], p[1], 'warning', 4);
        } else if (tw.type === 'throttle') {
          for (const f of inRange) { f.slowFor = 0.9; f.slowBy = Math.min(f.slowBy, k.slow); hit(f, k.dmg); }
          rings.push({ x: tx, y: ty, r: range, age: 0, life: 0.6, color: 'info' });
        } else if (tw.type === 'aggregate') {
          // Lead the target a little: where it will be when the shell lands.
          const dur = 0.7;
          const [lx, ly] = along(target.d + target.speed * target.slowBy * fast * dur);
          shells.push({ x: tx, y: ty, tx: lx, ty: ly, t: 0, dur, dmg: k.dmg, splash: k.splash * s });
        }
      }
      // Shells land.
      shells = shells.filter((sh) => {
        sh.t += dt;
        if (sh.t < sh.dur) return true;
        for (const f of foes) {
          const p = along(f.d);
          if (f.hp > 0 && Math.hypot(p[0] - sh.tx, p[1] - sh.ty) < sh.splash) hit(f, sh.dmg);
        }
        rings.push({ x: sh.tx, y: sh.ty, r: sh.splash, age: 0, life: 0.35, color: 'warning' });
        burst(sh.tx, sh.ty, 'warning', 8);
        return false;
      });
      // Beaten and through.
      const keep: Foe[] = [];
      for (const f of foes) {
        if (f.hp <= 0) {
          stopped++;
          const p = f.kind === 'boss' ? 200 : f.strength * 10;
          points += p;
          const k = f.kind === 'bug' ? 1 : Math.ceil(f.max);
          coins += k;
          const [x, y] = along(f.d);
          burst(x, y, f.kind === 'boss' ? 'failed' : f.kind === 'retry' ? 'warning' : 'done', f.kind === 'boss' ? 24 : 10);
          fl.push({ x, y: y - 10, text: f.kind === 'boss' ? `boss down +${p}` : `+${p}`, color: f.kind === 'boss' ? 'warning' : 'done', age: 0 });
          continue;
        }
        if (f.d >= 1) {
          leaked++;
          lives = Math.max(0, lives - (f.kind === 'boss' ? 3 : 1));
          const [x, y] = along(1);
          fl.push({ x: x - 10, y: y - 30, text: f.kind === 'boss' ? '-3 lives' : '-1 life', color: 'failed', age: 0 });
          continue;
        }
        keep.push(f);
      }
      foes = keep;
      if (lives <= 0) {
        phase = 'over';
        foes = []; toSpawn = []; shells = [];
        return;
      }
      if (!toSpawn.length && !foes.length) {
        const allowed = waveFor(wave).allowed;
        const met = leaked <= allowed;
        const bonus = 100 * wave + (met ? 150 : 0);
        points += bonus;
        last = { wave, met, bonus, leaked, allowed };
        phase = 'between';
        bolts = []; shells = [];
      }
    },

    draw(ctx, w, h, c: VizColors) {
      geo.w = w; geo.h = h;
      const s = scale();
      const series = (i: number) => c.series[i % Math.max(1, c.series.length)] ?? c.info;
      ctx.clearRect(0, 0, w, h);

      // Ground: dotted tiles and fixed tufts of grass.
      ctx.fillStyle = c.surface;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = c.line;
      ctx.globalAlpha = 0.45;
      const g = 24 * s;
      for (let y = g / 2; y < h; y += g) for (let x = g / 2; x < w; x += g) ctx.fillRect(x, y, 1.5, 1.5);
      ctx.globalAlpha = 0.35;
      ctx.strokeStyle = c.done;
      ctx.lineWidth = 1.5;
      for (const tf of TUFTS) {
        const x = tf.x * w, y = tf.y * h;
        if (pipeDist(x, y) < pipeW()) continue;
        ctx.beginPath();
        for (let i = -1; i <= 1; i++) { ctx.moveTo(x + i * 3, y); ctx.lineTo(x + i * 4 + Math.sin(t * 1.5 + tf.x * 9) * 1.5, y - 6 - tf.k * 2); }
        ctx.stroke();
      }
      ctx.globalAlpha = 1;

      // The pipe: rim, body, bore, highlight, flanges, flowing dashes.
      const pw = pipeW();
      const pathLine = () => { ctx.beginPath(); PATH.forEach(([x, y], i) => (i ? ctx.lineTo(x * w, y * h) : ctx.moveTo(x * w, y * h))); };
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.strokeStyle = c.subtle; ctx.globalAlpha = 0.55; ctx.lineWidth = pw + 8; pathLine(); ctx.stroke();
      ctx.globalAlpha = 1; ctx.strokeStyle = c.line; ctx.lineWidth = pw; pathLine(); ctx.stroke();
      ctx.strokeStyle = c.surface; ctx.globalAlpha = 0.55; ctx.lineWidth = pw * 0.5; pathLine(); ctx.stroke();
      ctx.globalAlpha = 0.3; ctx.strokeStyle = c.text; ctx.lineWidth = 2;
      for (const sg of segs()) {
        const nx = -(sg.by - sg.ay) / (sg.len || 1), ny = (sg.bx - sg.ax) / (sg.len || 1);
        const o = -pw * 0.33;
        ctx.beginPath(); ctx.moveTo(sg.ax + nx * o, sg.ay + ny * o); ctx.lineTo(sg.bx + nx * o, sg.by + ny * o); ctx.stroke();
      }
      ctx.globalAlpha = 1;
      for (const [px, py] of PATH.slice(1, -1)) {
        ctx.fillStyle = c.subtle;
        rr(ctx, px * w - pw * 0.7, py * h - pw * 0.7, pw * 1.4, pw * 1.4, 6 * s);
        ctx.fill();
        ctx.fillStyle = c.line;
        ctx.beginPath(); ctx.arc(px * w, py * h, pw * 0.42, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = c.text;
        for (let i = 0; i < 4; i++) { const a = Math.PI / 4 + (i * Math.PI) / 2; ctx.beginPath(); ctx.arc(px * w + Math.cos(a) * pw * 0.56, py * h + Math.sin(a) * pw * 0.56, 1.6, 0, Math.PI * 2); ctx.fill(); }
      }
      ctx.setLineDash([6 * s, 14 * s]);
      ctx.lineDashOffset = -t * 40;
      ctx.strokeStyle = c.running; ctx.globalAlpha = 0.6; ctx.lineWidth = 3; pathLine(); ctx.stroke();
      ctx.setLineDash([]); ctx.globalAlpha = 1;
      for (const p of packets) {
        const [x, y] = along(p);
        const [x2, y2] = along(p + 0.004);
        const a = Math.atan2(y2 - y, x2 - x);
        ctx.save(); ctx.translate(x, y); ctx.rotate(a);
        ctx.shadowColor = c.running; ctx.shadowBlur = 10;
        ctx.fillStyle = c.running;
        rr(ctx, -8 * s, -4 * s, 16 * s, 8 * s, 4 * s); ctx.fill();
        ctx.restore();
      }

      // The source tank and the destination store.
      const cyl = (x: number, y: number, rw: number, rh: number, body: string, bands: number) => {
        const top = y - rh / 2;
        ctx.fillStyle = body;
        ctx.fillRect(x - rw, top, rw * 2, rh);
        ctx.beginPath(); ctx.ellipse(x, top + rh, rw, rw * 0.35, 0, 0, Math.PI); ctx.fill();
        ctx.globalAlpha = 0.25; ctx.strokeStyle = c.surface; ctx.lineWidth = 2;
        for (let i = 1; i <= bands; i++) { ctx.beginPath(); ctx.ellipse(x, top + (rh * i) / (bands + 1), rw, rw * 0.35, 0, 0, Math.PI); ctx.stroke(); }
        ctx.globalAlpha = 1;
        ctx.fillStyle = c.surface; ctx.globalAlpha = 0.85;
        ctx.beginPath(); ctx.ellipse(x, top, rw, rw * 0.35, 0, 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = 1; ctx.strokeStyle = body; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.ellipse(x, top, rw, rw * 0.35, 0, 0, Math.PI * 2); ctx.stroke();
      };
      const [sx, sy] = [PATH[0]![0] * w, PATH[0]![1] * h];
      cyl(sx - 8 * s, sy, 26 * s, 50 * s, c.info, 1);
      label(ctx, sourceName.length > 22 ? `${sourceName.slice(0, 21)}…` : sourceName, Math.max(8, sx - 34 * s), sy + 40 * s, c.text, 11, 'left', 600);
      const [ex, ey] = [PATH[PATH.length - 1]![0] * w, PATH[PATH.length - 1]![1] * h];
      cyl(ex + 10 * s, ey, 24 * s, 54 * s, c.done, 2);
      label(ctx, destName.length > 22 ? `${destName.slice(0, 21)}…` : destName, Math.min(w - 8, ex + 34 * s), ey + 42 * s, c.text, 11, 'right', 600);

      // Range rings: the picked tower, and where a new one would go.
      if (sel) {
        const k = towerStats(sel.type, sel.level);
        if (k.range) { ctx.strokeStyle = c.info; ctx.globalAlpha = 0.6; ctx.lineWidth = 1.5; ctx.setLineDash([5, 4]); ctx.beginPath(); ctx.arc(sel.x * w, sel.y * h, k.range * s, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1; }
      }

      // Towers.
      for (const tw of towers) drawTower(ctx, tw, tw.x * w, tw.y * h, s, c, series, t, tw === sel);
      if (hover && phase === 'playing' && !towerAt(hover.x, hover.y)) {
        const ok = !blocked(hover.x, hover.y) && coins >= typeOf(build).cost;
        const k = towerStats(build, 1);
        ctx.globalAlpha = 0.45;
        drawTower(ctx, { x: 0, y: 0, type: build, level: 1, spent: 0, cool: 0, angle: -Math.PI / 2, fired: 0 }, hover.x, hover.y, s, c, series, t, false);
        ctx.globalAlpha = 0.5;
        ctx.strokeStyle = ok ? c.done : c.failed;
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(hover.x, hover.y, Math.max(18 * s, k.range * s), 0, Math.PI * 2); ctx.stroke();
        ctx.globalAlpha = 1;
      }

      // Foes.
      for (const f of foes) {
        const [x, y] = along(f.d);
        const [x2, y2] = along(f.d + 0.003);
        drawFoe(ctx, f, x, y, Math.atan2(y2 - y, x2 - x), s, c, series, t);
      }

      // Shots.
      for (const b of bolts) {
        if (b.kind === 'beam') {
          ctx.globalAlpha = 1 - b.age / 0.18;
          ctx.strokeStyle = c.warning; ctx.lineWidth = 5 * s; ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(b.tx, b.ty); ctx.stroke();
          ctx.strokeStyle = c.surface; ctx.lineWidth = 1.5 * s; ctx.stroke();
        } else {
          const f = Math.min(1, b.age / 0.12);
          const x = b.x + (b.tx - b.x) * f, y = b.y + (b.ty - b.y) * f;
          ctx.globalAlpha = 1;
          ctx.fillStyle = series(0);
          ctx.beginPath(); ctx.arc(x, y, 3 * s, 0, Math.PI * 2); ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
      for (const sh of shells) {
        const f = sh.t / sh.dur;
        const x = sh.x + (sh.tx - sh.x) * f, y = sh.y + (sh.ty - sh.y) * f - Math.sin(f * Math.PI) * 60 * s;
        ctx.fillStyle = c.text; ctx.globalAlpha = 0.2;
        ctx.beginPath(); ctx.ellipse(sh.x + (sh.tx - sh.x) * f, sh.y + (sh.ty - sh.y) * f, 5 * s, 2 * s, 0, 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = 1; ctx.fillStyle = series(2);
        ctx.beginPath(); ctx.arc(x, y, 5 * s, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = c.surface; ctx.lineWidth = 1.5; ctx.stroke();
      }
      for (const r of rings) {
        const f = r.age / r.life;
        ctx.globalAlpha = (1 - f) * 0.7;
        ctx.strokeStyle = c[r.color] as string;
        ctx.lineWidth = 3 * (1 - f) + 1;
        ctx.beginPath(); ctx.arc(r.x, r.y, r.r * (0.3 + 0.7 * f), 0, Math.PI * 2); ctx.stroke();
      }
      for (const p of sparks) {
        ctx.globalAlpha = 1 - p.age / 0.6;
        ctx.fillStyle = c[p.color] as string;
        ctx.fillRect(p.x - 1.5, p.y - 1.5, 3, 3);
      }
      ctx.globalAlpha = 1;
      drawFloaters(ctx, fl, c);

      // HUD.
      ctx.fillStyle = c.surface; ctx.globalAlpha = 0.85;
      rr(ctx, 6, 6, Math.min(w - 12, 360), 26, 8); ctx.fill();
      ctx.globalAlpha = 1;
      heart(ctx, 20, 19, 7, c.failed);
      label(ctx, String(lives), 32, 19, c.text, 13, 'left', 700);
      ctx.fillStyle = c.warning; ctx.beginPath(); ctx.arc(72, 19, 7, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = c.surface; ctx.beginPath(); ctx.arc(72, 19, 3.5, 0, Math.PI * 2); ctx.fill();
      label(ctx, String(coins), 84, 19, c.text, 13, 'left', 700);
      label(ctx, `Wave ${Math.max(1, wave)} · ${points} pts · build: ${typeOf(build).title} (${typeOf(build).cost})`, 128, 19, c.subtle, 12, 'left', 600);
      if (st?.storm && phase === 'playing') {
        const txt = 'Storm: foes move faster while the run slows down';
        ctx.font = '600 12px system-ui, sans-serif';
        const tw = ctx.measureText(txt).width + 20;
        ctx.fillStyle = c.warning; ctx.globalAlpha = 0.9;
        rr(ctx, w - tw - 8, 6, tw, 26, 8); ctx.fill(); ctx.globalAlpha = 1;
        label(ctx, txt, w - 18, 19, c.surface, 12, 'right', 700);
      }
      if (phase === 'playing' && !towers.length) label(ctx, `Click the ground beside the pipe to build a ${typeOf(build).title}`, w / 2, h - 14, c.subtle, 13, 'center');

      // Screens.
      if (phase === 'ready') {
        const k = waveFor(1);
        drawOverlay(ctx, w, h, c, {
          title: 'Defend the Pipe',
          lines: [
            'Gremlins march down the pipe in waves; the run\'s real failures come as bosses.',
            'Pick a tower (1-5), click beside the pipe to build it; click a tower, then U to upgrade or X to sell.',
            `Wave 1: let at most ${k.allowed} through. You have ${START_LIVES} lives and ${START_COINS} coins.`,
          ],
          cta: 'Press Space or click to send wave 1',
          accent: 'info',
        });
      } else if (phase === 'between' && last) {
        const n = waveFor(wave + 1);
        drawOverlay(ctx, w, h, c, {
          title: `Wave ${last.wave} cleared`,
          lines: [
            last.met ? `Goal met: ${last.leaked} of at most ${last.allowed} got through. +${last.bonus} points` : `Goal missed: ${last.leaked} got through (at most ${last.allowed}). +${last.bonus} points`,
            `${points} points · ${lives} lives · ${coins} coins`,
            `Next, wave ${wave + 1}: ${n.count} gremlins${n.boss ? ' and a big one' : ''}${queued.length ? `, plus ${queued.length} from the run` : ''}; let at most ${n.allowed} through.`,
          ],
          cta: `Press Space or click to send wave ${wave + 1}`,
          accent: last.met ? 'done' : 'warning',
        });
      } else if (phase === 'over') {
        drawOverlay(ctx, w, h, c, {
          title: 'The pipe is overrun',
          lines: [`Final score: ${points} points`, `You reached wave ${wave}.`],
          cta: 'Press Space or click to play again',
          accent: 'failed',
        });
      }
    },
    score: () => `Wave ${Math.max(1, wave)} · ${points} points · ${lives} lives · ${coins} coins`,
  };
}

function drawTower(ctx: CanvasRenderingContext2D, tw: Tower, x: number, y: number, s: number, c: VizColors, series: (i: number) => string, t: number, picked: boolean) {
  const a = ctx.globalAlpha;
  // Base platform.
  ctx.fillStyle = c.subtle;
  rr(ctx, x - 15 * s, y - 11 * s, 30 * s, 24 * s, 6 * s); ctx.fill();
  ctx.fillStyle = c.line;
  rr(ctx, x - 13 * s, y - 13 * s, 26 * s, 22 * s, 6 * s); ctx.fill();
  if (picked) { ctx.strokeStyle = c.info; ctx.lineWidth = 2; rr(ctx, x - 16 * s, y - 15 * s, 32 * s, 28 * s, 7 * s); ctx.stroke(); }
  const recoil = tw.fired > 0 ? 3 * s : 0;
  ctx.save();
  ctx.translate(x, y - 2 * s);
  switch (tw.type) {
    case 'filter': {
      ctx.rotate(tw.angle);
      ctx.fillStyle = c.text;
      ctx.fillRect(4 * s - recoil, -5 * s, 14 * s, 3 * s);
      ctx.fillRect(4 * s - recoil, 2 * s, 14 * s, 3 * s);
      ctx.fillStyle = series(0);
      ctx.beginPath(); ctx.arc(0, 0, 8 * s, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = c.surface; ctx.globalAlpha = a * 0.6;
      ctx.beginPath(); ctx.arc(-2 * s, -2 * s, 3 * s, 0, Math.PI * 2); ctx.fill();
      break;
    }
    case 'throttle': {
      ctx.rotate(tw.angle);
      ctx.strokeStyle = c.info; ctx.lineWidth = 3 * s;
      ctx.beginPath(); ctx.arc(-4 * s, 0, 10 * s, -Math.PI / 2.6, Math.PI / 2.6); ctx.stroke();
      ctx.fillStyle = c.info;
      ctx.beginPath(); ctx.arc(0, 0, 4 * s, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = a * (0.4 + 0.4 * Math.sin(t * 6));
      ctx.beginPath(); ctx.arc(8 * s, 0, 2.5 * s, 0, Math.PI * 2); ctx.fill();
      break;
    }
    case 'aggregate': {
      ctx.rotate(tw.angle);
      ctx.fillStyle = c.text;
      rr(ctx, 2 * s - recoil, -5 * s, 12 * s, 10 * s, 3 * s); ctx.fill();
      ctx.fillStyle = series(2);
      ctx.beginPath(); ctx.arc(0, 0, 9 * s, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = c.surface; ctx.lineWidth = 1.5; ctx.globalAlpha = a * 0.6;
      ctx.beginPath(); ctx.arc(0, 0, 5 * s, 0, Math.PI * 2); ctx.stroke();
      break;
    }
    case 'laser': {
      ctx.fillStyle = c.text;
      rr(ctx, -4 * s, -16 * s, 8 * s, 18 * s, 3 * s); ctx.fill();
      ctx.fillStyle = series(1);
      ctx.beginPath(); ctx.moveTo(0, -24 * s); ctx.lineTo(6 * s, -15 * s); ctx.lineTo(0, -10 * s); ctx.lineTo(-6 * s, -15 * s); ctx.closePath(); ctx.fill();
      ctx.globalAlpha = a * (tw.fired > 0 ? 1 : 0.35 + 0.25 * Math.sin(t * 4));
      ctx.fillStyle = c.warning;
      ctx.beginPath(); ctx.arc(0, -16 * s, 3 * s, 0, Math.PI * 2); ctx.fill();
      break;
    }
    case 'vault': {
      const rw = 9 * s, rh = 12 * s;
      ctx.fillStyle = c.done;
      ctx.fillRect(-rw, -rh, rw * 2, rh * 1.4);
      ctx.beginPath(); ctx.ellipse(0, rh * 0.4, rw, rw * 0.4, 0, 0, Math.PI); ctx.fill();
      ctx.fillStyle = c.surface; ctx.globalAlpha = a * 0.8;
      ctx.beginPath(); ctx.ellipse(0, -rh, rw, rw * 0.4, 0, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = a;
      ctx.fillStyle = c.warning;
      ctx.beginPath(); ctx.arc(0, -rh - (tw.fired > 0 ? 8 * s : 2 * s), 3 * s, 0, Math.PI * 2); ctx.fill();
      break;
    }
  }
  ctx.restore();
  ctx.globalAlpha = a;
  // Level pips.
  for (let i = 0; i < tw.level; i++) {
    ctx.fillStyle = c.warning;
    ctx.beginPath(); ctx.arc(x - 6 * s + i * 6 * s, y + 9 * s, 2 * s, 0, Math.PI * 2); ctx.fill();
  }
}

function drawFoe(ctx: CanvasRenderingContext2D, f: Foe, x: number, y: number, heading: number, s: number, c: VizColors, series: (i: number) => string, t: number) {
  const a = ctx.globalAlpha;
  const eyes = (ex: number, ey: number, gap: number, r: number) => {
    for (const k of [-1, 1]) {
      ctx.fillStyle = c.surface; ctx.beginPath(); ctx.arc(ex, ey + k * gap, r, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = c.text; ctx.beginPath(); ctx.arc(ex + r * 0.35, ey + k * gap, r * 0.5, 0, Math.PI * 2); ctx.fill();
    }
  };
  ctx.save();
  ctx.translate(x, y);
  let r = 8 * s;
  switch (f.kind) {
    case 'bug': {
      r = 7 * s;
      ctx.rotate(heading);
      ctx.strokeStyle = c.text; ctx.lineWidth = 1.2;
      for (let i = -1; i <= 1; i++) {
        const sw = Math.sin(t * 14 + f.wob + i) * 2.5 * s;
        ctx.beginPath(); ctx.moveTo(i * 4 * s, -3 * s); ctx.lineTo(i * 4 * s + sw, -10 * s); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(i * 4 * s, 3 * s); ctx.lineTo(i * 4 * s - sw, 10 * s); ctx.stroke();
      }
      ctx.fillStyle = series(4);
      ctx.beginPath(); ctx.ellipse(0, 0, 9 * s, 6.5 * s, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = c.text; ctx.globalAlpha = a * 0.4; ctx.beginPath(); ctx.moveTo(-8 * s, 0); ctx.lineTo(5 * s, 0); ctx.stroke(); ctx.globalAlpha = a;
      eyes(7 * s, 0, 2.6 * s, 2.2 * s);
      break;
    }
    case 'retry': {
      r = 10 * s;
      ctx.fillStyle = c.warning;
      ctx.beginPath(); ctx.arc(0, 0, 9 * s, 0, Math.PI * 2); ctx.fill();
      ctx.rotate(t * 4 + f.wob);
      ctx.strokeStyle = c.text; ctx.lineWidth = 2.2 * s;
      ctx.beginPath(); ctx.arc(0, 0, 13 * s, 0, Math.PI * 1.5); ctx.stroke();
      ctx.fillStyle = c.text;
      ctx.beginPath(); ctx.moveTo(0, -17 * s); ctx.lineTo(6 * s, -13 * s); ctx.lineTo(0, -9 * s); ctx.closePath(); ctx.fill();
      ctx.rotate(-(t * 4 + f.wob) + heading);
      eyes(3 * s, 0, 3 * s, 2.4 * s);
      break;
    }
    case 'split': {
      r = 11 * s;
      ctx.rotate(heading);
      const wob = Math.sin(t * 7 + f.wob);
      ctx.fillStyle = series(3);
      ctx.beginPath(); ctx.arc(-5 * s, -wob * 2 * s, (7 + wob) * s, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(5 * s, wob * 2 * s, (7 - wob) * s, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = c.surface; ctx.lineWidth = 1.5; ctx.setLineDash([2, 2]);
      ctx.beginPath(); ctx.moveTo(0, -9 * s); ctx.lineTo(0, 9 * s); ctx.stroke(); ctx.setLineDash([]);
      eyes(8 * s, wob * 2 * s, 2.4 * s, 1.9 * s);
      break;
    }
    case 'boss': {
      r = 17 * s;
      const bob = Math.sin(t * 3 + f.wob) * 1.5 * s;
      ctx.translate(0, bob);
      ctx.fillStyle = c.text; ctx.globalAlpha = a * 0.2;
      ctx.beginPath(); ctx.ellipse(0, 18 * s - bob, 16 * s, 4 * s, 0, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = a;
      ctx.fillStyle = c.failed;
      rr(ctx, -16 * s, -15 * s, 32 * s, 30 * s, 8 * s); ctx.fill();
      ctx.fillStyle = c.text; ctx.globalAlpha = a * 0.35;
      rr(ctx, -12 * s, 2 * s, 24 * s, 9 * s, 3 * s); ctx.fill();
      for (let i = -1; i <= 1; i++) ctx.fillRect(i * 7 * s - 1, 3 * s, 2, 7 * s);
      ctx.globalAlpha = a;
      ctx.fillStyle = c.text;
      rr(ctx, -12 * s, -10 * s, 24 * s, 8 * s, 4 * s); ctx.fill();
      ctx.fillStyle = c.warning; ctx.globalAlpha = a * (0.7 + 0.3 * Math.sin(t * 8));
      ctx.beginPath(); ctx.arc(-5 * s, -6 * s, 2.5 * s, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(5 * s, -6 * s, 2.5 * s, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = a;
      ctx.strokeStyle = c.text; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(-8 * s, -15 * s); ctx.lineTo(-11 * s, -22 * s); ctx.moveTo(8 * s, -15 * s); ctx.lineTo(11 * s, -22 * s); ctx.stroke();
      ctx.translate(0, -bob);
      break;
    }
  }
  ctx.restore();
  ctx.globalAlpha = a;
  if (f.slowFor > 0) {
    ctx.strokeStyle = c.info; ctx.globalAlpha = a * 0.6; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x, y, r + 4 * s, 0, Math.PI * 2); ctx.stroke();
    ctx.globalAlpha = a;
  }
  if (f.flash > 0) {
    ctx.fillStyle = c.surface; ctx.globalAlpha = a * (f.flash / 0.12) * 0.8;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = a;
  }
  if (f.max > 1) {
    const bw = Math.max(18 * s, r * 2);
    ctx.fillStyle = c.line;
    ctx.fillRect(x - bw / 2, y - r - 9 * s, bw, 4 * s);
    ctx.fillStyle = f.hp / f.max > 0.5 ? c.done : f.hp / f.max > 0.25 ? c.warning : c.failed;
    ctx.fillRect(x - bw / 2, y - r - 9 * s, (bw * Math.max(0, f.hp)) / f.max, 4 * s);
  }
  if (f.label) label(ctx, f.label, x, y + r + 10 * s, c.text, 10, 'center', 600);
}
