// Chunkalicious (1.3.77; on the arcade kit since 1.3.131). The Cribl Goat headbutts datasets up to Chunk,
// the app's mascot, who has to catch them with an open mouth. Aim with the mouse or the arrow keys (the
// drift curves the toss), toss with a click or Space while Chunk's mouth is open. Three catches in a row
// bring 15 s of golden datasets; every 2,000 points is a level, with Chunk's happy dance in between, and
// Chunk moves less predictably each level.
//
// Two ways to play it:
// - The Welcome page's Easter egg (no `run`): endless, the food is each Cribl Search dataset kind, and
//   nothing is stored, not even the best score.
// - The Run Arcade (`run`): the Goat tosses the run's own chunks (shared/arcade/arcadeChunkalicious.ts). A chunk
//   that has just finished jumps the queue and comes golden, a failed one comes red, a storm in the run
//   blows the drift harder. Five lives: a bonk or a miss costs one, and at 0 the game is over and the
//   score can go on the shared high-score table (onOver).
import type { ArcadeChange, ArcadeChunk, ArcadeStatus } from '../../../shared/arcade/arcade';
import { rng } from '../../../shared/arcade/arcade';
import { catchPoints, CHUNKALICIOUS_LIVES, nextToss, POINTS_PER_LEVEL, queueChanges, windAmplitude, type Toss } from '../../../shared/arcade/arcadeChunkalicious';
import { CONFETTI, drawLevelBanner, Effects, GOLD } from './kit/effects';
import { drawChunk, drawFoodTile, drawGoat, ellipse, rrect, type ChunkMood } from './kit/figures';
import { foodFor, FOODS, pathIcons, type Food, type GameIcon } from './kit/icons';
import { drawIntermission, INTERMISSION_SECONDS, SKIP_AFTER } from './kit/intermission';
import { Scenery } from './kit/scenery';
import { mountStage, pad4 } from './kit/stage';
import { fmtNum } from '../../lib/format';

const GRAVITY = 920;
const FLIGHT_TIME = 0.66;
const WIND_FORCE = 34;
const FAILED_FOOD: Omit<Food, 'label'> = { id: 'failed', icon: '', color: '#dc2626' };

export interface RunFeed {
  /** The run's dataset(s), for the tiles' labels and icons. */
  dataset: (c: ArcadeChunk) => string;
  /** The top of the shared high-score table (shown as BEST). */
  best?: number;
  onOver?: (score: number, level: number) => void;
}

export interface ChunkaliciousGame {
  chunks(list: ArcadeChunk[]): void;
  feed(changes: ArcadeChange[]): void;
  status(s: ArcadeStatus): void;
  setBest(n: number): void;
  stop(): void;
}

interface FlyingFood { active: boolean; bouncing: boolean; bounceTimer: number; x: number; y: number; z: number; vx: number; vy: number; vz: number; rot: number; vRot: number; item: Food; toss?: Toss }

export function mountChunkalicious(root: HTMLElement, capraIcons: Record<string, GameIcon> = {}, run?: RunFeed, paused?: () => boolean): ChunkaliciousGame {
  const arcade = !!run;
  const stage = mountStage(root, {
    title: 'CHUNKALICIOUS',
    kicker: arcade ? 'RUN ARCADE · FED BY THIS RUN' : 'CRIBL ARCADE EASTER EGG',
    subtitle: arcade ? "THE GOAT TOSSES THIS RUN'S CHUNKS, CHUNK EATS THEM" : 'THE GOAT TOSSES, CHUNK EATS THE DATASETS',
    instructions: `Move the mouse or <kbd>◀</kbd> <kbd>▶</kbd> to aim with the drift &bull; Click or <kbd>SPACE</kbd> when Chunk's mouth is <strong>OPEN!</strong>${arcade ? '<br>Finished chunks come <strong>golden</strong>. A bonk or a miss costs one of your 5 lives.' : ''}`,
    boxes: [[{ id: 'score', label: 'SCORE', value: '0000' }, { id: 'best', label: 'BEST', value: pad4(run?.best ?? 0), gold: true }], ...(arcade ? [[{ id: 'lives', label: 'LIVES', value: '♥'.repeat(CHUNKALICIOUS_LIVES) }]] : []), [{ id: 'wind', label: 'DRIFT', value: 'CALM' }]],
    pips: { id: 'streak', label: 'STREAK (0/3)', count: 3, glyph: '◆' },
    bonus: { title: 'BONUS', hint: 'Land 3 in a row for golden datasets worth 150 points each!' },
    banner: { headline: 'CHUNK-TASTIC!!', sub: '3 IN A ROW! GOLDEN DATASETS INCOMING!' },
    hint: 'Move the mouse to aim the reticle & click to toss, or use ◀ ▶ and SPACE',
    controls: '<strong>MOUSE:</strong> Move left/right to aim &bull; Click anywhere to throw &nbsp;|&nbsp; <strong>KEYBOARD:</strong> <kbd>◀</kbd> <kbd>▶</kbd> or <kbd>A</kbd> <kbd>D</kbd> Aim &bull; <kbd>SPACE</kbd> / <kbd>ENTER</kbd> Throw &bull; <kbd>M</kbd> Sound',
    ticker: arcade ? "Every tile is one of this run's chunks. Toss when Chunk's mouth is OPEN!" : "Line up the yellow reticle with Chunk & toss when Chunk's mouth is OPEN!",
    ariaLabel: arcade ? "Chunkalicious, fed by this run's chunks" : 'Chunkalicious game',
  });
  const { ctx, canvas, audio } = stage;
  const icons = pathIcons(capraIcons);
  const fx = new Effects();
  const scenery = new Scenery();
  const rnd = rng(Date.now() % 100000);

  // Run feed.
  let list: ArcadeChunk[] = [];
  let queue: string[] = [];
  let storm = false;
  let lastToss: string | undefined;

  const state = {
    started: false, over: false, score: 0, best: run?.best ?? 0, level: 1, lives: CHUNKALICIOUS_LIVES, streak: 0,
    bonusAwarded: false, bonusIntroTimer: 0, goldenTimer: 0, levelBannerTimer: 0, time: 0, hasThrown: false,
    wind: 0, windPhase: 0.4, windAmplitude: 8.5,
    intermission: { active: false, timer: 0, fromLevel: 1, toLevel: 2, bonusAwarded: false, musicTimer: 0, noteIndex: 0 },
    chunk: { xNorm: 0.5, yNorm: 0.29, swayPhase: 0, targetXNorm: 0.65, moveDir: 1, patternTimer: 1.2, hesitateTimer: 0, driftPhase: 0, mouthTimer: 0, mouthCycleDuration: 2.75, mouthAnim: 1, isMouthOpen: true, chompTimer: 0, bonkTimer: 0 },
    goat: { throwTimer: 0, cheerTimer: 0, winceTimer: 0 },
    food: { active: false, bouncing: false, bounceTimer: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, rot: 0, vRot: 0, item: FOODS[0]! } as FlyingFood,
    aim: { normX: 0.5, keys: {} as Record<string, boolean> },
  };
  const W = () => stage.W;
  const H = () => stage.H;

  // ---------------------------------------------------------------- geometry
  const goatScale = () => Math.max(4, Math.min(6.5, H() / 95));
  const goatBase = () => ({ x: W() * 0.5 - 4 * goatScale(), y: H() * 0.985 });
  const handPos = () => { const g = goatBase(), s = goatScale(); return { x: g.x + 6 * s, y: g.y - 17.5 * s - 18 }; };
  const chunkScale = () => (H() < 430 ? Math.max(0.88, (H() / 430) * 1.15) : 1.2);
  const hopOffset = () => (state.level < 4 ? 0 : Math.sin(state.chunk.driftPhase) * Math.min(16, 11 + (state.level - 4) * 2));
  const chunkX = () => Math.max(0.2, Math.min(0.8, state.chunk.xNorm)) * W();

  function idealThrow(aimNormX: number) {
    const clamped = Math.max(0.14, Math.min(0.86, aimNormX));
    const hand = handPos();
    const targetY = state.chunk.yNorm * H() + hopOffset() + 12 * chunkScale();
    const vy = (targetY - hand.y - 0.5 * GRAVITY * FLIGHT_TIME * FLIGHT_TIME) / FLIGHT_TIME;
    const vx = (clamped * W() - hand.x) / FLIGHT_TIME;
    const windAccel = state.wind * WIND_FORCE;
    return { vx, vy, vz: 1 / FLIGHT_TIME, landingX: hand.x + vx * FLIGHT_TIME + 0.5 * windAccel * FLIGHT_TIME * FLIGHT_TIME, landingY: targetY };
  }

  // ---------------------------------------------------------------- food
  function nextFood() {
    const c = state.food;
    if (run) {
      const n = nextToss(queue, list, run.dataset, rnd, lastToss);
      queue = n.queue;
      if (n.toss) {
        lastToss = n.toss.id;
        const kind = foodFor(n.toss.dataset);
        c.toss = n.toss;
        c.item = n.toss.failed ? { ...FAILED_FOOD, icon: kind.icon, label: n.toss.label } : { ...kind, label: n.toss.label };
        return;
      }
      delete c.toss;
    }
    let pick = FOODS[Math.floor(Math.random() * FOODS.length)]!;
    if (pick.id === c.item.id) pick = FOODS[(FOODS.indexOf(pick) + 1) % FOODS.length]!;
    c.item = pick;
  }
  function resetFood() {
    const hand = handPos();
    const c = state.food;
    c.active = false;
    c.bouncing = false;
    c.z = 0;
    c.x = hand.x;
    c.y = hand.y;
    c.rot = 0;
    nextFood();
  }
  const isGolden = () => state.goldenTimer > 0 || !!state.food.toss?.golden;

  function fireFood() {
    if (!state.started || state.over || state.intermission.active || state.food.active) return;
    const hand = handPos();
    const shot = idealThrow(state.aim.normX);
    Object.assign(state.food, { active: true, bouncing: false, x: hand.x, y: hand.y, z: 0, vx: shot.vx, vy: shot.vy, vz: shot.vz, rot: 0, vRot: (shot.vx >= 0 ? 1 : -1) * 8 });
    state.goat.throwTimer = 0.35;
    audio.toss();
    if (!state.hasThrown) {
      state.hasThrown = true;
      stage.hint(false);
    }
  }

  // ---------------------------------------------------------------- game flow
  function startGame() {
    audio.wake();
    if (state.over) resetFullGame();
    state.started = true;
    stage.hideCard();
    stage.hint(!state.hasThrown);
    stage.ticker(arcade ? "Every tile is one of this run's chunks. Toss when Chunk's mouth is OPEN!" : "Line up the reticle with Chunk & toss when Chunk's mouth is OPEN!");
    root.focus({ preventScroll: true });
  }

  function resetFullGame() {
    Object.assign(state, { over: false, score: 0, level: 1, lives: CHUNKALICIOUS_LIVES, streak: 0, bonusAwarded: false, bonusIntroTimer: 0, goldenTimer: 0, levelBannerTimer: 0, windAmplitude: windAmplitude(1, storm), windPhase: Math.random() * Math.PI * 2 });
    state.aim.normX = 0.5;
    state.intermission.active = false;
    state.intermission.timer = 0;
    Object.assign(state.chunk, { xNorm: 0.5, yNorm: 0.29, swayPhase: 0, targetXNorm: 0.68, moveDir: 1, patternTimer: 1.2, hesitateTimer: 0, driftPhase: 0, mouthCycleDuration: 2.75 });
    fx.clear();
    stage.banner(false);
    resetFood();
    syncHUD();
    stage.ticker("New game! Reach 2,000 points for Chunk's happy dance and Level 2!");
  }

  function gameOver() {
    state.over = true;
    state.started = false;
    audio.gameOver();
    stage.banner(false);
    stage.card({
      kicker: 'GAME OVER',
      title: 'CHUNKALICIOUS',
      subtitle: `${fmtNum(state.score)} POINTS · LEVEL ${state.level}`,
      lines: [state.score > 0 ? 'Out of lives, and Chunk is full.' : 'Out of lives.', state.score > 0 && state.score >= state.best ? 'A new best! Put your initials on the table below.' : 'A high score goes on the table below.'],
      button: 'PLAY AGAIN',
    });
    run?.onOver?.(state.score, state.level);
  }

  function loseLife() {
    if (!arcade) return;
    state.lives -= 1;
    fx.shake(8, 0.35);
    if (state.lives <= 0) gameOver();
  }

  function syncHUD() {
    stage.set('score', pad4(state.score));
    stage.set('best', pad4(state.best));
    stage.level(`LVL ${state.level} • NEXT: ${state.level * POINTS_PER_LEVEL}`);
    const capped = Math.min(3, state.streak);
    stage.pips(capped, `STREAK (${capped}/3)`);
    if (arcade) stage.set('lives', state.lives > 0 ? '♥'.repeat(state.lives) : '—');
    const abs = Math.abs(Math.round(state.wind));
    stage.set('wind', `${storm ? 'STORM ' : ''}${abs === 0 ? 'CALM' : state.wind > 0 ? `${abs} →` : `← ${abs}`}`);
    if (state.goldenTimer > 0) stage.bonus(true, '★', `GOLDEN: ${Math.ceil(state.goldenTimer)}s (150 PTS)`);
    else if (state.bonusAwarded) stage.bonus(true, '★', 'BONUS UNLOCKED!');
    else stage.bonus(false, '☆', 'BONUS');
  }
  const addScore = (n: number) => {
    state.score += n;
    if (state.score > state.best) state.best = state.score;
  };

  // ---------------------------------------------------------------- intermission and levels
  function startIntermission(nextLvl: number) {
    Object.assign(state.intermission, { active: true, timer: 0, fromLevel: state.level, toLevel: nextLvl, bonusAwarded: false, musicTimer: 0, noteIndex: 0 });
    stage.banner(false);
    stage.ticker("INTERMISSION! Chunk's happy dance, with the Goat on backing vocals!");
    audio.note(0);
  }
  function updateIntermission(dt: number) {
    const im = state.intermission;
    im.timer += dt;
    im.musicTimer += dt;
    if (im.musicTimer >= 0.22) {
      im.musicTimer -= 0.22;
      im.noteIndex += 1;
      audio.note(im.noteIndex);
    }
    // +200 dance bonus mid-intermission (keeps the next 2,000-point milestone fair)
    if (!im.bonusAwarded && im.timer >= 2.2) {
      im.bonusAwarded = true;
      addScore(200);
      syncHUD();
    }
    if (im.timer >= INTERMISSION_SECONDS) finishIntermission();
  }
  function finishIntermission() {
    const next = state.intermission.toLevel;
    state.intermission.active = false;
    state.level = next;
    state.levelBannerTimer = 2.6;
    // Drift stays moderate and Chunk's pace calm and readable
    state.windAmplitude = windAmplitude(next, storm);
    state.chunk.mouthCycleDuration = Math.max(2.25, 2.75 - (next - 1) * 0.1);
    state.chunk.patternTimer = 0.9;
    state.chunk.hesitateTimer = 0;
    state.chunk.targetXNorm = 0.24 + Math.random() * 0.52;
    state.chunk.moveDir = state.chunk.targetXNorm >= state.chunk.xNorm ? 1 : -1;
    syncHUD();
    stage.ticker(next === 2 ? 'LEVEL 2: Chunk pauses and changes direction without warning!' : next === 3 ? 'LEVEL 3: Chunk wanders to random spots, with fake-out steps!' : `LEVEL ${next}: Random wandering plus a gentle figure-8 bob!`);
  }

  function updateChunkMovement(dt: number) {
    const s = state.chunk;
    s.swayPhase += dt * 1.15;
    if (state.level === 1 || !state.started) {
      // Level 1 and the title screen: a smooth, predictable back-and-forth
      s.xNorm = Math.max(0.2, Math.min(0.8, 0.5 + Math.sin(s.swayPhase) * 0.24));
      s.driftPhase = 0;
      return;
    }
    const calm = 0.22 + Math.min(0.04, (state.level - 2) * 0.015);
    if (s.hesitateTimer > 0) {
      s.hesitateTimer = Math.max(0, s.hesitateTimer - dt);
    } else if (state.level === 2) {
      // Level 2: steady walking with unpredictable pauses and direction reversals
      s.patternTimer -= dt;
      if (s.patternTimer <= 0) {
        if (Math.random() < 0.42) {
          s.hesitateTimer = 0.4 + Math.random() * 0.7;
          s.patternTimer = 0.8 + Math.random() * 1.1;
        } else {
          s.moveDir *= -1;
          s.patternTimer = 0.75 + Math.random() * 1.25;
        }
      }
      s.xNorm += s.moveDir * calm * dt;
      if (s.xNorm >= 0.78) { s.xNorm = 0.78; s.moveDir = -1; } else if (s.xNorm <= 0.22) { s.xNorm = 0.22; s.moveDir = 1; }
    } else {
      // Level 3+: waypoint wandering and fake-outs at a calm, aimable pace
      s.patternTimer -= dt;
      if (Math.abs(s.targetXNorm - s.xNorm) < 0.025 || s.patternTimer <= 0) {
        if (Math.random() < 0.3) s.hesitateTimer = 0.4 + Math.random() * 0.65;
        s.targetXNorm = 0.21 + Math.random() * 0.58;
        s.moveDir = s.targetXNorm >= s.xNorm ? 1 : -1;
        s.patternTimer = 1.1 + Math.random() * 1.4;
      } else if (Math.random() < 0.35 * dt) {
        s.moveDir *= -1;
        s.targetXNorm = Math.max(0.21, Math.min(0.79, s.xNorm + s.moveDir * (0.12 + Math.random() * 0.22)));
        s.patternTimer = 0.8 + Math.random() * 1.0;
      }
      s.xNorm = Math.max(0.2, Math.min(0.8, s.xNorm + (s.targetXNorm >= s.xNorm ? 1 : -1) * calm * dt));
    }
    // Level 4+: a gentle, slow vertical figure-8 drift
    if (state.level >= 4) s.driftPhase += dt * 1.85;
  }

  // ---------------------------------------------------------------- step
  function update(dt: number) {
    state.time += dt;
    fx.step(dt);
    if (state.intermission.active) {
      updateIntermission(dt);
      return;
    }
    const keys = state.aim.keys;
    if (keys.ArrowLeft || keys.KeyA) state.aim.normX = Math.max(0.14, state.aim.normX - 0.85 * dt);
    if (keys.ArrowRight || keys.KeyD) state.aim.normX = Math.min(0.86, state.aim.normX + 0.85 * dt);

    state.windPhase += dt * (0.45 + Math.min(0.35, (state.level - 1) * 0.08) + (storm ? 0.25 : 0));
    state.wind = Math.sin(state.windPhase) * state.windAmplitude;
    syncHUD();
    updateChunkMovement(dt);

    // Chunk's mouth rhythm; the drawn mouth eases open and shut
    const s = state.chunk;
    s.mouthTimer = (s.mouthTimer + dt) % s.mouthCycleDuration;
    s.isMouthOpen = s.mouthTimer / s.mouthCycleDuration < 0.63;
    s.mouthAnim += ((s.isMouthOpen && s.chompTimer <= 0 ? 1 : 0) - s.mouthAnim) * Math.min(1, dt * 14);
    const down = (v: number) => Math.max(0, v - dt);
    s.chompTimer = down(s.chompTimer);
    s.bonkTimer = down(s.bonkTimer);
    state.goat.throwTimer = down(state.goat.throwTimer);
    state.goat.cheerTimer = down(state.goat.cheerTimer);
    state.goat.winceTimer = down(state.goat.winceTimer);
    state.levelBannerTimer = down(state.levelBannerTimer);

    if (state.bonusIntroTimer > 0) {
      state.bonusIntroTimer = down(state.bonusIntroTimer);
      if (state.bonusIntroTimer === 0) {
        stage.banner(false);
        state.goldenTimer = 15.0;
        fx.popup('GOLDEN DATASETS! 15s (150 PTS)', W() * 0.5, H() * 0.44, '#fbbf24', 32);
        stage.ticker('GOLDEN DATASETS (15s)! Every catch is worth 150 points!');
      }
    } else if (state.goldenTimer > 0) {
      state.goldenTimer = down(state.goldenTimer);
      if (state.goldenTimer === 0) stage.ticker('Golden bonus over! Land 3 in a row to earn it again!');
    }
    scenery.step(dt, state.wind);

    const c = state.food;
    if (c.active) {
      if (c.bouncing) {
        c.bounceTimer -= dt;
        c.x += c.vx * dt;
        c.y += c.vy * dt;
        c.vy += GRAVITY * dt;
        c.rot += c.vRot * dt;
        if (c.bounceTimer <= 0 || c.y > H() + 40) resetFood();
      } else {
        c.vx += state.wind * WIND_FORCE * dt;
        c.vy += GRAVITY * dt;
        c.x += c.vx * dt;
        c.y += c.vy * dt;
        c.z += c.vz * dt;
        c.rot += c.vRot * dt;
        if (isGolden() && Math.random() < 0.65) fx.spark(c.x, c.y, ['#fde047', '#fbbf24']);
        if (c.z >= 1) {
          c.z = 1;
          checkChunkHit();
        }
      }
    } else {
      const hand = handPos();
      c.x = hand.x;
      c.y = hand.y;
    }
  }

  function checkChunkHit() {
    const c = state.food;
    const scale = chunkScale();
    const mouthX = chunkX();
    const mouthY = state.chunk.yNorm * H() + hopOffset() + 12 * scale;
    const dx = c.x - mouthX;
    const dist = Math.hypot(dx, c.y - mouthY);
    const item = c.item;
    const name = c.toss ? c.toss.id : item.label.toLowerCase();

    if (dist <= 58 * (scale / 1.15) && state.chunk.isMouthOpen) {
      audio.chomp();
      state.streak += 1;
      const golden = isGolden();
      const pts = c.toss ? catchPoints(c.toss, state.goldenTimer > 0) : golden ? 150 : 100;
      addScore(pts);
      state.chunk.chompTimer = 0.55;
      state.goat.cheerTimer = 0.85;
      const cheers = c.toss?.failed ? ['RETRIED', 'FIXED IT', 'NOM ANYWAY'] : golden ? ['GOLDEN', 'GOLD RUSH', 'CHUNKALICIOUS'] : ['YUM', 'OM NOM NOM', 'DELICIOUS'];
      fx.popup(`${cheers[(state.streak - 1) % cheers.length]}! ${c.toss ? c.toss.id.toUpperCase() : item.label} +${pts}`, mouthX, mouthY + 135 * scale, golden ? '#fde047' : c.toss?.failed ? '#fca5a5' : '#4ade80', 28);
      fx.burst(mouthX, mouthY, golden ? GOLD : [item.color, '#fbbf24', '#4ade80', '#ffffff'], golden ? 24 : 18);
      if (state.streak >= 3) {
        audio.fanfare();
        state.bonusAwarded = true;
        state.bonusIntroTimer = 3.6;
        stage.banner(true);
        fx.burst(mouthX - 95, mouthY + 13, CONFETTI, 26);
        fx.burst(mouthX + 95, mouthY + 13, CONFETTI, 26);
        fx.shake(5, 0.3);
        stage.ticker('CHUNK-TASTIC!! 3 in a row! Golden datasets are on the way!');
        state.streak = 0;
      } else {
        stage.ticker(`Chunk ate ${c.toss ? `chunk ${name}` : `the ${name}`}${c.toss?.events !== undefined ? ` (${fmtNum(c.toss.events)} events)` : ''}! +${pts} (${state.streak}/3 streak • Next level at ${state.level * POINTS_PER_LEVEL})`);
      }
      syncHUD();
      resetFood();
      const target = Math.floor(state.score / POINTS_PER_LEVEL) + 1;
      if (target > state.level) startIntermission(target);
    } else if (dist <= 84 * (scale / 1.15)) {
      audio.bonk();
      state.streak = 0;
      state.chunk.bonkTimer = 0.55;
      state.goat.winceTimer = 0.55;
      Object.assign(c, { bouncing: true, bounceTimer: 0.55, vx: (dx >= 0 ? 1 : -1) * 160, vy: -240, vRot: 14 });
      fx.popup('BONK! MOUTH CLOSED!', mouthX, mouthY + 135 * scale, '#f87171', 30);
      fx.burst(c.x, c.y, ['#f87171', '#fb923c', '#ffffff'], 10);
      stage.ticker(arcade ? `BONK! A life gone. Wait for the reticle to turn GREEN ("TOSS!").` : 'BONK! Wait for the reticle to turn GREEN ("TOSS!") when Chunk opens up!');
      loseLife();
      syncHUD();
    } else {
      state.streak = 0;
      state.goat.winceTimer = 0.45;
      audio.whoosh();
      fx.popup('WHOOSH!', c.x, c.y - 16, '#94a3b8', 26);
      stage.ticker(arcade ? 'Missed! A life gone. Lead Chunk slightly and watch the drift curve the toss.' : 'Missed! Lead Chunk slightly and watch the drift curve the toss.');
      loseLife();
      syncHUD();
      resetFood();
    }
  }

  // ---------------------------------------------------------------- drawing
  function drawChunkOnPipeline() {
    const scale = chunkScale();
    const sx = chunkX();
    const sy = state.chunk.yNorm * H() + hopOffset();
    const shakeX = state.chunk.bonkTimer > 0 ? Math.sin(state.time * 55) * 7 : 0;
    const walk = state.level > 1 && state.chunk.hesitateTimer <= 0 ? Math.abs(Math.sin(state.time * 9)) * -3 : Math.sin(state.chunk.swayPhase * 2) * 2;
    const ledgeY = sy + 92 * scale;
    ctx.save();
    const spotR = Math.max(135, 165 * scale);
    const spot = ctx.createRadialGradient(sx, sy + 16, 14, sx, sy + 16, spotR);
    spot.addColorStop(0, 'rgba(254, 240, 138, 0.30)');
    spot.addColorStop(0.55, 'rgba(251, 191, 36, 0.12)');
    spot.addColorStop(1, 'rgba(251, 191, 36, 0)');
    ctx.fillStyle = spot;
    ellipse(ctx, sx, sy + 16, spotR, spotR);
    ctx.fill();
    // The pipeline Chunk walks along
    const ledgeW = W() * 0.68;
    const ledgeX = (W() - ledgeW) * 0.5;
    const lg = ctx.createLinearGradient(0, ledgeY, 0, ledgeY + 24);
    lg.addColorStop(0, '#475569');
    lg.addColorStop(0.35, '#334155');
    lg.addColorStop(1, '#1e293b');
    ctx.fillStyle = lg;
    ctx.strokeStyle = '#09090b';
    ctx.lineWidth = 3;
    rrect(ctx, ledgeX, ledgeY, ledgeW, 24, 12);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'rgba(56, 189, 248, 0.8)';
    for (let i = 0; i < 12; i++) ctx.fillRect(ledgeX + 14 + ((state.time * 80 + i * (ledgeW / 12)) % (ledgeW - 28)), ledgeY + 9, 6, 6);
    ctx.restore();

    const s = state.chunk;
    const mood: ChunkMood = s.chompTimer > 0 ? 'chew' : s.bonkTimer > 0 ? 'oops' : state.bonusIntroTimer > 0 ? 'cheer' : 'idle';
    drawChunk(ctx, sx + shakeX, sy + 12 * scale + walk, scale, s.mouthAnim, mood, state.time);

    // Mouth rhythm bar above Chunk
    const barW = 74 * scale;
    const barX = sx - barW * 0.5;
    const barY = sy + 12 * scale - 108 * scale;
    ctx.fillStyle = 'rgba(9, 9, 11, 0.85)';
    rrect(ctx, barX - 2, barY - 2, barW + 4, 12, 5);
    ctx.fill();
    const frac = s.mouthTimer / s.mouthCycleDuration;
    const left = s.isMouthOpen ? Math.max(0, (0.63 - frac) / 0.63) : Math.max(0, (1.0 - frac) / 0.37);
    ctx.fillStyle = s.isMouthOpen ? '#4ade80' : '#f87171';
    rrect(ctx, barX, barY, barW * left, 8, 3);
    ctx.fill();
    ctx.font = '700 10px "Courier New", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = s.isMouthOpen ? '#4ade80' : '#fca5a5';
    ctx.fillText(s.isMouthOpen ? 'OPEN!' : 'CLOSED', sx, barY - 7);
  }

  function drawTrajectoryAndReticle() {
    if (!state.started || state.food.active) return;
    const hand = handPos();
    const windAccel = state.wind * WIND_FORCE;
    const shot = idealThrow(state.aim.normX);
    const ready = Math.abs(shot.landingX - chunkX()) <= 48 && state.chunk.isMouthOpen;
    const col = ready ? '#4ade80' : '#fbbf24';
    const dots = 13;
    for (let i = 1; i <= dots; i++) {
      const t = (i / dots) * FLIGHT_TIME;
      const r = Math.max(2.5, 6.5 * (1 - (i / dots) * 0.52));
      ctx.fillStyle = ready ? `rgba(74, 222, 128, ${0.88 - i * 0.04})` : `rgba(251, 191, 36, ${0.82 - i * 0.04})`;
      ellipse(ctx, hand.x + shot.vx * t + 0.5 * windAccel * t * t, hand.y + shot.vy * t + 0.5 * GRAVITY * t * t, r, r);
      ctx.fill();
    }
    const rx = shot.landingX, ry = shot.landingY;
    ctx.save();
    ctx.strokeStyle = col;
    ctx.lineWidth = 3;
    ctx.shadowColor = col;
    ctx.shadowBlur = ready ? 16 : 8;
    ellipse(ctx, rx, ry, ready ? 19 : 15, ready ? 19 : 15);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(rx - 25, ry); ctx.lineTo(rx - 9, ry);
    ctx.moveTo(rx + 9, ry); ctx.lineTo(rx + 25, ry);
    ctx.moveTo(rx, ry - 25); ctx.lineTo(rx, ry - 9);
    ctx.moveTo(rx, ry + 9); ctx.lineTo(rx, ry + 25);
    ctx.stroke();
    if (ready) {
      ctx.font = '800 11px "Courier New", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = '#4ade80';
      ctx.fillText('TOSS!', rx, ry + 36);
    }
    ctx.restore();
  }

  function drawGoatNow() {
    const g = goatBase();
    const lean = state.goat.throwTimer > 0 ? -0.22 * Math.sin((state.goat.throwTimer / 0.35) * Math.PI) : 0;
    const hop = state.goat.cheerTimer > 0 ? Math.abs(Math.sin(state.time * 16)) * 12 : Math.abs(Math.sin(state.time * 3.2)) * 2;
    const shake = state.goat.winceTimer > 0 ? Math.sin(state.time * 50) * 4 : 0;
    drawGoat(ctx, icons, g.x + shake, g.y, goatScale(), lean, hop);
  }

  function drawFood() {
    const c = state.food;
    const scale = Math.max(0.4, 1 - c.z * 0.55);
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.rotate(c.rot * 0.35);
    ctx.scale(scale, scale);
    drawFoodTile(ctx, icons, c.item, isGolden(), 46);
    ctx.restore();
    // Name the dataset (or the run's chunk) while it sits on the goat's horns
    if (!c.active && state.started) {
      ctx.font = '800 11px "Courier New", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = c.toss?.golden ? '#fde047' : c.toss?.failed ? '#fca5a5' : '#cbd5e1';
      ctx.fillText(c.toss?.golden ? `★ ${c.item.label} · DONE` : c.toss?.failed ? `${c.item.label} · FAILED` : c.item.label, c.x, c.y - 32);
    }
  }

  function draw() {
    if (state.intermission.active) {
      const im = state.intermission;
      drawIntermission(ctx, W(), H(), icons, im.timer, INTERMISSION_SECONDS, {
        kicker: `★ LEVEL ${im.fromLevel} CLEAR! ★`, title: "INTERMISSION: CHUNK'S HAPPY DANCE", dance: 'HAPPY DANCE!!  +200 BONUS!', next: `GET READY FOR LEVEL ${im.toLevel}!`,
      });
      return;
    }
    const [ox, oy] = fx.offset();
    ctx.save();
    ctx.translate(ox, oy);
    scenery.draw(ctx, W(), H(), state.time, icons);
    drawChunkOnPipeline();
    drawTrajectoryAndReticle();
    drawGoatNow();
    drawFood();
    fx.draw(ctx);
    const sub = state.level === 2 ? 'SURPRISE PAUSES & DIRECTION CHANGES!' : state.level === 3 ? 'RANDOM WANDERING & FAKE-OUT STEPS!' : 'WANDERING + A GENTLE FIGURE-8 BOB!';
    drawLevelBanner(ctx, W(), H(), state.levelBannerTimer, `LEVEL ${state.level}: GO!!`, sub);
    if (arcade && !list.length) {
      ctx.font = '800 13px "Courier New", monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#7dd3fc';
      ctx.fillText('READING THE RUN…', W() / 2, H() * 0.12);
    }
    ctx.restore();
  }

  // ---------------------------------------------------------------- input
  const aimFrom = (clientX: number) => {
    const r = canvas.getBoundingClientRect();
    state.aim.normX = Math.max(0.14, Math.min(0.86, (clientX - r.left) / Math.max(1, r.width)));
  };
  stage.listen(canvas, 'mousemove', (e: MouseEvent) => aimFrom(e.clientX));
  stage.listen(canvas, 'mousedown', (e: MouseEvent) => {
    if (e.button !== 0) return;
    audio.wake();
    if (!state.started) return void startGame();
    if (state.intermission.active) {
      if (state.intermission.timer >= SKIP_AFTER) finishIntermission();
      return;
    }
    aimFrom(e.clientX);
    fireFood();
  });
  // Keys only while the game has focus (it takes it when it opens), so the page's own buttons keep theirs.
  stage.listen(root, 'keydown', (e: KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (t !== root && t.closest?.('button,input,textarea')) return;
    const go = (e.code === 'Space' || e.code === 'Enter') && !e.repeat;
    if (['ArrowLeft', 'ArrowRight', 'Space', 'Enter'].includes(e.code)) e.preventDefault();
    audio.wake();
    state.aim.keys[e.code] = true;
    if (!state.started) { if (go) startGame(); return; }
    if (state.intermission.active) { if (go && state.intermission.timer >= SKIP_AFTER) finishIntermission(); return; }
    if (go) fireFood();
  });
  stage.listen(root, 'keyup', (e: KeyboardEvent) => { state.aim.keys[e.code] = false; });
  stage.listen(root, 'blur', () => { state.aim.keys = {}; });
  stage.onStart(startGame);
  stage.onNewGame(() => { resetFullGame(); startGame(); });

  resetFood();
  syncHUD();
  stage.hint(false);
  stage.loop(update, draw, paused);
  root.focus({ preventScroll: true });

  return {
    chunks(next) {
      const had = list.length;
      list = next;
      if (!had && next.length && !state.food.active) resetFood();
    },
    feed(changes) {
      queue = queueChanges(queue, changes);
      const done = changes.filter((c) => c.kind === 'done');
      const failed = changes.filter((c) => c.kind === 'fail');
      if (state.started && !state.intermission.active) {
        if (done.length) stage.ticker(`${done.map((c) => c.id).join(', ')} finished in the run: ${done.length === 1 ? 'it comes' : 'they come'} golden next!`);
        else if (failed.length) stage.ticker(`${failed.map((c) => c.id).join(', ')} failed in the run: catch ${failed.length === 1 ? 'it' : 'them'} for 75.`);
      }
    },
    status(s) {
      const was = storm;
      storm = !!s.storm;
      if (storm !== was) {
        state.windAmplitude = windAmplitude(state.level, storm);
        if (state.started && storm) stage.ticker('STORM in the run: it is slowing itself down, and the drift blows harder!');
      }
    },
    setBest(n) {
      if (n > state.best) {
        state.best = n;
        syncHUD();
      }
    },
    stop: () => stage.destroy(),
  };
}
