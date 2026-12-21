// Run Arcade (1.3.125): games played on a real run while it runs. Everything a game shows comes from
// the run as the page reads it: its chunks (started, done with their events, failed, retried, split),
// its status (progress, events, time left, what it waits for), and real events where the run has some.
// The games never change the run; the arcade page has the run's own Pause, Stop and Retry.
// Pure: the page feeds it the run as it changes, the games draw what comes back.
// breakers.ts's own detector, so the puzzle's answer is what Stream Replay's advice would pick.
import { arrayInside as arrayInsideFor } from './breakers.js';
import { leafChunks } from './chunking.js';
import { collectNow } from './collectNow.js';
import { waitingReason } from './health.js';
import { runStats } from './stats.js';
import type { FieldProfile } from './schema.js';
import type { Chunk, Run } from './types.js';

// ------------------------------------------------------------------ the games

export type GameId = 'catcher' | 'tycoon' | 'defend' | 'waits' | 'replay';

export const GAMES: Array<{ id: GameId; title: string; kind: string; blurb: string }> = [
  { id: 'catcher', title: 'Chunk Catcher', kind: 'Arcade', blurb: 'Each real chunk drops from the time range when it finishes, as big as its events. Catch them in the bin; red ones are failures for the fix-me bin.' },
  { id: 'tycoon', title: 'Pipeline Tycoon', kind: 'Strategy', blurb: 'The run as a factory: crates roll from the source to each destination at the run\'s real rate. Delivered events earn coins for upgrades; Stream backing up brings a storm.' },
  { id: 'defend', title: 'Defend the Pipe', kind: 'Tower defence', blurb: 'Chunks march down the pipe. Real failures, retries, throttling and halved chunks come as enemies; place towers with the coins finished chunks earn.' },
  { id: 'waits', title: 'Wait-time mini-games', kind: 'Puzzles', blurb: 'Breaker Puzzle, Field Hunter and Time Stamper, on the run\'s own events, for the quiet minutes: set-up, Lake settling, a paused tried window, a hold.' },
  { id: 'replay', title: 'Replay challenge', kind: 'Quiz', blurb: 'Sixty seconds of questions about what this run really did: the busiest chunk, the slowest, retries, where the events went.' },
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

/** Points for catching a finished chunk: more for more events, never nothing. */
export function catchPoints(events: number | undefined): number {
  return 10 + Math.round(Math.sqrt(Math.max(0, events ?? 0)));
}

/** A chunk's size on screen (0.5-1.6), from its events against the run's biggest so far. */
export function chunkSize(events: number | undefined, biggest: number): number {
  if (!events || biggest <= 0) return 0.5;
  return 0.5 + 1.1 * Math.sqrt(Math.min(1, events / biggest));
}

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
  const done = cs.filter((c) => c.status === 'completed' && c.events !== undefined);
  const out: QuizQuestion[] = [];
  const pick = (correct: ArcadeChunk, pool: ArcadeChunk[]) => {
    const others = shuffle(pool.filter((c) => c.id !== correct.id), r).slice(0, 3);
    const opts = shuffle([correct, ...others], r);
    return { options: opts.map(label), answer: opts.indexOf(correct) };
  };
  if (done.length >= 2) {
    const busiest = done.reduce((a, b) => ((b.events ?? 0) > (a.events ?? 0) ? b : a));
    out.push({ id: 'busiest', text: 'Which chunk held the most events?', ...pick(busiest, done), why: `${busiest.id} (${label(busiest)}) had ${fmt(busiest.events ?? 0)} events.` });
    const quietest = done.reduce((a, b) => ((b.events ?? 0) < (a.events ?? 0) ? b : a));
    if (quietest.id !== busiest.id) out.push({ id: 'quietest', text: 'Which chunk held the fewest events?', ...pick(quietest, done), why: `${quietest.id} (${label(quietest)}) had ${fmt(quietest.events ?? 0)} events.` });
  }
  const timed = leafChunks(run.chunks).filter((c) => c.status === 'completed' && c.startedAt && c.completedAt);
  if (timed.length >= 2) {
    const slow = timed.reduce((a, b) => (b.completedAt! - b.startedAt! > a.completedAt! - a.startedAt! ? b : a));
    const s = cs.find((c) => c.id === slow.id)!;
    out.push({ id: 'slowest', text: 'Which chunk took the longest?', ...pick(s, cs.filter((c) => timed.some((t) => t.id === c.id))), why: `${s.id} (${label(s)}) took ${Math.round((slow.completedAt! - slow.startedAt!) / 1000)} seconds.` });
  }
  const total = done.reduce((n, c) => n + (c.events ?? 0), 0);
  if (total > 0) {
    const near = [0.5, 0.75, 1, 1.5, 2].map((f) => Math.round(total * f));
    const opts = shuffle([...new Set(shuffle(near.filter((x) => x !== total), r).slice(0, 3).concat(total))], r);
    out.push({ id: 'total', text: 'About how many events have the finished chunks moved?', options: opts.map(fmt), answer: opts.indexOf(total), why: `${fmt(total)} events in ${fmt(done.length)} finished chunks.` });
  }
  const retried = cs.filter((c) => c.attempts > 1).length;
  {
    const opts = shuffle([...new Set([retried, retried + 1, Math.max(0, retried - 1), retried + 3])], r);
    out.push({ id: 'retries', text: 'How many chunks needed more than one try?', options: opts.map(fmt), answer: opts.indexOf(retried), why: retried ? `${fmt(retried)} chunks ran more than once; the app retried them by itself.` : 'None: every chunk worked the first time.' });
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
