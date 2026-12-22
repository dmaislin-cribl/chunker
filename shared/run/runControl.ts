// Run control (1.3.98): Auto or Manual, and why a run goes at the speed it does.
//
// Auto: the app sets parallel searches and pacing within the number the user gave (throughput tuning
// on, Search sharing as Settings says). Manual: the user's numbers stand; tuning is off and Search
// sharing only suggests (advise). In both, the safety backoffs stay: Cribl throttling new searches,
// dropped searches, Cribl Search's own limit and Stream backing up.
import { movedEvents } from '../app/flow.js';
import { sharingLimit, type SharingSettings } from '../plan/sharing.js';
import { mixWords, type SearchMix } from '../plan/searchKinds.js';
import { waitsForEach } from '../plan/pacing.js';
import type { Run, RunConfig } from '../types.js';

export type ControlMode = 'auto' | 'manual';

/** A run's mode; runs from before 1.3.98 are Auto when throughput tuning is on. */
export function controlMode(cfg: Pick<RunConfig, 'control' | 'tuneConcurrency'>): ControlMode {
  return cfg.control ?? (cfg.tuneConcurrency ? 'auto' : 'manual');
}

/**
 * Search sharing as it applies to this run: a run set to Manual only gets suggestions. Older runs (no
 * `control`) keep Settings' sharing whatever their tuning, so nothing about them changes.
 */
export function effectiveSharing(cfg: Pick<RunConfig, 'control' | 'tuneConcurrency' | 'sharingMode'>, s: SharingSettings | undefined): SharingSettings | undefined {
  // 1.3.134: a run's own mode (Expert) replaces Settings', unless an admin turned sharing off.
  if (s && cfg.sharingMode && s.mode !== 'off') s = { ...s, mode: cfg.sharingMode };
  if (!s || cfg.control !== 'manual' || s.mode === 'off' || s.mode === 'advise') return s;
  return { ...s, mode: 'advise' };
}

/** Switches a run's mode in place (the `resize` command). Returns the log text, or undefined when nothing changed. */
export function setControl(run: Run, mode: ControlMode, now: number): string | undefined {
  const was = controlMode(run.config);
  run.config.control = mode;
  if (mode === was) return undefined;
  if (mode === 'auto') {
    run.config.tuneConcurrency = true;
    // Tuning measures from where the run is now, so turning Auto on never drops its speed.
    const at = Math.max(1, Math.min(run.config.concurrency, run.flow?.limit ?? run.config.concurrency));
    run.flow = { limit: at, since: now, movedAtStart: movedEvents(run), rates: {} };
    return `Auto: the app now sets parallel searches (up to ${run.config.concurrency}) and slows down for other searches by itself, starting from ${at} at a time.`;
  }
  run.config.tuneConcurrency = false;
  delete run.flow;
  if (run.sharing?.state && run.sharing.state !== 'normal') delete run.sharing;
  return `Manual: ${run.config.concurrency} at a time, as set; the app only suggests changes (Cribl throttling, dropped searches and Stream backing up still slow it down).`;
}

export interface SpeedReason {
  what: 'cap' | 'throttle' | 'tuning' | 'stream' | 'sharing' | 'wait';
  limit: number;
  text: string;
}

export interface RunSpeed {
  mode: ControlMode;
  /** Parallel searches the user set (the ceiling). */
  set: number;
  /** What the engine allows now (as in shared/engine/chunks.ts launchReady). */
  limit: number;
  running: number;
  /** Everything holding it under `set`, tightest first. */
  reasons: SpeedReason[];
  /** One sentence: how fast and why. */
  text: string;
}

/** Why the run goes at this speed, from the same limits the engine applies before each launch. */
export function runSpeed(run: Run, mix?: SearchMix, room?: { now: number; running?: number; available?: number }): RunSpeed {
  const cfg = run.config;
  const mode = controlMode(cfg);
  const set = cfg.concurrency;
  const reasons: SpeedReason[] = [];
  const add = (what: SpeedReason['what'], limit: number | undefined, text: string) => { if (limit !== undefined && Number.isFinite(limit) && limit < set) reasons.push({ what, limit: Math.max(0, limit), text }); };
  if (cfg.delivery !== 'collect' && run.searchCap?.limit) add('cap', run.searchCap.limit, `Cribl Search allows ${run.searchCap.limit} at once${run.searchCap.setBy ? ` (${run.searchCap.setBy})` : ''}`);
  if (run.throttle) add('throttle', run.throttle.limit, cfg.delivery === 'collect' ? 'Stream refused new Collector jobs, so the app eased off' : 'Cribl Search throttled new searches, so the app eased off (it adds one back every two minutes)');
  if (run.flow) add('tuning', run.flow.limit, `Auto is measuring ${run.flow.limit} at a time to find the fastest number`);
  if (run.stream?.limit !== undefined) add('stream', run.stream.limit, 'Stream is backing up');
  const sh = sharingLimit(run.sharing);
  if (run.sharing && Number.isFinite(sh)) add('sharing', sh, run.sharing.why ?? (sh === 0 ? 'Paused for other searches' : 'Making room for other searches'));
  if (waitsForEach(cfg)) add('wait', 1, `Pacing waits for each chunk${cfg.pauseSeconds ? `, then ${cfg.pauseSeconds} s` : ''}`);
  reasons.sort((a, b) => a.limit - b.limit);
  const limit = reasons.length ? reasons[0]!.limit : set;
  const running = run.chunks.filter((c) => c.status === 'running' || c.status === 'launching').length;
  const others = mix && mix.others ? `; ${mixWords(mix)} ${mix.others === 1 ? 'is' : 'are'} searching too${mix.othersQueued ? `, ${mix.othersQueued} queued` : ''}` : '';
  let text: string;
  if (run.status === 'paused') text = 'Paused: nothing new starts until Resume. Running searches finish.';
  else if (run.status !== 'running') text = 'The run is not running.';
  else if (!run.chunks.some((c) => c.status === 'pending')) text = `No chunks left to start; ${running} still running.`;
  else if (limit < set) text = `Up to ${limit} of ${set} at once: ${reasons[0]!.text}${others}.`;
  else {
    const free = room?.available;
    const quiet = !mix || mix.others === 0;
    const headroom = free !== undefined && free > 0 && quiet
      ? mode === 'auto' ? ` Cribl Search has ${free} free: raise Parallel searches to let Auto go higher.` : ` Cribl Search has ${free} free, so you could raise it.`
      : '';
    text = `Up to ${set} at once, as set${others}.${headroom}`;
  }
  return { mode, set, limit, running, reasons, text };
}
