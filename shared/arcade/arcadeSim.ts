// 1.3.129: a pretend run for the Arcade menu item (/arcade), so every game can be played without a real
// run. Pure and seeded: the same seed plays the same run. Nothing here calls Cribl; the Run it builds
// has made-up datasets (demoConfig) and no job ids, so no page reads anything for it.
//
// It plays like a real run, in game time (the page multiplies wall time by its speed):
// - a few quiet seconds before the first chunks start (the "starting" wait the mini-games fill),
// - chunks launched up to the run's concurrency, each running 6 to 18 seconds, its events growing,
// - about 1 in 10 attempts failing and retried a few seconds later, some failing for good,
// - heavy chunks that fail by running out of memory and are halved, as the engine does,
// - throttling now and then (half as many at a time for a while: the storm),
// - and at the end the copy is checked (Lake settling) before the run completes.
import { rng } from './arcade.js';
import { leafChunks, splitChunk } from '../run/chunking.js';
import { DEMO_DEFAULTS, demoConfig } from '../app/flowModel.js';
import { createRun } from '../run/runs.js';
import type { Chunk, Run, RunConfig } from '../types.js';

export const PRETEND_RUN_ID = 'pretend';
export const SIM_SPEEDS = [1, 2, 4] as const;

export interface SimOptions {
  seed?: number;
  /** Chunks in the pretend run (12-hour chunks over the window). Default 40. */
  chunks?: number;
  concurrency?: number;
  /**
   * A real run to copy the shape of (a run's Simulated data feed): its name, range, time zone, chunk
   * size and parallel searches. At most MAX_SIM_CHUNKS chunks: longer runs get wider chunks. The
   * data, the datasets and the destination stay made up.
   */
  like?: Pick<RunConfig, 'name' | 'earliest' | 'latest' | 'chunkSeconds' | 'concurrency' | 'timeZone'>;
}

export const MAX_SIM_CHUNKS = 200;

interface Plan {
  endsAt: number;
  events: number;
  fail?: 'error' | 'oom';
}

export interface SimState {
  run: Run;
  seed: number;
  /** Game time (ms): starts at the run's creation and moves only while the run plays. */
  t: number;
  next: () => number;
  plans: Record<string, Plan>;
  startAt: number;
  nextStormAt: number;
  stormUntil?: number;
  settleUntil?: number;
}

const CHUNK_SECONDS = 12 * 3600;
const START_WAIT_MS = 8_000;
const SETTLE_MS = 15_000;
const STORM_MS = 20_000;
const RETRY_WAIT_MS = 4_000;
const RETRIES = 2;

/** A new pretend run, created at `now` (epoch ms). */
export function newSim(now: number, opts: SimOptions = {}): SimState {
  const seed = opts.seed ?? (now % 100_000);
  const n = Math.max(4, Math.min(200, opts.chunks ?? 40));
  const config = {
    ...demoConfig({ ...DEMO_DEFAULTS, method: 'export-lake', days: Math.ceil((n * CHUNK_SECONDS) / 86_400), chunkSeconds: CHUNK_SECONDS, concurrency: opts.concurrency ?? 4, notify: false }),
    name: 'Pretend run: firewall and proxy denies into Lake',
    retries: RETRIES,
    minChunkSeconds: 3600,
  };
  config.latest = config.earliest + n * CHUNK_SECONDS;
  if (opts.like && opts.like.latest > opts.like.earliest) {
    const l = opts.like;
    const span = l.latest - l.earliest;
    const size = Math.max(l.chunkSeconds || CHUNK_SECONDS, Math.ceil(span / MAX_SIM_CHUNKS));
    Object.assign(config, {
      name: `Pretend: ${l.name || 'run'}`,
      earliest: l.earliest,
      latest: l.latest,
      chunkSeconds: size,
      concurrency: Math.max(1, Math.min(32, opts.concurrency ?? l.concurrency ?? 4)),
      timeZone: l.timeZone ?? 'utc',
      minChunkSeconds: Math.max(60, Math.floor(size / 8)),
    });
  }
  const run = createRun(config, 'backend', PRETEND_RUN_ID, now, 'Pretend');
  run.log.push({ at: now, level: 'info', message: 'A pretend run: made-up data, nothing runs in Cribl.' });
  const next = rng(seed);
  return { run, seed, t: now, next, plans: {}, startAt: now + START_WAIT_MS, nextStormAt: now + 50_000 + next() * 40_000 };
}

/** Game time moves while the run runs or is paused (running chunks still finish while paused). */
const isLive = (r: Run) => r.status === 'running' || r.status === 'paused';

function launchLimit(s: SimState): number {
  const c = s.run.config.concurrency;
  return s.stormUntil !== undefined && s.t < s.stormUntil ? Math.max(1, Math.floor(c / 2)) : c;
}

function start(s: SimState, c: Chunk): void {
  const r = s.next;
  const width = (c.latest - c.earliest) / Math.max(1, s.run.config.chunkSeconds);
  c.status = 'running';
  c.attempts += 1;
  c.tries = (c.tries ?? 0) + 1;
  c.startedAt = s.t;
  delete c.error;
  delete c.notBefore;
  c.progress = { at: s.t, value: 0, out: 0, changedAt: s.t };
  const heavy = width >= 1 && r() < 0.06;
  const fail = heavy ? 'oom' : r() < 0.1 ? 'error' : undefined;
  s.plans[c.id] = { endsAt: s.t + (6_000 + r() * 12_000) * Math.max(0.5, width), events: Math.round((30_000 + r() * 90_000) * width), ...(fail ? { fail } : {}) };
}

function finish(s: SimState, c: Chunk, p: Plan): void {
  delete s.plans[c.id];
  delete c.progress;
  if (p.fail === 'oom') {
    const halves = splitChunk(c, s.run.config.minChunkSeconds);
    if (halves) {
      c.status = 'split';
      c.error = 'The search ran out of memory (pretend). Halving the window.';
      s.run.chunks.push(...halves);
      log(s, 'warn', `${c.id} ran out of memory: halved into ${halves[0].id} and ${halves[1].id}.`);
      return;
    }
  }
  if (p.fail) {
    c.error = p.fail === 'oom' ? 'The search ran out of memory (pretend).' : 'Search worker went away (pretend).';
    if (c.attempts <= RETRIES) {
      c.status = 'pending';
      c.notBefore = s.t + RETRY_WAIT_MS;
      log(s, 'warn', `${c.id} failed: ${c.error} Retrying.`);
    } else {
      c.status = 'failed';
      c.completedAt = s.t;
      log(s, 'error', `${c.id} failed: ${c.error}`);
    }
    return;
  }
  c.status = 'completed';
  c.completedAt = s.t;
  c.eventCount = p.events;
  c.writtenCount = p.events;
}

function log(s: SimState, level: 'info' | 'warn' | 'error', message: string): void {
  s.run.log.push({ at: s.t, level, message });
  if (s.run.log.length > 200) s.run.log.splice(0, s.run.log.length - 200);
}

/**
 * Plays `dtMs` of game time. Moves while the run runs or is paused (paused: running chunks finish, no
 * new ones start); a stopped or finished run holds still. Steps in at most one-second slices, so a long dt plays out in order.
 */
export function stepSim(s: SimState, dtMs: number): void {
  let left = Math.max(0, dtMs);
  while (left > 0 && isLive(s.run)) {
    const d = Math.min(1000, left);
    left -= d;
    s.t += d;
    tick(s);
  }
  s.run.updatedAt = s.t;
}

function tick(s: SimState): void {
  const run = s.run;
  if (s.settleUntil !== undefined) {
    if (s.t >= s.settleUntil) {
      run.cache = { ...run.cache!, verify: 'completed' };
      const failed = leafChunks(run.chunks).some((c) => c.status === 'failed');
      run.status = failed ? 'completed_with_errors' : 'completed';
      run.finishedAt = s.t;
      delete run.throttle;
      log(s, failed ? 'warn' : 'info', failed ? 'Finished, with chunks that failed. Re-run failed tries them again.' : 'Finished: every chunk copied and counted.');
    }
    return;
  }
  // Storms: throttling now and then.
  if (s.stormUntil !== undefined && s.t >= s.stormUntil) {
    delete s.stormUntil;
    delete run.throttle;
    s.nextStormAt = s.t + 60_000 + s.next() * 60_000;
    log(s, 'info', 'Throttling eased: back to full speed.');
  } else if (s.stormUntil === undefined && s.t >= s.nextStormAt && s.t > s.startAt) {
    s.stormUntil = s.t + STORM_MS;
    run.throttle = { limit: launchLimit(s), at: s.t };
    log(s, 'warn', `Cribl is throttling (pretend): ${run.throttle.limit} of ${run.config.concurrency} at a time for a while.`);
  }
  // Running chunks grow and end.
  for (const c of run.chunks) {
    const p = s.plans[c.id];
    if (c.status !== 'running' || !p) continue;
    if (s.t >= p.endsAt) finish(s, c, p);
    else {
      const frac = (s.t - (c.startedAt ?? s.t)) / Math.max(1, p.endsAt - (c.startedAt ?? s.t));
      const out = Math.round(p.events * Math.min(1, frac) * (p.fail ? 0.4 : 1));
      c.progress = { at: s.t, value: out, out, changedAt: s.t };
    }
  }
  if (s.t < s.startAt || run.status === 'paused') return;
  // Launch, oldest first, up to the limit.
  const running = run.chunks.filter((c) => c.status === 'running').length;
  let room = launchLimit(s) - running;
  for (const c of leafChunks(run.chunks)) {
    if (room <= 0) break;
    if (c.status !== 'pending' || (c.notBefore ?? 0) > s.t) continue;
    start(s, c);
    room--;
  }
  const leaves = leafChunks(run.chunks);
  if (leaves.every((c) => c.status === 'completed' || c.status === 'failed' || c.status === 'canceled')) {
    s.settleUntil = s.t + SETTLE_MS;
    run.cache = { ...run.cache!, verify: 'running' };
    delete run.throttle;
    delete s.stormUntil;
    log(s, 'info', 'Every chunk is done. Checking the counts in Lake (it settles for a few seconds).');
  }
}

/** Events read so far by running chunks, keyed by chunk id (the games' live flow). */
export function simLive(s: SimState): Record<string, { events: number }> {
  const out: Record<string, { events: number }> = {};
  for (const c of s.run.chunks) if (c.status === 'running' && c.progress?.out !== undefined) out[c.id] = { events: c.progress.out };
  return out;
}

export type SimCommand = 'pause' | 'resume' | 'stop' | 'rerunFailed';

/** The pretend run's own Pause, Resume, Stop and Re-run failed (they act on the pretend run only). */
export function simCommand(s: SimState, cmd: SimCommand): void {
  const run = s.run;
  if (cmd === 'pause' && run.status === 'running') {
    run.status = 'paused';
    run.pausedAt = s.t;
    log(s, 'info', 'Paused: no new chunks start.');
  } else if (cmd === 'resume' && run.status === 'paused') {
    run.status = 'running';
    delete run.pausedAt;
    log(s, 'info', 'Resumed.');
  } else if (cmd === 'stop' && (run.status === 'running' || run.status === 'paused')) {
    for (const c of run.chunks) {
      if (c.status === 'pending' || c.status === 'running') {
        c.status = 'canceled';
        delete s.plans[c.id];
        delete c.progress;
      }
    }
    run.status = 'canceled';
    run.finishedAt = s.t;
    delete run.throttle;
    log(s, 'warn', 'Stopped: running chunks canceled, waiting ones skipped.');
  } else if (cmd === 'rerunFailed') {
    const failed = leafChunks(run.chunks).filter((c) => c.status === 'failed' || c.status === 'canceled');
    if (!failed.length) return;
    for (const c of failed) {
      c.status = 'pending';
      c.attempts = 0;
      delete c.error;
      delete c.completedAt;
    }
    run.status = 'running';
    delete run.finishedAt;
    delete s.settleUntil;
    run.cache = { ...run.cache!, verify: 'pending' };
    log(s, 'info', `Re-running ${failed.length} ${failed.length === 1 ? 'chunk' : 'chunks'}.`);
  }
  run.updatedAt = s.t;
}

/** A copy of the pretend run for React (the page re-renders on a new object). */
export const simSnapshot = (s: SimState): Run => structuredClone(s.run);
