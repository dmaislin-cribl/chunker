// Chunkman (1.3.133): a maze chase through a data centre, on the arcade kit. Chunk runs the aisles
// between the server racks eating events; four bugs hunt him, each named after a way a chunk goes wrong
// (TIMEOUT, THROTTLE, OOM, RETRY) and each with its own way of hunting (shared/arcade/arcadeMaze.ts). A golden
// chunk lets Chunk fix the bugs for a few seconds; fixed bugs fly back to the repair bay. The run plays
// along: a chunk that finishes in the run drops a golden chunk into the maze, labelled with its id; a
// failed chunk makes a bug angry (faster for a while); a storm in the run speeds every bug up. Clearing
// every event brings Chunk's happy dance and the next maze; three lives, an extra one every 10,000 points.
import type { ArcadeChange, ArcadeChunk, ArcadeStatus } from '../../../shared/arcade/arcade';
import {
  BUGS, bugTarget, canGo, chaseSeconds, chooseDir, corners, DELTA, DOT_POINTS, fixPoints, fixSeconds, mazeFor, OPPOSITE, POWER_POINTS,
  RUN_CHUNK_POINTS, scatterSeconds, speeds, stepCell, type BugKind, type Dir, type Maze,
} from '../../../shared/arcade/arcadeMaze';
import { CONFETTI, drawLevelBanner, Effects, GOLD } from './kit/effects';
import { drawChunk, drawFoodTile, ellipse, ORANGE, ORANGE_LIGHT } from './kit/figures';
import { foodFor, pathIcons, type GameIcon } from './kit/icons';
import { chunkTag, drawLabel, drawWaiting, heldKeys, Session, type ArcadeHandle, type ArcadeOpts } from './kit/session';
import { mountStage, pad4 } from './kit/stage';
import { fmtNum } from '../../lib/format';

type BugState = 'home' | 'exiting' | 'out' | 'eyes';
interface Walker { x: number; y: number; dir: Dir; prog: number }
interface Bug extends Walker { kind: BugKind; color: string; name: string; state: BugState; releaseAt: number; angry: number; wander: [number, number]; homeAt: [number, number] }
interface Golden { x: number; y: number; label: string; ttl: number; run: boolean }
interface Snack { x: number; y: number; ttl: number; points: number }

export interface ChunkmanOpts extends ArcadeOpts {
  /** The run's dataset, for the bonus snack's icon. */
  dataset?: () => string;
}

const LIVES = 3;
const MAX_LIVES = 5;

export function mountChunkman(root: HTMLElement, capraIcons: Record<string, GameIcon>, opts: ChunkmanOpts = {}, paused?: () => boolean): ArcadeHandle {
  const stage = mountStage(root, {
    title: 'CHUNKMAN',
    kicker: 'RUN ARCADE · A MAZE CHASE IN THE DATA CENTRE',
    subtitle: 'EAT EVERY EVENT, DODGE THE BUGS',
    instructions: 'Steer Chunk with <kbd>◀</kbd> <kbd>▲</kbd> <kbd>▼</kbd> <kbd>▶</kbd> or <kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd> &bull; swipe or click a side of the maze to turn<br>Eat a <strong>golden chunk</strong> to fix the bugs for a few seconds. Chunks that finish in the run drop golden chunks into the maze!',
    boxes: [[{ id: 'score', label: 'SCORE', value: '0000' }, { id: 'best', label: 'BEST', value: pad4(opts.best ?? 0), gold: true }], [{ id: 'dots', label: 'EVENTS LEFT', value: '—' }]],
    pips: { id: 'lives', label: 'LIVES', count: MAX_LIVES, glyph: '♥', lives: true },
    bonus: { title: 'FIX MODE', hint: 'A golden chunk lets Chunk fix the bugs: 200, 400, 800, 1,600 points in a row.' },
    banner: { headline: 'ALL BUGS FIXED!', sub: '4 IN A ROW!' },
    controls: '<kbd>◀</kbd> <kbd>▲</kbd> <kbd>▼</kbd> <kbd>▶</kbd> or <kbd>WASD</kbd> steer &bull; <kbd>M</kbd> sound &nbsp;|&nbsp; <strong>MOUSE / TOUCH:</strong> click or swipe to turn',
    ticker: 'The bugs are the ways a chunk goes wrong. Golden chunks let Chunk fix them.',
    ariaLabel: 'Chunkman: a maze chase fed by this run',
  });
  const { ctx, canvas, audio } = stage;
  const icons = pathIcons(capraIcons);
  const fx = new Effects();

  let list: ArcadeChunk[] = [];
  let storm = false;
  let m: Maze = mazeFor(1);
  let dots: boolean[][] = [];
  let left = 0;
  let eatenThisLevel = 0;
  const me: Walker = { x: 0, y: 0, dir: 'left', prog: 0 };
  let want: Dir | undefined;
  let bugs: Bug[] = [];
  let goldens: Golden[] = [];
  let snack: Snack | undefined;
  let snacksGiven = 0;
  let fixFor = 0, fixedInARow = 0;
  let modeT = 0, scatter = true;
  let levelT = 0, readyFor = 0, dyingFor = 0, flashFor = 0, levelBannerFor = 0, bannerFor = 0;
  let t = 0, chomp = 0, chompSound = 0;
  const trail: Array<{ at: number; x: number; y: number }> = [];

  const S = () => Math.max(8, Math.floor(Math.min((stage.W - 24) / m.cols, (stage.H - 34) / m.rows)));
  const origin = () => [Math.floor((stage.W - S() * m.cols) / 2), Math.floor((stage.H - S() * m.rows) / 2) + 8] as const;
  const at = (w: Walker): [number, number] => {
    const [dx, dy] = DELTA[w.dir];
    return [w.x + dx * w.prog, w.y + dy * w.prog];
  };
  const cellOf = (w: Walker): [number, number] => {
    const [x, y] = at(w);
    return [((Math.round(x) % m.cols) + m.cols) % m.cols, Math.round(y)];
  };

  // ---------------------------------------------------------------- levels
  const placeBugs = () => {
    const homes = [m.door, ...m.bay];
    bugs = BUGS.map((b, i) => {
      const [hx, hy] = i === 0 ? [m.door[0], m.door[1] - 1] : homes[i]!;
      return {
        kind: b.kind, color: b.color, name: b.name, x: hx, y: hy, dir: 'left', prog: 0,
        state: i === 0 ? 'out' : 'home', releaseAt: i === 0 ? 0 : Math.max(0.5, (i * 4 - (session.level - 1)) * 0.9),
        angry: 0, wander: corners(m)[i]!, homeAt: [hx, hy],
      };
    });
  };
  const placeChunk = () => {
    me.x = m.start[0];
    me.y = m.start[1];
    me.dir = 'left';
    me.prog = 0;
    want = undefined;
  };
  const startLevel = (level: number) => {
    m = mazeFor(level);
    dots = m.cells.map((row) => row.map((c) => c === 'dot' || c === 'power'));
    left = m.dots;
    eatenThisLevel = 0;
    goldens = [];
    snack = undefined;
    snacksGiven = 0;
    fixFor = 0;
    levelT = 0;
    modeT = 0;
    scatter = true;
    placeChunk();
    placeBugs();
    readyFor = 2;
    levelBannerFor = 2.4;
    fx.clear();
    stage.ticker(`Level ${level}: ${m.name}. Eat all ${m.dots} events. ${level > 1 ? 'The bugs are faster and the golden chunks shorter.' : 'TIMEOUT is already out; the others leave the bay one by one.'}`);
  };
  const session = new Session(stage, {
    title: 'CHUNKMAN', lives: LIVES, maxLives: MAX_LIVES, livesLabel: 'LIVES', extraLifeEvery: 10000,
    startLevel,
    intermission: (level, bonus) => ({ kicker: `★ LEVEL ${level} CLEAR! ★`, title: `${m.name} IS CLEAN! CHUNK'S HAPPY DANCE`, dance: `+${fmtNum(bonus)} LEVEL BONUS & AN EXTRA LIFE!`, next: `GET READY FOR LEVEL ${level + 1}!` }),
  }, opts);

  // ---------------------------------------------------------------- moving
  /** Moves a walker along the grid; `choose` picks the way at each cell centre (undefined = stop). */
  const walk = (w: Walker, cells: number, choose: (w: Walker) => Dir | undefined) => {
    let budget = cells;
    let guard = 0;
    while (budget > 1e-6 && guard++ < 8) {
      if (w.prog === 0) {
        const d = choose(w);
        if (!d) return;
        w.dir = d;
      }
      const step = Math.min(budget, 1 - w.prog);
      w.prog += step;
      budget -= step;
      if (w.prog >= 1 - 1e-6) {
        const [nx, ny] = stepCell(m, w.x, w.y, w.dir);
        w.x = nx;
        w.y = ny;
        w.prog = 0;
      }
    }
  };
  const chunkChoose = (w: Walker): Dir | undefined => {
    if (want && canGo(m, w.x, w.y, want)) return want;
    return canGo(m, w.x, w.y, w.dir) ? w.dir : undefined;
  };

  const eatAt = (x: number, y: number) => {
    if (!dots[y]?.[x]) return;
    dots[y]![x] = false;
    left--;
    eatenThisLevel++;
    const power = m.cells[y]![x] === 'power';
    if (power) {
      session.add(POWER_POINTS);
      startFix(fixSeconds(session.level));
      fx.burst(...px(x, y), GOLD, 16, 0.6);
    } else {
      session.add(DOT_POINTS);
      chompSound += 1;
    }
    if ((eatenThisLevel === 70 || eatenThisLevel === 150) && !snack && snacksGiven < 2) {
      snacksGiven++;
      snack = { x: m.start[0], y: m.door[1] + 2 < m.rows && canGo(m, m.door[0], m.door[1] + 2, 'left') ? m.door[1] + 2 : m.start[1], ttl: 9, points: Math.min(1000, 100 * session.level + 100) };
      stage.ticker(`A ${foodFor(opts.dataset?.() ?? '').label} snack appeared: ${snack.points} points!`);
    }
  };
  const startFix = (secs: number) => {
    fixFor = Math.max(fixFor, secs);
    fixedInARow = 0;
    audio.power();
    for (const b of bugs) if (b.state === 'out' && b.prog > 0) { b.dir = OPPOSITE[b.dir]; b.prog = 1 - b.prog; [b.x, b.y] = stepCell(m, b.x, b.y, OPPOSITE[b.dir]); }
    stage.ticker('FIX MODE! Catch the bugs while they are blue.');
  };
  const px = (x: number, y: number): [number, number] => {
    const [ox, oy] = origin();
    const s = S();
    return [ox + (x + 0.5) * s, oy + (y + 0.5) * s];
  };

  const bugStep = (b: Bug, dt: number) => {
    const sp = speeds(session.level, storm);
    if (b.state === 'home') {
      if (levelT >= b.releaseAt) b.state = 'exiting';
      return;
    }
    const target: [number, number] = b.state === 'exiting' ? [m.door[0], m.door[1] - 1] : b.state === 'eyes' ? [m.door[0], m.door[1] + 1] : [0, 0];
    const fright = fixFor > 0 && b.state === 'out';
    const inTunnel = m.tunnels.includes(b.y) && (b.x < 3 || b.x > m.cols - 4);
    const speed = b.state === 'eyes' ? sp.eyes : fright ? sp.frightened : sp.bug * (b.angry > 0 ? 1.25 : 1) * (inTunnel ? 0.6 : 1);
    walk(b, speed * dt, (w) => {
      const bw = w as Bug;
      if (bw.state === 'exiting' && w.x === m.door[0] && w.y === m.door[1] - 1) bw.state = 'out';
      if (bw.state === 'eyes' && w.x === m.door[0] && w.y === m.door[1] + 1) { bw.state = 'exiting'; audio.whoosh(); }
      const through = bw.state === 'exiting' || bw.state === 'eyes';
      const chunkCell = cellOf(me);
      const old = trail.find((p) => p.at >= t - 2) ?? { x: chunkCell[0], y: chunkCell[1] };
      const goal = bw.state === 'out'
        ? bugTarget(bw.kind, [w.x, w.y], chunkCell, me.dir, [old.x, old.y], scatter && bw.angry <= 0, corners(m)[BUGS.findIndex((x) => x.kind === bw.kind)]!, bw.wander)
        : target;
      if (bw.kind === 'retry' && bw.state === 'out' && Math.random() < 0.08) bw.wander = [1 + Math.floor(Math.random() * (m.cols - 2)), 1 + Math.floor(Math.random() * (m.rows - 2))];
      return chooseDir(m, w.x, w.y, w.dir, goal, fright, Math.random(), through);
    });
  };

  const die = () => {
    dyingFor = 1.6;
    audio.bonk();
    fx.shake(8, 0.4);
    fx.burst(...px(...at(me)), [ORANGE, ORANGE_LIGHT, '#ffffff'], 24, 0.8);
  };

  // ---------------------------------------------------------------- step
  const update = (dt: number) => {
    t += dt;
    fx.step(dt);
    session.step(dt);
    levelBannerFor = Math.max(0, levelBannerFor - dt);
    if (bannerFor > 0) { bannerFor -= dt; if (bannerFor <= 0) stage.banner(false); }
    if (!session.playing) { hud(); return; }
    if (flashFor > 0) {
      flashFor -= dt;
      if (flashFor <= 0) session.clear(500 * session.level);
      hud();
      return;
    }
    if (dyingFor > 0) {
      dyingFor -= dt;
      if (dyingFor <= 0 && !session.lose()) { placeChunk(); placeBugs(); fixFor = 0; readyFor = 1.6; levelT = 0; }
      hud();
      return;
    }
    if (readyFor > 0) { readyFor -= dt; hud(); return; }
    levelT += dt;
    modeT += dt;
    if (modeT >= (scatter ? scatterSeconds(session.level) : chaseSeconds(session.level))) { modeT = 0; scatter = !scatter; }
    fixFor = Math.max(0, fixFor - dt);

    // Chunk
    if (want && me.prog > 0 && want === OPPOSITE[me.dir]) { [me.x, me.y] = stepCell(m, me.x, me.y, me.dir); me.dir = want; me.prog = 1 - me.prog; }
    const before = cellOf(me);
    walk(me, speeds(session.level, storm).chunk * dt, chunkChoose);
    const moving = me.prog > 0 || canGo(m, me.x, me.y, me.dir);
    if (moving) chomp += dt;
    const [cx, cy] = cellOf(me);
    if (cx !== before[0] || cy !== before[1] || me.prog === 0) eatAt(cx, cy);
    if (chompSound > 0 && Math.floor(chomp * 7) !== Math.floor((chomp - dt) * 7)) { audio.paddle(); chompSound = 0; }
    trail.push({ at: t, x: cx, y: cy });
    while (trail.length && trail[0]!.at < t - 2.5) trail.shift();

    // Golden chunks from the run, and the snack
    goldens = goldens.filter((g) => {
      g.ttl -= dt;
      if (Math.hypot(g.x - cx, g.y - cy) < 0.8) {
        session.add(g.run ? RUN_CHUNK_POINTS : POWER_POINTS);
        fx.popup(g.run ? `${chunkTag(g.label)} +${RUN_CHUNK_POINTS}` : `+${POWER_POINTS}`, ...px(g.x, g.y - 0.6), '#fde047', 18);
        startFix(fixSeconds(session.level) * 0.7);
        return false;
      }
      return g.ttl > 0;
    });
    if (snack) {
      snack.ttl -= dt;
      if (Math.hypot(snack.x - cx, snack.y - cy) < 0.8) {
        session.add(snack.points);
        audio.chomp();
        fx.popup(`+${snack.points}`, ...px(snack.x, snack.y - 0.6), '#7dd3fc', 22);
        snack = undefined;
      } else if (snack.ttl <= 0) snack = undefined;
    }

    // Bugs
    for (const b of bugs) {
      b.angry = Math.max(0, b.angry - dt);
      bugStep(b, dt);
      if (b.state !== 'out') continue;
      const [bx, by] = at(b);
      const [mx, my] = at(me);
      if (Math.abs(bx - mx) + Math.abs(by - my) > 0.7) continue;
      if (fixFor > 0) {
        fixedInARow++;
        const p = fixPoints(fixedInARow);
        session.add(p);
        b.state = 'eyes';
        audio.chomp();
        fx.popup(`FIXED! +${p}`, ...px(bx, by - 0.5), '#86efac', 20);
        fx.burst(...px(bx, by), [b.color, '#86efac', '#ffffff'], 18, 0.7);
        if (fixedInARow === 4) { bannerFor = 1.6; stage.banner(true, 'ALL BUGS FIXED!', '4 IN A ROW!'); audio.fanfare(); fx.burst(stage.W / 2, stage.H / 2, CONFETTI, 30); }
      } else {
        die();
        stage.ticker(`${b.name} got Chunk! ${session.lives - 1 > 0 ? `${session.lives - 1} ${session.lives - 1 === 1 ? 'life' : 'lives'} left.` : 'That was the last life.'}`);
        break;
      }
    }
    if (left <= 0 && dyingFor <= 0) {
      flashFor = 1.4;
      audio.fanfare();
      stage.ticker(`${m.name} is clean! Every event eaten.`);
    }
    hud();
  };

  const hud = () => {
    session.hud();
    stage.set('dots', left > 0 ? String(left) : '—');
    stage.level(`LVL ${session.level} • ${m.name}`);
    stage.bonus(fixFor > 0, fixFor > 0 ? '★' : '☆', fixFor > 0 ? `FIX ${Math.ceil(fixFor)}s` : 'FIX MODE');
  };

  // ---------------------------------------------------------------- drawing
  const wallAt = (x: number, y: number) => x < 0 || y < 0 || x >= m.cols || y >= m.rows ? !m.tunnels.includes(y) : m.cells[y]![x] === 'wall';
  const drawMaze = () => {
    const [ox, oy] = origin();
    const s = S();
    const flash = flashFor > 0 && Math.floor(flashFor * 6) % 2 === 0;
    const edge = flash ? '#ffffff' : storm ? '#f59e0b' : '#3b82f6';
    for (let y = 0; y < m.rows; y++) {
      for (let x = 0; x < m.cols; x++) {
        const c = m.cells[y]![x]!;
        const X = ox + x * s, Y = oy + y * s;
        if (c === 'wall') {
          // A rack: a dark cabinet, LEDs that blink, a neon edge where it meets an aisle.
          ctx.fillStyle = '#0b1222';
          ctx.fillRect(X, Y, s, s);
          const h = (x * 73 + y * 151) % 7;
          if (h < 3 && s >= 12) {
            const on = Math.sin(t * (2 + h) + x + y * 3) > 0;
            ctx.fillStyle = on ? (h === 0 ? '#22c55e' : h === 1 ? '#38bdf8' : '#f59e0b') : '#1e293b';
            ctx.fillRect(X + s * 0.25, Y + s * 0.45, Math.max(2, s * 0.12), Math.max(2, s * 0.12));
            ctx.fillRect(X + s * 0.6, Y + s * 0.45, Math.max(2, s * 0.12), Math.max(2, s * 0.12));
          }
          ctx.save();
          ctx.strokeStyle = edge;
          ctx.shadowColor = edge;
          ctx.shadowBlur = 8;
          ctx.lineWidth = 2;
          ctx.beginPath();
          const inset = 2;
          if (!wallAt(x, y - 1)) { ctx.moveTo(X, Y + inset); ctx.lineTo(X + s, Y + inset); }
          if (!wallAt(x, y + 1)) { ctx.moveTo(X, Y + s - inset); ctx.lineTo(X + s, Y + s - inset); }
          if (!wallAt(x - 1, y)) { ctx.moveTo(X + inset, Y); ctx.lineTo(X + inset, Y + s); }
          if (!wallAt(x + 1, y)) { ctx.moveTo(X + s - inset, Y); ctx.lineTo(X + s - inset, Y + s); }
          ctx.stroke();
          ctx.restore();
        } else if (c === 'door') {
          ctx.fillStyle = '#f472b6';
          ctx.fillRect(X, Y + s * 0.42, s, s * 0.16);
        } else if (c === 'bay') {
          ctx.fillStyle = 'rgba(244, 114, 182, 0.08)';
          ctx.fillRect(X, Y, s, s);
        }
        if (dots[y]?.[x]) {
          const cxp = X + s / 2, cyp = Y + s / 2;
          if (c === 'power') drawGoldChunk(cxp, cyp, s * (0.62 + 0.08 * Math.sin(t * 6)), '');
          else {
            ctx.fillStyle = '#7dd3fc';
            ctx.shadowColor = '#38bdf8';
            ctx.shadowBlur = 6;
            ctx.fillRect(cxp - s * 0.08, cyp - s * 0.08, s * 0.16, s * 0.16);
            ctx.shadowBlur = 0;
          }
        }
      }
    }
    if (s >= 14) {
      const [bx, by] = px(m.door[0], m.bay[0]![1]);
      drawLabel(ctx, 'REPAIR BAY', bx, by + s * 0.95, 'rgba(244, 114, 182, 0.7)', 'center', Math.max(7, Math.round(s * 0.32)));
    }
  };

  /** A golden chunk: Chunk's block (with the bite), glowing. */
  const drawGoldChunk = (x: number, y: number, size: number, label: string) => {
    const h = size / 2;
    ctx.save();
    ctx.translate(x, y);
    ctx.shadowColor = '#fbbf24';
    ctx.shadowBlur = 14;
    const g = ctx.createLinearGradient(0, -h, 0, h);
    g.addColorStop(0, '#fef08a');
    g.addColorStop(1, '#f59e0b');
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
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#78350f';
    ctx.stroke();
    ctx.restore();
    if (label) drawLabel(ctx, chunkTag(label), x, y - size * 0.95, '#fde047', 'center', 9);
  };

  const drawBug = (b: Bug) => {
    const [x, y] = px(...at(b));
    const s = S();
    const r = s * 0.42;
    const fright = fixFor > 0 && b.state === 'out';
    const flashing = fright && fixFor < 1.5 && Math.floor(t * 8) % 2 === 0;
    const body = b.state === 'eyes' ? undefined : fright ? (flashing ? '#e2e8f0' : '#1d4ed8') : b.color;
    const [dx, dy] = DELTA[b.dir];
    ctx.save();
    ctx.translate(x, y);
    if (body) {
      // Six legs that scuttle, two feelers, a shell with a seam: a bug.
      const wig = Math.sin(t * 18 + b.x) * 0.25;
      ctx.strokeStyle = fright ? '#93c5fd' : '#0b0814';
      ctx.lineWidth = Math.max(1.2, s * 0.07);
      for (const side of [-1, 1]) for (const k of [-0.5, 0, 0.5]) {
        ctx.beginPath();
        ctx.moveTo(side * r * 0.6, k * r);
        ctx.lineTo(side * r * 1.05, k * r + (k === 0 ? wig : -wig) * r);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(-r * 0.25, -r * 0.8);
      ctx.quadraticCurveTo(-r * 0.4, -r * 1.25, -r * 0.6 + wig * r, -r * 1.3);
      ctx.moveTo(r * 0.25, -r * 0.8);
      ctx.quadraticCurveTo(r * 0.4, -r * 1.25, r * 0.6 - wig * r, -r * 1.3);
      ctx.stroke();
      ctx.shadowColor = body;
      ctx.shadowBlur = b.angry > 0 ? 16 : 8;
      ellipse(ctx, 0, r * 0.1, r * 0.78, r * 0.92);
      ctx.fillStyle = body;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#0b0814';
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.55);
      ctx.lineTo(0, r * 0.95);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
      ctx.stroke();
      ellipse(ctx, -r * 0.3, -r * 0.1, r * 0.18, r * 0.1);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.fill();
    }
    // Eyes look where the bug is going; a fixed bug is only its eyes and a check mark.
    for (const ex of [-0.28, 0.28]) {
      ellipse(ctx, ex * r, -r * 0.45, r * 0.22, r * 0.26);
      ctx.fillStyle = fright ? '#dbeafe' : '#ffffff';
      ctx.fill();
      ellipse(ctx, ex * r + dx * r * 0.09, -r * 0.45 + dy * r * 0.1, r * 0.1, r * 0.12);
      ctx.fillStyle = '#0b0814';
      ctx.fill();
    }
    if (b.angry > 0 && body) {
      ctx.strokeStyle = '#0b0814';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(-r * 0.5, -r * 0.8);
      ctx.lineTo(-r * 0.1, -r * 0.62);
      ctx.moveTo(r * 0.5, -r * 0.8);
      ctx.lineTo(r * 0.1, -r * 0.62);
      ctx.stroke();
    }
    if (b.state === 'eyes') {
      ctx.strokeStyle = '#4ade80';
      ctx.lineWidth = Math.max(2, s * 0.12);
      ctx.beginPath();
      ctx.moveTo(-r * 0.35, r * 0.25);
      ctx.lineTo(-r * 0.05, r * 0.55);
      ctx.lineTo(r * 0.45, r * 0.0);
      ctx.stroke();
    }
    ctx.restore();
  };

  const drawSidebar = () => {
    // The bugs and what each does, beside the maze: everything the game asks of you is on screen.
    const [ox] = origin();
    const w = ox - 18;
    if (w < 120) return;
    let y = 40;
    drawLabel(ctx, 'THE BUGS', 14, y, '#fbbf24', 'left', 12);
    y += 20;
    for (const b of BUGS) {
      ctx.fillStyle = b.color;
      ellipse(ctx, 22, y, 6, 7);
      ctx.fill();
      drawLabel(ctx, b.name, 34, y, '#e2e8f0', 'left', 10);
      y += 13;
      const words = b.how.split(' ');
      let line = '';
      for (const wd of words) {
        if ((line + ' ' + wd).length * 5.6 > w - 20) { drawLabel(ctx, line.trim(), 34, y, '#94a3b8', 'left', 9); y += 11; line = ''; }
        line += ' ' + wd;
      }
      if (line.trim()) { drawLabel(ctx, line.trim(), 34, y, '#94a3b8', 'left', 9); y += 11; }
      y += 8;
    }
    const rx = stage.W - w - 4;
    let ry = 40;
    drawLabel(ctx, 'THE RUN', rx, ry, '#fbbf24', 'left', 12);
    ry += 20;
    const done = list.filter((c) => c.status === 'completed').length;
    for (const line of [`${done} of ${list.length} chunks done`, `${list.filter((c) => c.status === 'running' || c.status === 'launching').length} running`, `${list.filter((c) => c.status === 'failed').length} failed`, storm ? 'STORM: bugs are faster' : 'Calm']) {
      drawLabel(ctx, line, rx, ry, storm && line.startsWith('STORM') ? '#fbbf24' : '#cbd5e1', 'left', 10);
      ry += 14;
    }
    ry += 8;
    drawLabel(ctx, 'Finished chunks drop', rx, ry, '#94a3b8', 'left', 9);
    drawLabel(ctx, 'golden chunks here.', rx, ry + 11, '#94a3b8', 'left', 9);
  };

  const draw = () => {
    if (session.drawDance(ctx, icons)) return;
    const [sx, sy] = fx.offset();
    ctx.save();
    ctx.translate(sx, sy);
    const bg = ctx.createRadialGradient(stage.W / 2, stage.H / 2, 40, stage.W / 2, stage.H / 2, stage.W * 0.7);
    bg.addColorStop(0, '#0d1628');
    bg.addColorStop(1, '#03050b');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, stage.W, stage.H);
    if (!list.length && session.phase === 'ready') drawWaiting(ctx, stage.W, stage.H);
    drawMaze();
    drawSidebar();
    for (const g of goldens) if (g.ttl > 2 || Math.floor(t * 6) % 2) drawGoldChunk(...px(g.x, g.y), S() * 0.8, g.label);
    if (snack && (snack.ttl > 2 || Math.floor(t * 6) % 2)) {
      const [x, y] = px(snack.x, snack.y);
      ctx.save();
      ctx.translate(x, y);
      drawFoodTile(ctx, icons, foodFor(opts.dataset?.() ?? ''), false, S() * 0.95);
      ctx.restore();
    }
    for (const b of bugs) drawBug(b);
    // Chunk: his mouth chomps as he goes; he spins down when a bug gets him.
    const [x, y] = px(...at(me));
    const k = S() / 175;
    if (dyingFor > 0) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate((1.6 - dyingFor) * 8);
      ctx.scale(Math.max(0.05, dyingFor / 1.6), Math.max(0.05, dyingFor / 1.6));
      drawChunk(ctx, 0, 4 * k, k, 1, 'oops', t);
      ctx.restore();
    } else {
      const mouth = me.prog > 0 ? Math.abs(Math.sin(chomp * 11)) : 0.2;
      ctx.save();
      ctx.translate(x, y);
      if (me.dir === 'left') ctx.scale(-1, 1);
      drawChunk(ctx, 0, 4 * k, k, mouth, fixFor > 0 ? 'cheer' : 'chew', t);
      ctx.restore();
    }
    fx.draw(ctx);
    if (readyFor > 0 && session.playing) {
      const [rx, ry] = px(m.start[0], m.door[1] + 2);
      ctx.font = '900 22px Impact, "Arial Black", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#fde047';
      ctx.fillText('READY!', rx, ry);
    }
    drawLevelBanner(ctx, stage.W, stage.H, levelBannerFor - 0.4, `LEVEL ${session.level}: ${m.name}`, `EAT ALL ${m.dots} EVENTS`);
    ctx.restore();
  };

  // ---------------------------------------------------------------- input
  const KEY_DIR: Record<string, Dir> = { ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right' };
  heldKeys(stage, (e) => {
    if (session.key(e)) return;
    const d = KEY_DIR[e.code];
    if (d) want = d;
  });
  let touch: [number, number] | undefined;
  stage.listen(canvas, 'pointerdown', (e: PointerEvent) => {
    audio.wake();
    root.focus({ preventScroll: true });
    if (session.phase === 'dance') { session.skip(); return; }
    touch = [e.clientX, e.clientY];
    // A click turns Chunk toward where it lands.
    const r = canvas.getBoundingClientRect();
    const [mx, my] = px(...at(me));
    const dx = e.clientX - r.left - mx, dy = e.clientY - r.top - my;
    want = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up';
  });
  stage.listen(canvas, 'pointerup', (e: PointerEvent) => {
    if (!touch) return;
    const dx = e.clientX - touch[0], dy = e.clientY - touch[1];
    if (Math.hypot(dx, dy) > 24) want = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up';
    touch = undefined;
  });

  hud();
  stage.loop(update, draw, paused);

  const openCell = (): [number, number] | undefined => {
    const [cx, cy] = cellOf(me);
    for (let tries = 0; tries < 60; tries++) {
      const x = 1 + Math.floor(Math.random() * (m.cols - 2)), y = 1 + Math.floor(Math.random() * (m.rows - 2));
      const c = m.cells[y]![x]!;
      if ((c === 'dot' || c === 'empty' || c === 'power') && Math.hypot(x - cx, y - cy) > 5) return [x, y];
    }
    return undefined;
  };
  return {
    chunks(next) { list = next; },
    feed(changes: ArcadeChange[]) {
      if (!session.playing) return;
      for (const ch of changes) {
        if (ch.kind === 'done' && goldens.length < 4) {
          const c = openCell();
          if (!c) continue;
          goldens.push({ x: c[0], y: c[1], label: ch.id, ttl: 12, run: true });
          audio.whoosh();
          stage.ticker(`${ch.id} finished in the run: a golden chunk dropped into the maze! Eat it to fix the bugs.`);
        } else if (ch.kind === 'fail') {
          const out = bugs.filter((b) => b.state === 'out');
          const b = out[Math.floor(Math.random() * out.length)];
          if (!b) continue;
          b.angry = 6;
          stage.ticker(`${ch.id} failed in the run: ${b.name} is angry and faster for a while!`);
        } else if (ch.kind === 'split') stage.ticker(`${ch.id} was halved in the run, so it takes two smaller searches.`);
      }
    },
    status(s: ArcadeStatus) {
      const was = storm;
      storm = !!s.storm;
      if (storm && !was && session.playing) stage.ticker('STORM in the run: Stream is backing up, and the bugs get faster.');
    },
    setBest(n) { session.setBest(n); },
    stop: () => stage.destroy(),
  };
}
