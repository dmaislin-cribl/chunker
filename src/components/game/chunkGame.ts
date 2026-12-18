// @ts-nocheck -- plain browser JavaScript on a canvas, kept close to its first version.
// Chunkalicious (1.3.77), the Welcome page's Easter egg: click the big Chunk.
// The Cribl Goat (Capra's GoatSolid icon) headbutts datasets up to Chunk, the app's mascot, who has to catch
// them with an open mouth. The food is Capra's dataset icons (Lake, Lakehouse, Metrics for cribl_metrics,
// ApiOutlined for Generic HTTP API, Eye for a dataset view) plus an S3 bucket and an Azure Blob drawn here.
// ChunkGameModal reads the icons' paths from the rendered Capra components and passes them in, so they
// follow Capra. mountChunkGame builds the game inside `root` (styles in chunkGame.css, all scoped to .cg-root)
// and returns a function that stops it: the animation loop, sound, and every listener it added. Nothing is
// sent anywhere and nothing is stored, not even the best score.

/** An icon's outline: its SVG path and viewBox, as the Capra icon renders it. */
export interface GameIcon {
  d: string;
  viewBox: string;
  rule?: 'nonzero' | 'evenodd';
}

/** The Capra icons the game draws (ChunkGameModal renders these and reads their paths). */
export const GAME_ICON_NAMES = ['GoatSolid', 'Lake', 'Lakehouse', 'Metrics', 'ApiOutlined', 'Eye'] as const;

// The two dataset kinds Capra has no icon for, in the same 20 × 20 grid.
const OWN_ICONS: Record<string, GameIcon> = {
  bucket: {
    viewBox: '0 0 20 20',
    rule: 'evenodd',
    d: 'M2.5 4.25A1.75 1.75 0 0 1 4.25 2.5h11.5a1.75 1.75 0 0 1 1.75 1.75v.75h-15zM3.1 6.5h13.8l-1.6 9.9A2 2 0 0 1 13.33 18H6.67a2 2 0 0 1-1.97-1.6zM4.35 10.25h11.3l-.24 1.5H4.6z',
  },
  blob: {
    viewBox: '0 0 20 20',
    rule: 'evenodd',
    d: 'M5.75 17a4.25 4.25 0 0 1-.6-8.46 5.25 5.25 0 0 1 10.15-1.3A4.5 4.5 0 0 1 14.75 17zM6.9 12.9a1.15 1.15 0 1 0 2.3 0 1.15 1.15 0 1 0-2.3 0zM10.8 12.9a1.15 1.15 0 1 0 2.3 0 1.15 1.15 0 1 0-2.3 0z',
  },
};

// What Chunk is fed: each Cribl Search dataset kind, with the label shown when it lands.
const FOODS = [
  { id: 'lake', label: 'LAKE', icon: 'Lake', color: '#2563eb' },
  { id: 'lakehouse', label: 'LAKEHOUSE', icon: 'Lakehouse', color: '#0d9488' },
  { id: 's3', label: 'S3 BUCKET', icon: 'bucket', color: '#ea580c' },
  { id: 'blob', label: 'AZURE BLOB', icon: 'blob', color: '#0284c7' },
  { id: 'http', label: 'HTTP API', icon: 'ApiOutlined', color: '#7c3aed' },
  { id: 'metrics', label: 'CRIBL_METRICS', icon: 'Metrics', color: '#16a34a' },
  { id: 'view', label: 'DATASET VIEW', icon: 'Eye', color: '#db2777' },
];

const MARKUP = `
  <header>
    <div class="header-left">
      <span data-cg="levelBadge" class="tag-level font-mono-retro">LVL 1 &bull; NEXT: 2000</span>
      <h1 class="game-title font-comic">CHUNKALICIOUS</h1>
    </div>
    <div class="header-center">
      <div class="hud-box">
        <div>
          <div class="hud-label font-mono-retro">SCORE</div>
          <div data-cg="scoreText" class="hud-value font-mono-retro">0000</div>
        </div>
        <div class="hud-divider">
          <div class="hud-label font-mono-retro">BEST</div>
          <div data-cg="bestText" class="hud-value gold font-mono-retro">0000</div>
        </div>
      </div>
      <div class="hud-box streak-box">
        <div class="hud-label font-mono-retro">STREAK (<span data-cg="streakLabel">0/3</span>)</div>
        <div class="streak-pips">
          <span class="streak-pip">◆</span><span class="streak-pip">◆</span><span class="streak-pip">◆</span>
        </div>
      </div>
      <div class="hud-box wind-box">
        <span data-cg="windIcon" class="wind-icon" aria-hidden="true">≋</span>
        <div>
          <div class="wind-label font-mono-retro">DRIFT</div>
          <div data-cg="windText" class="hud-value font-mono-retro" style="font-size: 13px;">CALM</div>
        </div>
      </div>
      <div data-cg="bonusBadge" class="bonus-badge font-mono-retro" title="Land 3 in a row for golden datasets worth 150 points each!">
        <span data-cg="bonusIcon" aria-hidden="true">☆</span>
        <span data-cg="bonusTitle">BONUS</span>
      </div>
    </div>
    <div class="header-right">
      <button type="button" data-cg="muteBtn" class="btn-icon" title="Toggle Sound (M)" aria-label="Toggle sound"><span data-cg="muteIcon">🔊</span></button>
      <button type="button" data-cg="resetBtn" class="btn-reset font-mono-retro" title="Start a New Game">NEW GAME</button>
    </div>
  </header>
  <div data-cg="canvasContainer" class="cg-stage">
    <canvas data-cg="gameCanvas" aria-label="Chunkalicious game"></canvas>
    <div class="crt-scanlines"></div>
    <div data-cg="startScreen" class="cg-start">
      <div class="start-card">
        <div class="start-kicker font-mono-retro">CRIBL ARCADE EASTER EGG</div>
        <h2 class="start-logo font-comic">CHUNKALICIOUS</h2>
        <div class="start-subtitle font-mono-retro">THE GOAT TOSSES, CHUNK EATS THE DATASETS</div>
        <p class="start-instructions">
          Move the mouse or <kbd>◀</kbd> <kbd>▶</kbd> to aim with the drift &bull; Click or <kbd>SPACE</kbd> when Chunk's mouth is <strong>OPEN!</strong>
        </p>
        <button type="button" data-cg="startGameBtn" class="btn-start-game font-comic">▶ START GAME</button>
        <div class="start-press-hint font-mono-retro">OR PRESS ENTER / SPACE TO PLAY</div>
      </div>
    </div>
    <div data-cg="celebrationBanner" class="cg-banner">
      <div class="banner-card">
        <div class="banner-headline font-comic">CHUNK-TASTIC!!</div>
        <div class="banner-sub font-mono-retro">3 IN A ROW! GOLDEN DATASETS INCOMING!</div>
      </div>
    </div>
    <div data-cg="readyBanner" class="cg-ready">Move the mouse to aim the reticle &amp; click to toss, or use ◀ ▶ and SPACE</div>
  </div>
  <footer>
    <div class="controls-hint">
      <strong>MOUSE:</strong> Move left/right to aim &bull; Click anywhere to throw
      &nbsp;|&nbsp;
      <strong>KEYBOARD:</strong> <kbd>◀</kbd> <kbd>▶</kbd> or <kbd>A</kbd> <kbd>D</kbd> Aim &bull; <kbd>SPACE</kbd> / <kbd>ENTER</kbd> Throw
    </div>
    <div data-cg="statusTicker" class="cg-ticker">Line up the yellow reticle with Chunk &amp; toss when Chunk's mouth is OPEN!</div>
  </footer>
`;

const EDGE = '#FFE9C7'; // Chunk's outline on dark pages (App.css body.dark .chunk)
const INK = '#2B1A0E'; // face details on the orange body

/** Builds the game in `root` and starts it. Returns the function that stops it and removes it. */
export function mountChunkGame(root: HTMLElement, capraIcons: Record<string, GameIcon> = {}): () => void {
  root.classList.add('cg-root');
  root.innerHTML = MARKUP;
  root.tabIndex = 0;
  const $ = (id) => root.querySelector(`[data-cg="${id}"]`);
  let stopped = false;
  let rafId = 0;
  const cleanups = [];
  const listen = (target, type, fn, opts) => {
    target.addEventListener(type, fn, opts);
    cleanups.push(() => target.removeEventListener(type, fn, opts));
  };

  // Icons as Path2D, scaled from their viewBox when drawn.
  const ICONS = {};
  for (const [name, ic] of Object.entries({ ...capraIcons, ...OWN_ICONS })) {
    try {
      const vb = String(ic.viewBox || '0 0 20 20').split(/[\s,]+/).map(Number);
      ICONS[name] = { path: new Path2D(ic.d), x: vb[0] || 0, y: vb[1] || 0, w: vb[2] || 20, h: vb[3] || 20, rule: ic.rule === 'evenodd' ? 'evenodd' : 'nonzero' };
    } catch {
      // A path the browser can't read: that food falls back to its label.
    }
  }
  // Chunk's block, with the bite out of its corner (src/components/ChunkMascot.tsx).
  const CHUNK_BODY = new Path2D('M -62 -70 H 22 A 22 22 0 0 0 44 -48 A 20 20 0 0 0 70 -30 V 52 A 18 18 0 0 1 52 70 H -52 A 18 18 0 0 1 -70 52 V -52 A 18 18 0 0 1 -62 -70 Z');

  // =========================================================
  // 1. SAFE WEB AUDIO RETRO SYNTHESIZER
  // =========================================================
  function ArcadeSynth() {
    this.ctx = null;
    this.muted = false;
  }

  ArcadeSynth.prototype.wake = function () {
    if (stopped) return;
    try {
      if (!this.ctx) {
        var AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) this.ctx = new AudioCtx();
      }
      if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
    } catch {
      // Ignore audio context restrictions in sandboxed frames
    }
  };

  ArcadeSynth.prototype.toggleMute = function () {
    this.muted = !this.muted;
    return this.muted;
  };

  ArcadeSynth.prototype.tone = function (type, f0, f1, t0, dur, vol) {
    var now = this.ctx.currentTime;
    var osc = this.ctx.createOscillator();
    var gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, now + t0);
    if (f1) osc.frequency.exponentialRampToValueAtTime(f1, now + t0 + dur * 0.9);
    gain.gain.setValueAtTime(vol, now + t0);
    gain.gain.exponentialRampToValueAtTime(0.001, now + t0 + dur);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now + t0);
    osc.stop(now + t0 + dur);
  };

  ArcadeSynth.prototype.play = function (fn) {
    if (this.muted) return;
    try {
      this.wake();
      if (this.ctx) fn(this);
    } catch {}
  };

  ArcadeSynth.prototype.playThrow = function () {
    this.play((a) => a.tone('triangle', 190, 520, 0, 0.18, 0.16));
  };

  ArcadeSynth.prototype.playChompAndCoin = function () {
    this.play((a) => {
      a.tone('square', 150, 60, 0, 0.09, 0.13);
      a.tone('square', 195, 60, 0.1, 0.09, 0.13);
      a.tone('square', 987.77, 0, 0.18, 0.07, 0.12);
      a.tone('square', 1318.51, 0, 0.25, 0.2, 0.12);
    });
  };

  ArcadeSynth.prototype.playBonk = function () {
    this.play((a) => a.tone('sawtooth', 165, 48, 0, 0.25, 0.18));
  };

  ArcadeSynth.prototype.playFanfare = function () {
    this.play((a) => {
      var notes = [[392.0, 0, 0.11], [523.25, 0.12, 0.11], [659.25, 0.24, 0.11], [783.99, 0.36, 0.22], [659.25, 0.6, 0.11], [783.99, 0.72, 0.4]];
      for (var i = 0; i < notes.length; i++) a.tone('square', notes[i][0], 0, notes[i][1], notes[i][2], 0.13);
    });
  };

  var audio = new ArcadeSynth();

  // =========================================================
  // 2. DOM & CANVAS SIZING
  // =========================================================
  var container = $('canvasContainer');
  var canvas = $('gameCanvas');
  var ctx = canvas.getContext('2d');

  var scoreText = $('scoreText');
  var bestText = $('bestText');
  var levelBadge = $('levelBadge');
  var streakLabel = $('streakLabel');
  var streakPips = root.querySelectorAll('.streak-pip');
  var windText = $('windText');
  var bonusBadge = $('bonusBadge');
  var bonusIcon = $('bonusIcon');
  var bonusTitle = $('bonusTitle');
  var celebrationBanner = $('celebrationBanner');
  var readyBanner = $('readyBanner');
  var startScreen = $('startScreen');
  var startGameBtn = $('startGameBtn');
  var statusTicker = $('statusTicker');
  var muteBtn = $('muteBtn');
  var muteIcon = $('muteIcon');
  var resetBtn = $('resetBtn');

  var W = 960;
  var H = 540;

  function resizeCanvas() {
    if (!container || !canvas || !ctx) return;
    var rect = container.getBoundingClientRect();
    var nextW = (container.clientWidth > 0 ? container.clientWidth : Math.floor(rect.width)) || 960;
    var nextH = (container.clientHeight > 0 ? container.clientHeight : Math.floor(rect.height)) || 540;
    if (nextW <= 0 || nextH <= 0) return;
    W = nextW;
    H = nextH;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(W * dpr);
    canvas.height = Math.floor(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  if (typeof ResizeObserver !== 'undefined') {
    var ro = new ResizeObserver(function () {
      resizeCanvas();
    });
    ro.observe(container);
    cleanups.push(() => ro.disconnect());
  }
  listen(window, 'resize', resizeCanvas);

  // =========================================================
  // 3. GAME STATE & PHYSICS CONSTANTS
  // =========================================================
  var GRAVITY = 920;
  var FLIGHT_TIME = 0.66;
  var WIND_FORCE = 34;
  var POINTS_PER_LEVEL = 2000;

  var state = {
    started: false,
    score: 0,
    best: 0,
    level: 1,
    streak: 0,
    bonusAwarded: false,
    bonusIntroTimer: 0,
    goldenTimer: 0,
    levelBannerTimer: 0,
    time: 0,
    hasThrown: false,
    wind: 0,
    windPhase: 0.4,
    windAmplitude: 8.5,
    intermission: { active: false, timer: 0, duration: 5.5, fromLevel: 1, toLevel: 2, bonusAwarded: false, musicTimer: 0, noteIndex: 0 },
    // Chunk, who catches: moves along the pipeline at the top.
    chunk: {
      xNorm: 0.5, yNorm: 0.29, swayPhase: 0, targetXNorm: 0.65, moveDir: 1, patternTimer: 1.2, hesitateTimer: 0, driftPhase: 0,
      mouthTimer: 0, mouthCycleDuration: 2.75, mouthOpenRatio: 1, mouthAnim: 1, isMouthOpen: true, chompTimer: 0, bonkTimer: 0,
    },
    // The Cribl Goat, who throws.
    goat: { throwTimer: 0, cheerTimer: 0, winceTimer: 0 },
    food: { active: false, bouncing: false, bounceTimer: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, rot: 0, vRot: 0, item: FOODS[0] },
    aim: { normX: 0.5, keys: {} },
    popups: [],
    particles: [],
    cables: [],
    racks: [],
    bits: [],
  };

  function buildScenery() {
    state.cables = [];
    for (var i = 0; i < 7; i++) state.cables.push({ x1: (i * 0.17) % 1, x2: ((i * 0.17) % 1) + 0.12 + (i % 3) * 0.05, sag: 26 + ((i * 23) % 40), hue: ['#1e3a5f', '#26406b', '#1f2f4d'][i % 3] });
    state.racks = [{ xNorm: 0.05 }, { xNorm: 0.95 }];
    state.bits = [];
    for (var d = 0; d < 24; d++) {
      state.bits.push({ xNorm: Math.random(), yNorm: Math.random() * 0.78, size: 1.5 + Math.random() * 2.5, speed: 0.015 + Math.random() * 0.025 });
    }
  }

  function goatScale() {
    return Math.max(4, Math.min(6.5, H / 95));
  }

  function goatBase() {
    return { x: W * 0.5 - 4 * goatScale(), y: H * 0.985 };
  }

  /** Where the food sits before a toss: on the goat's horns. */
  function getGoatHandPos() {
    var g = goatBase();
    var s = goatScale();
    return { x: g.x + 6 * s, y: g.y - 17.5 * s - 18 };
  }

  function getChunkScale() {
    if (H < 430) return Math.max(0.88, (H / 430) * 1.15);
    return 1.2;
  }

  function getChunkHopOffset() {
    if (state.level < 4) return 0;
    var driftAmp = Math.min(16, 11 + (state.level - 4) * 2);
    return Math.sin(state.chunk.driftPhase) * driftAmp;
  }

  // =========================================================
  // 4. CONSTANT IDEAL PARABOLIC TRAJECTORY (NO POWER BAR)
  // =========================================================
  function calculateIdealThrow(aimNormX) {
    var clampedNorm = Math.max(0.14, Math.min(0.86, aimNormX));
    var hand = getGoatHandPos();
    var targetMouthY = state.chunk.yNorm * H + getChunkHopOffset() + 12 * getChunkScale();
    var initialTargetX = clampedNorm * W;
    var deltaY = targetMouthY - hand.y;
    var vy = (deltaY - 0.5 * GRAVITY * FLIGHT_TIME * FLIGHT_TIME) / FLIGHT_TIME;
    var vx = (initialTargetX - hand.x) / FLIGHT_TIME;
    var vz = 1 / FLIGHT_TIME;
    var windAccelX = state.wind * WIND_FORCE;
    var landingX = hand.x + vx * FLIGHT_TIME + 0.5 * windAccelX * FLIGHT_TIME * FLIGHT_TIME;
    return { vx: vx, vy: vy, vz: vz, landingX: landingX, landingY: targetMouthY };
  }

  function fireFood() {
    if (!state.started || state.intermission.active || state.food.active) return;
    var hand = getGoatHandPos();
    var shot = calculateIdealThrow(state.aim.normX);
    var c = state.food;
    c.active = true;
    c.bouncing = false;
    c.x = hand.x;
    c.y = hand.y;
    c.z = 0;
    c.vx = shot.vx;
    c.vy = shot.vy;
    c.vz = shot.vz;
    c.rot = 0;
    c.vRot = (shot.vx >= 0 ? 1 : -1) * 8;
    state.goat.throwTimer = 0.35;
    audio.playThrow();
    if (!state.hasThrown) {
      state.hasThrown = true;
      readyBanner.style.opacity = '0';
    }
  }

  function nextFood(prev) {
    var pick = FOODS[Math.floor(Math.random() * FOODS.length)];
    if (pick === prev) pick = FOODS[(FOODS.indexOf(pick) + 1) % FOODS.length];
    return pick;
  }

  function resetFood() {
    var hand = getGoatHandPos();
    var c = state.food;
    c.active = false;
    c.bouncing = false;
    c.z = 0;
    c.x = hand.x;
    c.y = hand.y;
    c.rot = 0;
    c.item = nextFood(c.item);
  }

  function startGame() {
    audio.wake();
    state.started = true;
    startScreen.classList.add('hidden');
    readyBanner.style.opacity = state.hasThrown ? '0' : '1';
    statusTicker.textContent = "Line up the reticle with Chunk & toss when Chunk's mouth is OPEN!";
    root.focus({ preventScroll: true });
  }

  // =========================================================
  // 5. INPUT CONTROLS (Mouse Aim + Click, or Arrows + Space)
  // =========================================================
  function updateAimFromClientX(clientX) {
    var rect = canvas.getBoundingClientRect();
    var width = Math.max(1, rect.width);
    var relX = (clientX - rect.left) / width;
    state.aim.normX = Math.max(0.14, Math.min(0.86, relX));
  }

  listen(canvas, 'mousemove', function (e) {
    updateAimFromClientX(e.clientX);
  });

  listen(canvas, 'mousedown', function (e) {
    if (e.button !== 0) return;
    audio.wake();
    if (!state.started) {
      startGame();
      return;
    }
    if (state.intermission.active) {
      if (state.intermission.timer >= 1.5) finishIntermission();
      return;
    }
    updateAimFromClientX(e.clientX);
    if (!state.food.active) fireFood();
  });

  // Keys only while the game has focus (it takes it when it opens), so the panel's own buttons keep theirs.
  listen(root, 'keydown', function (e) {
    if (e.target !== root && e.target.closest && e.target.closest('button')) return;
    if (e.code === 'ArrowLeft' || e.code === 'ArrowRight' || e.code === 'Space' || e.code === 'Enter') e.preventDefault();
    audio.wake();
    state.aim.keys[e.code] = true;
    if (!state.started) {
      if ((e.code === 'Space' || e.code === 'Enter') && !e.repeat) startGame();
      return;
    }
    if (state.intermission.active) {
      if ((e.code === 'Space' || e.code === 'Enter') && !e.repeat && state.intermission.timer >= 1.5) finishIntermission();
      return;
    }
    if ((e.code === 'Space' || e.code === 'Enter') && !e.repeat && !state.food.active) fireFood();
    if (e.code === 'KeyM' && !e.repeat) {
      var muted = audio.toggleMute();
      muteIcon.textContent = muted ? '🔇' : '🔊';
    }
  });

  listen(root, 'keyup', function (e) {
    state.aim.keys[e.code] = false;
  });
  listen(root, 'blur', function () {
    state.aim.keys = {};
  });

  listen(startGameBtn, 'click', function (e) {
    e.stopPropagation();
    startGame();
  });

  listen(muteBtn, 'click', function () {
    var muted = audio.toggleMute();
    muteIcon.textContent = muted ? '🔇' : '🔊';
    root.focus({ preventScroll: true });
  });

  listen(resetBtn, 'click', function () {
    resetFullGame();
    startGame();
  });

  // =========================================================
  // 6. HUD SYNC & VISUAL POPUPS
  // =========================================================
  function padScore(num) {
    var s = String(Math.max(0, Math.floor(num)));
    while (s.length < 4) s = '0' + s;
    return s;
  }

  function syncHUD() {
    scoreText.textContent = padScore(state.score);
    bestText.textContent = padScore(state.best);
    levelBadge.textContent = 'LVL ' + state.level + ' • NEXT: ' + state.level * POINTS_PER_LEVEL;
    var cappedStreak = Math.min(3, state.streak);
    streakLabel.textContent = cappedStreak + '/3';
    for (var i = 0; i < streakPips.length; i++) streakPips[i].classList.toggle('active', i < cappedStreak);
    var absWind = Math.abs(Math.round(state.wind));
    windText.textContent = absWind === 0 ? 'CALM' : state.wind > 0 ? absWind + ' →' : '← ' + absWind;
    if (state.goldenTimer > 0) {
      bonusBadge.classList.add('unlocked');
      bonusIcon.textContent = '★';
      bonusTitle.textContent = 'GOLDEN: ' + Math.ceil(state.goldenTimer) + 's (150 PTS)';
    } else if (state.bonusAwarded) {
      bonusBadge.classList.add('unlocked');
      bonusIcon.textContent = '★';
      bonusTitle.textContent = 'BONUS UNLOCKED!';
    } else {
      bonusBadge.classList.remove('unlocked');
      bonusIcon.textContent = '☆';
      bonusTitle.textContent = 'BONUS';
    }
  }

  function addPopup(text, x, y, color, size) {
    state.popups.push({ text: text, x: x, y: y, color: color || '#fbbf24', size: size || 34, life: 1.05, maxLife: 1.05 });
  }

  function spawnBurst(x, y, colors, count) {
    for (var i = 0; i < count; i++) {
      var angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      var speed = 90 + Math.random() * 210;
      state.particles.push({
        x: x, y: y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 60,
        color: colors[i % colors.length], size: 5 + Math.random() * 6, life: 0.75 + Math.random() * 0.4, maxLife: 1.15,
      });
    }
  }

  function resetFullGame() {
    state.score = 0;
    state.level = 1;
    state.streak = 0;
    state.bonusAwarded = false;
    state.bonusIntroTimer = 0;
    state.goldenTimer = 0;
    state.levelBannerTimer = 0;
    state.windAmplitude = 8.5;
    state.windPhase = Math.random() * Math.PI * 2;
    state.aim.normX = 0.5;
    state.intermission.active = false;
    state.intermission.timer = 0;
    var s = state.chunk;
    s.xNorm = 0.5;
    s.yNorm = 0.29;
    s.swayPhase = 0;
    s.targetXNorm = 0.68;
    s.moveDir = 1;
    s.patternTimer = 1.2;
    s.hesitateTimer = 0;
    s.driftPhase = 0;
    s.mouthCycleDuration = 2.75;
    state.popups = [];
    state.particles = [];
    celebrationBanner.classList.remove('visible');
    resetFood();
    syncHUD();
    statusTicker.textContent = "New game! Reach 2,000 points for Chunk's happy dance and Level 2!";
  }

  // =========================================================
  // 7. INTERMISSION & LEVEL PROGRESSION
  // =========================================================
  var MELODY = [523.25, 659.25, 783.99, 659.25, 587.33, 698.46, 880.0, 698.46, 523.25, 659.25, 783.99, 1046.5, 987.77, 880.0, 783.99, 659.25];

  function playIntermissionNote(idx) {
    audio.play((a) => a.tone('square', MELODY[idx % MELODY.length], 0, 0, 0.15, 0.09));
  }

  function startIntermission(nextLvl) {
    var im = state.intermission;
    im.active = true;
    im.timer = 0;
    im.fromLevel = state.level;
    im.toLevel = nextLvl;
    im.bonusAwarded = false;
    im.musicTimer = 0;
    im.noteIndex = 0;
    celebrationBanner.classList.remove('visible');
    statusTicker.textContent = "INTERMISSION! Chunk's happy dance, with the Goat on backing vocals!";
    playIntermissionNote(0);
  }

  function updateIntermission(dt) {
    var im = state.intermission;
    im.timer += dt;
    im.musicTimer += dt;
    if (im.musicTimer >= 0.22) {
      im.musicTimer -= 0.22;
      im.noteIndex += 1;
      playIntermissionNote(im.noteIndex);
    }
    // +200 dance bonus mid-intermission (keeps the next 2,000-point milestone fair)
    if (!im.bonusAwarded && im.timer >= 2.2) {
      im.bonusAwarded = true;
      state.score += 200;
      if (state.score > state.best) state.best = state.score;
      syncHUD();
    }
    if (im.timer >= im.duration) finishIntermission();
  }

  function finishIntermission() {
    var nextLvl = state.intermission.toLevel;
    state.intermission.active = false;
    state.level = nextLvl;
    state.levelBannerTimer = 2.6;
    // Drift stays moderate (-12 to +12) and Chunk's pace calm and readable
    state.windAmplitude = Math.min(12, 8.5 + (nextLvl - 1) * 1.1);
    state.chunk.mouthCycleDuration = Math.max(2.25, 2.75 - (nextLvl - 1) * 0.1);
    state.chunk.patternTimer = 0.9;
    state.chunk.hesitateTimer = 0;
    state.chunk.targetXNorm = 0.24 + Math.random() * 0.52;
    state.chunk.moveDir = state.chunk.targetXNorm >= state.chunk.xNorm ? 1 : -1;
    syncHUD();
    if (nextLvl === 2) statusTicker.textContent = 'LEVEL 2: Chunk pauses and changes direction without warning!';
    else if (nextLvl === 3) statusTicker.textContent = 'LEVEL 3: Chunk wanders to random spots, with fake-out steps!';
    else statusTicker.textContent = 'LEVEL ' + nextLvl + ': Random wandering plus a gentle figure-8 bob!';
  }

  function updateChunkMovement(dt) {
    var s = state.chunk;
    if (state.level === 1 || !state.started) {
      // Level 1 and the title screen: a smooth, predictable back-and-forth
      s.swayPhase += dt * 1.15;
      s.xNorm = Math.max(0.2, Math.min(0.8, 0.5 + Math.sin(s.swayPhase) * 0.24));
      s.driftPhase = 0;
      return;
    }
    s.swayPhase += dt * 1.15;
    var calmSpeed = 0.22 + Math.min(0.04, (state.level - 2) * 0.015);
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
      s.xNorm += s.moveDir * calmSpeed * dt;
      if (s.xNorm >= 0.78) {
        s.xNorm = 0.78;
        s.moveDir = -1;
      } else if (s.xNorm <= 0.22) {
        s.xNorm = 0.22;
        s.moveDir = 1;
      }
    } else {
      // Level 3+: waypoint wandering and fake-outs at a calm, aimable pace
      s.patternTimer -= dt;
      var distToTarget = s.targetXNorm - s.xNorm;
      if (Math.abs(distToTarget) < 0.025 || s.patternTimer <= 0) {
        if (Math.random() < 0.3) s.hesitateTimer = 0.4 + Math.random() * 0.65;
        s.targetXNorm = 0.21 + Math.random() * 0.58;
        s.moveDir = s.targetXNorm >= s.xNorm ? 1 : -1;
        s.patternTimer = 1.1 + Math.random() * 1.4;
      } else if (Math.random() < 0.35 * dt) {
        s.moveDir *= -1;
        s.targetXNorm = Math.max(0.21, Math.min(0.79, s.xNorm + s.moveDir * (0.12 + Math.random() * 0.22)));
        s.patternTimer = 0.8 + Math.random() * 1.0;
      }
      var stepDir = s.targetXNorm >= s.xNorm ? 1 : -1;
      s.xNorm = Math.max(0.2, Math.min(0.8, s.xNorm + stepDir * calmSpeed * dt));
    }
    // Level 4+: a gentle, slow vertical figure-8 drift
    if (state.level >= 4) s.driftPhase += dt * 1.85;
  }

  // =========================================================
  // 8. SIMULATION STEP & COLLISIONS
  // =========================================================
  function update(dt) {
    state.time += dt;
    if (state.intermission.active) {
      updateIntermission(dt);
      return;
    }
    var keys = state.aim.keys;
    if (keys['ArrowLeft'] || keys['KeyA']) state.aim.normX = Math.max(0.14, state.aim.normX - 0.85 * dt);
    if (keys['ArrowRight'] || keys['KeyD']) state.aim.normX = Math.min(0.86, state.aim.normX + 0.85 * dt);

    // Drift (gentle-to-moderate gusts)
    state.windPhase += dt * (0.45 + Math.min(0.35, (state.level - 1) * 0.08));
    state.wind = Math.sin(state.windPhase) * state.windAmplitude;
    syncHUD();

    updateChunkMovement(dt);

    // Chunk's mouth rhythm; the drawn mouth eases open and shut
    var s = state.chunk;
    s.mouthTimer = (s.mouthTimer + dt) % s.mouthCycleDuration;
    var open = s.mouthTimer / s.mouthCycleDuration < 0.63;
    s.mouthOpenRatio = open ? 1 : 0;
    s.isMouthOpen = open;
    s.mouthAnim += ((open && s.chompTimer <= 0 ? 1 : 0) - s.mouthAnim) * Math.min(1, dt * 14);

    if (s.chompTimer > 0) s.chompTimer = Math.max(0, s.chompTimer - dt);
    if (s.bonkTimer > 0) s.bonkTimer = Math.max(0, s.bonkTimer - dt);
    if (state.goat.throwTimer > 0) state.goat.throwTimer = Math.max(0, state.goat.throwTimer - dt);
    if (state.goat.cheerTimer > 0) state.goat.cheerTimer = Math.max(0, state.goat.cheerTimer - dt);
    if (state.goat.winceTimer > 0) state.goat.winceTimer = Math.max(0, state.goat.winceTimer - dt);
    if (state.levelBannerTimer > 0) state.levelBannerTimer = Math.max(0, state.levelBannerTimer - dt);

    if (state.bonusIntroTimer > 0) {
      state.bonusIntroTimer = Math.max(0, state.bonusIntroTimer - dt);
      if (state.bonusIntroTimer === 0) {
        celebrationBanner.classList.remove('visible');
        state.goldenTimer = 15.0;
        addPopup('GOLDEN DATASETS! 15s (150 PTS)', W * 0.5, H * 0.44, '#fbbf24', 32);
        statusTicker.textContent = 'GOLDEN DATASETS (15s)! Every catch is worth 150 points!';
      }
    } else if (state.goldenTimer > 0) {
      state.goldenTimer = Math.max(0, state.goldenTimer - dt);
      if (state.goldenTimer === 0) statusTicker.textContent = 'Golden bonus over! Land 3 in a row to earn it again!';
    }

    for (var d = 0; d < state.bits.length; d++) {
      var bit = state.bits[d];
      bit.xNorm += (state.wind * 0.002 + bit.speed * 0.25) * dt;
      if (bit.xNorm > 1) bit.xNorm -= 1;
      if (bit.xNorm < 0) bit.xNorm += 1;
    }

    var c = state.food;
    if (c.active) {
      if (c.bouncing) {
        c.bounceTimer -= dt;
        c.x += c.vx * dt;
        c.y += c.vy * dt;
        c.vy += GRAVITY * dt;
        c.rot += c.vRot * dt;
        if (c.bounceTimer <= 0 || c.y > H + 40) resetFood();
      } else {
        c.vx += state.wind * WIND_FORCE * dt;
        c.vy += GRAVITY * dt;
        c.x += c.vx * dt;
        c.y += c.vy * dt;
        c.z += c.vz * dt;
        c.rot += c.vRot * dt;
        // Golden sparkle trail during the golden bonus
        if (state.goldenTimer > 0 && Math.random() < 0.65) {
          state.particles.push({
            x: c.x + (Math.random() - 0.5) * 14, y: c.y + (Math.random() - 0.5) * 10, vx: (Math.random() - 0.5) * 35, vy: -20 - Math.random() * 30,
            color: Math.random() < 0.5 ? '#fde047' : '#fbbf24', size: 4 + Math.random() * 3, life: 0.35, maxLife: 0.35,
          });
        }
        if (c.z >= 1) {
          c.z = 1;
          checkChunkHit();
        }
      }
    } else {
      var hand = getGoatHandPos();
      c.x = hand.x;
      c.y = hand.y;
    }

    for (var p = state.popups.length - 1; p >= 0; p--) {
      var pop = state.popups[p];
      pop.y -= 42 * dt;
      pop.life -= dt;
      if (pop.life <= 0) state.popups.splice(p, 1);
    }
    for (var k = state.particles.length - 1; k >= 0; k--) {
      var pt = state.particles[k];
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vy += 460 * dt;
      pt.life -= dt;
      if (pt.life <= 0) state.particles.splice(k, 1);
    }
  }

  function checkChunkHit() {
    var c = state.food;
    var scale = getChunkScale();
    var chunkX = Math.max(0.2, Math.min(0.8, state.chunk.xNorm)) * W;
    var chunkY = state.chunk.yNorm * H + getChunkHopOffset();
    var mouthX = chunkX;
    var mouthY = chunkY + 12 * scale;
    var dx = c.x - mouthX;
    var dy = c.y - mouthY;
    var dist = Math.hypot(dx, dy);
    var mouthHitRadius = 58 * (scale / 1.15);
    var bodyHitRadius = 84 * (scale / 1.15);
    var item = c.item;

    if (dist <= mouthHitRadius && state.chunk.mouthOpenRatio > 0.35) {
      audio.playChompAndCoin();
      state.streak += 1;
      var isGolden = state.goldenTimer > 0;
      state.score += isGolden ? 150 : 100;
      if (state.score > state.best) state.best = state.score;
      state.chunk.chompTimer = 0.55;
      state.goat.cheerTimer = 0.85;
      var cheers = isGolden ? ['GOLDEN', 'GOLD RUSH', 'CHUNKALICIOUS'] : ['YUM', 'OM NOM NOM', 'DELICIOUS'];
      addPopup(cheers[(state.streak - 1) % cheers.length] + '! ' + item.label + ' +' + (isGolden ? 150 : 100), mouthX, mouthY + 135 * scale, isGolden ? '#fde047' : '#4ade80', 28);
      spawnBurst(mouthX, mouthY, isGolden ? ['#fef08a', '#fbbf24', '#f59e0b', '#ffffff'] : [item.color, '#fbbf24', '#4ade80', '#ffffff'], isGolden ? 24 : 18);
      if (state.streak >= 3) {
        triggerThreeStreakPayoff(chunkX, chunkY);
      } else {
        statusTicker.textContent = 'Chunk ate the ' + item.label.toLowerCase() + '! +' + (isGolden ? 150 : 100) + ' (' + state.streak + '/3 streak • Next level at ' + state.level * POINTS_PER_LEVEL + ')';
      }
      syncHUD();
      resetFood();
      var targetLevel = Math.floor(state.score / POINTS_PER_LEVEL) + 1;
      if (targetLevel > state.level) startIntermission(targetLevel);
    } else if (dist <= bodyHitRadius) {
      audio.playBonk();
      state.streak = 0;
      state.chunk.bonkTimer = 0.55;
      state.goat.winceTimer = 0.55;
      c.bouncing = true;
      c.bounceTimer = 0.55;
      c.vx = (dx >= 0 ? 1 : -1) * 160;
      c.vy = -240;
      c.vRot = 14;
      addPopup('BONK! MOUTH CLOSED!', mouthX, mouthY + 135 * scale, '#f87171', 30);
      spawnBurst(c.x, c.y, ['#f87171', '#fb923c', '#ffffff'], 10);
      statusTicker.textContent = 'BONK! Wait for the reticle to turn GREEN ("TOSS!") when Chunk opens up!';
      syncHUD();
    } else {
      state.streak = 0;
      state.goat.winceTimer = 0.45;
      addPopup('WHOOSH!', c.x, c.y - 16, '#94a3b8', 26);
      statusTicker.textContent = 'Missed! Lead Chunk slightly and watch the drift curve the toss.';
      syncHUD();
      resetFood();
    }
  }

  function triggerThreeStreakPayoff(chunkX, chunkY) {
    audio.playFanfare();
    state.bonusAwarded = true;
    state.bonusIntroTimer = 3.6;
    celebrationBanner.classList.add('visible');
    spawnBurst(chunkX - 95, chunkY + 25, ['#e2e8f0', '#fbbf24', '#38bdf8', '#f43f5e'], 26);
    spawnBurst(chunkX + 95, chunkY + 25, ['#e2e8f0', '#fbbf24', '#38bdf8', '#f43f5e'], 26);
    statusTicker.textContent = 'CHUNK-TASTIC!! 3 in a row! Golden datasets are on the way!';
    state.streak = 0;
  }

  // =========================================================
  // 9. DRAWING: THE CHARACTERS AND THE FOOD
  // =========================================================
  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
  }

  function ellipse(x, y, rx, ry) {
    ctx.beginPath();
    ctx.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), 0, 0, Math.PI * 2);
  }

  /** One of Chunk's arms: an outline stroke under an orange one, with a round hand. */
  function chunkArm(d, hand) {
    var p = new Path2D(d);
    ctx.lineCap = 'round';
    ctx.strokeStyle = EDGE;
    ctx.lineWidth = 16;
    ctx.stroke(p);
    ctx.strokeStyle = '#F59A1B';
    ctx.lineWidth = 9;
    ctx.stroke(p);
    ellipse(hand[0], hand[1], 11, 11);
    ctx.fillStyle = '#FFC24D';
    ctx.fill();
    ctx.lineWidth = 4.5;
    ctx.strokeStyle = EDGE;
    ctx.stroke();
  }

  /**
   * Chunk, the app's mascot (the same shapes as ChunkMascot.tsx, on a 260 × 230 grid). `x`, `mouthY` is where
   * the middle of the mouth lands; `k` is the scale. `mouth` 0..1 opens it; `mood` is idle, chew, cheer or oops.
   */
  function drawChunkFigure(x, mouthY, k, mouth, mood, t) {
    ctx.save();
    ctx.translate(x, mouthY);
    ctx.scale(k, k);
    ctx.translate(0, -16);
    ctx.lineJoin = 'round';

    ellipse(0, 104, 70, 10);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.fill();

    // Arms behind the block: ready to catch (out wide when the mouth is open), up for a cheer, a sheepish one for a bonk.
    if (mood === 'cheer') {
      chunkArm('M -66 0 Q -92 -30 -86 -62', [-85, -66]);
      chunkArm('M 66 0 Q 92 -30 86 -62', [85, -66]);
    } else if (mood === 'oops') {
      chunkArm('M 66 -6 Q 96 -30 74 -64', [70, -68]);
      chunkArm('M -66 12 Q -88 30 -86 54', [-86, 58]);
    } else if (mood !== 'chew') {
      var wave = Math.sin(t * 6) * 6 * (1 - mouth);
      var lift = mouth * 18;
      chunkArm('M -66 4 Q -' + (96 + lift) + ' ' + (-14 + wave) + ' -' + (100 + lift) + ' ' + (-44 + wave + lift * 0.6), [-(101 + lift), -48 + wave + lift * 0.6]);
      chunkArm('M 66 4 Q ' + (96 + lift) + ' ' + (-14 - wave) + ' ' + (100 + lift) + ' ' + (-44 - wave + lift * 0.6), [101 + lift, -48 - wave + lift * 0.6]);
    }

    // Legs, shoes and the block with the bite out of its corner
    ctx.lineWidth = 4.5;
    ctx.strokeStyle = EDGE;
    var step = mood === 'cheer' ? Math.sin(t * 18) * 4 : 0;
    roundRect(-40, 66 + step, 22, 24, 10);
    ctx.fillStyle = '#4C6FFF';
    ctx.fill();
    ctx.stroke();
    roundRect(18, 66 - step, 22, 24, 10);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#FFFFFF';
    ctx.lineWidth = 4;
    roundRect(-46, 84 + step, 32, 12, 6);
    ctx.fill();
    ctx.stroke();
    roundRect(14, 84 - step, 32, 12, 6);
    ctx.fill();
    ctx.stroke();

    var grad = ctx.createLinearGradient(0, -70, 0, 70);
    grad.addColorStop(0, '#FFC24D');
    grad.addColorStop(1, '#F59A1B');
    ctx.fillStyle = grad;
    ctx.fill(CHUNK_BODY);
    ctx.lineWidth = 5;
    ctx.strokeStyle = EDGE;
    ctx.stroke(CHUNK_BODY);
    ctx.strokeStyle = 'rgba(217, 122, 12, 0.55)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-66, 22);
    ctx.lineTo(66, 22);
    ctx.moveTo(-66, 46);
    ctx.lineTo(66, 46);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255, 107, 107, 0.45)';
    ellipse(-42, -4, 11, 7);
    ctx.fill();
    ellipse(42, -4, 11, 7);
    ctx.fill();

    // Eyes
    ctx.lineWidth = 4;
    ctx.strokeStyle = INK;
    if (mood === 'cheer') {
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-36, -24);
      ctx.quadraticCurveTo(-24, -38, -12, -24);
      ctx.moveTo(12, -24);
      ctx.quadraticCurveTo(24, -38, 36, -24);
      ctx.stroke();
    } else {
      var blink = mood === 'idle' && t % 4 < 0.12 ? 0.15 : 1;
      var look = mood === 'oops' ? -6 : 3;
      ctx.fillStyle = '#fff';
      ellipse(-24, -26, 14, 17 * blink);
      ctx.fill();
      ctx.stroke();
      ellipse(24, -26, 14, 17 * blink);
      ctx.fill();
      ctx.stroke();
      if (blink === 1) {
        ctx.fillStyle = INK;
        ellipse(-24 + look, -22, 7, 7);
        ctx.fill();
        ellipse(24 + look, -22, 7, 7);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ellipse(-21 + look, -26, 2.5, 2.5);
        ctx.fill();
        ellipse(27 + look, -26, 2.5, 2.5);
        ctx.fill();
      }
      if (mood === 'oops') {
        ctx.lineWidth = 4.5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-38, -46);
        ctx.lineTo(-12, -54);
        ctx.moveTo(38, -46);
        ctx.lineTo(12, -54);
        ctx.stroke();
      }
    }

    // Mouth: opens wide to catch, chews, or wobbles after a bonk
    ctx.lineWidth = 4;
    ctx.strokeStyle = INK;
    if (mood === 'chew') {
      var chew = Math.sin(t * 30) * 3;
      ctx.fillStyle = '#FFB347';
      ellipse(-44, 2, 13 + chew * 0.4, 11 + chew * 0.4);
      ctx.fill();
      ellipse(44, 2, 13 + chew * 0.4, 11 + chew * 0.4);
      ctx.fill();
      ctx.lineWidth = 4.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-14, 12 + chew);
      ctx.quadraticCurveTo(-7, 6 + chew, 0, 12 + chew);
      ctx.quadraticCurveTo(7, 6 + chew, 14, 12 + chew);
      ctx.stroke();
    } else if (mood === 'oops') {
      ctx.lineWidth = 4.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-18, 16);
      ctx.quadraticCurveTo(-12, 10, -6, 16);
      ctx.quadraticCurveTo(0, 22, 6, 16);
      ctx.quadraticCurveTo(12, 10, 18, 16);
      ctx.stroke();
    } else if (mouth > 0.08 || mood === 'cheer') {
      var m = mood === 'cheer' ? 0.8 : mouth;
      var ry = 4 + 18 * m;
      ctx.fillStyle = '#7A1F1F';
      ellipse(0, 12 + ry * 0.5, 16 + 10 * m, ry);
      ctx.fill();
      ctx.stroke();
      if (m > 0.35) {
        ctx.fillStyle = '#FF7A8A';
        ellipse(0, 12 + ry * 1.05, 10 + 4 * m, 4 + 3 * m);
        ctx.fill();
      }
    } else {
      ctx.lineWidth = 4.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-16, 12);
      ctx.quadraticCurveTo(0, 20, 16, 12);
      ctx.stroke();
    }

    // Arms in front while chewing: hands on the belly
    if (mood === 'chew') {
      chunkArm('M -70 18 Q -60 44 -24 38', [-22, 38]);
      chunkArm('M 70 18 Q 60 44 24 38', [22, 38]);
    }
    ctx.restore();
  }

  /** The Cribl Goat (Capra's GoatSolid icon), standing at `x`, `baseY` (its hooves), `s` pixels per icon unit. */
  function drawGoatFigure(x, baseY, s, lean, hop) {
    var g = ICONS.GoatSolid;
    ctx.save();
    ctx.translate(x, baseY - hop);
    ctx.rotate(lean);
    ellipse(0, 0, 9 * s, 1.2 * s);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.fill();
    if (g) {
      ctx.scale(s, s);
      ctx.translate(-g.x - g.w / 2, -g.y - g.h * 0.9);
      ctx.shadowColor = 'rgba(56, 189, 248, 0.45)';
      ctx.shadowBlur = 14;
      ctx.fillStyle = '#eef2f7';
      ctx.fill(g.path, g.rule);
      ctx.shadowBlur = 0;
      ctx.lineWidth = 0.45;
      ctx.strokeStyle = '#0b0814';
      ctx.stroke(g.path);
    } else {
      ctx.fillStyle = '#eef2f7';
      ellipse(0, -8 * s, 8 * s, 5 * s);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawGoat() {
    var g = goatBase();
    var s = goatScale();
    var lean = state.goat.throwTimer > 0 ? -0.22 * Math.sin((state.goat.throwTimer / 0.35) * Math.PI) : 0;
    var hop = state.goat.cheerTimer > 0 ? Math.abs(Math.sin(state.time * 16)) * 12 : Math.abs(Math.sin(state.time * 3.2)) * 2;
    var shake = state.goat.winceTimer > 0 ? Math.sin(state.time * 50) * 4 : 0;
    drawGoatFigure(g.x + shake, g.y, s, lean, hop);
  }

  /** A dataset as food: its icon on a coloured tile (gold during the bonus). */
  function drawFoodTile(item, golden, size) {
    var half = size / 2;
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#09090b';
    roundRect(-half, -half, size, size, size * 0.24);
    if (golden) {
      var gg = ctx.createLinearGradient(0, -half, 0, half);
      gg.addColorStop(0, '#fef08a');
      gg.addColorStop(1, '#f59e0b');
      ctx.fillStyle = gg;
      ctx.shadowColor = '#fbbf24';
      ctx.shadowBlur = 18;
    } else {
      ctx.fillStyle = item.color;
    }
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.stroke();
    roundRect(-half + 3, -half + 3, size - 6, size * 0.32, size * 0.18);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
    ctx.fill();
    var ic = ICONS[item.icon];
    var px = size * 0.62;
    ctx.fillStyle = golden ? '#78350f' : '#ffffff';
    if (ic) {
      ctx.save();
      ctx.translate(-px / 2, -px / 2);
      ctx.scale(px / ic.w, px / ic.h);
      ctx.translate(-ic.x, -ic.y);
      ctx.fill(ic.path, ic.rule);
      ctx.restore();
    } else {
      ctx.font = '900 ' + Math.round(size * 0.3) + 'px Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(item.label.slice(0, 2), 0, 1);
    }
  }

  function drawFood() {
    var c = state.food;
    var scale = Math.max(0.4, 1 - c.z * 0.55);
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.rotate(c.rot * 0.35);
    ctx.scale(scale, scale);
    drawFoodTile(c.item, state.goldenTimer > 0, 46);
    ctx.restore();
    // Name the dataset while it sits on the goat's horns
    if (!c.active && state.started) {
      ctx.font = '800 11px "Courier New", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText(c.item.label, c.x, c.y - 32);
    }
  }

  // =========================================================
  // 10. DRAWING: THE DATA CENTER, CHUNK'S PIPELINE, THE RETICLE
  // =========================================================
  function drawBackdrop() {
    var bgGrad = ctx.createLinearGradient(0, 0, 0, H);
    bgGrad.addColorStop(0, '#060912');
    bgGrad.addColorStop(0.5, '#0d1628');
    bgGrad.addColorStop(1, '#14203a');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    // Cable bundles along the ceiling
    ctx.lineWidth = 5;
    for (var i = 0; i < state.cables.length; i++) {
      var cb = state.cables[i];
      ctx.strokeStyle = cb.hue;
      ctx.beginPath();
      ctx.moveTo(cb.x1 * W, 0);
      ctx.quadraticCurveTo(((cb.x1 + cb.x2) / 2) * W, cb.sag * 2, cb.x2 * W, 0);
      ctx.stroke();
    }

    // Floor with a faint grid
    var floorY = H * 0.66;
    var floorGrad = ctx.createLinearGradient(0, floorY, 0, H);
    floorGrad.addColorStop(0, '#111c33');
    floorGrad.addColorStop(1, '#070b16');
    ctx.fillStyle = floorGrad;
    ctx.fillRect(0, floorY, W, H - floorY);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.08)';
    ctx.lineWidth = 1;
    for (var gx = -6; gx <= 6; gx++) {
      ctx.beginPath();
      ctx.moveTo(W * 0.5 + gx * W * 0.03, floorY);
      ctx.lineTo(W * 0.5 + gx * W * 0.16, H);
      ctx.stroke();
    }
    for (var gy = 1; gy < 5; gy++) {
      var yy = floorY + (H - floorY) * (gy / 5) * (gy / 5);
      ctx.beginPath();
      ctx.moveTo(0, yy);
      ctx.lineTo(W, yy);
      ctx.stroke();
    }

    // A little lake in the corner, glowing
    ctx.save();
    ctx.translate(W * 0.84, floorY + (H - floorY) * 0.45);
    var glow = ctx.createRadialGradient(0, 0, 4, 0, 0, 70);
    glow.addColorStop(0, 'rgba(56, 189, 248, 0.35)');
    glow.addColorStop(1, 'rgba(56, 189, 248, 0)');
    ctx.fillStyle = glow;
    ellipse(0, 0, 70, 70);
    ctx.fill();
    ctx.fillStyle = '#1d4ed8';
    ellipse(0, 0, 46, 12);
    ctx.fill();
    ctx.strokeStyle = 'rgba(191, 219, 254, 0.7)';
    ctx.lineWidth = 2;
    for (var wv = -1; wv <= 1; wv++) {
      ctx.beginPath();
      var ox = Math.sin(state.time * 2 + wv) * 4;
      ctx.moveTo(-26 + ox + wv * 8, wv * 3);
      ctx.quadraticCurveTo(-13 + ox + wv * 8, wv * 3 - 4, ox + wv * 8, wv * 3);
      ctx.quadraticCurveTo(13 + ox + wv * 8, wv * 3 + 4, 26 + ox + wv * 8, wv * 3);
      ctx.stroke();
    }
    ctx.restore();

    // Server racks with blinking lights
    for (var r = 0; r < state.racks.length; r++) {
      var rx = state.racks[r].xNorm * W;
      var rw = Math.max(40, W * 0.07);
      var top = H * 0.16;
      ctx.fillStyle = '#0f172a';
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 2;
      roundRect(rx - rw / 2, top, rw, floorY - top + 10, 4);
      ctx.fill();
      ctx.stroke();
      for (var u = 0; u < 10; u++) {
        var uy = top + 8 + u * ((floorY - top) / 10);
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(rx - rw / 2 + 5, uy, rw - 10, (floorY - top) / 10 - 5);
        var on = Math.sin(state.time * (2 + ((u * 7 + r * 3) % 5)) + u) > 0;
        ctx.fillStyle = on ? (u % 3 === 0 ? '#38bdf8' : '#4ade80') : '#14532d';
        ctx.fillRect(rx + rw / 2 - 12, uy + 3, 4, 4);
      }
    }

    // Drift: streaks of data blowing sideways
    if (Math.abs(state.wind) > 0.6) {
      ctx.save();
      ctx.strokeStyle = 'rgba(125, 211, 252, 0.24)';
      ctx.lineWidth = 2;
      var dir = state.wind > 0 ? 1 : -1;
      for (var w = 0; w < 5; w++) {
        var wy = H * (0.22 + w * 0.11);
        var wx = (((state.time * state.wind * 26 + w * 190) % (W + 160)) + (W + 160)) % (W + 160) - 80;
        ctx.beginPath();
        ctx.moveTo(wx, wy);
        ctx.lineTo(wx + dir * 48, wy);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Floating bits
    ctx.fillStyle = 'rgba(148, 197, 255, 0.35)';
    for (var b = 0; b < state.bits.length; b++) {
      var bit = state.bits[b];
      ctx.fillRect(bit.xNorm * W, bit.yNorm * H, bit.size, bit.size);
    }

    drawPipe(W * 0.2, floorY);
    drawPipe(W * 0.8, floorY);
  }

  /** A pipeline column with data flowing up it. */
  function drawPipe(px, floorY) {
    var top = H * 0.12;
    ctx.save();
    var pg = ctx.createLinearGradient(px - 18, 0, px + 18, 0);
    pg.addColorStop(0, '#1e293b');
    pg.addColorStop(0.5, '#334155');
    pg.addColorStop(1, '#1e293b');
    ctx.fillStyle = pg;
    ctx.strokeStyle = '#0b0814';
    ctx.lineWidth = 3;
    roundRect(px - 18, top, 36, floorY - top + 12, 8);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'rgba(56, 189, 248, 0.85)';
    var span = floorY - top;
    for (var i = 0; i < 6; i++) {
      var fy = floorY - ((state.time * 60 + i * (span / 6)) % span);
      ctx.fillRect(px - 4, fy, 8, 8);
    }
    ctx.restore();
  }

  function drawChunkOnPipeline() {
    var scale = getChunkScale();
    var sx = Math.max(0.2, Math.min(0.8, state.chunk.xNorm)) * W;
    var sy = state.chunk.yNorm * H + getChunkHopOffset();
    var shakeX = state.chunk.bonkTimer > 0 ? Math.sin(state.time * 55) * 7 : 0;
    var walk = state.level > 1 && state.chunk.hesitateTimer <= 0 ? Math.abs(Math.sin(state.time * 9)) * -3 : Math.sin(state.chunk.swayPhase * 2) * 2;
    var ledgeY = sy + 92 * scale;

    // Spotlight behind Chunk
    ctx.save();
    var spotRadius = Math.max(135, 165 * scale);
    var spotGrad = ctx.createRadialGradient(sx, sy + 16, 14, sx, sy + 16, spotRadius);
    spotGrad.addColorStop(0, 'rgba(254, 240, 138, 0.30)');
    spotGrad.addColorStop(0.55, 'rgba(251, 191, 36, 0.12)');
    spotGrad.addColorStop(1, 'rgba(251, 191, 36, 0)');
    ctx.fillStyle = spotGrad;
    ellipse(sx, sy + 16, spotRadius, spotRadius);
    ctx.fill();

    // The pipeline Chunk walks along
    var ledgeW = W * 0.68;
    var ledgeX = (W - ledgeW) * 0.5;
    var ledgeGrad = ctx.createLinearGradient(0, ledgeY, 0, ledgeY + 24);
    ledgeGrad.addColorStop(0, '#475569');
    ledgeGrad.addColorStop(0.35, '#334155');
    ledgeGrad.addColorStop(1, '#1e293b');
    ctx.fillStyle = ledgeGrad;
    ctx.strokeStyle = '#09090b';
    ctx.lineWidth = 3;
    roundRect(ledgeX, ledgeY, ledgeW, 24, 12);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'rgba(56, 189, 248, 0.8)';
    for (var i = 0; i < 12; i++) {
      var fx = ledgeX + 14 + ((state.time * 80 + i * (ledgeW / 12)) % (ledgeW - 28));
      ctx.fillRect(fx, ledgeY + 9, 6, 6);
    }
    ctx.restore();

    var s = state.chunk;
    var mood = s.chompTimer > 0 ? 'chew' : s.bonkTimer > 0 ? 'oops' : state.bonusIntroTimer > 0 ? 'cheer' : 'idle';
    drawChunkFigure(sx + shakeX, sy + 12 * scale + walk, scale, s.mouthAnim, mood, state.time);

    // Mouth rhythm bar above Chunk
    var barW = 74 * scale;
    var barH = 8;
    var barX = sx - barW * 0.5;
    var barY = sy + 12 * scale - 108 * scale;
    ctx.fillStyle = 'rgba(9, 9, 11, 0.85)';
    roundRect(barX - 2, barY - 2, barW + 4, barH + 4, 5);
    ctx.fill();
    var cycleFrac = s.mouthTimer / s.mouthCycleDuration;
    var remainingRatio = s.isMouthOpen ? Math.max(0, (0.63 - cycleFrac) / 0.63) : Math.max(0, (1.0 - cycleFrac) / 0.37);
    ctx.fillStyle = s.isMouthOpen ? '#4ade80' : '#f87171';
    roundRect(barX, barY, barW * remainingRatio, barH, 3);
    ctx.fill();
    ctx.font = '700 10px "Courier New", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = s.isMouthOpen ? '#4ade80' : '#fca5a5';
    ctx.fillText(s.isMouthOpen ? 'OPEN!' : 'CLOSED', sx, barY - 7);
  }

  function drawTrajectoryAndReticle() {
    if (!state.started || state.food.active) return;
    var hand = getGoatHandPos();
    var windAccelX = state.wind * WIND_FORCE;
    var shot = calculateIdealThrow(state.aim.normX);
    var chunkX = Math.max(0.2, Math.min(0.8, state.chunk.xNorm)) * W;
    var readyToChomp = Math.abs(shot.landingX - chunkX) <= 48 && state.chunk.isMouthOpen;
    var reticleColor = readyToChomp ? '#4ade80' : '#fbbf24';

    var dots = 13;
    for (var i = 1; i <= dots; i++) {
      var t = (i / dots) * FLIGHT_TIME;
      var px = hand.x + shot.vx * t + 0.5 * windAccelX * t * t;
      var py = hand.y + shot.vy * t + 0.5 * GRAVITY * t * t;
      var r = Math.max(2.5, 6.5 * (1 - (i / dots) * 0.52));
      ctx.fillStyle = readyToChomp ? 'rgba(74, 222, 128, ' + (0.88 - i * 0.04) + ')' : 'rgba(251, 191, 36, ' + (0.82 - i * 0.04) + ')';
      ellipse(px, py, r, r);
      ctx.fill();
    }

    var rx = shot.landingX;
    var ry = shot.landingY;
    ctx.save();
    ctx.strokeStyle = reticleColor;
    ctx.lineWidth = 3;
    ctx.shadowColor = reticleColor;
    ctx.shadowBlur = readyToChomp ? 16 : 8;
    ellipse(rx, ry, readyToChomp ? 19 : 15, readyToChomp ? 19 : 15);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(rx - 25, ry);
    ctx.lineTo(rx - 9, ry);
    ctx.moveTo(rx + 9, ry);
    ctx.lineTo(rx + 25, ry);
    ctx.moveTo(rx, ry - 25);
    ctx.lineTo(rx, ry - 9);
    ctx.moveTo(rx, ry + 9);
    ctx.lineTo(rx, ry + 25);
    ctx.stroke();
    if (readyToChomp) {
      ctx.font = '800 11px "Courier New", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = '#4ade80';
      ctx.fillText('TOSS!', rx, ry + 36);
    }
    ctx.restore();
  }

  function drawEffects() {
    ctx.textBaseline = 'alphabetic';
    for (var i = 0; i < state.particles.length; i++) {
      var pt = state.particles[i];
      ctx.save();
      ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
      ctx.fillStyle = pt.color;
      ctx.fillRect(pt.x - pt.size * 0.5, pt.y - pt.size * 0.5, pt.size, pt.size);
      ctx.restore();
    }
    for (var j = 0; j < state.popups.length; j++) {
      var p = state.popups[j];
      ctx.save();
      ctx.globalAlpha = Math.min(1, (p.life / p.maxLife) * 1.4);
      ctx.font = '900 ' + p.size + 'px Impact, "Arial Black", sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#09090b';
      ctx.strokeText(p.text, p.x, p.y);
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, p.x, p.y);
      ctx.restore();
    }
    if (state.levelBannerTimer > 0) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, state.levelBannerTimer * 1.5);
      var boxW = Math.min(W * 0.86, 480);
      var boxH = 74;
      var bx = (W - boxW) * 0.5;
      var by = H * 0.46;
      ctx.fillStyle = 'rgba(9, 9, 11, 0.92)';
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 3;
      roundRect(bx, by, boxW, boxH, 14);
      ctx.fill();
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.font = '900 30px Impact, "Arial Black", sans-serif';
      ctx.fillStyle = '#fbbf24';
      ctx.fillText('LEVEL ' + state.level + ': GO!!', W * 0.5, by + 35);
      ctx.font = '700 12px "Courier New", monospace';
      ctx.fillStyle = '#38bdf8';
      var sub = state.level === 2 ? 'SURPRISE PAUSES & DIRECTION CHANGES!' : state.level === 3 ? 'RANDOM WANDERING & FAKE-OUT STEPS!' : 'WANDERING + A GENTLE FIGURE-8 BOB!';
      ctx.fillText(sub, W * 0.5, by + 57);
      ctx.restore();
    }
  }

  // =========================================================
  // 11. INTERMISSION: CHUNK'S HAPPY DANCE
  // =========================================================
  function drawIntermission() {
    var im = state.intermission;
    var t = im.timer;
    var dur = im.duration;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, H);
    ctx.textBaseline = 'alphabetic';

    var trackTop = H * 0.25;
    var trackBottom = H * 0.8;
    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(24, trackTop);
    ctx.lineTo(W - 24, trackTop);
    ctx.moveTo(24, trackBottom);
    ctx.lineTo(W - 24, trackBottom);
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.font = '800 15px "Courier New", monospace';
    ctx.fillStyle = '#38bdf8';
    ctx.fillText('★ LEVEL ' + im.fromLevel + ' CLEAR! ★', W * 0.5, trackTop - 44);
    ctx.font = '900 34px Impact, "Arial Black", sans-serif';
    ctx.fillStyle = '#fbbf24';
    ctx.fillText("INTERMISSION: CHUNK'S HAPPY DANCE", W * 0.5, trackTop - 12);

    // Three phases over 5.5 s: Chunk bounces in with the Goat behind, dances under the spotlight, then they hop off.
    var centerX = W * 0.5;
    var floor = trackBottom - 14;
    var k = Math.max(0.5, Math.min(0.8, H / 900));
    var gs = Math.max(3.2, Math.min(4.6, H / 140));
    var chunkX = centerX;
    var dancing = false;
    if (t < 1.35) chunkX = -90 + (centerX + 90) * (t / 1.35);
    else if (t < 4.15) dancing = true;
    else chunkX = centerX + (W + 200 - centerX) * ((t - 4.15) / (dur - 4.15));
    var goatX = chunkX - 200 * k - 6 * gs + (dancing ? Math.sin(t * 6) * 10 : 0);

    if (dancing) {
      var spotGrad = ctx.createRadialGradient(centerX, floor - 90 * k, 12, centerX, floor - 60 * k, 190);
      spotGrad.addColorStop(0, 'rgba(250, 204, 21, 0.30)');
      spotGrad.addColorStop(0.65, 'rgba(56, 189, 248, 0.10)');
      spotGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = spotGrad;
      ellipse(centerX, floor - 60 * k, 190, 190);
      ctx.fill();
    }

    var bounce = dancing ? Math.abs(Math.sin(t * 9)) * 22 * k : Math.abs(Math.sin(t * 14)) * 10 * k;
    var sway = dancing ? Math.sin(t * 9) * 12 * k : 0;
    // Chunk's feet sit 80 units below the mouth, so the mouth goes at floor - 80k.
    drawChunkFigure(chunkX + sway, floor - 80 * k - bounce, k, dancing ? 0.8 : 0.3, dancing ? 'cheer' : 'idle', t);
    drawGoatFigure(goatX, floor, gs, dancing ? Math.sin(t * 9) * 0.08 : 0, Math.abs(Math.sin(t * 9 + 1)) * (dancing ? 14 : 8));

    ctx.textAlign = 'center';
    if (dancing) {
      var flash = Math.floor(t * 8) % 2 === 0;
      ctx.font = '900 32px Impact, "Arial Black", sans-serif';
      ctx.fillStyle = flash ? '#f43f5e' : '#facc15';
      ctx.fillText('HAPPY DANCE!!  +200 BONUS!', W * 0.5, trackBottom + 36);
      ctx.font = '900 24px Arial, sans-serif';
      ctx.fillStyle = '#38bdf8';
      ctx.fillText('♪', chunkX - 110 * k - Math.sin(t * 7) * 14, floor - 190 * k - ((t * 35) % 25));
      ctx.fillStyle = '#4ade80';
      ctx.fillText('♫', chunkX + 110 * k + Math.cos(t * 7) * 14, floor - 200 * k - ((t * 42) % 25));
    } else if (t >= 4.15) {
      ctx.font = '900 28px Impact, "Arial Black", sans-serif';
      ctx.fillStyle = '#4ade80';
      ctx.fillText('GET READY FOR LEVEL ' + im.toLevel + '!', W * 0.5, trackBottom + 36);
    }

    if (t >= 1.5) {
      ctx.font = '700 11px "Courier New", monospace';
      ctx.fillStyle = '#71717a';
      ctx.fillText('[ CLICK OR PRESS SPACE TO SKIP ]', W * 0.5, H - 14);
    }
  }

  // =========================================================
  // 12. MAIN LOOP
  // =========================================================
  var lastTime = 0;

  function loop(timestamp) {
    if (stopped) return;
    if (!lastTime) lastTime = timestamp;
    var dt = Math.min((timestamp - lastTime) / 1000, 0.05);
    lastTime = timestamp;
    update(dt);
    ctx.clearRect(0, 0, W, H);
    if (state.intermission.active) {
      drawIntermission();
    } else {
      drawBackdrop();
      drawChunkOnPipeline();
      drawTrajectoryAndReticle();
      drawGoat();
      drawFood();
      drawEffects();
    }
    rafId = requestAnimationFrame(loop);
  }

  resizeCanvas();
  buildScenery();
  resetFood();
  syncHUD();
  readyBanner.style.opacity = '0';
  rafId = requestAnimationFrame(loop);
  root.focus({ preventScroll: true });

  return () => {
    stopped = true;
    cancelAnimationFrame(rafId);
    for (const off of cleanups) off();
    try {
      audio.ctx?.close();
    } catch {}
    root.innerHTML = '';
    root.classList.remove('cg-root');
  };
}
