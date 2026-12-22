// Run Arcade (1.3.125): games played on a real run while it runs. Everything a game shows comes from
// the run as the page reads it: its chunks (started, done with their events, failed, retried, split),
// its status (progress, events, time left, what it waits for). 1.3.131: Chunkalicious, Chunk Breaker and
// the Replay challenge on the arcade kit (src/components/arcade/kit); 1.3.133 adds Chunkman (a maze chase),
// Chunkeroids (a rock shooter) and Chunkaga (a formation shooter).
// The games never change the run; the arcade page has the run's own Pause, Stop and Retry.
// Pure: the page feeds it the run as it changes, the games draw what comes back.
import { runHighlights } from '../run/runHighlights.js';
import { leafChunks, chunkTries } from '../run/chunking.js';
import { collectNow } from '../stream/collectNow.js';
import { waitingReason } from '../app/health.js';
import { runStats } from '../run/stats.js';
import type { Chunk, Run } from '../types.js';
import { numText } from '../text.js';

// ------------------------------------------------------------------ the games

export type GameId = 'chunkalicious' | 'bricks' | 'chunkman' | 'chunkeroids' | 'chunkaga' | 'replay';
/** The canvas games on the arcade kit (every game but the Replay challenge). */
export type KitGameId = Exclude<GameId, 'replay'>;

export interface GameInfo {
  id: GameId;
  title: string;
  kind: string;
  blurb: string;
  /** 1.3.130: what the game is, in a sentence or two. */
  summary: string;
  /** How to play: the controls and what to do. */
  how: string[];
  /** The goal of each level. */
  levels: string;
  /** How points are scored. */
  scoring: string[];
}

export const GAMES: GameInfo[] = [
  {
    id: 'chunkalicious', title: 'Chunkalicious', kind: 'Catch',
    blurb: 'The Cribl Goat tosses this run\'s chunks up to Chunk, who catches them with an open mouth. Chunks that have just finished come golden.',
    summary: 'The Goat headbutts the run\'s own chunks, each labelled with its chunk id and dataset, up to Chunk on his pipeline. Catch them in Chunk\'s open mouth. The run plays along: a chunk that finishes jumps the queue and comes golden, a failed one comes red, and a storm in the run (Stream backing up, throttling) blows the drift harder.',
    how: ['Aim with the mouse or the arrow keys (A and D work too). The dotted line and the reticle show where the toss lands; the drift curves it.', 'Toss with a click, Space or Enter while Chunk\'s mouth is open: the bar above him says OPEN or CLOSED, and the reticle turns green when the toss will land.', 'Three catches in a row bring 15 seconds of golden datasets.', 'A bonk on a closed mouth or a miss costs one of your 5 lives. M turns the sound on and off.'],
    levels: 'Every 2,000 points is a level, with Chunk\'s happy dance in between (+200). Chunk moves less predictably each level: pauses and turns at level 2, wandering and fake-outs at 3, a figure-8 bob from 4.',
    scoring: ['A catch: 100 points. A golden one (a finished chunk, or any catch during the golden bonus): 150. A failed chunk: 75.', 'The happy dance between levels: +200.', 'The game ends when the 5 lives are gone; a high score goes on the table.'],
  },
  {
    id: 'bricks', title: 'Chunk Breaker', kind: 'Breakout',
    blurb: 'A breakout wall built from the run\'s own chunks, in time order, with Chunk as the paddle. Finished chunks are gold, running ones glow, failed ones are armoured.',
    summary: 'Every brick is one of the run\'s chunks, laid out left to right, top to bottom, in time order. Chunk carries a length of pipeline on his head: bounce the ball off it to break the bricks. The wall follows the run as you play: a chunk that finishes turns gold and drops a power-up, one that fails gets armour, a halved chunk splits into two bricks.',
    how: ['Move Chunk with the mouse, the arrow keys, or A and D.', 'Press Space, Enter or click to launch the ball.', 'Where the ball hits the pipe sets its angle: the ends send it wide.', 'Catch the power-ups that fall from gold bricks and from chunks that finish in the run: W (a wider pipe), M (multi-ball) and S (a slower ball). M turns the sound on and off.'],
    levels: 'Each level asks you to break a number of bricks before you run out of balls. Clearing it brings Chunk\'s happy dance and an extra ball (5 at most). Later levels have more of the wall to break, a faster ball and tougher bricks.',
    scoring: ['Gold (finished) brick: 30 points, more for chunks with more events.', 'Grey (waiting) brick: 10. Glowing (running) brick: 20. Armoured (failed) brick: 50, after 3 hits.', 'Hits in a row without touching the pipe multiply the points, up to ×5.', 'Clearing a level adds 200 × the level, plus 100 for every ball left.'],
  },
  {
    id: 'chunkman', title: 'Chunkman', kind: 'Maze chase',
    blurb: 'Chunk runs the aisles of a data centre eating events while four bugs hunt him. Golden chunks let him fix them; chunks that finish in the run drop more.',
    summary: 'A maze chase between server racks. Chunk eats every event in the aisles while four bugs hunt him, each named after a way a chunk goes wrong and each hunting its own way. A golden chunk lets Chunk fix the bugs for a few seconds; fixed bugs fly back to the repair bay. The run plays along: a chunk that finishes drops a golden chunk into the maze with its id on it, a failed chunk makes a bug angry and faster, and a storm in the run speeds every bug up.',
    how: ['Steer with the arrow keys or W A S D. Chunk keeps going until a rack stops him, and turns at the next opening you asked for.', 'With a mouse or a touch screen, click or swipe toward where Chunk should go.', 'Eat a golden chunk (the four in the corners, and the ones the run drops) to turn the bugs blue, then catch them.', 'The cable tunnels on the left and right wrap around. Bugs slow down in them. M turns the sound on and off.'],
    levels: 'Eat every event to clear the maze. Two mazes take turns (Server room, Cold aisle). Each level the bugs are faster, they chase longer and the golden chunks last less.',
    scoring: ['An event: 10. A golden chunk: 50; one the run dropped: 150.', 'Fixing bugs in a row while one golden chunk lasts: 200, 400, 800, 1,600.', 'A dataset snack appears twice a level, worth 100 points or more.', 'Clearing a maze: 500 × the level and an extra life (5 at most). An extra life every 10,000 points; 3 lives to start.'],
  },
  {
    id: 'chunkeroids', title: 'Chunkeroids', kind: 'Rock shooter',
    blurb: 'Chunk flies a little pod through space; the rocks are the run\'s chunks. A hit splits a rock in two, the way the app halves a chunk.',
    summary: 'A rock shooter. Every rock is one of the run\'s chunks with its id on it: gold if it finished, glowing blue if it is running, grey if it waits, red if it failed (two hits). A hit splits a rock in two, the way the app halves a chunk (c4 becomes c4a and c4b), and the smallest ones break. A throttle saucer crosses now and then and fires at Chunk. The run plays along: a chunk that finishes turns its rock gold, a failed one armours it, a halved one splits by itself, and a storm in the run sends the saucer more often.',
    how: ['Turn with the left and right arrow keys (or A and D), thrust with the up arrow (or W), fire with Space.', 'Or point with the mouse to turn, hold the left button to fire and the right button to thrust.', 'Shift (or H) reroutes: Chunk jumps to the quietest spot on screen.', 'After a crash or a reroute Chunk is shielded for a moment. Space wraps around at the edges. M turns the sound on and off.'],
    levels: 'Break every rock to clear the wave. Each wave brings one more big rock (up to 11), faster rocks and a saucer that comes sooner.',
    scoring: ['Big rock: 20. Middle: 50. Small: 100.', 'Gold (finished) rocks are worth 3 times as much, more for busy chunks; red (failed) 2 times; running 1.5 times.', 'The throttle saucer: 500.', 'Clearing a wave: 300 × the wave plus up to 600 for a fast clear, and an extra pod. An extra pod every 10,000 points; 3 to start.'],
  },
  {
    id: 'chunkaga', title: 'Chunkaga', kind: 'Formation shooter',
    blurb: 'The run\'s chunks fly in as winged blocks, settle into a formation and dive at Chunk. A gold one can drop a power-up for two shots at once.',
    summary: 'A formation shooter. The run\'s chunks fly in, in time order, as winged blocks with their ids and settle into a formation, the earliest on top. A few at a time peel off and dive at Chunk, firing error packets. Chunk stands on the floor with a pipeline cannon on his head. The run plays along: a chunk that finishes turns its flyer gold, and a gold flyer you shoot can drop a PARALLEL power-up; a failed chunk armours its flyer; a storm in the run sends more divers.',
    how: ['Move Chunk with the mouse, the arrow keys, or A and D.', 'Fire with Space or a click; hold it to keep firing. Two shots can be in the air at once (four with PARALLEL).', 'Catch the P a gold flyer may drop: two shots at once for 12 seconds.', 'Divers fire error packets and can ram Chunk. M turns the sound on and off.'],
    levels: 'Shoot down the whole formation to clear the wave. Formations grow from 3 rows of 6 to 5 rows of 8, and more flyers dive at once.',
    scoring: ['Grey (waiting) flyer: 50. Running: 80. Gold (finished): 150. Red (failed, two hits): 200.', 'A diving flyer is worth double.', 'Clearing a wave: 400 × the wave, plus 1,000 for a wave with no missed shot, and an extra life.', 'An extra life every 15,000 points; 3 lives to start.'],
  },
  {
    id: 'replay', title: 'Replay challenge', kind: 'Quiz',
    blurb: 'Sixty seconds of questions about what this run really did: the busiest chunk, the slowest, retries, where the events went.',
    summary: 'Sixty seconds of questions about what this run really did. Every answer is also above the games, in the run\'s summary under its status, so you never have to leave the Arcade.',
    how: ['Press Start, then pick an answer for each question before the minute is up.', 'Each answer says why, so you learn what the run did.'],
    levels: 'One round is one minute. Play again for a better score.',
    scoring: ['100 points for each right answer, plus a bonus for the seconds left when you finish.'],
  },
];

/**
 * 1.3.142: the shape each kit game plays best at (stage width ÷ height). The page sizes the stage to the
 * largest box of that shape that fits the window, instead of a fixed height stretched across the page.
 */
export const GAME_ASPECT: Record<KitGameId, number> = {
  chunkalicious: 16 / 9,
  bricks: 4 / 3,
  chunkman: 3 / 2,
  chunkeroids: 16 / 10,
  chunkaga: 4 / 3,
};

/** One action and what does it: key groups (each group is one way, e.g. the arrows or W A S D) and the mouse. */
export interface GameControl { action: string; keys: string[][]; mouse?: string }

const SOUND: GameControl = { action: 'Sound on or off', keys: [['M']] };
const START: GameControl = { action: 'Start, play again, skip the dance', keys: [['Space'], ['Enter']], mouse: 'the START button' };

/** 1.3.142: every kit game's controls, shown under the game (src/components/arcade/ArcadeChrome.tsx GameControls). */
export const GAME_CONTROLS: Record<KitGameId, GameControl[]> = {
  chunkalicious: [
    { action: 'Aim', keys: [['◀', '▶'], ['A', 'D']], mouse: 'move left and right' },
    { action: 'Throw (while the mouth is open)', keys: [['Space'], ['Enter']], mouse: 'click' },
    START, SOUND,
  ],
  bricks: [
    { action: 'Move Chunk', keys: [['◀', '▶'], ['A', 'D']], mouse: 'move' },
    { action: 'Launch the ball', keys: [['Space'], ['Enter'], ['▲'], ['W']], mouse: 'click' },
    START, SOUND,
  ],
  chunkman: [
    { action: 'Steer', keys: [['▲', '◀', '▼', '▶'], ['W', 'A', 'S', 'D']], mouse: 'click or swipe toward where Chunk should go' },
    START, SOUND,
  ],
  chunkeroids: [
    { action: 'Turn', keys: [['◀', '▶'], ['A', 'D']], mouse: 'point' },
    { action: 'Thrust', keys: [['▲'], ['W']], mouse: 'hold the right button' },
    { action: 'Fire', keys: [['Space']], mouse: 'click, or hold the left button' },
    { action: 'Reroute (jump to a quiet spot)', keys: [['Shift'], ['H']] },
    START, SOUND,
  ],
  chunkaga: [
    { action: 'Move Chunk', keys: [['◀', '▶'], ['A', 'D']], mouse: 'move' },
    { action: 'Fire', keys: [['Space']], mouse: 'click, or hold the left button' },
    START, SOUND,
  ],
};

// ------------------------------------------------------------------ status strip

export type WaitKind = 'setup' | 'workers' | 'hold' | 'trial' | 'settle' | 'throttle' | 'stream' | 'sharing' | 'paused' | 'starting';

export interface ArcadeStatus {
  name: string;
  status: Run['status'];
  live: boolean;
  ended: boolean;
  /** 0-100. */
  percent: number;
  done: number;
  total: number;
  running: number;
  waiting: number;
  failed: number;
  retried: number;
  events?: number;
  perMinute?: number;
  etaMs?: number;
  elapsedMs: number;
  /** One sentence: what the run does now (or why it waits). */
  now: string;
  /** Set when the run waits on something, which the mini-games fill. */
  wait?: WaitKind;
  /** Set while something slows the run down by itself (Stream backing up, throttling, sharing). */
  storm?: string;
}

/** What the run waits for, when it waits: the quiet minutes the mini-games are for. */
export function waitKind(run: Run, now: number): WaitKind | undefined {
  if (run.status === 'paused') return run.pauseWhy === 'trial' ? 'trial' : 'paused';
  if (run.status !== 'running' && run.status !== 'waiting_to_send') return undefined;
  if (run.collect?.state === 'pending') return run.collect.hold ? 'hold' : run.collect.deployedAt ? 'workers' : 'setup';
  if ((run.streamSetup ?? []).some((s) => s.state === 'pending' && s.awaiting)) return 'hold';
  if (run.trial && run.trial.state !== 'done') return 'trial';
  if (run.status === 'waiting_to_send' || run.cache?.verify === 'running') return 'settle';
  if (run.stream?.limit !== undefined && run.stream.limit < run.config.concurrency) return 'stream';
  if (run.throttle && run.throttle.limit < run.config.concurrency) return 'throttle';
  if (run.sharing && run.sharing.state !== 'normal') return 'sharing';
  const leaves = leafChunks(run.chunks);
  if (!leaves.some((c) => c.status === 'running' || c.status === 'launching' || c.status === 'completed')) return 'starting';
  void now;
  return undefined;
}

/** Something that slows the run by itself right now, in words (a storm in the games). */
export function stormOf(run: Run): string | undefined {
  if (run.status !== 'running') return undefined;
  if (run.stream?.limit !== undefined && run.stream.limit < run.config.concurrency) return `Stream is backing up (${run.stream.reason ?? 'a Destination'}): ${run.stream.limit} of ${run.config.concurrency} at a time.`;
  if (run.throttle && run.throttle.limit < run.config.concurrency) return `Throttled: ${run.throttle.limit} of ${run.config.concurrency} at a time.`;
  if (run.sharing && run.sharing.state !== 'normal') return run.sharing.why ?? 'Making room for other searches.';
  return undefined;
}

export function arcadeStatus(run: Run, now: number): ArcadeStatus {
  const st = runStats(run, now);
  const live = run.status === 'running' || run.status === 'paused' || run.status === 'waiting_to_send';
  const why = waitingReason(run, now);
  const replay = collectNow(run, now);
  const nowText = why ?? replay?.text ?? (live
    ? `${st.running} ${st.running === 1 ? 'chunk' : 'chunks'} running, ${st.pending} waiting${st.etaMs !== undefined ? `, about ${Math.max(1, Math.round(st.etaMs / 60_000))} min left` : ''}.`
    : `The run ${run.status.replaceAll('_', ' ')}: ${st.completed} of ${st.total} chunks done.`);
  const out: ArcadeStatus = {
    name: run.config.name,
    status: run.status,
    live,
    ended: !live,
    percent: Math.round(st.fraction * 100),
    done: st.completed,
    total: st.total,
    running: st.running,
    waiting: st.pending,
    failed: st.failed,
    retried: st.retried,
    elapsedMs: st.elapsedMs,
    now: nowText,
  };
  if (st.events !== undefined) out.events = st.events;
  if (st.eventsPerMinute !== undefined) out.perMinute = st.eventsPerMinute;
  if (st.etaMs !== undefined && st.fraction < 1) out.etaMs = st.etaMs;
  const w = waitKind(run, now);
  if (w) out.wait = w;
  const s = stormOf(run);
  if (s) out.storm = s;
  return out;
}

/** What a wait means for the player, one line. */
export const WAIT_TEXT: Record<WaitKind, string> = {
  setup: 'Stream is being set up for the run (about three minutes).',
  workers: 'The Workers are picking up the new version.',
  hold: 'The run is on hold for a commit or deploy in Stream.',
  trial: 'The tried window is being checked (or waits for Continue).',
  settle: 'Lake is settling: the counts are being checked.',
  throttle: 'Cribl is throttling the run for a while.',
  stream: 'Stream is backing up; the run slowed down by itself.',
  sharing: 'The run is making room for other searches.',
  paused: 'The run is paused.',
  starting: 'The first chunks are about to start.',
};

// ------------------------------------------------------------------ chunks and what changed

export interface ArcadeChunk {
  id: string;
  earliest: number;
  latest: number;
  status: Chunk['status'];
  events?: number;
  attempts: number;
  error?: string;
  splitFrom?: string;
}

export function arcadeChunks(run: Run): ArcadeChunk[] {
  return leafChunks(run.chunks).map((c) => {
    const a: ArcadeChunk = { id: c.id, earliest: c.earliest, latest: c.latest, status: c.status, attempts: chunkTries(c) };
    if (c.eventCount !== undefined) a.events = c.eventCount;
    if (c.error) a.error = c.error;
    if (c.splitFrom) a.splitFrom = c.splitFrom;
    return a;
  });
}

export type ChangeKind = 'start' | 'done' | 'fail' | 'retry' | 'split' | 'skip';
export interface ArcadeChange {
  kind: ChangeKind;
  id: string;
  events?: number;
  /** 0-1: where the chunk sits in the run's range (left to right). */
  pos: number;
  error?: string;
}

/**
 * What happened between two reads of the run. The first read gives nothing (the arcade opens on what
 * is already there, not a burst of everything that finished before).
 */
export function chunkChanges(prev: ArcadeChunk[] | undefined, next: ArcadeChunk[], range: { earliest: number; latest: number }): ArcadeChange[] {
  if (!prev) return [];
  const span = Math.max(1, range.latest - range.earliest);
  const pos = (c: ArcadeChunk) => Math.min(1, Math.max(0, ((c.earliest + c.latest) / 2 - range.earliest) / span));
  const was = new Map(prev.map((c) => [c.id, c]));
  const out: ArcadeChange[] = [];
  const add = (kind: ChangeKind, c: ArcadeChunk) => {
    const ch: ArcadeChange = { kind, id: c.id, pos: pos(c) };
    if (kind === 'done' && c.events !== undefined) ch.events = c.events;
    if (kind === 'fail' && c.error) ch.error = c.error;
    out.push(ch);
  };
  const splitSeen = new Set<string>();
  for (const c of next) {
    const w = was.get(c.id);
    if (!w) {
      if (c.splitFrom && !splitSeen.has(c.splitFrom)) {
        splitSeen.add(c.splitFrom);
        add('split', c);
      }
      if (c.status === 'running' || c.status === 'launching') add('start', c);
      else if (c.status === 'completed') add('done', c);
      continue;
    }
    if (w.status === c.status) {
      if (c.status === 'running' && c.attempts > w.attempts) add('retry', c);
      continue;
    }
    if (c.status === 'running' || c.status === 'launching') add(w.attempts > 0 && c.attempts > w.attempts ? 'retry' : 'start', c);
    else if (c.status === 'completed') add('done', c);
    else if (c.status === 'failed') add('fail', c);
    else if (c.status === 'canceled') add('skip', c);
  }
  return out;
}

// ------------------------------------------------------------------ seeded choices

/** A small seeded random generator (mulberry32), so a round is the same for the same seed. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(xs: T[], r: () => number): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

// ------------------------------------------------------------------ Replay challenge

export interface QuizQuestion {
  id: string;
  text: string;
  options: string[];
  answer: number;
  why: string;
}

const fmt = (n: number) => numText(n);

/** Questions about what the run really did, from its finished chunks (none until some have finished). */
export function replayQuiz(run: Run, seed: number, label: (c: ArcadeChunk) => string): QuizQuestion[] {
  const r = rng(seed);
  const cs = arcadeChunks(run);
  const h = runHighlights(run);
  const done = cs.filter((c) => c.status === 'completed' && c.events !== undefined);
  const out: QuizQuestion[] = [];
  const pick = (correct: ArcadeChunk, pool: ArcadeChunk[]) => {
    const others = shuffle(pool.filter((c) => c.id !== correct.id), r).slice(0, 3);
    const opts = shuffle([correct, ...others], r);
    return { options: opts.map(label), answer: opts.indexOf(correct) };
  };
  const byId = (id?: string) => cs.find((c) => c.id === id);
  // The same facts the run page's summary shows (shared/run/runHighlights.ts).
  const busiest = byId(h.busiest?.id);
  if (busiest && done.length >= 2) out.push({ id: 'busiest', text: 'Which chunk held the most events?', ...pick(busiest, done), why: `${busiest.id} (${label(busiest)}) had ${fmt(h.busiest!.value)} events.` });
  const quietest = byId(h.quietest?.id);
  if (quietest) out.push({ id: 'quietest', text: 'Which chunk held the fewest events?', ...pick(quietest, done), why: `${quietest.id} (${label(quietest)}) had ${fmt(h.quietest!.value)} events.` });
  const timed = leafChunks(run.chunks).filter((c) => c.status === 'completed' && c.startedAt && c.completedAt);
  const slow = byId(h.slowest?.id);
  if (slow && timed.length >= 2) out.push({ id: 'slowest', text: 'Which chunk took the longest?', ...pick(slow, cs.filter((c) => timed.some((t) => t.id === c.id))), why: `${slow.id} (${label(slow)}) took ${Math.round(h.slowest!.value / 1000)} seconds.` });
  if (h.events > 0) {
    const total = h.events;
    const near = [0.5, 0.75, 1, 1.5, 2].map((f) => Math.round(total * f));
    const opts = shuffle([...new Set(shuffle(near.filter((x) => x !== total), r).slice(0, 3).concat(total))], r);
    out.push({ id: 'total', text: 'About how many events have the finished chunks moved?', options: opts.map(fmt), answer: opts.indexOf(total), why: `${fmt(total)} events in ${fmt(h.finished)} finished chunks.` });
  }
  {
    const retried = h.retried;
    const opts = shuffle([...new Set([retried, retried + 1, Math.max(0, retried - 1), retried + 3])], r);
    out.push({ id: 'retries', text: 'How many chunks needed more than one try?', options: opts.map(fmt), answer: opts.indexOf(retried), why: retried ? `${fmt(retried)} chunks ran more than once; the app retried them by itself.` : 'None: every chunk worked the first time.' });
  }
  // Where the events went.
  const counted = h.dests.filter((d) => d.events !== undefined);
  const short = (l: string) => l.replace(/^(Lake|Lakehouse): /, '');
  if (counted.length >= 2) {
    const top = counted.reduce((a, b) => ((b.events ?? 0) > (a.events ?? 0) ? b : a));
    const opts = shuffle(counted.slice(0, 4).map((d) => short(d.label)), r);
    out.push({ id: 'where', text: 'Which destination got the most events?', options: opts, answer: opts.indexOf(short(top.label)), why: h.dests.map((d) => `${short(d.label)}: ${d.events === undefined ? 'nothing yet' : fmt(d.events)}`).join(' · ') });
  } else if (h.dests.length) {
    const d = h.dests[0]!;
    const right = short(d.label);
    const decoys = shuffle(['Search history only', 'Stream devnull', 'A Lakehouse dataset', 'A Lake dataset', 'An S3 bucket', 'Splunk'].filter((x) => x !== right && !right.includes(x)), r).slice(0, 3);
    const opts = shuffle([right, ...decoys], r);
    out.push({ id: 'where', text: 'Where did the events go?', options: opts, answer: opts.indexOf(right), why: `${right}: ${d.events === undefined ? 'nothing counted yet' : `${fmt(d.events)} events`}, ${d.how}.` });
  }
  const st = runStats(run, Date.now());
  if (st.total > 0) {
    const opts = shuffle([...new Set([st.total, Math.round(st.total / 2) || 1, st.total * 2, st.total + 5])], r);
    out.push({ id: 'chunks', text: 'How many chunks is this run cut into?', options: opts.map(fmt), answer: opts.indexOf(st.total), why: `${fmt(st.total)} chunks of ${run.config.chunkLabel}.` });
  }
  return out;
}

