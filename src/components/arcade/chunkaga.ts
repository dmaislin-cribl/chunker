// Chunkaga (1.3.133): a formation shooter over the data centre, on the arcade kit. The run's chunks fly
// in, in time order, as winged blocks with their ids, swoop into a formation and sway; a few at a time
// peel off and dive at Chunk, firing error packets. Chunk stands on the floor with a pipeline cannon on his
// head. Colours as in Chunk Breaker: gold (finished), glowing (running), grey (waiting), red (failed: two
// hits). The run plays along: a chunk that finishes turns its flyer gold, and shooting a gold flyer drops
// a PARALLEL power-up (two shots at once); a failed chunk armours its flyer; a storm in the run sends more
// divers. Clearing the formation brings Chunk's happy dance and a bigger formation (shared/arcade/arcadeSpace.ts).
import type { ArcadeChange, ArcadeChunk, ArcadeStatus } from '../../../shared/arcade/arcade';
import type { BrickKind } from '../../../shared/arcade/arcadeBricks';
import { diveGap, diversAtOnce, flyerPoints, formationPlan, formationSize, type FlyerSpec } from '../../../shared/arcade/arcadeSpace';
import { CONFETTI, drawLevelBanner, Effects, GOLD } from './kit/effects';
import { drawChunk, drawGoat, ellipse, ORANGE, ORANGE_LIGHT, rrect, type ChunkMood } from './kit/figures';
import { pathIcons, type GameIcon } from './kit/icons';
import { Scenery } from './kit/scenery';
import { chunkTag, drawLabel, drawWaiting, heldKeys, Session, type ArcadeHandle, type ArcadeOpts } from './kit/session';
import { mountStage, pad4 } from './kit/stage';
import { fmtNum } from '../../lib/format';

type FlyerState = 'entering' | 'formation' | 'diving' | 'returning';
interface Flyer extends FlyerSpec {
  state: FlyerState;
  x: number; y: number;
  /** A path as cubic Bézier points (entry, dive), with its progress 0..1 and speed. */
  path?: Array<[number, number]>; p: number; pSpeed: number;
  enterAt: number; fireAt: number; flash: number; dead: boolean;
}
interface Shot { x: number; y: number; vx: number; vy: number; enemy: boolean }
interface Power { x: number; y: number; spin: number }

const LIVES = 3;
const MAX_LIVES = 5;
const FLY: Record<BrickKind, [string, string]> = { gold: ['#fef08a', '#f59e0b'], running: ['#7dd3fc', '#2563eb'], waiting: ['#cbd5e1', '#64748b'], armour: ['#fca5a5', '#b91c1c'] };

const bez = (pts: Array<[number, number]>, u: number): [number, number] => {
  // A chain of cubic segments (1 + 3n points).
  const segs = Math.max(1, Math.floor((pts.length - 1) / 3));
  const s = Math.min(segs - 1, Math.floor(u * segs));
  const v = u * segs - s;
  const [a, b, c, d] = [pts[s * 3]!, pts[s * 3 + 1]!, pts[s * 3 + 2]!, pts[s * 3 + 3]!];
  const k = 1 - v;
  return [k ** 3 * a[0] + 3 * k * k * v * b[0] + 3 * k * v * v * c[0] + v ** 3 * d[0], k ** 3 * a[1] + 3 * k * k * v * b[1] + 3 * k * v * v * c[1] + v ** 3 * d[1]];
};

export function mountChunkaga(root: HTMLElement, capraIcons: Record<string, GameIcon>, opts: ArcadeOpts = {}, paused?: () => boolean): ArcadeHandle {
  const stage = mountStage(root, {
    title: 'CHUNKAGA',
    kicker: "RUN ARCADE · THE FORMATION IS THIS RUN'S CHUNKS",
    subtitle: 'THEY FLY IN IN TIME ORDER. HOLD THE LINE!',
    instructions: 'Move Chunk with the mouse or <kbd>◀</kbd> <kbd>▶</kbd> &bull; <kbd>SPACE</kbd> or click to fire<br>Divers are worth double. Shoot a <strong>gold</strong> flyer (a finished chunk) for a <strong>PARALLEL</strong> power-up: two shots at once.',
    boxes: [[{ id: 'score', label: 'SCORE', value: '0000' }, { id: 'best', label: 'BEST', value: pad4(opts.best ?? 0), gold: true }], [{ id: 'left', label: 'FLYERS', value: '—' }]],
    pips: { id: 'lives', label: 'LIVES', count: MAX_LIVES, glyph: '♥', lives: true },
    bonus: { title: 'PARALLEL', hint: 'Catch the P from a gold flyer: two shots at once for 12 seconds.' },
    banner: { headline: 'PERFECT WAVE!', sub: 'NO SHOT MISSED' },
    controls: '<strong>MOUSE:</strong> move Chunk &bull; click to fire &nbsp;|&nbsp; <strong>KEYBOARD:</strong> <kbd>◀</kbd> <kbd>▶</kbd> or <kbd>A</kbd> <kbd>D</kbd> move &bull; <kbd>SPACE</kbd> fire &bull; <kbd>M</kbd> sound',
    ticker: "The formation is this run's chunks, earliest on top. Divers are worth double!",
    ariaLabel: "Chunkaga: a formation shooter made of this run's chunks",
  });
  const { ctx, canvas, audio } = stage;
  const icons = pathIcons(capraIcons);
  const fx = new Effects();
  const scenery = new Scenery();
  const W = () => stage.W;
  const H = () => stage.H;

  let list: ArcadeChunk[] = [];
  let storm = false;
  let flyers: Flyer[] = [];
  let shots: Shot[] = [];
  let powers: Power[] = [];
  let pos = 0.5, aim: number | undefined, dir = 0;
  let t = 0, waveT = 0, sway = 0, diveIn = 2, fireCd = 0, parallelFor = 0, deadFor = 0, invuln = 0, levelBannerFor = 0, bannerFor = 0;
  let fired = 0, hits = 0;
  let mood: ChunkMood = 'idle';
  let moodFor = 0;
  let pointerFire = false;

  // ---------------------------------------------------------------- geometry
  const grid = () => formationSize(session.level);
  const slot = (f: Pick<Flyer, 'row' | 'col'>): [number, number] => {
    const { cols } = grid();
    const gw = Math.min(W() * 0.8, cols * 74);
    const cw = gw / cols;
    return [W() / 2 - gw / 2 + cw * (f.col + 0.5) + Math.sin(sway) * W() * 0.04, 54 + f.row * Math.min(48, H() * 0.085)];
  };
  const size = () => Math.max(22, Math.min(38, W() / 26));
  const chunkY = () => H() - 30;
  const cannonY = () => chunkY() - 160 * chunkK() - 24;
  const chunkK = () => Math.max(0.3, Math.min(0.42, H() / 1400));

  const entryPath = (f: Flyer, i: number): Array<[number, number]> => {
    // Streams of four sweep in from the top corners, loop once and settle into their slots.
    const left = Math.floor(i / 4) % 2 === 0;
    const [sx, sy] = slot(f);
    const x0 = left ? -40 : W() + 40;
    const mid = left ? W() * 0.35 : W() * 0.65;
    return [[x0, H() * 0.15], [mid, H() * 0.05], [left ? W() * 0.85 : W() * 0.15, H() * 0.6], [W() / 2, H() * 0.55], [left ? W() * 0.15 : W() * 0.85, H() * 0.5], [sx, sy + 120], [sx, sy]];
  };
  const divePath = (f: Flyer): Array<[number, number]> => {
    const [x, y] = [f.x, f.y];
    const tx = pos * W();
    const side = x < W() / 2 ? -1 : 1;
    // Out of the line in a little loop, a swoop at Chunk, then off the bottom.
    return [[x, y], [x + side * 70, y - 50], [x + side * 110, y + 60], [x + side * 30, y + 120], [x - side * 60, y + 180], [tx + side * 140, H() * 0.6], [tx, H() + 50]];
  };

  // ---------------------------------------------------------------- levels
  const startLevel = (level: number) => {
    const plan = formationPlan(list, level);
    flyers = plan.map((spec, i) => ({ ...spec, state: 'entering', x: -50, y: -50, p: 0, pSpeed: 0.33, enterAt: Math.floor(i / 4) * 0.9 + (i % 4) * 0.14, fireAt: 0, flash: 0, dead: false }));
    flyers.forEach((f, i) => { f.path = entryPath(f, i); });
    shots = [];
    powers = [];
    waveT = 0;
    diveIn = 2.5 + flyers.length * 0.12;
    parallelFor = 0;
    deadFor = 0;
    invuln = 0;
    fired = 0;
    hits = 0;
    levelBannerFor = 2.4;
    fx.clear();
    stage.ticker(`Wave ${level}: ${flyers.length} of the run's chunks fly in. ${level > 1 ? 'More of them, and more dive at once.' : 'Divers are worth double.'}`);
  };
  const session = new Session(stage, {
    title: 'CHUNKAGA', lives: LIVES, maxLives: MAX_LIVES, livesLabel: 'LIVES', extraLifeEvery: 15000,
    startLevel,
    newGame: () => { pos = 0.5; },
    intermission: (level, bonus) => ({ kicker: `★ WAVE ${level} CLEAR! ★`, title: "FORMATION DOWN! CHUNK'S HAPPY DANCE", dance: `+${fmtNum(bonus)} WAVE BONUS & AN EXTRA LIFE!`, next: `GET READY FOR WAVE ${level + 1}!` }),
    overLines: () => [`Hit rate: ${fired ? Math.round((hits / fired) * 100) : 0}%.`],
  }, opts);

  // ---------------------------------------------------------------- shooting
  const fire = () => {
    if (!session.playing || deadFor > 0 || fireCd > 0) return;
    const mine = shots.filter((s) => !s.enemy).length;
    const most = parallelFor > 0 ? 4 : 2;
    if (mine >= most) return;
    fireCd = 0.14;
    const x = pos * W(), y = cannonY();
    const v = -H() * 1.35;
    if (parallelFor > 0) {
      shots.push({ x: x - 10, y, vx: 0, vy: v, enemy: false }, { x: x + 10, y, vx: 0, vy: v, enemy: false });
      fired += 2;
    } else {
      shots.push({ x, y, vx: 0, vy: v, enemy: false });
      fired++;
    }
    audio.paddle();
  };
  const kill = (f: Flyer) => {
    f.hp -= 1;
    f.flash = 0.5;
    if (f.hp > 0) { audio.clank(); fx.burst(f.x, f.y, ['#fca5a5', '#ffffff'], 8, 0.5); return; }
    f.dead = true;
    hits++;
    const diving = f.state === 'diving';
    const p = flyerPoints(f.kind, diving);
    session.add(p);
    const [light, dark] = FLY[f.kind];
    fx.burst(f.x, f.y, f.kind === 'gold' ? GOLD : [light, dark, '#ffffff'], 18, 0.8);
    fx.popup(`+${p}`, f.x, f.y - 16, f.kind === 'gold' ? '#fde047' : diving ? '#fb7185' : '#e2e8f0', diving ? 24 : 18);
    fx.shake(2.5, 0.12);
    audio.brick(hits % 12);
    // One P at a time, and not while PARALLEL is on: a run with every chunk finished would rain them.
    if (f.kind === 'gold' && !powers.length && parallelFor <= 2 && Math.random() < 0.5) powers.push({ x: f.x, y: f.y, spin: 0 });
    if (diving) { mood = 'cheer'; moodFor = 0.5; }
  };
  const hitChunk = () => {
    deadFor = 1.6;
    mood = 'oops';
    moodFor = 1.6;
    fx.burst(pos * W(), cannonY(), [ORANGE, ORANGE_LIGHT, '#ffffff'], 30, 1);
    fx.shake(9, 0.4);
    audio.bonk();
  };

  // ---------------------------------------------------------------- step
  const update = (dt: number) => {
    t += dt;
    fx.step(dt);
    session.step(dt);
    scenery.step(dt, storm ? 8 : 1);
    levelBannerFor = Math.max(0, levelBannerFor - dt);
    if (bannerFor > 0) { bannerFor -= dt; if (bannerFor <= 0) stage.banner(false); }
    moodFor = Math.max(0, moodFor - dt);
    if (!moodFor) mood = 'idle';
    if (!session.playing) { hud(); return; }
    waveT += dt;
    sway += dt * 0.9;
    fireCd = Math.max(0, fireCd - dt);
    parallelFor = Math.max(0, parallelFor - dt);
    invuln = Math.max(0, invuln - dt);

    if (deadFor > 0) {
      deadFor -= dt;
      if (deadFor <= 0) {
        if (session.lose()) { hud(); return; }
        invuln = 2;
        shots = shots.filter((s) => !s.enemy);
        // Divers go back to their places when Chunk comes back.
        for (const f of flyers) if (f.state === 'diving') { f.state = 'returning'; }
      }
    } else {
      const half = 0.05;
      pos = aim !== undefined ? Math.min(1 - half, Math.max(half, aim / W())) : Math.min(1 - half, Math.max(half, pos + dir * dt * 0.85));
      if (keys.has('ArrowLeft', 'KeyA')) { dir = -1; aim = undefined; } else if (keys.has('ArrowRight', 'KeyD')) { dir = 1; aim = undefined; } else dir = 0;
      if (keys.has('Space') || pointerFire) fire();
    }

    // Flyers
    const alive = flyers.filter((f) => !f.dead);
    for (const f of alive) {
      f.flash = Math.max(0, f.flash - dt * 2);
      if (f.state === 'entering') {
        if (waveT < f.enterAt) continue;
        f.p = Math.min(1, f.p + dt * f.pSpeed);
        [f.x, f.y] = bez(f.path!, f.p);
        if (f.p >= 1) f.state = 'formation';
      } else if (f.state === 'formation') {
        [f.x, f.y] = slot(f);
      } else if (f.state === 'diving') {
        f.p = Math.min(1, f.p + dt * f.pSpeed);
        [f.x, f.y] = bez(f.path!, f.p);
        f.fireAt -= dt;
        if (f.fireAt <= 0 && f.y < H() * 0.75 && deadFor <= 0) {
          f.fireAt = 99;
          const a = Math.atan2(cannonY() - f.y, pos * W() - f.x);
          const v = H() * 0.55;
          shots.push({ x: f.x, y: f.y + 10, vx: Math.cos(a) * v * 0.35, vy: Math.max(v * 0.7, Math.sin(a) * v), enemy: true });
        }
        if (f.p >= 1) { f.state = 'returning'; f.x = slot(f)[0]; f.y = -40; }
      } else if (f.state === 'returning') {
        const [sx, sy] = slot(f);
        const k = Math.min(1, dt * 3);
        f.x += (sx - f.x) * k;
        f.y += (sy - f.y) * k;
        if (Math.hypot(sx - f.x, sy - f.y) < 2) f.state = 'formation';
      }
    }
    // Send divers
    diveIn -= dt * (storm ? 1.6 : 1);
    if (diveIn <= 0 && deadFor <= 0) {
      diveIn = diveGap(session.level);
      const diving = alive.filter((f) => f.state === 'diving').length;
      const ready = alive.filter((f) => f.state === 'formation');
      if (diving < diversAtOnce(session.level, storm) && ready.length) {
        // The bottom of a column dives first; running and failed chunks dive more.
        const bottoms = ready.filter((f) => !ready.some((g) => g.col === f.col && g.row > f.row));
        const pool = bottoms.length ? bottoms : ready;
        const weighted = pool.flatMap((f) => (f.kind === 'running' || f.kind === 'armour' ? [f, f] : [f]));
        const f = weighted[Math.floor(Math.random() * weighted.length)]!;
        f.state = 'diving';
        f.p = 0;
        f.pSpeed = 0.32 + session.level * 0.02;
        f.path = divePath(f);
        f.fireAt = 0.5 + Math.random() * 0.8;
        audio.whoosh();
      }
    }

    // Shots
    for (const s of shots) { s.x += s.vx * dt; s.y += s.vy * dt; }
    shots = shots.filter((s) => s.y > -20 && s.y < H() + 20);
    for (const s of [...shots]) {
      if (s.enemy) continue;
      const f = alive.find((g) => !g.dead && (g.state !== 'entering' || (waveT >= g.enterAt && g.p > 0.05)) && Math.abs(g.x - s.x) < size() * 0.55 && Math.abs(g.y - s.y) < size() * 0.45);
      if (f) { shots.splice(shots.indexOf(s), 1); kill(f); }
    }
    if (deadFor <= 0 && invuln <= 0) {
      const cx = pos * W(), cy = cannonY() + 20;
      const shot = shots.find((s) => s.enemy && Math.abs(s.x - cx) < 20 && Math.abs(s.y - cy) < 34);
      const ram = alive.find((f) => !f.dead && f.state === 'diving' && Math.abs(f.x - cx) < size() * 0.7 && Math.abs(f.y - cy) < 38);
      if (shot || ram) {
        if (shot) shots.splice(shots.indexOf(shot), 1);
        if (ram) kill(ram);
        hitChunk();
        stage.ticker(ram ? `${chunkTag(ram.label)} rammed Chunk!` : 'An error packet hit Chunk!');
      }
    }
    // Power-ups
    for (const p of powers) { p.y += dt * 120; p.spin += dt * 4; }
    powers = powers.filter((p) => {
      if (Math.abs(p.x - pos * W()) < 30 && Math.abs(p.y - cannonY()) < 28 && deadFor <= 0) {
        parallelFor = 12;
        audio.power();
        fx.popup('PARALLEL!', p.x, cannonY() - 30, '#c4b5fd', 24);
        mood = 'cheer';
        moodFor = 0.7;
        stage.ticker('PARALLEL: two shots at once for 12 seconds, like a run with more parallel searches!');
        return false;
      }
      return p.y < H() + 20;
    });

    flyers = flyers.filter((f) => !f.dead);
    if (!flyers.length && deadFor <= 0) {
      const perfect = fired > 0 && hits >= fired;
      const bonus = 400 * session.level + (perfect ? 1000 : 0);
      if (perfect) { bannerFor = 1.6; stage.banner(true, 'PERFECT WAVE!', 'NO SHOT MISSED: +1,000'); audio.fanfare(); fx.burst(W() / 2, H() / 2, CONFETTI, 30); }
      session.clear(bonus);
    }
    hud();
  };

  const hud = () => {
    session.hud();
    stage.set('left', flyers.length ? String(flyers.length) : '—');
    stage.level(`WAVE ${session.level}`);
    stage.bonus(parallelFor > 0, parallelFor > 0 ? '★' : '☆', parallelFor > 0 ? `PARALLEL ${Math.ceil(parallelFor)}s` : 'PARALLEL');
  };

  // ---------------------------------------------------------------- drawing
  const drawFlyer = (f: Flyer) => {
    const s = size();
    const [light, dark] = FLY[f.kind];
    const flap = Math.sin(t * 14 + f.col + f.row) * (f.state === 'formation' ? 0.5 : 1);
    ctx.save();
    ctx.translate(f.x, f.y);
    if (f.state === 'diving') ctx.rotate(Math.sin(t * 6 + f.col) * 0.25);
    // Wings
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.scale(side, 1);
      ctx.rotate(-0.3 * flap);
      const wg = ctx.createLinearGradient(s * 0.3, 0, s * 0.95, 0);
      wg.addColorStop(0, 'rgba(226, 232, 240, 0.95)');
      wg.addColorStop(1, 'rgba(148, 163, 184, 0.5)');
      ctx.fillStyle = wg;
      ctx.beginPath();
      ctx.moveTo(s * 0.3, -s * 0.12);
      ctx.quadraticCurveTo(s * 0.8, -s * 0.55, s * 0.98, -s * 0.15);
      ctx.quadraticCurveTo(s * 0.75, s * 0.05, s * 0.3, s * 0.12);
      ctx.fill();
      ctx.strokeStyle = '#09090b';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    }
    // The chunk's block, with the bite
    const h = s * 0.42;
    const g = ctx.createLinearGradient(0, -h, 0, h);
    g.addColorStop(0, light);
    g.addColorStop(1, dark);
    if (f.kind === 'gold' || f.kind === 'running') { ctx.shadowColor = f.kind === 'gold' ? '#fbbf24' : '#38bdf8'; ctx.shadowBlur = 12 + (f.kind === 'running' ? 5 * Math.sin(t * 5 + f.col) : 0); }
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(-h, -h);
    ctx.lineTo(h * 0.35, -h);
    ctx.arc(h, -h, h * 0.65, Math.PI, Math.PI / 2, true);
    ctx.lineTo(h, h);
    ctx.lineTo(-h, h);
    ctx.closePath();
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#09090b';
    ctx.lineWidth = 2;
    ctx.stroke();
    // A face: eyes that track Chunk, an angry brow on a diver
    const look = Math.max(-1, Math.min(1, (pos * W() - f.x) / 200));
    for (const ex of [-0.38, 0.12]) {
      ellipse(ctx, ex * h + h * 0.08, -h * 0.15, h * 0.2, h * 0.24);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ellipse(ctx, ex * h + h * 0.08 + look * h * 0.08, -h * 0.08, h * 0.09, h * 0.11);
      ctx.fillStyle = '#09090b';
      ctx.fill();
    }
    if (f.state === 'diving' || f.kind === 'armour') {
      ctx.beginPath();
      ctx.moveTo(-h * 0.6, -h * 0.5);
      ctx.lineTo(-h * 0.1, -h * 0.38);
      ctx.moveTo(h * 0.5, -h * 0.5);
      ctx.lineTo(0.05 * h, -h * 0.38);
      ctx.strokeStyle = '#09090b';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    if (f.flash > 0) {
      ctx.globalAlpha = f.flash;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(-h, -h, h * 2, h * 2);
      ctx.globalAlpha = 1;
    }
    ctx.restore();
    if (s >= 26) drawLabel(ctx, chunkTag(f.label), f.x, f.y + s * 0.56, f.kind === 'gold' ? '#fde047' : '#cbd5e1', 'center', 8);
  };

  const drawChunkCannon = () => {
    const x = pos * W();
    if (deadFor > 0 && Math.floor(t * 10) % 2 && deadFor < 1.2) return;
    if (invuln > 0 && Math.floor(t * 12) % 2) return;
    const k = chunkK();
    drawChunk(ctx, x, chunkY() - 74 * k, k, fireCd > 0.07 ? 0.7 : 0.15, mood, t);
    // The pipeline cannon on his head
    const cy = cannonY();
    const g = ctx.createLinearGradient(x - 18, 0, x + 18, 0);
    g.addColorStop(0, '#1e293b');
    g.addColorStop(0.5, '#64748b');
    g.addColorStop(1, '#1e293b');
    ctx.save();
    ctx.shadowColor = parallelFor > 0 ? '#c4b5fd' : '#38bdf8';
    ctx.shadowBlur = 12;
    ctx.fillStyle = g;
    const twin = parallelFor > 0;
    for (const off of twin ? [-10, 10] : [0]) {
      rrect(ctx, x + off - 6, cy - 4, 12, 26, 4);
      ctx.fill();
    }
    ctx.restore();
    ctx.strokeStyle = '#09090b';
    ctx.lineWidth = 2;
    for (const off of twin ? [-10, 10] : [0]) {
      rrect(ctx, x + off - 6, cy - 4, 12, 26, 4);
      ctx.stroke();
    }
    ctx.fillStyle = '#334155';
    rrect(ctx, x - 22, cy + 18, 44, 10, 5);
    ctx.fill();
    ctx.stroke();
  };

  const drawPower = (p: Power) => {
    const w = 30 * Math.abs(Math.cos(p.spin)) + 6;
    ctx.save();
    ctx.shadowColor = '#c4b5fd';
    ctx.shadowBlur = 14;
    const g = ctx.createLinearGradient(0, p.y - 10, 0, p.y + 10);
    g.addColorStop(0, '#c4b5fd');
    g.addColorStop(1, '#7c3aed');
    ctx.fillStyle = g;
    rrect(ctx, p.x - w / 2, p.y - 10, w, 20, 10);
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = '#09090b';
    ctx.lineWidth = 2;
    rrect(ctx, p.x - w / 2, p.y - 10, w, 20, 10);
    ctx.stroke();
    if (w > 18) {
      ctx.font = '900 13px Impact, "Arial Black", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#09090b';
      ctx.fillText('P', p.x, p.y + 1);
    }
  };

  const draw = () => {
    if (session.drawDance(ctx, icons)) return;
    const [ox, oy] = fx.offset();
    ctx.save();
    ctx.translate(ox, oy);
    scenery.draw(ctx, W(), H(), t, icons, { pipes: false });
    ctx.fillStyle = 'rgba(6, 9, 18, 0.5)';
    ctx.fillRect(0, 0, W(), H());
    if (!list.length) drawWaiting(ctx, W(), H());
    drawLabel(ctx, 'EARLIEST CHUNKS ON TOP', 14, 18, '#7dd3fc');
    if (storm && session.playing) drawLabel(ctx, 'STORM IN THE RUN: MORE DIVERS', W() - 14, 18, '#fbbf24', 'right');
    flyers.forEach(drawFlyer);
    powers.forEach(drawPower);
    for (const s of shots) {
      ctx.save();
      ctx.shadowColor = s.enemy ? '#f43f5e' : '#38bdf8';
      ctx.shadowBlur = 10;
      ctx.fillStyle = s.enemy ? '#fb7185' : '#e0f2fe';
      if (s.enemy) { rrect(ctx, s.x - 4, s.y - 4, 8, 8, 2); ctx.fill(); }
      else ctx.fillRect(s.x - 2, s.y - 9, 4, 14);
      ctx.restore();
    }
    drawGoat(ctx, icons, W() - 46, H() - 2, 2.4, 0, mood === 'cheer' ? Math.abs(Math.sin(t * 16)) * 8 : Math.abs(Math.sin(t * 3)) * 1.5);
    if (session.playing || session.phase === 'over') drawChunkCannon();
    fx.draw(ctx);
    drawLevelBanner(ctx, W(), H(), levelBannerFor - 0.4, `WAVE ${session.level}: ${flyers.length} CHUNKS`, session.level === 1 ? 'DIVERS ARE WORTH DOUBLE' : 'MORE OF THEM DIVE AT ONCE');
    ctx.restore();
  };

  // ---------------------------------------------------------------- input
  const keys = heldKeys(stage, (e) => {
    if (session.key(e)) return;
    if (e.code === 'Space' && !e.repeat) fire();
  });
  stage.listen(canvas, 'mousemove', (e: MouseEvent) => {
    const r = canvas.getBoundingClientRect();
    aim = ((e.clientX - r.left) / Math.max(1, r.width)) * W();
  });
  stage.listen(canvas, 'mousedown', (e: MouseEvent) => {
    if (e.button !== 0) return;
    audio.wake();
    root.focus({ preventScroll: true });
    if (session.phase === 'dance') { session.skip(); return; }
    pointerFire = true;
    fire();
  });
  stage.listen(stage.view, 'mouseup', () => { pointerFire = false; });
  stage.listen(root, 'blur', () => { pointerFire = false; });

  hud();
  stage.loop(update, draw, paused);

  return {
    chunks(next) { list = next; },
    feed(changes: ArcadeChange[]) {
      if (!session.playing) return;
      for (const ch of changes) {
        const mine = flyers.filter((f) => f.label === ch.id);
        if (ch.kind === 'done') {
          for (const f of mine) { f.kind = 'gold'; f.hp = 1; f.flash = 1; }
          if (mine.length) stage.ticker(`${ch.id} finished in the run: its flyer turned gold. Shoot it for PARALLEL!`);
        } else if (ch.kind === 'fail') {
          for (const f of mine) { f.kind = 'armour'; f.hp = 2; f.flash = 1; }
          if (mine.length) stage.ticker(`${ch.id} failed in the run: its flyer is armoured (2 hits) and dives more.`);
        } else if (ch.kind === 'start') {
          for (const f of mine) if (f.kind === 'waiting') { f.kind = 'running'; f.flash = 0.6; }
        }
      }
    },
    status(s: ArcadeStatus) {
      const was = storm;
      storm = !!s.storm;
      if (storm && !was && session.playing) stage.ticker('STORM in the run: Stream is backing up, and more flyers dive at once.');
    },
    setBest(n) { session.setBest(n); },
    stop: () => stage.destroy(),
  };
}
