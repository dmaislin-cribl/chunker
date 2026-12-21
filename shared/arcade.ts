// Run Arcade (1.3.125): games played on a real run while it runs. Everything a game shows comes from
// the run as the page reads it: its chunks (started, done with their events, failed, retried, split),
// its status (progress, events, time left, what it waits for), and real events where the run has some.
// The games never change the run; the arcade page has the run's own Pause, Stop and Retry.
// Pure: the page feeds it the run as it changes, the games draw what comes back.
// breakers.ts's own detector, so the puzzle's answer is what Stream Replay's advice would pick.
import { arrayInside as arrayInsideFor } from './breakers.js';
import { runHighlights } from './runHighlights.js';
import { leafChunks } from './chunking.js';
import { collectNow } from './collectNow.js';
import { waitingReason } from './health.js';
import { runStats } from './stats.js';
import type { FieldProfile } from './schema.js';
import type { Chunk, Run } from './types.js';

// ------------------------------------------------------------------ the games

export type GameId = 'bricks' | 'tycoon' | 'defend' | 'waits' | 'replay';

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
    id: 'bricks', title: 'Chunk Breaker', kind: 'Breakout',
    blurb: 'A breakout wall built from the run\'s own chunks, in time order. Finished chunks are gold, running ones glow, failed ones are armoured.',
    summary: 'Every brick is one of the run\'s chunks, laid out left to right, top to bottom, in time order. Bounce the ball off your paddle to break them. The wall follows the run as you play: a chunk that finishes turns gold, one that fails gets armour, a halved chunk splits into two bricks.',
    how: ['Move the paddle with the arrow keys, A and D, or the pointer.', 'Press Space, Enter or click to launch the ball and to start each level.', 'Where the ball hits the paddle sets its angle: the edges send it wide.', 'Catch the power-ups that fall from gold bricks: Wide paddle, Multi-ball and Slow ball.'],
    levels: 'Each level asks you to break a number of bricks before you run out of balls. Later levels have more of the wall to break, a faster ball and tougher bricks.',
    scoring: ['Gold (finished) brick: 30 points, more for chunks with more events.', 'Grey (waiting) brick: 10. Glowing (running) brick: 20. Armoured (failed) brick: 50, after 3 hits.', 'Hits in a row without touching the paddle multiply the points, up to ×5.', 'Clearing a level adds 200 × the level, plus 100 for every ball left.'],
  },
  {
    id: 'tycoon', title: 'Pipeline Tycoon', kind: 'Strategy',
    blurb: 'The run as a factory: crates roll from the source to each destination at the run\'s real rate. Delivered events earn coins for upgrades; Stream backing up brings a storm.',
    summary: 'The run is a factory. The source sits on the left and each destination on the right; dots run along the belts as the run reads events, and every finished chunk rolls a crate to the destinations.',
    how: ['Click a crate on the belt to grab a bonus before it is delivered.', 'Spend coins in the shop under the factory on looks: lamps, belt paint, a crane, the goat foreman, fireworks. They never change the run.', 'A storm rolls in while the run slows itself down (Stream backing up, throttling, sharing): crates grabbed in a storm pay double.'],
    levels: 'Each level asks you to grab a number of crates off the belt before they are delivered: 3 at level 1, one more each level. Cash out to end the game and save your score.',
    scoring: ['A delivered crate pays a coin for every thousand of its events.', 'A grabbed crate pays a bonus of 5 coins, 10 in a storm.', 'Your score is every coin earned, spent or not, plus 100 × the level reached.'],
  },
  {
    id: 'defend', title: 'Defend the Pipe', kind: 'Tower defence',
    blurb: 'Waves of gremlins march down the pipe, and the run\'s real failures, retries and halved chunks join them. Build and upgrade five kinds of towers to stop them.',
    summary: 'Gremlins march down the pipe from the source to the destination in waves. The run\'s real trouble joins them: a failed chunk comes as a boss, a retry and a halved chunk as smaller foes. Build towers beside the pipe to stop them before they get through.',
    how: ['Pick a tower with the buttons under the pipe (or keys 1 to 5), then click the ground beside the pipe to build it.', 'Click one of your towers to pick it, then Upgrade it (U) up to level 3, or Sell it (X) for half its cost.', 'Filter shoots fast at close range. Throttle slows everything near it. Aggregate fires shells that hit a group. Lookup laser hits hard from far away. Lake vault earns coins.', 'Press Space or click to send each wave.'],
    levels: 'Each level is a wave: stop it, letting through no more than the wave allows. Every wave has more gremlins, and every third wave brings a big one. Coins come from beaten foes and the Lake vault; while a wave runs, the run\'s finished chunks pay 1 to 3 coins each, at most 20 a wave.',
    scoring: ['Each foe beaten scores its strength × 10; a boss scores 200.', 'A wave cleared adds 100 × the wave, and 150 more when no more got through than the wave allowed.', 'You have 20 lives: a foe that gets through costs 1, a boss 3. The game ends at 0.'],
  },
  {
    id: 'waits', title: 'Wait-time mini-games', kind: 'Puzzles',
    blurb: 'Breaker Puzzle, Field Hunter and Time Stamper, on the run\'s own events, for the quiet minutes: set-up, Lake settling, a paused tried window, a hold.',
    summary: 'Three short puzzles on the run\'s own events (or a made-up sample that says so): the questions you answer when you set up event breaking, pick a field to search on, or check a chunk\'s time range.',
    how: ['Breaker Puzzle: pick the field that holds the array of records, then the field that is each record\'s time.', 'Field Hunter: pick the field with the most distinct values, the best one to search for a single value.', 'Time Stamper: put each event in the chunk whose time range holds it.', 'New round deals another; Use real events takes a Live capture of a running Collector job.'],
    levels: 'Each round is a level: get it right to keep your streak going. Save your points to the high-score table when you are done.',
    scoring: ['Breaker: 50 for the records field, 30 for the time field.', 'Field Hunter: 40. Time Stamper: 20 for each event put in the right chunk.'],
  },
  {
    id: 'replay', title: 'Replay challenge', kind: 'Quiz',
    blurb: 'Sixty seconds of questions about what this run really did: the busiest chunk, the slowest, retries, where the events went.',
    summary: 'Sixty seconds of questions about what this run really did. Every answer is also on the run\'s own page, in the summary under its status.',
    how: ['Press Start, then pick an answer for each question before the minute is up.', 'Each answer says why, so you learn what the run did.'],
    levels: 'One round is one minute. Play again for a better score.',
    scoring: ['100 points for each right answer, plus a bonus for the seconds left when you finish.'],
  },
];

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

/** Something that slows the run by itself right now, in words (a storm in Tycoon, a boss in Defend). */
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
    const a: ArcadeChunk = { id: c.id, earliest: c.earliest, latest: c.latest, status: c.status, attempts: Math.max(c.tries ?? 0, c.attempts) };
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

// ------------------------------------------------------------------ scoring

/** Tycoon: coins for events delivered (one per thousand, at least one per finished chunk). */
export function tycoonCoins(events: number | undefined): number {
  return Math.max(1, Math.floor((events ?? 0) / 1000));
}

export const TYCOON_UPGRADES: Array<{ id: string; title: string; cost: number; what: string }> = [
  { id: 'lamps', title: 'Factory lamps', cost: 20, what: 'Lights along the belts.' },
  { id: 'belt', title: 'Fast belt paint', cost: 50, what: 'Stripes on the belts (it looks faster; the run is as fast as it is).' },
  { id: 'crane', title: 'Crate crane', cost: 120, what: 'A crane that stacks the delivered crates.' },
  { id: 'goat', title: 'The Goat foreman', cost: 250, what: 'The Cribl Goat walks the floor.' },
  { id: 'fireworks', title: 'Fireworks', cost: 500, what: 'Fireworks for each finished chunk.' },
];

/** Defend the Pipe: the enemy a change brings, if any. */
export function enemyFor(ch: ArcadeChange): { kind: 'bug' | 'retry' | 'split' | 'boss'; hp: number; label: string } | undefined {
  if (ch.kind === 'fail') return { kind: 'boss', hp: 8, label: `${ch.id} failed` };
  if (ch.kind === 'retry') return { kind: 'retry', hp: 3, label: `${ch.id} retried` };
  if (ch.kind === 'split') return { kind: 'split', hp: 4, label: `${ch.id} halved` };
  return undefined;
}

export const TOWER_COST = 15;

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

const fmt = (n: number) => n.toLocaleString('en-US');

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
  // The same facts the run page's summary shows (shared/runHighlights.ts).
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

// ------------------------------------------------------------------ wait-time mini-games

/** Breaker Puzzle: in a file that holds an array of records, which field is the array, and which field is each record's time? */
export interface BreakerRound {
  raw: string;
  fields: string[];
  answer: string;
  records: number;
  timeFields: string[];
  time?: string;
}

/** Fields of a record that look like time, for the second question. */
const TIMEISH = /time|date|stamp|^ts$|created|@/i;

export function breakerRound(raw: string, seed: number): BreakerRound | undefined {
  const a = arrayInsideFor(raw);
  if (!a) return undefined;
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return undefined;
  }
  const r = rng(seed);
  const fields = shuffle(Object.keys(obj), r).slice(0, 4);
  if (!fields.includes(a.field)) fields[0] = a.field;
  const rec = (obj[a.field] as Array<Record<string, unknown>>)[0] ?? {};
  const keys = Object.keys(rec);
  const timeFields = a.time ? shuffle([a.time, ...shuffle(keys.filter((k) => k !== a.time && !TIMEISH.test(k)), r).slice(0, 3)], r) : [];
  return { raw, fields: shuffle(fields, r), answer: a.field, records: a.count, timeFields, ...(a.time ? { time: a.time } : {}) };
}

/** A made-up CloudTrail file, for a puzzle when the run has no file of records to show. */
export function sampleCloudTrail(seed: number): string {
  const r = rng(seed);
  const names = ['GetObject', 'PutObject', 'AssumeRole', 'DescribeInstances', 'ListBuckets', 'ConsoleLogin'];
  const Records = Array.from({ length: 3 + Math.floor(r() * 3) }, (_, i) => ({
    eventVersion: '1.08',
    eventTime: new Date(Date.UTC(2026, 11, 20, 10, i * 7, Math.floor(r() * 60))).toISOString().replace('.000', ''),
    eventSource: 's3.amazonaws.com',
    eventName: names[Math.floor(r() * names.length)],
    awsRegion: 'us-east-1',
    sourceIPAddress: `10.0.${Math.floor(r() * 9)}.${Math.floor(r() * 250) + 1}`,
  }));
  return JSON.stringify({ Records, digestPublicKeyFingerprint: 'a1b2c3', digestS3Bucket: 'acme-trail', digestStartTime: '2026-12-20T10:00:00Z' });
}

/** Field Hunter: which field has the most distinct values in this sample (the one to search for one value)? */
export interface FieldRound {
  options: string[];
  answer: string;
  distinct: Record<string, number>;
  sample: number;
}

export function fieldRound(profile: FieldProfile[], seed: number): FieldRound | undefined {
  const fields = profile.filter((f) => f.name !== '_time' && f.name !== '_raw' && !f.name.startsWith('__') && f.coverage >= 0.5);
  if (fields.length < 3) return undefined;
  const r = rng(seed);
  const four = shuffle(fields, r).slice(0, 4);
  const best = four.reduce((a, b) => (b.distinct > a.distinct ? b : a));
  if (four.filter((f) => f.distinct === best.distinct).length > 1) return undefined;
  return { options: four.map((f) => f.name), answer: best.name, distinct: Object.fromEntries(four.map((f) => [f.name, f.distinct])), sample: Math.max(...fields.map((f) => f.present)) };
}

/** Time Stamper: put each event in the chunk its _time falls in. */
export interface StamperRound {
  lanes: Array<{ id: string; earliest: number; latest: number }>;
  items: Array<{ key: string; time: number; text: string; lane: string }>;
}

export function stamperRound(events: Array<Record<string, unknown>>, chunks: ArcadeChunk[], seed: number, n = 5): StamperRound | undefined {
  const r = rng(seed);
  const timeOf = (e: Record<string, unknown>) => (typeof e._time === 'number' ? e._time : Number(e._time));
  const placed = events
    .map((e) => ({ e, t: timeOf(e) }))
    .filter((x) => Number.isFinite(x.t))
    .map((x) => ({ ...x, c: chunks.find((c) => x.t >= c.earliest && x.t < c.latest) }))
    .filter((x) => x.c);
  const laneIds = [...new Set(placed.map((x) => x.c!.id))];
  if (laneIds.length < 2) return undefined;
  const lanes = shuffle(laneIds, r).slice(0, 3).map((id) => chunks.find((c) => c.id === id)!).sort((a, b) => a.earliest - b.earliest);
  const pool = shuffle(placed.filter((x) => lanes.some((l) => l.id === x.c!.id)), r).slice(0, n);
  if (pool.length < 3) return undefined;
  return {
    lanes: lanes.map((l) => ({ id: l.id, earliest: l.earliest, latest: l.latest })),
    items: pool.map((x, i) => ({ key: `i${i}`, time: x.t, text: String(x.e._raw ?? JSON.stringify(x.e)).slice(0, 140), lane: x.c!.id })),
  };
}

/** Made-up events spread over the run's chunks, for Time Stamper when the run has no events to show. */
export function sampleEvents(chunks: ArcadeChunk[], seed: number, n = 12): Array<Record<string, unknown>> {
  const r = rng(seed);
  const cs = chunks.length ? chunks : [];
  return Array.from({ length: cs.length ? n : 0 }, (_, i) => {
    const c = cs[Math.floor(r() * cs.length)]!;
    const t = c.earliest + Math.floor(r() * Math.max(1, c.latest - c.earliest));
    return { _time: t, _raw: `${new Date(t * 1000).toISOString()} host=web-${(i % 4) + 1} action=${r() > 0.5 ? 'allow' : 'deny'} bytes=${Math.floor(r() * 9000)}` };
  });
}
