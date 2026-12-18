// @ts-nocheck -- ported as it is from the standalone chunker.html (plain browser JavaScript).
// Baby Ruth Toss (1.3.76), the Welcome page's Easter egg: click the big Chunk. mountChunkGame builds the
// game inside `root` (styles in chunkGame.css, all scoped to .cg-root) and returns a function that
// stops it: the animation loop, sound, and every listener it added. Nothing is sent anywhere and
// nothing is stored, not even the best score.

const MARKUP = `
  <header>
    <div class="header-left">
      <span data-cg="levelBadge" class="tag-1985 font-mono-retro">LVL 1 &bull; NEXT: 2000</span>
      <h1 class="game-title font-comic">BABY RUTH TOSS</h1>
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
          <span class="streak-pip">🍫</span><span class="streak-pip">🍫</span><span class="streak-pip">🍫</span>
        </div>
      </div>
      <div class="hud-box wind-box">
        <span data-cg="windIcon" style="font-size: 16px;">💨</span>
        <div>
          <div class="wind-label font-mono-retro">CAVE BREEZE</div>
          <div data-cg="windText" class="hud-value font-mono-retro" style="font-size: 13px;">0 MPH</div>
        </div>
      </div>
      <div data-cg="doubloonBadge" class="doubloon-badge font-mono-retro" title="Land 3 in a row to break Sloth's chains &amp; unlock Golden Baby Ruths!">
        <span data-cg="doubloonEmoji" style="font-size: 15px;">🔒</span>
        <span data-cg="doubloonTitle">DOUBLOON</span>
      </div>
    </div>
    <div class="header-right">
      <button type="button" data-cg="muteBtn" class="btn-icon" title="Toggle Sound (M)" aria-label="Toggle sound"><span data-cg="muteIcon">🔊</span></button>
      <button type="button" data-cg="resetBtn" class="btn-reset font-mono-retro" title="Start a New Game">NEW GAME</button>
    </div>
  </header>
  <div data-cg="canvasContainer" class="cg-stage">
    <canvas data-cg="gameCanvas" aria-label="Baby Ruth Toss game"></canvas>
    <div class="crt-scanlines"></div>
    <div data-cg="startScreen" class="cg-start">
      <div class="start-card">
        <div class="start-kicker font-mono-retro">1985 ASTORIA ARCADE EASTER EGG</div>
        <h2 class="start-logo font-comic">BABY RUTH TOSS</h2>
        <div class="start-subtitle font-mono-retro">CHUNK &amp; SLOTH'S CAVERN CHALLENGE</div>
        <p class="start-instructions">
          Move Mouse or <kbd>◀</kbd> <kbd>▶</kbd> to aim with the wind &bull; Click or <kbd>SPACE</kbd> when Sloth's mouth is <strong>OPEN!</strong>
        </p>
        <button type="button" data-cg="startGameBtn" class="btn-start-game font-comic">▶ START GAME</button>
        <div class="start-press-hint font-mono-retro">OR PRESS ENTER / SPACE TO PLAY</div>
      </div>
    </div>
    <div data-cg="celebrationBanner" class="cg-banner">
      <div class="banner-card">
        <div class="banner-headline font-comic">HEY YOU GUYS!!</div>
        <div class="banner-sub font-mono-retro">SLOTH'S CHAINS BROKEN! GOONIE DOUBLOON AWARDED!</div>
      </div>
    </div>
    <div data-cg="readyBanner" class="cg-ready">🖱️ Move mouse to aim the reticle &amp; click to toss — or ⌨️ ◀ ▶ + SPACE!</div>
  </div>
  <footer>
    <div class="controls-hint">
      <strong>MOUSE:</strong> Move left/right to aim &bull; Click anywhere to throw
      &nbsp;|&nbsp;
      <strong>KEYBOARD:</strong> <kbd>◀</kbd> <kbd>▶</kbd> or <kbd>A</kbd> <kbd>D</kbd> Aim &bull; <kbd>SPACE</kbd> / <kbd>ENTER</kbd> Throw
    </div>
    <div data-cg="statusTicker" class="cg-ticker">Line up the yellow reticle with Sloth &amp; toss when his mouth is OPEN!</div>
  </footer>
`;

/** Builds the game in `root` and starts it. Returns the function that stops it and removes it. */
export function mountChunkGame(root: HTMLElement): () => void {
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
      // Ignore audio context restrictions in sandboxed environments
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

  ArcadeSynth.prototype.playThrow = function () {
    if (this.muted) return;
    try {
      this.wake();
      if (!this.ctx) return;
      this.tone('triangle', 190, 520, 0, 0.18, 0.16);
    } catch {}
  };

  ArcadeSynth.prototype.playChompAndCoin = function () {
    if (this.muted) return;
    try {
      this.wake();
      if (!this.ctx) return;
      this.tone('square', 150, 60, 0, 0.09, 0.13);
      this.tone('square', 195, 60, 0.1, 0.09, 0.13);
      var now = this.ctx.currentTime;
      var coin = this.ctx.createOscillator();
      var cGain = this.ctx.createGain();
      coin.type = 'square';
      coin.frequency.setValueAtTime(987.77, now + 0.18);
      coin.frequency.setValueAtTime(1318.51, now + 0.25);
      cGain.gain.setValueAtTime(0.12, now + 0.18);
      cGain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
      coin.connect(cGain);
      cGain.connect(this.ctx.destination);
      coin.start(now + 0.18);
      coin.stop(now + 0.45);
    } catch {}
  };

  ArcadeSynth.prototype.playBonk = function () {
    if (this.muted) return;
    try {
      this.wake();
      if (!this.ctx) return;
      this.tone('sawtooth', 165, 48, 0, 0.25, 0.18);
    } catch {}
  };

  ArcadeSynth.prototype.playFanfare = function () {
    if (this.muted) return;
    try {
      this.wake();
      if (!this.ctx) return;
      var notes = [
        { f: 392.0, t: 0.0, d: 0.11 },
        { f: 523.25, t: 0.12, d: 0.11 },
        { f: 659.25, t: 0.24, d: 0.11 },
        { f: 783.99, t: 0.36, d: 0.22 },
        { f: 659.25, t: 0.6, d: 0.11 },
        { f: 783.99, t: 0.72, d: 0.4 },
      ];
      for (var i = 0; i < notes.length; i++) this.tone('square', notes[i].f, 0, notes[i].t, notes[i].d, 0.13);
    } catch {}
  };

  var audio = new ArcadeSynth();

  // =========================================================
  // 2. DOM & ROBUST CANVAS SIZING
  // =========================================================
  var container = $('canvasContainer');
  var canvas = $('gameCanvas');
  var ctx = canvas.getContext('2d');

  var scoreText = $('scoreText');
  var bestText = $('bestText');
  var levelBadge = $('levelBadge');
  var streakLabel = $('streakLabel');
  var streakPips = root.querySelectorAll('.streak-pip');
  var windIcon = $('windIcon');
  var windText = $('windText');
  var doubloonBadge = $('doubloonBadge');
  var doubloonEmoji = $('doubloonEmoji');
  var doubloonTitle = $('doubloonTitle');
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
    doubloonAwarded: false,
    chainsBrokenTimer: 0,
    goldenTimer: 0,
    levelBannerTimer: 0,
    time: 0,
    hasThrown: false,
    wind: 0,
    windPhase: 0.4,
    windAmplitude: 8.5,
    intermission: { active: false, timer: 0, duration: 5.5, fromLevel: 1, toLevel: 2, bonusAwarded: false, musicTimer: 0, noteIndex: 0 },
    sloth: {
      xNorm: 0.5, yNorm: 0.29, swayPhase: 0, targetXNorm: 0.65, moveDir: 1, patternTimer: 1.2, hesitateTimer: 0, driftPhase: 0,
      mouthTimer: 0, mouthCycleDuration: 2.75, mouthOpenRatio: 1, isMouthOpen: true, chompTimer: 0, bonkTimer: 0,
    },
    chunk: { throwTimer: 0, cheerTimer: 0, winceTimer: 0 },
    candy: { active: false, bouncing: false, bounceTimer: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, rot: 0, vRot: 0 },
    aim: { normX: 0.5, keys: {} },
    popups: [],
    particles: [],
    stalactites: [],
    torches: [],
    dust: [],
  };

  function buildCavernDetails() {
    state.stalactites = [];
    var count = 16;
    for (var i = 0; i < count; i++) {
      state.stalactites.push({ xNorm: (i + 0.5) / count, len: 28 + ((i * 37) % 52), width: 14 + ((i * 19) % 16) });
    }
    state.torches = [{ xNorm: 0.14, yNorm: 0.36 }, { xNorm: 0.86, yNorm: 0.36 }];
    state.dust = [];
    for (var d = 0; d < 24; d++) {
      state.dust.push({ xNorm: Math.random(), yNorm: Math.random() * 0.78, size: 1.5 + Math.random() * 2, speed: 0.015 + Math.random() * 0.025, phase: Math.random() * Math.PI * 2 });
    }
  }

  function getChunkHandPos() {
    return { x: W * 0.5 + 34, y: H * 0.81 };
  }

  function getSlothScale() {
    if (H < 430) return Math.max(0.88, (H / 430) * 1.15);
    return 1.2;
  }

  // =========================================================
  // 4. CONSTANT IDEAL PARABOLIC TRAJECTORY (NO POWER BAR)
  // =========================================================
  function calculateIdealThrow(aimNormX) {
    var clampedNorm = Math.max(0.14, Math.min(0.86, aimNormX));
    var hand = getChunkHandPos();
    var hopOffsetY = getSlothHopOffset();
    var slothScale = getSlothScale();
    var targetMouthY = state.sloth.yNorm * H + hopOffsetY + 12 * slothScale;
    var initialTargetX = clampedNorm * W;
    var deltaY = targetMouthY - hand.y;
    var vy = (deltaY - 0.5 * GRAVITY * FLIGHT_TIME * FLIGHT_TIME) / FLIGHT_TIME;
    var vx = (initialTargetX - hand.x) / FLIGHT_TIME;
    var vz = 1 / FLIGHT_TIME;
    var windAccelX = state.wind * WIND_FORCE;
    var landingX = hand.x + vx * FLIGHT_TIME + 0.5 * windAccelX * FLIGHT_TIME * FLIGHT_TIME;
    return { vx: vx, vy: vy, vz: vz, landingX: landingX, landingY: targetMouthY };
  }

  function getSlothHopOffset() {
    if (state.level < 4) return 0;
    var driftAmp = Math.min(16, 11 + (state.level - 4) * 2);
    return Math.sin(state.sloth.driftPhase) * driftAmp;
  }

  function fireBabyRuth() {
    if (!state.started || state.intermission.active || state.candy.active) return;
    var hand = getChunkHandPos();
    var shot = calculateIdealThrow(state.aim.normX);
    var c = state.candy;
    c.active = true;
    c.bouncing = false;
    c.x = hand.x;
    c.y = hand.y;
    c.z = 0;
    c.vx = shot.vx;
    c.vy = shot.vy;
    c.vz = shot.vz;
    c.rot = 0;
    c.vRot = (shot.vx >= 0 ? 1 : -1) * 10;
    state.chunk.throwTimer = 0.35;
    audio.playThrow();
    if (!state.hasThrown) {
      state.hasThrown = true;
      readyBanner.style.opacity = '0';
    }
  }

  function resetCandy() {
    var hand = getChunkHandPos();
    state.candy.active = false;
    state.candy.bouncing = false;
    state.candy.z = 0;
    state.candy.x = hand.x;
    state.candy.y = hand.y;
    state.candy.rot = -0.25;
  }

  function startGame() {
    audio.wake();
    state.started = true;
    startScreen.classList.add('hidden');
    readyBanner.style.opacity = state.hasThrown ? '0' : '1';
    statusTicker.textContent = 'Line up the reticle with Sloth & toss when his mouth is OPEN!';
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
    if (!state.candy.active) fireBabyRuth();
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
    if ((e.code === 'Space' || e.code === 'Enter') && !e.repeat && !state.candy.active) fireBabyRuth();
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
    if (absWind === 0) {
      windText.textContent = '0 MPH';
      windIcon.textContent = '🍃';
    } else if (state.wind > 0) {
      windText.textContent = absWind + ' MPH →';
      windIcon.textContent = '💨';
    } else {
      windText.textContent = '← ' + absWind + ' MPH';
      windIcon.textContent = '💨';
    }
    if (state.goldenTimer > 0) {
      doubloonBadge.classList.add('unlocked');
      doubloonEmoji.textContent = '✨';
      doubloonTitle.textContent = 'GOLD RUTH: ' + Math.ceil(state.goldenTimer) + 's (150 PTS)';
    } else if (state.doubloonAwarded) {
      doubloonBadge.classList.add('unlocked');
      doubloonEmoji.textContent = '🪙';
      doubloonTitle.textContent = 'DOUBLOON UNLOCKED!';
    } else {
      doubloonBadge.classList.remove('unlocked');
      doubloonEmoji.textContent = '🔒';
      doubloonTitle.textContent = 'DOUBLOON';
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
    state.doubloonAwarded = false;
    state.chainsBrokenTimer = 0;
    state.goldenTimer = 0;
    state.levelBannerTimer = 0;
    state.windAmplitude = 8.5;
    state.windPhase = Math.random() * Math.PI * 2;
    state.aim.normX = 0.5;
    state.intermission.active = false;
    state.intermission.timer = 0;
    var s = state.sloth;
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
    resetCandy();
    syncHUD();
    statusTicker.textContent = 'New game started! Reach 2,000 pts for the Truffle Shuffle & Level 2!';
  }

  // =========================================================
  // 7. INTERMISSION & ERRATIC LEVEL PROGRESSION
  // =========================================================
  var MELODY = [523.25, 659.25, 783.99, 659.25, 587.33, 698.46, 880.0, 698.46, 523.25, 659.25, 783.99, 1046.5, 987.77, 880.0, 783.99, 659.25];

  function playIntermissionNote(idx) {
    if (audio.muted) return;
    try {
      audio.wake();
      if (!audio.ctx) return;
      audio.tone('square', MELODY[idx % MELODY.length], 0, 0, 0.15, 0.09);
    } catch {}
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
    statusTicker.textContent = 'INTERMISSION! Chunk performs the Truffle Shuffle!';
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
    // +200 Truffle Shuffle bonus mid-cutscene (keeps the next 2,000-point milestone fair)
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
    // Wind stays moderate (-12 to +12 MPH) and Sloth's pace calm and readable
    state.windAmplitude = Math.min(12, 8.5 + (nextLvl - 1) * 1.1);
    state.sloth.mouthCycleDuration = Math.max(2.25, 2.75 - (nextLvl - 1) * 0.1);
    state.sloth.patternTimer = 0.9;
    state.sloth.hesitateTimer = 0;
    state.sloth.targetXNorm = 0.24 + Math.random() * 0.52;
    state.sloth.moveDir = state.sloth.targetXNorm >= state.sloth.xNorm ? 1 : -1;
    syncHUD();
    if (nextLvl === 2) statusTicker.textContent = 'LEVEL 2: Unpredictable pauses & direction reversals along the ledge!';
    else if (nextLvl === 3) statusTicker.textContent = 'LEVEL 3: Random waypoint wandering & fake-out steps!';
    else statusTicker.textContent = 'LEVEL ' + nextLvl + ': Waypoint wandering + gentle vertical figure-8 drift!';
  }

  function updateSlothMovement(dt) {
    var s = state.sloth;
    if (state.level === 1 || !state.started) {
      // Level 1 and the title screen: a smooth, predictable back-and-forth sway
      s.swayPhase += dt * 1.15;
      s.xNorm = Math.max(0.2, Math.min(0.8, 0.5 + Math.sin(s.swayPhase) * 0.24));
      s.driftPhase = 0;
      return;
    }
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

    // Cave Breeze (gentle-to-moderate gusts)
    state.windPhase += dt * (0.45 + Math.min(0.35, (state.level - 1) * 0.08));
    state.wind = Math.sin(state.windPhase) * state.windAmplitude;
    syncHUD();

    updateSlothMovement(dt);

    // Sloth's mouth rhythm
    var s = state.sloth;
    s.mouthTimer = (s.mouthTimer + dt) % s.mouthCycleDuration;
    var open = s.mouthTimer / s.mouthCycleDuration < 0.63;
    s.mouthOpenRatio = open ? 1 : 0;
    s.isMouthOpen = open;

    if (s.chompTimer > 0) s.chompTimer = Math.max(0, s.chompTimer - dt);
    if (s.bonkTimer > 0) s.bonkTimer = Math.max(0, s.bonkTimer - dt);
    if (state.chunk.throwTimer > 0) state.chunk.throwTimer = Math.max(0, state.chunk.throwTimer - dt);
    if (state.chunk.cheerTimer > 0) state.chunk.cheerTimer = Math.max(0, state.chunk.cheerTimer - dt);
    if (state.chunk.winceTimer > 0) state.chunk.winceTimer = Math.max(0, state.chunk.winceTimer - dt);
    if (state.levelBannerTimer > 0) state.levelBannerTimer = Math.max(0, state.levelBannerTimer - dt);

    if (state.chainsBrokenTimer > 0) {
      state.chainsBrokenTimer = Math.max(0, state.chainsBrokenTimer - dt);
      if (state.chainsBrokenTimer === 0) {
        celebrationBanner.classList.remove('visible');
        state.goldenTimer = 15.0;
        addPopup('GOLDEN RUTH MODE! 15s (150 PTS)', W * 0.5, H * 0.44, '#fbbf24', 32);
        statusTicker.textContent = 'GOLDEN BABY RUTHS ACTIVE (15s)! Each catch is worth 150 points!';
      }
    } else if (state.goldenTimer > 0) {
      state.goldenTimer = Math.max(0, state.goldenTimer - dt);
      if (state.goldenTimer === 0) statusTicker.textContent = 'Golden Baby Ruth bonus ended! Land 3 in a row to trigger it again!';
    }

    for (var d = 0; d < state.dust.length; d++) {
      var mote = state.dust[d];
      mote.xNorm += (state.wind * 0.002 + mote.speed * 0.25) * dt;
      if (mote.xNorm > 1) mote.xNorm -= 1;
      if (mote.xNorm < 0) mote.xNorm += 1;
    }

    var c = state.candy;
    if (c.active) {
      if (c.bouncing) {
        c.bounceTimer -= dt;
        c.x += c.vx * dt;
        c.y += c.vy * dt;
        c.vy += GRAVITY * dt;
        c.rot += c.vRot * dt;
        if (c.bounceTimer <= 0 || c.y > H + 40) resetCandy();
      } else {
        c.vx += state.wind * WIND_FORCE * dt;
        c.vy += GRAVITY * dt;
        c.x += c.vx * dt;
        c.y += c.vy * dt;
        c.z += c.vz * dt;
        c.rot += c.vRot * dt;
        // Golden sparkle trail during Golden Baby Ruth mode
        if (state.goldenTimer > 0 && Math.random() < 0.65) {
          state.particles.push({
            x: c.x + (Math.random() - 0.5) * 14, y: c.y + (Math.random() - 0.5) * 10, vx: (Math.random() - 0.5) * 35, vy: -20 - Math.random() * 30,
            color: Math.random() < 0.5 ? '#fde047' : '#fbbf24', size: 4 + Math.random() * 3, life: 0.35, maxLife: 0.35,
          });
        }
        if (c.z >= 1) {
          c.z = 1;
          checkSlothHit();
        }
      }
    } else {
      var hand = getChunkHandPos();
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

  function checkSlothHit() {
    var c = state.candy;
    var slothScale = getSlothScale();
    var slothX = Math.max(0.2, Math.min(0.8, state.sloth.xNorm)) * W;
    var slothY = state.sloth.yNorm * H + getSlothHopOffset();
    var mouthX = slothX;
    var mouthY = slothY + 12 * slothScale;
    var dx = c.x - mouthX;
    var dy = c.y - mouthY;
    var dist = Math.hypot(dx, dy);
    var mouthHitRadius = 58 * (slothScale / 1.15);
    var bodyHitRadius = 84 * (slothScale / 1.15);

    if (dist <= mouthHitRadius && state.sloth.mouthOpenRatio > 0.35) {
      audio.playChompAndCoin();
      state.streak += 1;
      var isGolden = state.goldenTimer > 0;
      state.score += isGolden ? 150 : 100;
      if (state.score > state.best) state.best = state.score;
      state.sloth.chompTimer = 0.55;
      state.chunk.cheerTimer = 0.85;
      var cheers = isGolden ? ['GOLDEN CHOMP!! +150!', '150 PTS!! ROCKY ROAD!', 'TREASURE RUTH!! +150!'] : ['YUM!! +100!', 'ROCKY ROAD!! +100!', 'SLOTH LOVE CHUNK!! +100!'];
      addPopup(cheers[(state.streak - 1) % cheers.length], mouthX, mouthY - 46, isGolden ? '#fde047' : '#4ade80', 34);
      spawnBurst(mouthX, mouthY, isGolden ? ['#fef08a', '#fbbf24', '#f59e0b', '#ffffff'] : ['#fbbf24', '#4ade80', '#f87171', '#38bdf8'], isGolden ? 24 : 18);
      if (state.streak >= 3) {
        triggerThreeStreakPayoff(slothX, slothY);
      } else {
        statusTicker.textContent = (isGolden ? 'GOLDEN CHOMP! +150 pts' : 'CHOMP! +100 pts') + ' (' + state.streak + '/3 streak • Next level at ' + state.level * POINTS_PER_LEVEL + ')';
      }
      syncHUD();
      resetCandy();
      var targetLevel = Math.floor(state.score / POINTS_PER_LEVEL) + 1;
      if (targetLevel > state.level) startIntermission(targetLevel);
    } else if (dist <= bodyHitRadius) {
      audio.playBonk();
      state.streak = 0;
      state.sloth.bonkTimer = 0.45;
      state.chunk.winceTimer = 0.55;
      c.bouncing = true;
      c.bounceTimer = 0.55;
      c.vx = (dx >= 0 ? 1 : -1) * 160;
      c.vy = -240;
      c.vRot = 14;
      addPopup('BONK! MOUTH CLOSED!', mouthX, mouthY - 40, '#f87171', 30);
      spawnBurst(c.x, c.y, ['#f87171', '#fb923c', '#ffffff'], 10);
      statusTicker.textContent = 'BONK! Wait until the reticle turns GREEN ("TOSS!") when his mouth opens!';
      syncHUD();
    } else {
      state.streak = 0;
      state.chunk.winceTimer = 0.45;
      addPopup('WHOOSH!', c.x, c.y - 16, '#94a3b8', 26);
      statusTicker.textContent = 'Missed! Lead Sloth slightly and watch the Cave Breeze wind curve.';
      syncHUD();
      resetCandy();
    }
  }

  function triggerThreeStreakPayoff(slothX, slothY) {
    audio.playFanfare();
    state.doubloonAwarded = true;
    state.chainsBrokenTimer = 3.6;
    celebrationBanner.classList.add('visible');
    spawnBurst(slothX - 95, slothY + 25, ['#e2e8f0', '#fbbf24', '#38bdf8', '#f43f5e'], 26);
    spawnBurst(slothX + 95, slothY + 25, ['#e2e8f0', '#fbbf24', '#38bdf8', '#f43f5e'], 26);
    statusTicker.textContent = "HEY YOU GUYS!! 3-in-a-row! Sloth broke his chains & awarded the Goonie Doubloon!";
    state.streak = 0;
  }

  // =========================================================
  // 9. CANVAS RENDERING (CAVERN, SLOTH, RETICLE, CHUNK)
  // =========================================================
  function drawCavern() {
    var bgGrad = ctx.createLinearGradient(0, 0, 0, H);
    bgGrad.addColorStop(0, '#090612');
    bgGrad.addColorStop(0.5, '#19112b');
    bgGrad.addColorStop(1, '#261a3b');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    // Distant stone arch
    ctx.fillStyle = '#120c21';
    ctx.beginPath();
    ctx.arc(W * 0.5, H * 0.56, Math.min(W * 0.44, H * 0.48), Math.PI, 0);
    ctx.lineTo(W * 0.94, H);
    ctx.lineTo(W * 0.06, H);
    ctx.closePath();
    ctx.fill();

    // Stalactites
    ctx.fillStyle = '#1e1633';
    for (var i = 0; i < state.stalactites.length; i++) {
      var st = state.stalactites[i];
      var sx = st.xNorm * W;
      ctx.beginPath();
      ctx.moveTo(sx - st.width * 0.5, 0);
      ctx.lineTo(sx + st.width * 0.5, 0);
      ctx.lineTo(sx, st.len);
      ctx.closePath();
      ctx.fill();
    }

    // Floor
    var floorY = H * 0.66;
    var floorGrad = ctx.createLinearGradient(0, floorY, 0, H);
    floorGrad.addColorStop(0, '#231936');
    floorGrad.addColorStop(1, '#110c1c');
    ctx.fillStyle = floorGrad;
    ctx.fillRect(0, floorY, W, H - floorY);

    // Treasure chest
    ctx.save();
    ctx.translate(W * 0.83, floorY - 8);
    var glow = ctx.createRadialGradient(0, -10, 4, 0, -10, 56);
    glow.addColorStop(0, 'rgba(251, 191, 36, 0.42)');
    glow.addColorStop(1, 'rgba(251, 191, 36, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, -10, 56, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#78350f';
    ctx.strokeStyle = '#09090b';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.rect(-24, -14, 48, 22);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#fbbf24';
    ctx.beginPath();
    ctx.arc(-8, -15, 7, 0, Math.PI * 2);
    ctx.arc(4, -16, 8, 0, Math.PI * 2);
    ctx.arc(14, -14, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Torches
    for (var t = 0; t < state.torches.length; t++) {
      var torch = state.torches[t];
      var tx = torch.xNorm * W;
      var ty = torch.yNorm * H;
      var flicker = Math.sin(state.time * 18 + t * 3) * 3;
      var tGlow = ctx.createRadialGradient(tx, ty - 16, 4, tx, ty - 16, 72);
      tGlow.addColorStop(0, 'rgba(251, 146, 60, 0.35)');
      tGlow.addColorStop(1, 'rgba(251, 146, 60, 0)');
      ctx.fillStyle = tGlow;
      ctx.beginPath();
      ctx.arc(tx, ty - 16, 72, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#78350f';
      ctx.fillRect(tx - 4, ty - 8, 8, 28);
      ctx.fillStyle = '#f97316';
      ctx.beginPath();
      ctx.ellipse(tx, ty - 18, 9, 14 + flicker * 0.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fde047';
      ctx.beginPath();
      ctx.ellipse(tx, ty - 15, 5, 8 + flicker * 0.3, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Cave Breeze wisps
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

    var leftPillarX = W * 0.2;
    var rightPillarX = W * 0.8;
    drawPillar(leftPillarX, floorY);
    drawPillar(rightPillarX, floorY);
    return { leftPillarX: leftPillarX, rightPillarX: rightPillarX };
  }

  function drawPillar(px, floorY) {
    ctx.save();
    ctx.fillStyle = '#29203d';
    ctx.strokeStyle = '#09090b';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.rect(px - 22, H * 0.12, 44, floorY - H * 0.12 + 12);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(px, H * 0.36, 10, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  function drawChainLine(x1, y1, x2, y2) {
    var links = 7;
    ctx.save();
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 3;
    for (var i = 0; i <= links; i++) {
      var t = i / links;
      ctx.beginPath();
      ctx.ellipse(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t + Math.sin(t * Math.PI) * 14, 7, 4.5, 0.2, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawSloth(pillars) {
    var slothScale = getSlothScale();
    var sx = Math.max(0.2, Math.min(0.8, state.sloth.xNorm)) * W;
    var sy = state.sloth.yNorm * H + getSlothHopOffset();
    var bob = Math.sin(state.sloth.swayPhase * 2) * 3.5;
    var shakeX = state.sloth.bonkTimer > 0 ? Math.sin(state.time * 55) * 7 : 0;
    var ledgeY = sy + 92 * slothScale;

    // Spotlight behind Sloth
    ctx.save();
    var spotRadius = Math.max(135, 165 * slothScale);
    var spotGrad = ctx.createRadialGradient(sx, sy + 16, 14, sx, sy + 16, spotRadius);
    spotGrad.addColorStop(0, 'rgba(254, 240, 138, 0.34)');
    spotGrad.addColorStop(0.55, 'rgba(251, 191, 36, 0.14)');
    spotGrad.addColorStop(1, 'rgba(251, 191, 36, 0)');
    ctx.fillStyle = spotGrad;
    ctx.beginPath();
    ctx.arc(sx, sy + 16, spotRadius, 0, Math.PI * 2);
    ctx.fill();

    // Stone ledge
    var ledgeW = W * 0.68;
    var ledgeX = (W - ledgeW) * 0.5;
    var ledgeGrad = ctx.createLinearGradient(0, ledgeY, 0, ledgeY + 28);
    ledgeGrad.addColorStop(0, '#57467b');
    ledgeGrad.addColorStop(0.35, '#3b2e58');
    ledgeGrad.addColorStop(1, '#1e1633');
    ctx.fillStyle = ledgeGrad;
    ctx.strokeStyle = '#09090b';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(ledgeX, ledgeY, ledgeW, 24, 8);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = 'rgba(253, 224, 71, 0.55)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(ledgeX + 8, ledgeY + 2);
    ctx.lineTo(ledgeX + ledgeW - 8, ledgeY + 2);
    ctx.stroke();
    ctx.restore();

    if (state.chainsBrokenTimer <= 0 && pillars) {
      drawChainLine(pillars.leftPillarX, H * 0.36, sx - 44 * slothScale, sy + 36 * slothScale);
      drawChainLine(pillars.rightPillarX, H * 0.36, sx + 44 * slothScale, sy + 36 * slothScale);
    }

    ctx.save();
    ctx.translate(sx + shakeX, sy + bob);
    ctx.scale(slothScale, slothScale);

    // Tee and chest emblem
    ctx.fillStyle = '#4f46e5';
    ctx.strokeStyle = '#09090b';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(-48, 22, 96, 66, 20);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(-34, 23, 8, 64);
    ctx.fillRect(26, 23, 8, 64);
    ctx.fillStyle = '#fbbf24';
    ctx.fillRect(-35, 52, 10, 6);
    ctx.fillRect(25, 52, 10, 6);
    ctx.fillStyle = '#facc15';
    ctx.beginPath();
    ctx.moveTo(0, 32);
    ctx.lineTo(18, 44);
    ctx.lineTo(0, 62);
    ctx.lineTo(-18, 44);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#dc2626';
    ctx.font = '900 14px Impact, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('S', 0, 47);

    // Head and ears
    ctx.fillStyle = '#f6c8a8';
    ctx.strokeStyle = '#09090b';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(0, -4, 34, 38, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(-36, -12, 8, 12, -0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(36, 4, 8, 12, 0.25, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Hair
    ctx.fillStyle = '#451a03';
    ctx.beginPath();
    ctx.arc(-6, -40, 8, 0, Math.PI * 2);
    ctx.arc(5, -42, 9, 0, Math.PI * 2);
    ctx.fill();

    // Eyes
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(-12, -16, 7, 0, Math.PI * 2);
    ctx.arc(13, -8, 7.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#09090b';
    ctx.beginPath();
    ctx.arc(-11, -16, 3.2, 0, Math.PI * 2);
    ctx.arc(13, -8, 3.5, 0, Math.PI * 2);
    ctx.fill();

    // Mouth
    if (state.sloth.chompTimer > 0) {
      ctx.fillStyle = '#7f1d1d';
      ctx.beginPath();
      ctx.arc(0, 12, 16, 0, Math.PI);
      ctx.fill();
      ctx.stroke();
    } else if (state.sloth.isMouthOpen) {
      ctx.fillStyle = '#450a0a';
      ctx.beginPath();
      ctx.ellipse(0, 12, 20, 16, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#f43f5e';
      ctx.beginPath();
      ctx.ellipse(0, 20, 11, 6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(-4, -3, 8, 6);
    } else {
      ctx.strokeStyle = '#09090b';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(-16, 14);
      ctx.quadraticCurveTo(0, 10, 16, 14);
      ctx.stroke();
    }

    // Mouth rhythm bar
    var barW = 74;
    var barH = 8;
    var barX = -barW * 0.5;
    var barY = -62;
    ctx.fillStyle = 'rgba(9, 9, 11, 0.85)';
    ctx.beginPath();
    ctx.roundRect(barX - 2, barY - 2, barW + 4, barH + 4, 5);
    ctx.fill();
    var cycleFrac = state.sloth.mouthTimer / state.sloth.mouthCycleDuration;
    var remainingRatio = state.sloth.isMouthOpen ? Math.max(0, (0.65 - cycleFrac) / 0.65) : Math.max(0, (1.0 - cycleFrac) / 0.35);
    ctx.fillStyle = state.sloth.isMouthOpen ? '#4ade80' : '#f87171';
    ctx.beginPath();
    ctx.roundRect(barX, barY, barW * remainingRatio, barH, 3);
    ctx.fill();
    ctx.font = '700 9px "Courier New", monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = state.sloth.isMouthOpen ? '#4ade80' : '#fca5a5';
    ctx.fillText(state.sloth.isMouthOpen ? 'OPEN!' : 'CLOSED', 0, barY - 7);
    ctx.restore();
  }

  function drawTrajectoryAndReticle() {
    if (!state.started || state.candy.active) return;
    var hand = getChunkHandPos();
    var windAccelX = state.wind * WIND_FORCE;
    var shot = calculateIdealThrow(state.aim.normX);
    var slothX = Math.max(0.2, Math.min(0.8, state.sloth.xNorm)) * W;
    var readyToChomp = Math.abs(shot.landingX - slothX) <= 48 && state.sloth.isMouthOpen;
    var reticleColor = readyToChomp ? '#4ade80' : '#fbbf24';

    var dots = 13;
    for (var i = 1; i <= dots; i++) {
      var t = (i / dots) * FLIGHT_TIME;
      var px = hand.x + shot.vx * t + 0.5 * windAccelX * t * t;
      var py = hand.y + shot.vy * t + 0.5 * GRAVITY * t * t;
      var r = Math.max(2.5, 6.5 * (1 - (i / dots) * 0.52));
      ctx.fillStyle = readyToChomp ? 'rgba(74, 222, 128, ' + (0.88 - i * 0.04) + ')' : 'rgba(251, 191, 36, ' + (0.82 - i * 0.04) + ')';
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fill();
    }

    var rx = shot.landingX;
    var ry = shot.landingY;
    ctx.save();
    ctx.strokeStyle = reticleColor;
    ctx.lineWidth = 3;
    ctx.shadowColor = reticleColor;
    ctx.shadowBlur = readyToChomp ? 16 : 8;
    ctx.beginPath();
    ctx.arc(rx, ry, readyToChomp ? 19 : 15, 0, Math.PI * 2);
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
      ctx.fillStyle = '#4ade80';
      ctx.fillText('TOSS!', rx, ry + 36);
    }
    ctx.restore();
  }

  function drawChunk() {
    var cx = W * 0.5;
    var cy = H * 0.94;
    var bounce = state.chunk.cheerTimer > 0 ? Math.abs(Math.sin(state.time * 16)) * -15 : Math.sin(state.time * 3.2) * 2;
    ctx.save();
    ctx.translate(cx, cy + bounce);

    // Hawaiian shirt
    ctx.fillStyle = '#ef4444';
    ctx.strokeStyle = '#09090b';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.roundRect(-80, -58, 160, 98, 34);
    ctx.fill();
    ctx.stroke();
    var flowers = [
      { x: -46, y: -26, c: '#facc15' }, { x: 40, y: -22, c: '#38bdf8' }, { x: -18, y: -4, c: '#4ade80' },
      { x: 24, y: 2, c: '#facc15' }, { x: -54, y: 6, c: '#38bdf8' },
    ];
    for (var fIdx = 0; fIdx < flowers.length; fIdx++) {
      var f = flowers[fIdx];
      ctx.fillStyle = f.c;
      for (var p = 0; p < 5; p++) {
        var a = (p * Math.PI * 2) / 5;
        ctx.beginPath();
        ctx.arc(f.x + Math.cos(a) * 6, f.y + Math.sin(a) * 6, 4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(f.x, f.y, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Collar
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.moveTo(-22, -57);
    ctx.lineTo(0, -35);
    ctx.lineTo(22, -57);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Head
    ctx.fillStyle = '#fbd3b0';
    ctx.strokeStyle = '#09090b';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, -86, 35, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Curly hair
    ctx.fillStyle = '#5c2d16';
    ctx.beginPath();
    var curls = [[-26, -98, 13], [-14, -111, 15], [2, -114, 16], [18, -109, 15], [28, -96, 13], [-31, -84, 11], [31, -84, 11]];
    for (var cIdx = 0; cIdx < curls.length; cIdx++) {
      ctx.moveTo(curls[cIdx][0] + curls[cIdx][2], curls[cIdx][1]);
      ctx.arc(curls[cIdx][0], curls[cIdx][1], curls[cIdx][2], 0, Math.PI * 2);
    }
    ctx.fill();
    ctx.stroke();

    // Eye, cheek, expression
    ctx.fillStyle = '#09090b';
    ctx.beginPath();
    ctx.arc(14, -88, 3.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(244, 63, 94, 0.35)';
    ctx.beginPath();
    ctx.arc(19, -78, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#09090b';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    if (state.chunk.winceTimer > 0) ctx.arc(12, -70, 7, Math.PI, 0);
    else ctx.arc(12, -75, 9, 0.1 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();

    // Throwing arm
    ctx.save();
    ctx.translate(42, -46);
    ctx.rotate(state.chunk.throwTimer > 0 ? -1.1 : 0.12);
    ctx.fillStyle = '#fbd3b0';
    ctx.strokeStyle = '#09090b';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(-10, -28, 20, 34, 10);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    ctx.restore();
  }

  function drawBabyRuth() {
    var c = state.candy;
    var scale = Math.max(0.38, 1 - c.z * 0.58);
    var isGolden = state.goldenTimer > 0;
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.rotate(c.rot);
    ctx.scale(scale, scale);
    var w = 64;
    var h = 24;
    if (isGolden) {
      ctx.shadowColor = '#fbbf24';
      ctx.shadowBlur = 18;
    }
    ctx.fillStyle = isGolden ? '#fde047' : '#e2e8f0';
    ctx.strokeStyle = '#09090b';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(-w * 0.5 - 7, -h * 0.44, w + 14, h * 0.88, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = isGolden ? '#facc15' : '#f8fafc';
    ctx.beginPath();
    ctx.roundRect(-w * 0.5, -h * 0.5, w, h, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = isGolden ? '#991b1b' : '#dc2626';
    ctx.fillRect(-w * 0.5 + 2, -h * 0.5 + 3, w - 4, h - 6);
    ctx.fillStyle = isGolden ? '#fef08a' : '#ffffff';
    ctx.font = '900 11px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(isGolden ? 'GOLD' : 'RUTH', 0, 1);
    ctx.restore();
  }

  function drawEffects() {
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
      ctx.beginPath();
      ctx.roundRect(bx, by, boxW, boxH, 14);
      ctx.fill();
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.font = '900 30px Impact, "Arial Black", sans-serif';
      ctx.fillStyle = '#fbbf24';
      ctx.fillText('LEVEL ' + state.level + ' — GO!!', W * 0.5, by + 35);
      ctx.font = '700 12px "Courier New", monospace';
      ctx.fillStyle = '#38bdf8';
      var sub = state.level === 2 ? 'UNPREDICTABLE PAUSES & DIRECTION REVERSALS!' : state.level === 3 ? 'ERRATIC WAYPOINT WANDERING & FAKE-OUT STEPS!' : 'WAYPOINT WANDERING + GENTLE FIGURE-8 DRIFT!';
      ctx.fillText(sub, W * 0.5, by + 57);
      ctx.restore();
    }
  }

  // =========================================================
  // 10. "TRUFFLE SHUFFLE" INTERMISSION RENDERER
  // =========================================================
  function drawIntermission() {
    var im = state.intermission;
    var t = im.timer;
    var dur = im.duration;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, H);

    var trackTop = H * 0.25;
    var trackBottom = H * 0.77;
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
    ctx.fillText('INTERMISSION: THE TRUFFLE SHUFFLE', W * 0.5, trackTop - 12);

    // Three phases over 5.5 s: Chunk runs in, shuffles under the spotlight, then Sloth chases him off.
    var centerX = W * 0.5;
    var stageY = H * 0.55;
    var chunkX = centerX;
    var slothX = centerX - 155;
    var isShuffling = false;
    var runCycle = Math.sin(t * 20);
    if (t < 1.35) {
      chunkX = -70 + (centerX + 70) * (t / 1.35);
      slothX = chunkX - 165;
    } else if (t < 4.15) {
      isShuffling = true;
      chunkX = centerX;
      slothX = centerX - 175 + Math.sin(t * 8) * 8;
    } else {
      chunkX = centerX + (W + 140 - centerX) * ((t - 4.15) / (dur - 4.15));
      slothX = chunkX - 155;
    }

    // Pellets Chunk eats on the way in
    var pelletCount = 14;
    if (t < 1.35) {
      ctx.fillStyle = '#fde68a';
      for (var i = 0; i < pelletCount; i++) {
        var px = W * 0.12 + W * 0.76 * (i / (pelletCount - 1));
        if (px > chunkX + 24) ctx.fillRect(px - 4, stageY + 34, 8, 8);
      }
    }

    if (isShuffling) {
      var spotGrad = ctx.createRadialGradient(centerX, stageY - 10, 12, centerX, stageY + 10, 165);
      spotGrad.addColorStop(0, 'rgba(250, 204, 21, 0.30)');
      spotGrad.addColorStop(0.65, 'rgba(56, 189, 248, 0.10)');
      spotGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = spotGrad;
      ctx.beginPath();
      ctx.arc(centerX, stageY + 10, 165, 0, Math.PI * 2);
      ctx.fill();
    }

    drawIntermissionSloth(slothX, stageY, isShuffling, runCycle);
    drawIntermissionChunk(chunkX, stageY, isShuffling, t, runCycle);

    if (isShuffling) {
      var flash = Math.floor(t * 8) % 2 === 0;
      ctx.font = '900 32px Impact, "Arial Black", sans-serif';
      ctx.fillStyle = flash ? '#f43f5e' : '#facc15';
      ctx.fillText('TRUFFLE SHUFFLE!!  +200 BONUS!', W * 0.5, trackBottom + 36);
      ctx.font = '900 22px Arial, sans-serif';
      ctx.fillStyle = '#38bdf8';
      ctx.fillText('♪', chunkX - 75 - Math.sin(t * 7) * 14, stageY - 45 - ((t * 35) % 25));
      ctx.fillStyle = '#4ade80';
      ctx.fillText('♫', chunkX + 75 + Math.cos(t * 7) * 14, stageY - 52 - ((t * 42) % 25));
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

  function drawIntermissionSloth(x, y, isCheering, runCycle) {
    var bob = isCheering ? -Math.abs(Math.sin(state.time * 12)) * 12 : Math.abs(runCycle) * -6;
    ctx.save();
    ctx.translate(x, y + bob);
    ctx.fillStyle = '#1e3a8a';
    var legSwing = isCheering ? 0 : runCycle * 10;
    ctx.fillRect(-16 + legSwing, 24, 12, 26);
    ctx.fillRect(4 - legSwing, 24, 12, 26);
    ctx.fillStyle = '#4f46e5';
    ctx.beginPath();
    ctx.roundRect(-24, -14, 48, 42, 10);
    ctx.fill();
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(-16, -13, 5, 40);
    ctx.fillRect(11, -13, 5, 40);
    // Raised arm with a Baby Ruth
    ctx.save();
    ctx.translate(22, -8);
    ctx.rotate(isCheering ? -0.9 + Math.sin(state.time * 14) * 0.25 : -0.4);
    ctx.fillStyle = '#f6c8a8';
    ctx.fillRect(-4, -22, 9, 24);
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(-10, -30, 22, 10);
    ctx.restore();
    // Head, eyes, grin
    ctx.fillStyle = '#f6c8a8';
    ctx.beginPath();
    ctx.ellipse(0, -32, 19, 21, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(-6, -37, 4.5, 0, Math.PI * 2);
    ctx.arc(8, -33, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#000000';
    ctx.beginPath();
    ctx.arc(-5, -37, 2, 0, Math.PI * 2);
    ctx.arc(8, -33, 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#7f1d1d';
    ctx.beginPath();
    ctx.arc(1, -22, 10, 0, Math.PI);
    ctx.fill();
    ctx.restore();
  }

  function drawIntermissionChunk(x, y, isShuffling, t, runCycle) {
    var bounceY = isShuffling ? Math.abs(Math.sin(t * 22)) * -10 : Math.abs(runCycle) * -7;
    var jx = isShuffling ? Math.sin(t * 36) * 11 : 0;
    var jy = isShuffling ? Math.cos(t * 36) * 4 : 0;
    ctx.save();
    ctx.translate(x, y + bounceY);

    // Legs and sneakers
    ctx.fillStyle = '#334155';
    if (isShuffling) {
      var kneeShake = Math.sin(t * 28) * 4;
      ctx.fillRect(-24 + kneeShake, 24, 15, 26);
      ctx.fillRect(9 - kneeShake, 24, 15, 26);
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(-27 + kneeShake, 46, 20, 7);
      ctx.fillRect(9 - kneeShake, 46, 20, 7);
    } else {
      var stride = runCycle * 12;
      ctx.fillRect(-16 + stride, 24, 14, 26);
      ctx.fillRect(4 - stride, 24, 14, 26);
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(-16 + stride, 46, 18, 7);
      ctx.fillRect(4 - stride, 46, 18, 7);
    }

    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.roundRect(-34, -18, 68, 46, 14);
    ctx.fill();

    if (isShuffling) {
      // Shirt up, belly jiggling
      ctx.fillStyle = '#fbd3b0';
      ctx.beginPath();
      ctx.ellipse(jx, 10 + jy, 27, 21, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#d97706';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(jx, 13 + jy, 3, 0, Math.PI * 2);
      ctx.moveTo(jx - 14, 21 + jy);
      ctx.quadraticCurveTo(jx, 26 + jy, jx + 14, 21 + jy);
      ctx.stroke();
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(jx - 33, 10 + jy, 8, Math.PI * 0.7, Math.PI * 1.3);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(jx + 33, 10 + jy, 8, -Math.PI * 0.3, Math.PI * 0.3);
      ctx.stroke();
      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      ctx.roundRect(-34, -18, 68, 17, 8);
      ctx.fill();
      ctx.fillStyle = '#fbd3b0';
      ctx.beginPath();
      ctx.arc(-26, -3, 7, 0, Math.PI * 2);
      ctx.arc(26, -3, 7, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = '#facc15';
      ctx.beginPath();
      ctx.arc(-14, -4, 4, 0, Math.PI * 2);
      ctx.arc(14, 6, 4, 0, Math.PI * 2);
      ctx.arc(-6, 14, 4, 0, Math.PI * 2);
      ctx.fill();
    }

    // Head, hair, face
    ctx.fillStyle = '#fbd3b0';
    ctx.beginPath();
    ctx.arc(0, -36, 21, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#5c2d16';
    ctx.beginPath();
    ctx.arc(-15, -45, 9, 0, Math.PI * 2);
    ctx.arc(-5, -53, 10, 0, Math.PI * 2);
    ctx.arc(7, -53, 10, 0, Math.PI * 2);
    ctx.arc(16, -44, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#000000';
    ctx.beginPath();
    ctx.arc(-6, -38, 2.5, 0, Math.PI * 2);
    ctx.arc(8, -38, 2.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#dc2626';
    ctx.beginPath();
    ctx.arc(1, -29, 8, 0, Math.PI);
    ctx.fill();
    ctx.restore();
  }

  // =========================================================
  // 11. MAIN LOOP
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
      var pillars = drawCavern();
      drawSloth(pillars);
      drawTrajectoryAndReticle();
      if (state.candy.active && state.candy.z > 0.16) {
        drawBabyRuth();
        drawChunk();
      } else {
        drawChunk();
        drawBabyRuth();
      }
      drawEffects();
    }
    rafId = requestAnimationFrame(loop);
  }

  resizeCanvas();
  buildCavernDetails();
  resetCandy();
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
