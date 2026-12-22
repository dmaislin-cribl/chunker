// Chunkeroids (1.3.133): a rock shooter in deep space, on the arcade kit. Chunk flies a little pipeline
// pod; the rocks are the run's own chunks, each labelled with its id, in the colours Chunk Breaker uses:
// gold (finished), glowing blue (running), grey (waiting), red (failed, armoured: two hits). A hit rock
// splits in two the way the app halves a chunk (c4 → c4a, c4b), then breaks (shared/arcade/arcadeSpace.ts). A
// throttle saucer crosses now and then and fires at Chunk; a storm in the run sends it more often. The
// run plays along: a chunk that finishes turns its rock gold, a failed one armours it, a halved one
// splits by itself. Clearing every rock brings Chunk's happy dance and a bigger wave.
import type { ArcadeChange, ArcadeChunk, ArcadeStatus } from '../../../shared/arcade/arcade';
import type { BrickKind } from '../../../shared/arcade/arcadeBricks';
import { rockPlan, rockPoints, rockRadius, SAUCER_POINTS, splitRock, type RockSpec } from '../../../shared/arcade/arcadeSpace';
import { CONFETTI, drawLevelBanner, Effects, GOLD } from './kit/effects';
import { drawChunk, ellipse, ORANGE, ORANGE_LIGHT, rrect } from './kit/figures';
import { pathIcons, type GameIcon } from './kit/icons';
import { chunkTag, drawLabel, drawWaiting, heldKeys, Session, type ArcadeHandle, type ArcadeOpts } from './kit/session';
import { mountStage, pad4 } from './kit/stage';
import { fmtNum } from '../../lib/format';

interface Rock extends RockSpec { x: number; y: number; vx: number; vy: number; r: number; spin: number; a: number; shape: number[]; flash: number }
interface Shot { x: number; y: number; vx: number; vy: number; life: number; enemy: boolean }
interface Saucer { x: number; y: number; vx: number; fireIn: number; wob: number }
interface Star { x: number; y: number; z: number }

const SHIPS = 3;
const MAX_SHIPS = 5;
const ROCK_FILL: Record<BrickKind, [string, string, string]> = {
  gold: ['#fef08a', '#f59e0b', '#78350f'],
  running: ['#7dd3fc', '#2563eb', '#0c1f4d'],
  waiting: ['#94a3b8', '#475569', '#1e293b'],
  armour: ['#fca5a5', '#b91c1c', '#450a0a'],
};

export function mountChunkeroids(root: HTMLElement, capraIcons: Record<string, GameIcon>, opts: ArcadeOpts = {}, paused?: () => boolean): ArcadeHandle {
  const stage = mountStage(root, {
    title: 'CHUNKEROIDS',
    kicker: "RUN ARCADE · THE ROCKS ARE THIS RUN'S CHUNKS",
    subtitle: 'BREAK THEM DOWN THE WAY THE APP HALVES A CHUNK',
    instructions: '<kbd>◀</kbd> <kbd>▶</kbd> turn &bull; <kbd>▲</kbd> thrust &bull; <kbd>SPACE</kbd> fire &bull; <kbd>SHIFT</kbd> reroute (jump)<br>Or point with the mouse and hold the button to fire. <strong>Gold</strong> rocks are finished chunks (×3); <strong>red</strong> ones failed and take two hits.',
    boxes: [[{ id: 'score', label: 'SCORE', value: '0000' }, { id: 'best', label: 'BEST', value: pad4(opts.best ?? 0), gold: true }], [{ id: 'rocks', label: 'ROCKS', value: '—' }]],
    pips: { id: 'ships', label: 'PODS', count: MAX_SHIPS, glyph: '▲', lives: true },
    bonus: { title: 'SHIELD', hint: 'After a crash or a reroute, Chunk is shielded for a moment.' },
    banner: { headline: 'SAUCER DOWN!', sub: `+${SAUCER_POINTS} THROTTLE LIFTED` },
    controls: '<kbd>◀</kbd> <kbd>▶</kbd> turn &bull; <kbd>▲</kbd> thrust &bull; <kbd>SPACE</kbd> fire &bull; <kbd>SHIFT</kbd> reroute &bull; <kbd>M</kbd> sound &nbsp;|&nbsp; <strong>MOUSE:</strong> point, hold to fire, right button to thrust',
    ticker: "Every rock is one of this run's chunks. A hit splits it in two, like the app halving a chunk.",
    ariaLabel: "Chunkeroids: a rock shooter made of this run's chunks",
  });
  const { ctx, canvas, audio } = stage;
  const icons = pathIcons(capraIcons);
  const fx = new Effects();
  const W = () => stage.W;
  const H = () => stage.H;
  const short = () => Math.min(W(), H());
  /** The pod grows with the screen (1 = 16 px across the bubble's radius). */
  const podScale = () => Math.max(1, Math.min(1.7, short() / 360));

  let list: ArcadeChunk[] = [];
  let storm = false;
  let rocks: Rock[] = [];
  let shots: Shot[] = [];
  let saucer: Saucer | undefined;
  let saucerIn = 18;
  const ship = { x: 0, y: 0, vx: 0, vy: 0, a: -Math.PI / 2, shield: 0, thrust: false, dead: 0 };
  let fireCd = 0, t = 0, levelBannerFor = 0, bannerFor = 0, waveFor = 0, aim: number | undefined, pointerFire = false, pointerThrust = false, lastPointer = 0;
  const stars: Star[] = Array.from({ length: 110 }, () => ({ x: Math.random(), y: Math.random(), z: 0.2 + Math.random() * 0.8 }));

  const wrap = (o: { x: number; y: number }, pad = 0) => {
    if (o.x < -pad) o.x += W() + pad * 2;
    if (o.x > W() + pad) o.x -= W() + pad * 2;
    if (o.y < -pad) o.y += H() + pad * 2;
    if (o.y > H() + pad) o.y -= H() + pad * 2;
  };
  const makeRock = (spec: RockSpec, x: number, y: number, speed: number): Rock => {
    const ang = Math.random() * Math.PI * 2;
    const n = 9 + Math.floor(Math.random() * 4);
    return {
      ...spec, x, y, vx: Math.cos(ang) * speed, vy: Math.sin(ang) * speed, r: rockRadius(spec.size, short()), spin: (Math.random() - 0.5) * 1.2, a: Math.random() * 6,
      shape: Array.from({ length: n }, () => 0.78 + Math.random() * 0.3), flash: 0,
    };
  };
  const rockSpeed = (size: number) => short() * (0.06 + (3 - size) * 0.05) * (1 + 0.08 * (session.level - 1));

  const spawnWave = (level: number) => {
    const plan = rockPlan(list, level);
    rocks = plan.map((spec, i) => {
      // Rocks come in from the edges, never on top of Chunk.
      const side = i % 4;
      const u = Math.random();
      const [x, y] = side === 0 ? [u * W(), -20] : side === 1 ? [W() + 20, u * H()] : side === 2 ? [u * W(), H() + 20] : [-20, u * H()];
      return makeRock(spec, x, y, rockSpeed(3));
    });
  };
  const resetShip = () => {
    ship.x = W() / 2;
    ship.y = H() / 2;
    ship.vx = ship.vy = 0;
    ship.a = -Math.PI / 2;
    ship.shield = 2.5;
    ship.dead = 0;
  };
  const startLevel = (level: number) => {
    shots = [];
    saucer = undefined;
    saucerIn = Math.max(9, 20 - level * 1.5);
    resetShip();
    spawnWave(level);
    levelBannerFor = 2.4;
    waveFor = 0;
    fx.clear();
    stage.ticker(`Wave ${level}: ${rocks.length} of the run's chunks. ${level > 1 ? 'Faster rocks, and the saucer comes sooner.' : 'Big rocks are worth 20, small ones 100.'}`);
  };
  const session = new Session(stage, {
    title: 'CHUNKEROIDS', lives: SHIPS, maxLives: MAX_SHIPS, livesLabel: 'PODS', extraLifeEvery: 10000,
    startLevel,
    intermission: (level, bonus) => ({ kicker: `★ WAVE ${level} CLEAR! ★`, title: "SPACE IS CLEAR! CHUNK'S HAPPY DANCE", dance: `+${fmtNum(bonus)} WAVE BONUS & AN EXTRA POD!`, next: `GET READY FOR WAVE ${level + 1}!` }),
  }, opts);

  // ---------------------------------------------------------------- hits
  const breakRock = (r: Rock, by: { vx: number; vy: number }) => {
    r.hp -= 1;
    r.flash = 0.5;
    if (r.hp > 0) {
      audio.clank();
      fx.burst(r.x, r.y, ['#fca5a5', '#ffffff'], 8, 0.5);
      return;
    }
    rocks.splice(rocks.indexOf(r), 1);
    const p = rockPoints(r);
    session.add(p);
    const [light, mid] = ROCK_FILL[r.kind];
    fx.burst(r.x, r.y, r.kind === 'gold' ? GOLD : [light, mid, '#ffffff'], r.size === 3 ? 22 : 14, r.size === 3 ? 1 : 0.7);
    fx.popup(`+${p}`, r.x, r.y - r.r, r.kind === 'gold' ? '#fde047' : '#e2e8f0', r.size === 1 ? 24 : 20);
    fx.shake(r.size === 3 ? 6 : 3, 0.18);
    audio.brick(4 - r.size);
    if (r.size === 3) audio.bonk();
    for (const half of splitRock(r)) {
      const k = makeRock(half, r.x, r.y, rockSpeed(half.size));
      // The halves fly apart, across the shot.
      const side = rocks.length % 2 ? 1 : -1;
      k.vx += -by.vy * 0.08 * side + r.vx * 0.5;
      k.vy += by.vx * 0.08 * side + r.vy * 0.5;
      rocks.push(k);
    }
  };
  const crash = () => {
    ship.dead = 1.8;
    fx.burst(ship.x, ship.y, [ORANGE, ORANGE_LIGHT, '#ffffff', '#38bdf8'], 34, 1.1);
    fx.shake(10, 0.5);
    audio.bonk();
  };

  // ---------------------------------------------------------------- step
  const fire = () => {
    if (fireCd > 0 || ship.dead > 0 || shots.filter((s) => !s.enemy).length >= 6) return;
    fireCd = 0.16;
    const v = short() * 1.1;
    shots.push({ x: ship.x + Math.cos(ship.a) * 24 * podScale(), y: ship.y + Math.sin(ship.a) * 24 * podScale(), vx: Math.cos(ship.a) * v + ship.vx, vy: Math.sin(ship.a) * v + ship.vy, life: 1.1, enemy: false });
    audio.paddle();
  };
  const reroute = () => {
    if (ship.dead > 0 || ship.shield > 0.5) return;
    // Jump to the calmest spot on screen: the farthest from every rock.
    let best: [number, number] = [W() / 2, H() / 2], bestD = -1;
    for (let i = 0; i < 24; i++) {
      const x = 40 + Math.random() * (W() - 80), y = 40 + Math.random() * (H() - 80);
      const d = Math.min(...rocks.map((r) => Math.hypot(r.x - x, r.y - y) - r.r), 9999);
      if (d > bestD) { bestD = d; best = [x, y]; }
    }
    fx.burst(ship.x, ship.y, ['#38bdf8', '#a5f3fc'], 14, 0.6);
    [ship.x, ship.y] = best;
    ship.vx = ship.vy = 0;
    ship.shield = 1.2;
    audio.whoosh();
    stage.ticker('Rerouted! Chunk jumped to the quietest spot in space.');
  };

  const update = (dt: number) => {
    t += dt;
    fx.step(dt);
    session.step(dt);
    for (const s of stars) { s.x -= dt * 0.004 * s.z * (storm ? 4 : 1); if (s.x < 0) s.x += 1; }
    levelBannerFor = Math.max(0, levelBannerFor - dt);
    if (bannerFor > 0) { bannerFor -= dt; if (bannerFor <= 0) stage.banner(false); }
    for (const r of rocks) { r.a += r.spin * dt; r.flash = Math.max(0, r.flash - dt * 2); }
    if (!session.playing) { rocks.forEach((r) => { r.x += r.vx * dt * 0.3; r.y += r.vy * dt * 0.3; wrap(r, r.r); }); hud(); return; }
    waveFor += dt;
    fireCd = Math.max(0, fireCd - dt);

    if (ship.dead > 0) {
      ship.dead -= dt;
      if (ship.dead <= 0) {
        if (session.lose()) { hud(); return; }
        resetShip();
        // Don't respawn into a rock: push nearby rocks away.
        for (const r of rocks) if (Math.hypot(r.x - ship.x, r.y - ship.y) < r.r + 70) { r.x = (r.x + W() / 2) % W(); r.y = (r.y + H() / 2) % H(); }
      }
    } else {
      const left = keys.has('ArrowLeft', 'KeyA'), right = keys.has('ArrowRight', 'KeyD');
      if (left || right) { ship.a += (right ? 1 : -1) * dt * 4.4; aim = undefined; }
      else if (aim !== undefined && t - lastPointer < 4) {
        let d = aim - ship.a;
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        ship.a += Math.max(-dt * 6, Math.min(dt * 6, d));
      }
      ship.thrust = keys.has('ArrowUp', 'KeyW') || pointerThrust;
      if (ship.thrust) {
        const acc = short() * 0.75;
        ship.vx += Math.cos(ship.a) * acc * dt;
        ship.vy += Math.sin(ship.a) * acc * dt;
        if (Math.random() < 0.7) fx.spark(ship.x - Math.cos(ship.a) * 16, ship.y - Math.sin(ship.a) * 16, ['#fbbf24', '#f97316', '#fde047']);
      }
      const drag = Math.pow(0.55, dt);
      ship.vx *= drag;
      ship.vy *= drag;
      const max = short() * 0.75;
      const sp = Math.hypot(ship.vx, ship.vy);
      if (sp > max) { ship.vx *= max / sp; ship.vy *= max / sp; }
      ship.x += ship.vx * dt;
      ship.y += ship.vy * dt;
      wrap(ship);
      ship.shield = Math.max(0, ship.shield - dt);
      if (keys.has('Space') || pointerFire) fire();
    }

    for (const r of rocks) { r.x += r.vx * dt; r.y += r.vy * dt; wrap(r, r.r); }
    for (const s of shots) { s.x += s.vx * dt; s.y += s.vy * dt; s.life -= dt; wrap(s); }
    shots = shots.filter((s) => s.life > 0);

    // Shots against rocks (and the saucer)
    for (const s of [...shots]) {
      if (s.enemy) continue;
      const hit = rocks.find((r) => Math.hypot(r.x - s.x, r.y - s.y) < r.r);
      if (hit) { shots.splice(shots.indexOf(s), 1); breakRock(hit, s); continue; }
      if (saucer && Math.abs(s.x - saucer.x) < 26 && Math.abs(s.y - saucer.y) < 14) {
        shots.splice(shots.indexOf(s), 1);
        session.add(SAUCER_POINTS);
        fx.burst(saucer.x, saucer.y, CONFETTI, 30, 1);
        fx.popup(`+${SAUCER_POINTS}`, saucer.x, saucer.y - 20, '#fde047', 26);
        bannerFor = 1.4;
        stage.banner(true, 'SAUCER DOWN!', `+${SAUCER_POINTS} THROTTLE LIFTED`);
        audio.fanfare();
        saucer = undefined;
      }
    }
    // Chunk against rocks and enemy shots
    if (ship.dead <= 0 && ship.shield <= 0) {
      const hitRock = rocks.find((r) => Math.hypot(r.x - ship.x, r.y - ship.y) < r.r + 11 * podScale());
      const hitShot = shots.find((s) => s.enemy && Math.hypot(s.x - ship.x, s.y - ship.y) < 13 * podScale());
      if (hitRock || hitShot) {
        if (hitRock) breakRock(hitRock, { vx: ship.vx, vy: ship.vy });
        if (hitShot) shots.splice(shots.indexOf(hitShot), 1);
        crash();
        stage.ticker(hitRock ? `Chunk hit ${chunkTag(hitRock.label)}! ${session.lives - 1 > 0 ? `${session.lives - 1} pods left.` : 'That was the last pod.'}` : 'The throttle saucer got Chunk!');
      }
    }

    // The throttle saucer
    saucerIn -= dt * (storm ? 2.2 : 1);
    if (!saucer && saucerIn <= 0 && rocks.length) {
      const fromLeft = Math.random() < 0.5;
      saucer = { x: fromLeft ? -30 : W() + 30, y: 50 + Math.random() * (H() - 100), vx: (fromLeft ? 1 : -1) * short() * 0.22, fireIn: 1.2, wob: 0 };
      saucerIn = Math.max(8, 22 - session.level * 1.5);
      audio.whoosh();
      stage.ticker(storm ? 'STORM: the throttle saucer comes more often while the run is slowing itself down!' : 'A throttle saucer! Shoot it for 500 points.');
    }
    if (saucer) {
      saucer.x += saucer.vx * dt;
      saucer.wob += dt;
      saucer.y += Math.sin(saucer.wob * 2.5) * dt * 40;
      saucer.fireIn -= dt;
      if (saucer.fireIn <= 0 && ship.dead <= 0) {
        saucer.fireIn = Math.max(0.6, 1.6 - session.level * 0.1);
        const a = Math.atan2(ship.y - saucer.y, ship.x - saucer.x) + (Math.random() - 0.5) * 0.35;
        const v = short() * 0.45;
        shots.push({ x: saucer.x, y: saucer.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 2.2, enemy: true });
        audio.clank();
      }
      if (saucer.x < -60 || saucer.x > W() + 60) saucer = undefined;
    }

    if (!rocks.length && ship.dead <= 0) {
      const bonus = 300 * session.level + Math.max(0, Math.round(600 - waveFor * 8));
      session.clear(bonus);
      stage.ticker(`Wave ${session.level} cleared! +${fmtNum(bonus)} (faster clears earn more).`);
    }
    hud();
  };

  const hud = () => {
    session.hud();
    stage.set('rocks', rocks.length ? String(rocks.length) : '—');
    stage.level(`WAVE ${session.level}`);
    stage.bonus(ship.shield > 0 && session.playing, ship.shield > 0 ? '★' : '☆', ship.shield > 0 && session.playing ? `SHIELD ${ship.shield.toFixed(1)}s` : 'SHIELD');
  };

  // ---------------------------------------------------------------- drawing
  const drawRock = (r: Rock) => {
    const [light, mid, dark] = ROCK_FILL[r.kind];
    ctx.save();
    ctx.translate(r.x, r.y);
    ctx.save();
    ctx.rotate(r.a);
    ctx.beginPath();
    r.shape.forEach((k, i) => {
      const ang = (i / r.shape.length) * Math.PI * 2;
      const x = Math.cos(ang) * r.r * k, y = Math.sin(ang) * r.r * k;
      if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    });
    ctx.closePath();
    const g = ctx.createRadialGradient(-r.r * 0.35, -r.r * 0.35, r.r * 0.1, 0, 0, r.r * 1.1);
    g.addColorStop(0, light);
    g.addColorStop(0.55, mid);
    g.addColorStop(1, dark);
    if (r.kind === 'gold' || r.kind === 'running') { ctx.shadowColor = r.kind === 'gold' ? '#fbbf24' : '#38bdf8'; ctx.shadowBlur = 14 + (r.kind === 'running' ? 6 * Math.sin(t * 5 + r.x) : 0); }
    ctx.fillStyle = g;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#09090b';
    ctx.stroke();
    // Craters
    ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
    for (const [cx, cy, cr] of [[0.25, 0.2, 0.18], [-0.3, 0.3, 0.12], [0.05, -0.35, 0.1]] as const) {
      ellipse(ctx, cx * r.r, cy * r.r, cr * r.r, cr * r.r * 0.8);
      ctx.fill();
    }
    if (r.kind === 'armour') {
      ctx.strokeStyle = '#fecaca';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(-r.r * 0.5, -r.r * 0.1);
      ctx.lineTo(-r.r * 0.1, r.r * 0.1);
      ctx.lineTo(r.r * 0.35, -r.r * 0.25);
      ctx.stroke();
    }
    ctx.restore();
    if (r.flash > 0) {
      ctx.globalAlpha = r.flash;
      ctx.fillStyle = '#ffffff';
      ellipse(ctx, 0, 0, r.r * 0.9, r.r * 0.9);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    if (r.r >= 16) {
      ctx.font = `800 ${r.size === 3 ? 11 : 9}px "Courier New", monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.7)';
      ctx.strokeText(chunkTag(r.label), 0, 1);
      ctx.fillStyle = r.kind === 'gold' ? '#fff7d6' : '#ffffff';
      ctx.fillText(chunkTag(r.label), 0, 1);
    }
    ctx.restore();
  };

  const drawShip = () => {
    if (ship.dead > 0 || !session.playing) return;
    if (ship.shield > 0 && ship.shield < 1 && Math.floor(t * 10) % 2) return;
    ctx.save();
    ctx.translate(ship.x, ship.y);
    ctx.scale(podScale(), podScale());
    // The pod: a glass bubble with Chunk inside, a nose cone that shows the heading, and a pipeline nozzle.
    ctx.save();
    ctx.rotate(ship.a);
    if (ship.thrust) {
      const fl = 14 + Math.random() * 10;
      const g = ctx.createLinearGradient(-16, 0, -16 - fl, 0);
      g.addColorStop(0, '#fde047');
      g.addColorStop(1, 'rgba(249, 115, 22, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(-15, -6);
      ctx.lineTo(-16 - fl, 0);
      ctx.lineTo(-15, 6);
      ctx.fill();
    }
    ctx.fillStyle = '#334155';
    rrect(ctx, -20, -6, 8, 12, 3);
    ctx.fill();
    ctx.strokeStyle = '#09090b';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.moveTo(14, -7);
    ctx.lineTo(25, 0);
    ctx.lineTo(14, 7);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    ellipse(ctx, 0, 0, 16, 16);
    ctx.fillStyle = 'rgba(14, 165, 233, 0.18)';
    ctx.fill();
    ctx.strokeStyle = '#7dd3fc';
    ctx.lineWidth = 2;
    ctx.stroke();
    const k = 0.085;
    drawChunk(ctx, 0, 2, k, ship.thrust ? 0.6 : 0.15, 'chew', t);
    ellipse(ctx, -6, -8, 5, 3);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.fill();
    if (ship.shield > 0) {
      ctx.strokeStyle = `rgba(125, 211, 252, ${0.4 + 0.3 * Math.sin(t * 12)})`;
      ctx.lineWidth = 3;
      ellipse(ctx, 0, 0, 24, 24);
      ctx.stroke();
    }
    ctx.restore();
  };

  const drawSaucer = (s: Saucer) => {
    ctx.save();
    ctx.translate(s.x, s.y);
    ctx.shadowColor = '#f43f5e';
    ctx.shadowBlur = 16;
    ellipse(ctx, 0, 2, 26, 9);
    const g = ctx.createLinearGradient(0, -8, 0, 10);
    g.addColorStop(0, '#fda4af');
    g.addColorStop(1, '#9f1239');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#09090b';
    ctx.lineWidth = 2;
    ctx.stroke();
    ellipse(ctx, 0, -5, 11, 8);
    ctx.fillStyle = 'rgba(254, 205, 211, 0.6)';
    ctx.fill();
    ctx.stroke();
    for (let i = -2; i <= 2; i++) {
      ctx.fillStyle = Math.floor(t * 8 + i) % 2 ? '#fde047' : '#fb7185';
      ellipse(ctx, i * 9, 4, 2.2, 2.2);
      ctx.fill();
    }
    drawLabel(ctx, '429', 0, -5, '#881337', 'center', 8);
    ctx.restore();
  };

  const draw = () => {
    if (session.drawDance(ctx, icons)) return;
    const [ox, oy] = fx.offset();
    ctx.save();
    ctx.translate(ox, oy);
    const bg = ctx.createRadialGradient(W() * 0.3, H() * 0.3, 20, W() * 0.5, H() * 0.5, Math.max(W(), H()));
    bg.addColorStop(0, '#1e1b4b');
    bg.addColorStop(0.5, '#0b1026');
    bg.addColorStop(1, '#020309');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W(), H());
    // A far nebula and the stars
    const neb = ctx.createRadialGradient(W() * 0.78, H() * 0.7, 10, W() * 0.78, H() * 0.7, short() * 0.5);
    neb.addColorStop(0, 'rgba(219, 39, 119, 0.18)');
    neb.addColorStop(1, 'rgba(219, 39, 119, 0)');
    ctx.fillStyle = neb;
    ctx.fillRect(0, 0, W(), H());
    for (const s of stars) {
      ctx.globalAlpha = 0.35 + s.z * 0.6 * (0.7 + 0.3 * Math.sin(t * 3 + s.x * 40));
      ctx.fillStyle = '#e0f2fe';
      ctx.fillRect(s.x * W(), s.y * H(), s.z * 2.2, s.z * 2.2);
    }
    ctx.globalAlpha = 1;
    if (!list.length) drawWaiting(ctx, W(), H());
    rocks.forEach(drawRock);
    for (const s of shots) {
      ctx.save();
      ctx.shadowColor = s.enemy ? '#f43f5e' : '#38bdf8';
      ctx.shadowBlur = 10;
      ctx.fillStyle = s.enemy ? '#fb7185' : '#e0f2fe';
      ellipse(ctx, s.x, s.y, s.enemy ? 4 : 3, s.enemy ? 4 : 3);
      ctx.fill();
      ctx.restore();
    }
    if (saucer) drawSaucer(saucer);
    drawShip();
    fx.draw(ctx);
    if (storm && session.playing) drawLabel(ctx, 'STORM IN THE RUN: SAUCERS COME MORE OFTEN', W() - 14, 16, '#fbbf24', 'right');
    drawLabel(ctx, `GOLD ×3 · RUNNING ×1.5 · RED: 2 HITS`, 14, H() - 14, 'rgba(203, 213, 225, 0.6)', 'left', 9);
    drawLevelBanner(ctx, W(), H(), levelBannerFor - 0.4, `WAVE ${session.level}: ${rocks.length} CHUNKS`, session.level === 1 ? 'A HIT SPLITS A ROCK IN TWO' : 'FASTER ROCKS, SOONER SAUCERS');
    ctx.restore();
  };

  // ---------------------------------------------------------------- input
  const keys = heldKeys(stage, (e) => {
    if (session.key(e)) return;
    if ((e.code === 'ShiftLeft' || e.code === 'ShiftRight' || e.code === 'KeyH') && !e.repeat) reroute();
    if (e.code === 'Space' && !e.repeat) fire();
  });
  const pointAt = (e: MouseEvent) => {
    const r = canvas.getBoundingClientRect();
    const x = ((e.clientX - r.left) / Math.max(1, r.width)) * W(), y = ((e.clientY - r.top) / Math.max(1, r.height)) * H();
    aim = Math.atan2(y - ship.y, x - ship.x);
    lastPointer = t;
  };
  stage.listen(canvas, 'mousemove', pointAt);
  stage.listen(canvas, 'contextmenu', (e: Event) => e.preventDefault());
  stage.listen(canvas, 'mousedown', (e: MouseEvent) => {
    audio.wake();
    root.focus({ preventScroll: true });
    if (session.phase === 'dance') { session.skip(); return; }
    pointAt(e);
    if (e.button === 2) pointerThrust = true;
    else { pointerFire = true; fire(); }
  });
  stage.listen(stage.view, 'mouseup', (e: MouseEvent) => { if (e.button === 2) pointerThrust = false; else pointerFire = false; });
  stage.listen(root, 'blur', () => { pointerFire = false; pointerThrust = false; });

  hud();
  stage.loop(update, draw, paused);

  const rocksOf = (id: string) => rocks.filter((r) => r.label === id || r.label.startsWith(id));
  return {
    chunks(next) { list = next; },
    feed(changes: ArcadeChange[]) {
      if (!session.playing) return;
      for (const ch of changes) {
        const mine = rocksOf(ch.id);
        if (ch.kind === 'done') {
          for (const r of mine) { r.kind = 'gold'; r.hp = 1; r.flash = 1; r.events = ch.events ?? r.events; }
          if (mine.length) stage.ticker(`${ch.id} finished in the run: its rock turned gold (×3)!`);
        } else if (ch.kind === 'fail') {
          for (const r of mine) { r.kind = 'armour'; r.hp = 2; r.flash = 1; }
          if (mine.length) stage.ticker(`${ch.id} failed in the run: its rock is armoured (2 hits).`);
        } else if (ch.kind === 'start') {
          for (const r of mine) if (r.kind === 'waiting') { r.kind = 'running'; r.flash = 0.6; }
        } else if (ch.kind === 'split') {
          const big = mine.find((r) => r.size > 1);
          if (big) {
            rocks.splice(rocks.indexOf(big), 1);
            for (const half of splitRock(big)) rocks.push(makeRock(half, big.x, big.y, rockSpeed(half.size)));
            fx.burst(big.x, big.y, ['#c4b5fd', '#ffffff'], 14, 0.6);
            stage.ticker(`${ch.id} was halved in the run: its rock split in two by itself!`);
          }
        }
      }
    },
    status(s: ArcadeStatus) {
      const was = storm;
      storm = !!s.storm;
      if (storm && !was && session.playing) stage.ticker('STORM in the run: Stream is backing up, and the throttle saucer comes more often.');
    },
    setBest(n) { session.setBest(n); },
    stop: () => stage.destroy(),
  };
}
