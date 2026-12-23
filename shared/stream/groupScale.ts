// 1.3.127: Worker Group slots, saturation and "Scale up for this run" (Stream Replay).
//
// Phase 1 (read-only): how many Collector tasks a group can run at once, how many of them the run
// fills, how many Collector runs at a time fill the group, and an estimate per managed size.
// Phase 2 (opt-in write): the engine resizes a Cribl-managed group (estimatedIngestRate) before the
// first chunk, waits for the new Workers, and puts the original size back when the run ends.
//
// Read from Cribl (live, demo, 2026-12-21):
// - GET /m/<group>/system/job-limits → {items: [{concurrentJobLimit: 10, concurrentTaskLimit: 2, ...}]}.
//   Unset keys take Cribl's defaults (job-limits.yml): concurrentTaskLimit 2 per Worker Process,
//   maxTaskPerc 0.5 (a job may use at most half of all task slots), concurrentJobLimit 10.
// - PATCH /products/stream/groups/<id> with the whole group object and a new estimatedIngestRate → 200,
//   the group back with the new rate.
// - Processes per managed size: the Worker Group Settings size list (6 MB/s = 3 processes … 180 MB/s = 186).
import type { CollectScale } from '../types.js';

export interface JobLimits {
  /** Tasks one Worker Process runs at once (concurrentTaskLimit). */
  taskLimit: number;
  /** Share of all task slots one job may use (maxTaskPerc, 0..1). */
  maxTaskPerc: number;
  /** Jobs the group runs at once (concurrentJobLimit). */
  jobLimit: number;
}

export const JOB_LIMIT_DEFAULTS: JobLimits = { taskLimit: 2, maxTaskPerc: 0.5, jobLimit: 10 };

/** The group's job-limits.yml (GET …/system/job-limits items[0]), with Cribl's defaults for what is unset. */
export function jobLimitsOf(raw: Record<string, unknown> | undefined): JobLimits {
  const num = (v: unknown, min: number, max = Infinity) => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : undefined);
  return {
    taskLimit: num(raw?.concurrentTaskLimit, 1) ?? JOB_LIMIT_DEFAULTS.taskLimit,
    maxTaskPerc: num(raw?.maxTaskPerc, 0.01, 1) ?? JOB_LIMIT_DEFAULTS.maxTaskPerc,
    jobLimit: num(raw?.concurrentJobLimit, 1) ?? JOB_LIMIT_DEFAULTS.jobLimit,
  };
}

/** Cribl-managed sizes (estimatedIngestRate, GB a day) and the Worker Processes each one gets. */
export const SIZE_PROCESSES: ReadonlyArray<{ rate: number; processes: number; mbps: number }> = [
  { rate: 512, processes: 3, mbps: 6 },
  { rate: 1024, processes: 6, mbps: 12 },
  { rate: 2048, processes: 9, mbps: 24 },
  { rate: 3072, processes: 14, mbps: 36 },
  { rate: 4096, processes: 21, mbps: 48 },
  { rate: 5120, processes: 30, mbps: 60 },
  { rate: 7168, processes: 45, mbps: 84 },
  { rate: 10240, processes: 62, mbps: 120 },
  { rate: 13312, processes: 93, mbps: 156 },
  { rate: 15360, processes: 186, mbps: 180 },
];

export const processesFor = (rate: number): number | undefined => SIZE_PROCESSES.find((s) => s.rate === rate)?.processes;
/** The size's MB/s as the Worker Group Settings list labels it (1024 → 12, 15360 → 180). */
export const mbpsOf = (rate: number): number => SIZE_PROCESSES.find((s) => s.rate === rate)?.mbps ?? Math.round((rate * 1e9) / 86_400 / 1e6);

export interface Slots {
  /** Task slots: Worker Processes × tasks per process. */
  slots: number;
  /** The most one Collector run may use (maxTaskPerc of the slots, at least 1). */
  perJob: number;
  /** Collector runs at a time that fill every slot, capped by the job limit. */
  jobsToFill: number;
}

export function slotsOf(processes: number, limits: JobLimits = JOB_LIMIT_DEFAULTS): Slots {
  const slots = Math.max(0, Math.floor(processes)) * limits.taskLimit;
  const perJob = Math.max(1, Math.floor(slots * limits.maxTaskPerc));
  const jobsToFill = slots ? Math.max(1, Math.min(limits.jobLimit, Math.ceil(slots / perJob))) : 1;
  return { slots, perJob, jobsToFill };
}

export interface Saturation extends Slots {
  /** Tasks running now across the group (all running Collector jobs), when read. */
  inFlight?: number;
  /** Of those, the run's own. */
  ownInFlight?: number;
  /** inFlight / slots (0..1+). */
  share?: number;
  /** Collector runs at a time the plan uses now. */
  concurrency: number;
  /** concurrency × perJob ≥ slots: the run can fill the group. */
  canFill: boolean;
}

export function saturationOf(processes: number, limits: JobLimits, concurrency: number, inFlight?: number, ownInFlight?: number): Saturation {
  const s = slotsOf(processes, limits);
  return {
    ...s,
    inFlight,
    ownInFlight,
    share: inFlight !== undefined && s.slots ? inFlight / s.slots : undefined,
    concurrency,
    canFill: s.slots > 0 && Math.min(concurrency, limits.jobLimit) * s.perJob >= s.slots,
  };
}

/** One sentence for New run, the run page and Controls. */
export function saturationText(group: string, processes: number, sat: Saturation): string {
  if (!sat.slots) return `Worker Group ${group} has no connected Workers, so no Collector task can run.`;
  const base = `${group} has ${processes} Worker ${processes === 1 ? 'Process' : 'Processes'}, so ${sat.slots} Collector tasks can run at once; one Collector run may use up to ${sat.perJob}.`;
  const now = sat.inFlight !== undefined ? ` ${sat.inFlight} ${sat.inFlight === 1 ? 'is' : 'are'} running now (${Math.round((sat.share ?? 0) * 100)}%).` : '';
  const fill = sat.canFill ? ` ${sat.concurrency} at a time can fill them.` : ` ${sat.concurrency} at a time uses at most ${Math.min(sat.slots, sat.concurrency * sat.perJob)}; ${sat.jobsToFill} at a time fills them.`;
  return base + now + fill;
}

export interface SizeOption {
  rate: number;
  mbps: number;
  processes: number;
  slots: number;
  jobsToFill: number;
  /** Seconds for `bytes` at this size, from the per-slot rate seen (or assumed). */
  seconds?: number;
  current: boolean;
}

/**
 * Every managed size with its slots and an estimate. `perSlot` is bytes a second one busy task slot
 * moves (observed on the run, or bytes / seconds of the plan ÷ slots); the estimate assumes the run fills
 * the slots and the source keeps up, so it is a best case.
 */
export function sizeOptions(currentRate: number | undefined, limits: JobLimits, bytes?: number, perSlot?: number): SizeOption[] {
  return SIZE_PROCESSES.map(({ rate, processes }) => {
    const s = slotsOf(processes, limits);
    const seconds = bytes && perSlot && perSlot > 0 ? bytes / (perSlot * s.slots) : undefined;
    return { rate, mbps: mbpsOf(rate), processes, slots: s.slots, jobsToFill: s.jobsToFill, ...(seconds !== undefined ? { seconds } : {}), current: rate === currentRate };
  });
}

/** Bytes a second per busy slot: the run's bytes so far over its elapsed time, spread over the slots it used. */
export function perSlotRate(bytesDone: number, seconds: number, busySlots: number): number | undefined {
  if (!(bytesDone > 0) || !(seconds > 0) || !(busySlots > 0)) return undefined;
  return bytesDone / seconds / busySlots;
}

// ---- Phase 2: Scale up for this run --------------------------------------------------------------

/** How long the engine waits for the new Workers before starting anyway (with a warning). */
export const SCALE_READY_MS = 20 * 60_000;
/** The new Workers must stay healthy and on the config version this long before the first chunk. */
export const SCALE_STEADY_MS = 60_000;
/** How often the engine reads the group while it waits. */
export const SCALE_POLL_MS = 15_000;
/** Safety: the original size is put back this long after the run started, even if the run still runs. Default; the user may set 1–48 h. */
export const SCALE_MAX_HOURS = 12;
/** Retries of a failed restore before the run page shows it for the user. */
export const SCALE_RESTORE_TRIES = 10;

/** The managed sizes the app can pick (bigger than now). */
export function biggerSizes(currentRate: number | undefined): number[] {
  return SIZE_PROCESSES.map((s) => s.rate).filter((r) => currentRate === undefined || r > currentRate);
}

/** The run's scale-up says ready: done, or nothing to do. */
export const scaleReady = (s: CollectScale | undefined): boolean => !s || s.state === 'ready' || s.state === 'restoring' || s.state === 'restored' || s.state === 'kept' || s.state === 'skipped';

/** The original size is still owed back. */
export const restoreOwed = (s: CollectScale | undefined): boolean => !!s && s.applied === true && (s.state === 'pending' || s.state === 'ready' || s.state === 'waiting' || s.state === 'restoring');

export interface WorkerSnap {
  status: string;
  processes: number;
  version?: string;
}

/**
 * Whether the Workers reach the target: healthy processes ≥ the size's processes (or, when the size is
 * unknown, more healthy processes than before), every connected Worker healthy and on `version` when given.
 */
export function workersReady(ws: WorkerSnap[], target: number, before: number, version?: string): { ready: boolean; healthy: number; processes: number } {
  const healthy = ws.filter((w) => w.status === 'healthy');
  const processes = healthy.reduce((n, w) => n + w.processes, 0);
  const all = ws.length > 0 && healthy.length === ws.length && (!version || ws.every((w) => !w.version || w.version === version));
  const enough = target > 0 ? processes >= target : processes > before;
  return { ready: all && enough, healthy: healthy.length, processes };
}

/** Restore only when the group still has the size the app set: someone else's later change wins. */
export function restorePlan(s: Pick<CollectScale, 'from' | 'to'>, currentRate: number | undefined): 'restore' | 'changed' | 'done' {
  if (currentRate === s.from) return 'done';
  if (currentRate !== s.to) return 'changed';
  return 'restore';
}

/** The Start confirmation's line for Scale up for this run. */
export function scaleStartText(group: string, scale: { to: number; fill?: boolean; maxHours?: number }): string {
  const hours = Math.min(48, Math.max(1, scale.maxHours ?? SCALE_MAX_HOURS));
  return `Before the first chunk, the app changes Worker Group ${group}'s size to ${mbpsOf(scale.to)} MB/s (${processesFor(scale.to) ?? 'more'} Worker Processes) and waits until the new Workers are healthy and settled (up to ${SCALE_READY_MS / 60_000} minutes; then it starts anyway).${scale.fill !== false ? ' It then runs enough Collector runs at a time to fill the new task slots.' : ''} Cribl.Cloud bills the bigger size while it is set. When the run ends (finished, failed or stopped), or after ${hours} ${hours === 1 ? 'hour' : 'hours'} at the latest, the app puts the original size back, unless someone changed it in the meantime.`;
}

// ---- 1.3.134 Replay sizing: which size finishes the replay in time --------------------------------

/** Stored objects are usually gzip'd JSON; Stream's size ratings are for data as it arrives (uncompressed). An assumption, said so in the UI. */
export const STORED_EXPANSION = 8;
/** About how long a scale-up takes before the first chunk (live on demo: ≈260 s up). */
export const SCALE_UP_SECONDS = 300;
/** Never plan on more than this share of a size: live data and retries need room. */
export const REPLAY_SHARE = 0.8;
/** Finish-by choices for New run (seconds). */
export const FINISH_CHOICES: ReadonlyArray<{ id: string; label: string; seconds: number }> = [
  { id: '1h', label: '1 hour', seconds: 3600 },
  { id: '4h', label: '4 hours', seconds: 4 * 3600 },
  { id: '12h', label: '12 hours', seconds: 12 * 3600 },
  { id: '1d', label: '1 day', seconds: 86_400 },
  { id: '3d', label: '3 days', seconds: 3 * 86_400 },
];

export interface ReplaySize {
  rate: number;
  mbps: number;
  processes: number;
  current: boolean;
  /** Bytes a second this replay can count on at this size (its share, minus the live load now). */
  bps: number;
  /** Estimated seconds, scale-up wait included for a bigger size. */
  seconds: number;
  meets: boolean;
  /** Pickable: the current size, or a bigger managed one (the app only scales up). */
  pickable: boolean;
}

export interface ReplaySizing {
  sizes: ReplaySize[];
  /** The smallest pickable size that meets the finish time (undefined: none does). */
  recommended?: number;
  /** The current size meets it. */
  currentMeets: boolean;
}

/**
 * Every managed size's estimated time for `bytes` (uncompressed) against `finishSeconds`.
 * Throughput = REPLAY_SHARE of the size's MB/s less the group's live ingest now (at least 10% of the size).
 * A best case: it assumes the source and the Destination keep up and the run fills the task slots.
 */
export function replaySizing(bytes: number, finishSeconds: number, currentRate: number | undefined, loadBps = 0, managed = true): ReplaySizing {
  const sizes = SIZE_PROCESSES.map(({ rate, processes, mbps }): ReplaySize => {
    const bps = Math.max(mbps * 1e6 * 0.1, mbps * 1e6 * REPLAY_SHARE - loadBps);
    const current = rate === currentRate;
    const bigger = currentRate !== undefined && rate > currentRate;
    const seconds = bytes / bps + (bigger ? SCALE_UP_SECONDS : 0);
    return { rate, mbps, processes, current, bps, seconds, meets: seconds <= finishSeconds, pickable: current || (managed && bigger) };
  });
  const currentMeets = sizes.some((s) => s.current && s.meets);
  const recommended = sizes.find((s) => s.pickable && s.meets)?.rate;
  return { sizes, currentMeets, ...(recommended !== undefined ? { recommended } : {}) };
}

/** Hours to keep a bigger size: the estimate doubled plus an hour, within 1–48. */
export function scaleHoursFor(seconds: number): number {
  return Math.min(48, Math.max(1, Math.ceil((seconds * 2) / 3600) + 1));
}

/** One sentence for the recommendation. */
export function replaySizingText(group: string, r: ReplaySizing, finishLabel: string, dur: (ms: number) => string): string {
  const cur = r.sizes.find((s) => s.current);
  const rec = r.sizes.find((s) => s.rate === r.recommended);
  if (cur && r.currentMeets) return `${group}'s size now (${cur.mbps} MB/s) finishes in about ${dur(cur.seconds * 1000)}, within ${finishLabel}. No change needed.`;
  if (rec) return `At ${cur ? `${cur.mbps} MB/s` : 'its size now'} the replay takes about ${cur ? dur(cur.seconds * 1000) : 'longer'}. ${rec.mbps} MB/s (${rec.processes} Worker Processes) is the smallest size that finishes within ${finishLabel}: about ${dur(rec.seconds * 1000)}, the scale-up included.`;
  const best = [...r.sizes].reverse().find((s) => s.pickable);
  return `No size ${group} can take finishes within ${finishLabel}${best ? `; the fastest, ${best.mbps} MB/s, takes about ${dur(best.seconds * 1000)}` : ''}. Pick a longer finish time, split the range into parts, or add a Worker Group for the replay.`;
}
