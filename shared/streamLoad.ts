// Stream Replay: how big a Worker Group is, how busy it is, whether a replay fits, and the engine's
// Stream pressure check, which lowers parallel searches while the group backs up.
//
// Read from Cribl (live 2026-12-14, demo workspace):
// - GET /products/stream/groups: a Cribl-managed group has provisioned: true, estimatedIngestRate,
//   workerCount; GET /master/workers gives each Worker's workerProcesses and info.architecture.
// - POST /system/metrics/query {where, aggs: {aggregations, splitBys, timeWindowSeconds}, earliest,
//   latest}: earliest/latest must be epoch seconds (relative strings match nothing). The group is the
//   __worker_group dimension; health.outputs / health.inputs are 0 green, 1 yellow, 2 red, per
//   `output` / `input` ("type:id"). Per-Worker CPU is not exposed for Cribl-managed Workers.
// Sizing: Cribl's rule of thumb is 480 GB/day in+out per vCPU on ARM and 200 on x86
// (docs.cribl.io/stream/scaling); a Worker Process is about one vCPU.
import type { Run, RunConfig } from './types.js';

export const GB_PER_DAY_PER_PROCESS = { arm: 480, x86: 200 } as const;
const GB = 1e9;
const DAY = 86_400;

export interface GroupSize {
  id: string;
  /** Cribl-managed (Cribl.Cloud runs its Workers). */
  managed: boolean;
  estimatedIngestRate?: number;
  workers: number;
  processes: number;
  arm: boolean;
  /** Rule-of-thumb capacity, bytes per second in+out. 0 when no Worker is connected. */
  capacity: number;
}

export interface OutputHealth {
  /** The Destination id (the part after "type:"). */
  id: string;
  type: string;
  health: number;
  backpressure: number;
  blocked: number;
}

export interface GroupLoad {
  /** Bytes per second in and out over the window. */
  inRate: number;
  outRate: number;
  outputs: OutputHealth[];
  /** Health of the group's Cribl HTTP Source (what `send` writes to), when it reported. */
  source?: number;
}

export function capacityOf(workers: Array<{ processes: number; arm: boolean }>): number {
  return workers.reduce((n, w) => n + w.processes * (w.arm ? GB_PER_DAY_PER_PROCESS.arm : GB_PER_DAY_PER_PROCESS.x86), 0) * GB / DAY;
}

/** Bytes per second, as people say it: "about 33 MB/s (2.9 TB a day)". */
export function fmtRate(bps: number): string {
  const day = bps * DAY;
  const perDay = day >= 1e12 ? `${(day / 1e12).toFixed(1)} TB a day` : `${Math.round(day / GB).toLocaleString('en-US')} GB a day`;
  const perSec = bps >= 1e6 ? `${Math.round(bps / 1e6).toLocaleString('en-US')} MB/s` : `${Math.max(1, Math.round(bps / 1e3)).toLocaleString('en-US')} KB/s`;
  return `${perSec} (${perDay})`;
}

/** The Worker Groups a run sends to (Send to Stream, or Stream destinations of a Lake cache). */
export function streamGroupsOf(config: Pick<RunConfig, 'delivery' | 'send' | 'lake'>): Array<{ group: string; outputs: string[] }> {
  const out: Array<{ group: string; outputs: string[] }> = [];
  const add = (group: string | undefined, outputs: string[] = []) => {
    if (!group || group === '__url__') return;
    const have = out.find((g) => g.group === group);
    if (have) have.outputs = [...new Set([...have.outputs, ...outputs])];
    else out.push({ group, outputs: [...outputs] });
  };
  if (config.delivery === 'direct') add(config.send?.group, config.send?.routing?.mode === 'route' ? config.send.routing.outputs : []);
  if (config.delivery === 'lake') {
    for (const d of config.lake?.destinations ?? []) if (d.kind === 'stream') add(d.send?.group, d.send?.routing?.mode === 'route' ? d.send.routing.outputs : []);
  }
  return out;
}

export type Fit = 'fits' | 'tight' | 'over' | 'unknown';

export interface StreamFit {
  fit: Fit;
  /** The replay's bytes per second in+out at the planned pace. */
  replay: number;
  /** Share of capacity used with the replay on top of today's load (0..). */
  share?: number;
  /** Parallel searches that keep the group under FIT_TIGHT, when the plan would go over it. */
  suggested?: number;
}

/** Above this share of capacity the group is tight; above 1 the replay will make Stream the bottleneck. */
export const FIT_TIGHT = 0.7;

/**
 * Whether a replay fits a group. `bytes` is what Stream receives (the plan's streamBytes); each
 * Destination writes it out again, so in+out = bytes × (1 + destinations).
 */
export function streamFit(size: GroupSize | undefined, load: GroupLoad | undefined, bytes: number | undefined, seconds: number | undefined, destinations: number, concurrency: number): StreamFit {
  const replay = bytes && seconds && seconds > 0 ? (bytes * (1 + Math.max(1, destinations))) / seconds : 0;
  if (!size || !size.capacity || !replay) return { fit: 'unknown', replay };
  const busy = load ? load.inRate + load.outRate : 0;
  const share = (busy + replay) / size.capacity;
  const fit: Fit = share > 1 ? 'over' : share > FIT_TIGHT ? 'tight' : 'fits';
  if (fit === 'fits') return { fit, replay, share };
  // Each parallel search adds about replay / concurrency; keep busy + n × that under FIT_TIGHT.
  const room = Math.max(0, size.capacity * FIT_TIGHT - busy);
  const suggested = Math.max(1, Math.min(concurrency - 1, Math.floor(room / (replay / Math.max(1, concurrency)))));
  return { fit, replay, share, suggested: concurrency > 1 ? suggested : undefined };
}

/** One sentence per fit, for New run and the run page. */
export function fitText(group: string, size: GroupSize | undefined, f: StreamFit, concurrency: number): string {
  if (!size) return `The app could not read Worker Group ${group}'s size, so it can't tell whether this replay fits.`;
  if (!size.capacity) return `Worker Group ${group} has no connected Workers right now, so nothing would be received.`;
  if (f.fit === 'unknown') return `Worker Group ${group} handles about ${fmtRate(size.capacity)} in and out. Run Test query or Recommended chunks to compare this replay with it.`;
  const pct = `${Math.round((f.share ?? 0) * 100)}%`;
  if (f.fit === 'fits') return `This replay adds about ${fmtRate(f.replay)} in and out, ${pct} of what ${group} handles with today's load.`;
  const slow = f.suggested ? ` ${f.suggested} at a time keeps it under ${Math.round(FIT_TIGHT * 100)}%.` : '';
  if (f.fit === 'tight') return `This replay adds about ${fmtRate(f.replay)} in and out, ${pct} of what ${group} handles with today's load, so live data may slow while it runs.${slow}`;
  return `At ${concurrency} at a time this replay needs about ${pct} of what ${group} handles with today's load. The run slows down when Stream backs up, so it takes longer than planned and live data in ${group} slows too.${slow}`;
}

// ---- Engine: the Stream pressure check -----------------------------------------------------------

/** How often the engine reads the group's metrics while it sends, and over what window. */
export const STREAM_CHECK_MS = 2 * 60_000;
export const STREAM_WINDOW_S = 300;
/** Raise the limit by one after this long without pressure. */
export const STREAM_RECOVER_MS = 6 * 60_000;

export interface StreamWatch {
  /** Epoch ms of the last metrics read. */
  checkedAt?: number;
  /** Destinations already unhealthy at the first read, before the run's sends could cause it; ignored. */
  baseline?: string[];
  /** Metrics could not be read (permissions, an older Cribl): the check is off for this run. */
  unreadable?: string;
  /** Epoch ms pressure was last seen. */
  pressureAt?: number;
  /** Launch limit while Stream backs up; removed once back at the run's own limit. */
  limit?: number;
  /** What was backing up, for the run page. */
  reason?: string;
}

/** Destinations of the run (or, with Stream's own Routes deciding, every Destination) that are under pressure. */
export function pressured(load: GroupLoad, outputs: string[], baseline: string[] = []): { names: string[]; source: boolean } {
  const watch = (o: OutputHealth) => (outputs.length ? outputs.includes(o.id) : !baseline.includes(o.id));
  const names = load.outputs.filter((o) => watch(o) && (o.blocked > 0 || o.backpressure > 0 || o.health >= 2)).map((o) => o.id);
  return { names, source: (load.source ?? 0) >= 1 };
}

type LoadApi = { streamGroupLoad: (group: string, seconds: number) => Promise<GroupLoad> };

/**
 * Reads each target group's load when due and moves `run.stream.limit`: one lower per check while a
 * Destination or the Cribl HTTP Source backs up, one higher after STREAM_RECOVER_MS clear. Returns
 * log lines. Off unless the run sends to Stream and `streamPressure` isn't false.
 */
export async function trackStreamPressure(run: Run, now: number, api: LoadApi, inFlight: number, canSpend?: (n: number) => boolean): Promise<Array<{ level: 'warn' | 'info'; message: string }>> {
  const groups = streamGroupsOf(run.config);
  if (!groups.length || run.config.streamPressure === false) {
    delete run.stream;
    return [];
  }
  const w: StreamWatch = (run.stream ??= {});
  if (w.unreadable || (w.checkedAt !== undefined && now - w.checkedAt < STREAM_CHECK_MS)) return [];
  if (canSpend && !canSpend(groups.length * 2)) return [];
  w.checkedAt = now;
  const notes: Array<{ level: 'warn' | 'info'; message: string }> = [];
  const hit: string[] = [];
  const first = !w.baseline;
  const baseline: string[] = [];
  for (const g of groups) {
    let load: GroupLoad;
    try {
      load = await api.streamGroupLoad(g.group, STREAM_WINDOW_S);
    } catch (e) {
      w.unreadable = e instanceof Error ? e.message : String(e);
      return [{ level: 'info', message: `The app can't read Worker Group ${g.group}'s metrics (${w.unreadable}), so the run won't slow down when Stream backs up. Watch the group in Stream's Monitoring.` }];
    }
    if (first) baseline.push(...load.outputs.filter((o) => o.blocked > 0 || o.health >= 2).map((o) => `${g.group}/${o.id}`));
    const p = pressured(load, g.outputs, (w.baseline ?? baseline).filter((b) => b.startsWith(`${g.group}/`)).map((b) => b.slice(g.group.length + 1)));
    if (p.names.length) hit.push(`Destination ${p.names.join(', ')} in ${g.group}`);
    if (p.source) hit.push(`the Cribl HTTP Source in ${g.group}`);
  }
  if (first) w.baseline = baseline;
  const max = run.config.concurrency;
  if (hit.length) {
    w.pressureAt = now;
    w.reason = hit.join(' and ');
    const from = w.limit ?? Math.max(1, Math.min(max, inFlight || max));
    const next = Math.max(1, from - (w.limit === undefined && from < max ? 0 : 1));
    if (w.limit === undefined || next < w.limit) {
      w.limit = next;
      notes.push({ level: 'warn', message: `Stream is backing up (${w.reason}), so the run is running at most ${next} ${next === 1 ? 'search' : 'searches'} at a time to keep live data flowing. It raises it again when Stream catches up.` });
    }
    return notes;
  }
  if (w.limit !== undefined && (w.pressureAt === undefined || now - w.pressureAt >= STREAM_RECOVER_MS)) {
    w.pressureAt = now;
    w.limit += 1;
    if (w.limit >= max) {
      delete w.limit;
      delete w.reason;
      notes.push({ level: 'info', message: `Stream caught up; back to ${max} at a time.` });
    } else notes.push({ level: 'info', message: `Stream is keeping up; raised to ${w.limit} at a time.` });
  }
  return notes;
}
