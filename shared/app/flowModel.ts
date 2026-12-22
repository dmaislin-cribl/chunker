// The flow diagram's model: what each of the six steps (data → plan → run → check → deliver →
// notify) shows for a run, its configuration or a demo. Pure, so the Welcome demo, New run's
// Visual view, Help and the live run page draw the same thing, and tests can check it.
//
// One builder, `modelFromRun`, reads a Run. Previews and demos go through `simulatedRun`, which makes
// a pretend Run from a RunConfig at time t (0..1), so a preview animates exactly the way the real run
// will be drawn.

import { collectDestination } from '../stream/landing.js';
import { confirmSummary, type AlertConfirm } from '../alerts/alertConfirm.js';
import { leafChunks, planChunks } from '../run/chunking.js';
import { deliveryProgress, runDestinations } from '../plan/deliver.js';
import { datasetsInQuery } from '../plan/query.js';
import { waitProgress } from '../run/progress.js';
import { alertWhenText, normalizeRecipients, SYSTEM_MESSAGES_TARGET } from '../alerts/notify.js';
import { resolve as resolveVendor } from '../sources/vendors.js';
import { runStages, type RunStage } from '../run/runStages.js';
import type { CacheDestination, Chunk, DeliveryBatch, NotifyTarget, Run, RunConfig, SendTarget } from '../types.js';
import { numText } from '../text.js';

export type FlowMethod = 'collect' | 'direct' | 'lake' | 'export-lake' | 'export-search' | 'search';
export const FLOW_STEPS = ['data', 'plan', 'run', 'check', 'deliver', 'notify'] as const;
export type FlowStepId = (typeof FLOW_STEPS)[number];
export type FlowStepState = 'idle' | 'active' | 'waiting' | 'done' | 'warning' | 'error' | 'skipped';
export type FlowCell = 'pending' | 'running' | 'done' | 'failed' | 'retry';

export interface FlowStep {
  state: FlowStepState;
  /** 0..1 when the step has measurable progress. */
  progress?: number;
  /** One line under the box, and the screen-reader summary. */
  detail: string;
}

export interface FlowRow {
  label: string;
  status: 'pending' | 'running' | 'retry' | 'done' | 'failed';
  /** Marks a gap ("…") before this row. */
  gap?: boolean;
}

export interface FlowDest {
  label: string;
  kind: 'stream' | 'lake' | 'search' | 'history';
  progress: number;
  state: FlowStepState;
}

export interface FlowModel {
  method: FlowMethod;
  /** The boxes this run has, in order. Validate is left out when the run checks nothing beyond each
   * chunk's own count (no Verify counts, Lake cache or tagged export): its row-limit and drop warnings
   * then sit on the Search stage. */
  boxes: FlowStepId[];
  sources: string[];
  moreSources: number;
  /** The line under the sources: "one KQL query", "one Splunk search (SPL)"… */
  sourceNote: string;
  /** New run: steps not chosen yet, with what to say instead ("Chosen in step 3, Destinations"). */
  pending?: Partial<Record<FlowStepId, string>>;
  rangeLabel: string;
  chunkLabel: string;
  chunks: number;
  cells: FlowCell[];
  /** Chunks by state, for the Plan box's Chunk mascots (1.3.71): retries count as running. */
  tally: ChunkTally;
  /** Chunks drawn by each cell (1 when every chunk has its own). */
  perCell: number;
  rows: FlowRow[];
  /** Parallel searches at a time. */
  lanes: number;
  check: { kind: 'cache' | 'verify' | 'tags' | 'chunk'; title: string; source?: number; delivered?: number; matched?: boolean; progress?: number; issues?: number };
  destinations: FlowDest[];
  moreDestinations: number;
  /** 1.3.97: every source and destination, untruncated (the run page's summary). */
  allSources?: string[];
  allDestinations?: Array<Pick<FlowDest, 'label' | 'kind'>>;
  notify: string[];
  /** The Notify box: when, and what each target gets ("email a@co.com via system_email"). */
  notifyLine: string;
  /** Every target, for the box's tooltip. */
  notifyAll: string[];
  steps: Record<FlowStepId, FlowStep>;
  /** Every stage the run really goes through, in order (shared/run/runStages.ts): the stage track. */
  stages: RunStage[];
  events?: number;
  status?: Run['status'];
}

export const METHOD_LABEL: Record<FlowMethod, string> = {
  collect: 'Stream Replay',
  direct: 'Direct to Stream',
  lake: 'Lake cache',
  'export-lake': 'Export to Lake',
  'export-search': 'Export to Lakehouse',
  search: 'Search only',
};

/** A step's title for a run's method: Stream Replay runs Collectors, not searches. */
export function stepTitle(step: FlowStepId, method?: FlowMethod): string {
  return step === 'run' && method === 'collect' ? 'Run the Collectors' : STEP_TITLE[step];
}

export const STEP_TITLE: Record<FlowStepId, string> = {
  data: 'Pick the data',
  plan: 'Plan the chunks',
  run: 'Run the searches',
  check: 'Validate',
  deliver: 'Deliver',
  notify: 'Notify',
};

export function methodOf(config: Pick<RunConfig, 'delivery' | 'export'>): FlowMethod {
  if (config.delivery === 'export') return config.export?.kind === 'search' ? 'export-search' : 'export-lake';
  return config.delivery;
}

/** Cells the chunk grid can draw (12 × 6). */
export const MAX_CELLS = 72;
const MAX_SOURCES = 4;
const MAX_DESTS = 4;

const clamp = (x: number) => Math.min(1, Math.max(0, x));
/**
 * What the run reads, as the Pick the data box shows it: Splunk indexes from the SPL, the tool and
 * what it copies for other migrations, else the datasets in the KQL. Pure; tested in flowModel.test.ts.
 */
export function flowSources(cfg: Pick<RunConfig, 'query' | 'splunk' | 'vendor'> & Partial<Pick<RunConfig, 'delivery' | 'collect'>>): { sources: string[]; note: string; detail?: string } {
  // Stream Replay: a Collector in Stream reads the data; there is no query.
  if (cfg.delivery === 'collect') {
    const s = cfg.collect?.source;
    const what = !s ? 'Collector' : s.kind === 'saved' ? s.id || 'Collector' : s.kind === 'lake' ? s.dataset || 'Lake dataset' : s.bucket ? `s3://${s.bucket}` : 'S3 bucket';
    return { sources: [what], note: 'read by a Stream Collector', detail: `${what}, read by a Collector in Stream group ${cfg.collect?.group ?? 'default'}` };
  }
  if (cfg.splunk && !cfg.vendor) {
    if (cfg.splunk.api === 'xsiam') return { sources: ['Cortex XSIAM'], note: 'one XQL query', detail: 'Cortex XSIAM, with your XQL query' };
    const idx = [...new Set([...cfg.splunk.spl.matchAll(/\bindex\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s()|"']+))/gi)].map((m) => m[1] ?? m[2] ?? m[3]))];
    const r = cfg.splunk.restore;
    const note = r ? 'DDAA restore, then one SPL search' : 'one Splunk search (SPL)';
    const first = r ? ' (restored from DDAA first)' : '';
    return idx.length
      ? { sources: idx.map((i) => `index=${i}`), note, detail: `Splunk: ${idx.join(', ')}${first}` }
      : { sources: ['Splunk search'], note, detail: `Splunk, with your SPL${first}` };
  }
  if (cfg.vendor) {
    const r = resolveVendor(cfg.vendor);
    const name = r.vendor?.name ?? 'Your tool';
    return { sources: [name, ...(r.stream ? [r.stream.label] : [])], note: r.stream?.query ? `one ${r.stream.query.label}` : 'everything in each window', detail: `${name}${r.stream ? `: ${r.stream.label}` : ''}` };
  }
  return { sources: datasetsInQuery(cfg.query), note: '' };
}

const short = (s: string, n = 20) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** What one notification target does, in a few words: "email a@co.com via system_email". */
export function notifyPhrase(t: NotifyTarget): string {
  const id = short(t.id, 24);
  if (t.id === SYSTEM_MESSAGES_TARGET || t.type === 'bulletin_message') return 'a message in the Cribl bell (System Messages)';
  switch (t.type) {
    case 'smtp': {
      const to = normalizeRecipients(t.to).split(',').filter(Boolean);
      const who = !to.length ? '(no recipient yet)' : `${short(to[0], 32)}${to.length > 1 ? ` +${to.length - 1}` : ''}`;
      return `email ${who} via ${id}`;
    }
    case 'slack': return `a Slack message via ${id}`;
    case 'pager_duty': return `a PagerDuty incident via ${id}`;
    case 'webhook': return `a webhook call via ${id}`;
    case 'sns': return `an Amazon SNS message via ${id}`;
    default: return `target ${id}`;
  }
}

/** Longest Notify box line (13px, about 830px wide; checked in a browser). Longer text wraps onto more lines. */
export const NOTIFY_LINE_MAX = 130;

/** The whole Notify text: the prefix, then every target. Never cut short; the diagram wraps it. */
export function notifyText(prefix: string, parts: string[]): string {
  return parts.length ? `${prefix} ${parts.join('; ')}` : prefix;
}

/** Splits the Notify text into lines of at most `max` characters, at spaces, keeping all of it. */
export function notifyLines(text: string, max = NOTIFY_LINE_MAX): string[] {
  const lines: string[] = [];
  for (const w of text.split(' ')) {
    const last = lines[lines.length - 1];
    if (last !== undefined && `${last} ${w}`.length <= max) lines[lines.length - 1] = `${last} ${w}`;
    else lines.push(w);
  }
  return lines;
}

export interface ChunkTally { pending: number; running: number; done: number; failed: number }

/** How many chunks are waiting, running (or retrying), done and failed. */
export function chunkTally(chunks: Chunk[]): ChunkTally {
  const t: ChunkTally = { pending: 0, running: 0, done: 0, failed: 0 };
  for (const c of chunks) {
    const k = cellOf(c);
    t[k === 'retry' ? 'running' : k]++;
  }
  return t;
}

/** Groups chunks into at most MAX_CELLS cells; a cell shows the "worst" state of its chunks. */
export function chunkCells(chunks: Chunk[]): { cells: FlowCell[]; perCell: number } {
  const per = Math.max(1, Math.ceil(chunks.length / MAX_CELLS));
  const cells: FlowCell[] = [];
  for (let i = 0; i < chunks.length; i += per) {
    const g = chunks.slice(i, i + per).map(cellOf);
    cells.push(
      g.includes('failed') ? 'failed' : g.includes('retry') ? 'retry' : g.includes('running') ? 'running' : g.every((x) => x === 'done') ? 'done' : 'pending',
    );
  }
  return { cells, perCell: per };
}

function cellOf(c: Chunk): FlowCell {
  if (c.status === 'completed') return 'done';
  if (c.status === 'failed' || c.status === 'canceled') return 'failed';
  if (c.status === 'running' || c.status === 'launching') return (c.attempts ?? 0) > 1 ? 'retry' : 'running';
  return 'pending';
}

function rowOf(c: Chunk, fmt: (sec: number) => string, gap = false): FlowRow {
  const cell = cellOf(c);
  return { label: fmt(c.earliest), status: cell === 'failed' ? 'failed' : cell, gap };
}

/** Up to four example rows: what is running now, else the first three and the last chunk. */
export function exampleRows(chunks: Chunk[], fmt: (sec: number) => string): FlowRow[] {
  if (chunks.length <= 4) return chunks.map((c) => rowOf(c, fmt));
  const active = chunks.filter((c) => c.status === 'running' || c.status === 'launching');
  if (!active.length || chunks.every((c) => c.status === 'completed')) return [...chunks.slice(0, 3).map((c) => rowOf(c, fmt)), rowOf(chunks[chunks.length - 1], fmt, true)];
  // Around the work in progress: the chunk finished just before, then what is running.
  const first = chunks.indexOf(active[0]);
  const pick = new Set<number>();
  if (first > 0) pick.add(first - 1);
  for (const c of active) if (pick.size < 4) pick.add(chunks.indexOf(c));
  for (let i = first + 1; pick.size < 4 && i < chunks.length; i++) pick.add(i);
  const idx = [...pick].sort((a, b) => a - b);
  return idx.map((i, k) => rowOf(chunks[i], fmt, k > 0 && i - idx[k - 1] > 1));
}

function destLabel(d: CacheDestination): { label: string; kind: FlowDest['kind'] } {
  if (d.kind === 'stream') return { label: streamLabel(d.send), kind: 'stream' };
  return { label: `${d.kind === 'lake' ? 'Lake' : 'Lakehouse'}: ${d.export?.datasetId || 'new dataset'}`, kind: d.kind };
}

const chunkEvents = (c: Chunk) => c.eventCount ?? c.sentCount ?? c.writtenCount;
const sum = (xs: Array<number | undefined>) => xs.reduce<number>((n, x) => n + (x ?? 0), 0);

export interface ModelOptions {
  /** Formats a chunk's start for its row, e.g. "Dec 1 00:00". */
  fmtRow: (sec: number) => string;
  /** The run's whole range, e.g. "Dec 1 – Dec 31 (30 days)". */
  rangeLabel: string;
  /** Clock for the waits' countdowns (default now). */
  now?: number;
}

/** The diagram for a run, live or simulated. */
export function modelFromRun(run: Run, opts: ModelOptions): FlowModel {
  const cfg = run.config;
  const method = methodOf(cfg);
  const leaves = [...leafChunks(run.chunks)].sort((a, b) => a.earliest - b.earliest);
  const total = leaves.length;
  const completed = leaves.filter((c) => c.status === 'completed').length;
  const failed = leaves.filter((c) => c.status === 'failed' || c.status === 'canceled').length;
  const running = leaves.filter((c) => c.status === 'running' || c.status === 'launching').length;
  const finishedChunks = completed + failed;
  const runProgress = total ? finishedChunks / total : 0;
  const ended = ['completed', 'completed_with_errors', 'failed', 'canceled'].includes(run.status);
  const started = !!run.startedAt || leaves.some((c) => c.status !== 'pending');
  const halted = run.status === 'failed' || run.status === 'canceled';
  const events = sum(leaves.map(chunkEvents));

  const ds = datasetsInQuery(cfg.query);
  const src = flowSources(cfg);
  // A migration reads its tool (the query's dataset is only the app's connection to it).
  const shown = cfg.splunk || cfg.vendor || cfg.delivery === 'collect' ? src.sources : ds;
  const { cells, perCell } = chunkCells(leaves);

  // ---- run
  const runState: FlowStepState = !started
    ? run.status === 'paused' ? 'waiting' : 'idle'
    : finishedChunks === total
      ? failed ? 'warning' : 'done'
      : halted ? 'error' : run.status === 'paused' ? 'waiting' : 'active';
  const runDetail = !started
    ? `${numText(total)} ${cfg.delivery === 'collect' ? (total === 1 ? 'Collector run' : 'Collector runs') : total === 1 ? 'search' : 'searches'}, ${cfg.concurrency} at a time`
    : `${numText(finishedChunks)} of ${numText(total)} done${running ? `, ${running} running` : ''}${failed ? `, ${failed} failed` : ''}${run.status === 'paused' ? ', paused' : ''}`;

  // ---- check
  let check: FlowModel['check'];
  let checkStep: FlowStep;
  const verifyState = (s?: string): FlowStepState => (s === 'completed' ? 'done' : s === 'running' ? 'active' : s === 'failed' ? 'error' : s === 'skipped' ? 'skipped' : 'idle');
  if (method === 'lake') {
    const written = sum(leaves.map((c) => c.writtenCount ?? c.eventCount));
    const counted = run.cache?.verifyCount;
    const st = verifyState(run.cache?.verify);
    check = { kind: 'cache', title: 'Lake cache', source: written || undefined, delivered: counted, matched: st === 'done' ? true : undefined };
    checkStep = {
      state: halted && st === 'idle' ? 'skipped' : st,
      progress: st === 'done' ? 1 : written && counted !== undefined ? clamp(counted / written) : st === 'active' ? 0.1 : 0,
      detail: st === 'done' ? `Cache holds ${numText(counted ?? 0)} events, totals match` : st === 'active' ? 'Counting the cache until its total settles' : 'Every chunk lands in a temporary Lake dataset',
    };
  } else if (cfg.verifyCounts || run.countCheck) {
    const cc = run.countCheck;
    const src = sum(leaves.map((c) => c.check?.source));
    const st = verifyState(cc?.state);
    const matched = cc?.state === 'completed' ? !cc.mismatched?.length && !cc.missing && !cc.extra : undefined;
    check = { kind: 'verify', title: 'Verify counts', source: src || undefined, delivered: events || undefined, matched };
    checkStep = {
      state: st === 'done' && matched === false ? 'warning' : st,
      progress: cc?.checked !== undefined && total ? clamp(cc.checked / total) : st === 'done' ? 1 : 0,
      detail: cc?.state === 'completed'
        ? matched ? `All ${numText(total)} chunks match the source` : `${numText(cc.mismatched?.length ?? 0)} chunks differ from the source`
        : cc?.state === 'running' ? `Counted ${numText(cc.checked ?? 0)} of ${numText(total)} chunks at the source` : 'Counts the source again for every chunk',
    };
  } else if (cfg.delivery === 'export' && cfg.export?.tag) {
    const st = verifyState(run.cache?.verify);
    check = { kind: 'tags', title: 'Tagged counts', delivered: run.cache?.verifyCount ?? (events || undefined), matched: st === 'done' ? true : undefined };
    checkStep = {
      state: halted && st === 'idle' ? 'skipped' : st,
      progress: st === 'done' ? 1 : st === 'active' ? 0.5 : 0,
      detail: st === 'done' ? 'Each chunk counted exactly in the dataset' : 'sc_run and sc_try let it count each chunk exactly',
    };
  } else {
    const dropped = sum(leaves.map((c) => c.droppedCount));
    const truncated = leaves.filter((c) => c.maybeTruncated).length;
    check = { kind: 'chunk', title: 'Chunk counts', delivered: events || undefined, progress: runProgress, issues: dropped + truncated };
    checkStep = {
      state: runState === 'idle' ? 'idle' : finishedChunks === total ? (truncated || dropped ? 'warning' : 'done') : halted ? 'error' : 'active',
      progress: runProgress,
      detail: truncated ? `${truncated} chunks may be cut off at the row limit` : dropped ? `${numText(dropped)} events dropped by send` : 'Every chunk counted as it finishes',
    };
  }

  // ---- deliver
  let destinations: FlowDest[];
  let deliverStep: FlowStep;
  if (method === 'lake') {
    const dests = runDestinations(cfg);
    const prog = deliveryProgress(dests, run.cache?.deliveries);
    destinations = prog.map((p) => ({
      ...destLabel(p.dest),
      progress: p.total ? p.completed / p.total : 0,
      state: p.failed ? 'error' : p.total && p.completed === p.total ? 'done' : p.running || (p.total && run.cache?.send === 'running') ? 'active' : 'idle',
    }));
    const batches = run.cache?.deliveries ?? [];
    const doneB = batches.filter((b) => b.status === 'completed').length;
    const send = run.cache?.send;
    deliverStep = {
      state: run.status === 'waiting_to_send' ? 'waiting' : send === 'completed' ? 'done' : send === 'failed' ? 'error' : send === 'running' ? 'active' : halted ? 'skipped' : 'idle',
      progress: batches.length ? doneB / batches.length : send === 'completed' ? 1 : 0,
      detail: run.status === 'waiting_to_send'
        ? 'Cache verified: waiting for you to choose Deliver'
        : batches.length
          ? `${doneB} of ${batches.length} delivery batches to ${dests.length} ${dests.length === 1 ? 'destination' : 'destinations'}`
          : `Delivered once to ${dests.length} ${dests.length === 1 ? 'destination' : 'destinations'}, after the check`,
    };
  } else {
    const d: FlowDest =
      method === 'collect'
        ? { label: collectDestination(cfg.collect) ? `Stream: ${collectDestination(cfg.collect)}` : `Stream: ${cfg.collect?.group ?? 'default'} Routes`, kind: 'stream', progress: runProgress, state: runState }
        : method === 'direct'
        ? { label: streamLabel(cfg.send), kind: 'stream', progress: runProgress, state: runState }
        : method === 'search'
          ? { label: 'Search history', kind: 'history', progress: runProgress, state: runState }
          : { label: `${method === 'export-lake' ? 'Lake' : 'Lakehouse'}: ${cfg.export?.datasetId || 'new dataset'}`, kind: method === 'export-lake' ? 'lake' : 'search', progress: runProgress, state: runState };
    destinations = [d];
    const verb = method === 'collect' ? 'collected and sent by Stream' : method === 'direct' ? 'sent to Stream' : method === 'search' ? 'kept in Search' : 'written to the dataset';
    deliverStep = {
      state: runState,
      progress: runProgress,
      detail: started ? `${numText(events)} events ${verb} as chunks finish` : `Each chunk's events are ${verb} as it finishes`,
    };
  }

  // Stream Replay: while the target group backs up, the Deliver box says so (shared/stream/streamLoad.ts).
  if (run.stream?.limit !== undefined && !ended && deliverStep.state !== 'error') {
    deliverStep = { ...deliverStep, state: 'warning', detail: `Stream is backing up: ${run.stream.limit} at a time until it catches up` };
  }

  // ---- notify
  const alert = cfg.alert;
  const notify = alert ? (alert.notify?.length ? alert.notify.map((t) => short(t.id, 18)) : ['In the app']) : [];
  const notifyStep: FlowStep = !alert
    ? { state: 'skipped', detail: 'No notification for this run' }
    : run.alerted
      ? run.alerted.confirm && !run.alerted.error
        ? notifyConfirmStep(run.alerted.confirm)
        : { state: run.alerted.error ? 'warning' : 'done', progress: 1, detail: run.alerted.error ? `Notification problem: ${short(run.alerted.error, 60)}` : `Notified ${notify.join(', ')}` }
      : { state: ended ? 'active' : 'idle', detail: `${alertWhenText(alert, !!cfg.lake)}: ${notify.join(', ')}` };
  const notifyAll = (alert?.notify ?? []).filter((t) => t.id).map(notifyPhrase);
  const when = `${alertWhenText(alert, !!cfg.lake)}, send`;
  const notifyLine = !alert
    ? 'Notify: off for this run (in-app status only)'
    : run.alerted?.error
      ? `Notification problem: ${run.alerted.error}`
      : run.alerted?.confirm && confirmSummary(run.alerted.confirm).state === 'problem'
        ? `Notification problem: ${confirmSummary(run.alerted.confirm).text}`
      : !notifyAll.length
        ? `${alertWhenText(alert, !!cfg.lake)}: a banner on the Runs page only (no Cribl notification target chosen)`
        : notifyText(run.alerted ? 'Sent' : when, notifyAll);

  const steps: Record<FlowStepId, FlowStep> = {
    data: { state: started ? 'done' : 'idle', progress: started ? 1 : undefined, detail: src.detail ?? (ds.length ? `${ds.length === 1 ? ds[0] : `${ds.length} datasets`}${cfg.query.includes('|') ? ', with your query' : ''}` : 'Your KQL query') },
    plan: { state: started ? 'done' : 'idle', progress: started ? 1 : undefined, detail: `${numText(total)} ${total === 1 ? 'chunk' : 'chunks'} of ${cfg.chunkLabel}` },
    run: { state: runState, progress: runProgress, detail: runDetail },
    check: checkStep,
    deliver: deliverStep,
    notify: notifyStep,
  };
  // Slow waits get their countdown or estimate in the step's line, so the diagram never looks stuck.
  const wait = waitProgress(run, opts.now ?? Date.now());
  if (wait) {
    const at: FlowStepId = wait.kind === 'alert' ? 'notify' : wait.kind === 'lake-staging' ? 'deliver' : 'check';
    steps[at] = { ...steps[at], detail: wait.text, progress: wait.percent !== undefined ? wait.percent / 100 : steps[at].progress, state: steps[at].state === 'done' || steps[at].state === 'idle' ? 'active' : steps[at].state };
  }

  return {
    method,
    sources: shown.slice(0, MAX_SOURCES).map((s) => short(s)),
    moreSources: Math.max(0, shown.length - MAX_SOURCES),
    sourceNote: src.note || (shown.length > 1 ? 'read together in one search' : 'one KQL query'),
    rangeLabel: opts.rangeLabel,
    chunkLabel: cfg.chunkLabel,
    chunks: total,
    cells,
    tally: chunkTally(leaves),
    perCell,
    rows: exampleRows(leaves, opts.fmtRow),
    lanes: Math.min(run.flow?.limit ?? run.throttle?.limit ?? cfg.concurrency, run.stream?.limit ?? Infinity),
    check,
    destinations: destinations.slice(0, MAX_DESTS).map((d) => ({ ...d, label: short(d.label, 24) })),
    moreDestinations: Math.max(0, destinations.length - MAX_DESTS),
    allSources: shown,
    allDestinations: destinations.map(({ label, kind }) => ({ label, kind })),
    notify,
    notifyLine,
    notifyAll,
    steps,
    boxes: check.kind === 'chunk' ? FLOW_STEPS.filter((s) => s !== 'check') : [...FLOW_STEPS],
    stages: runStages(run, steps, check.kind !== 'chunk'),
    events: started ? events : undefined,
    status: run.status,
  };
}

// ------------------------------------------------------------------ simulation

/** Phases of a simulated run, as shares of t. */
export const SIM = { start: 0.06, runEnd: 0.62, checkEnd: 0.76, deliverEnd: 0.92, notifyAt: 0.94 } as const;

/**
 * Wall clock of a simulated run (1.3.116): t 0..1 maps onto SIM_SPAN_MS from SIM_ORIGIN_MS, so pretend
 * chunks get real-looking start and end times (lanes, timelines and every visualization style can use them).
 */
export const SIM_ORIGIN_MS = Date.UTC(2026, 0, 1, 9);
export const SIM_SPAN_MS = 60 * 60_000;
export const simWall = (t: number) => Math.round(SIM_ORIGIN_MS + clamp(t) * SIM_SPAN_MS);

/** A stable 0..1 number per chunk, so pretend counts don't flicker. */
const noise = (i: number) => {
  const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
};

/**
 * A pretend Run for `config` at time t (0..1): nothing at 0, chunks finishing up to SIM.runEnd, then
 * the count check, delivery and the notification. One chunk needs a retry. No Cribl calls.
 */
export function simulatedRun(config: RunConfig, t: number, opts: { eventsPerChunk?: number } = {}): Run {
  const base = planChunks(config.earliest, config.latest, config.chunkSeconds);
  const n = base.length;
  const per = opts.eventsPerChunk ?? 50_000;
  const order = config.order === 'newest' ? [...base.keys()].reverse() : [...base.keys()];
  const runT = clamp((t - SIM.start) / (SIM.runEnd - SIM.start));
  const done = Math.min(n, Math.floor(runT * n + 1e-9));
  const lanes = Math.max(1, config.concurrency);
  const retryAt = Math.min(2, n - 1);
  const chunks: Chunk[] = base.map((c) => ({ ...c }));
  // Chunk k (in run order) ends when runT reaches (k+1)/n and started `lanes` slots earlier, so about
  // `lanes` run at once, as in a real run.
  const at = (frac: number) => simWall(SIM.start + clamp(frac) * (SIM.runEnd - SIM.start));
  order.forEach((idx, k) => {
    const c = chunks[idx];
    const ev = Math.round(per * (0.7 + 0.6 * noise(idx)));
    const startedAt = at((k + 1 - lanes * (0.8 + 0.4 * noise(idx + 7))) / n);
    if (k < done) Object.assign(c, { status: 'completed', attempts: k === retryAt ? 2 : 1, eventCount: ev, writtenCount: ev, startedAt, completedAt: Math.max(startedAt + 1000, at((k + 1) / n)) });
    else if (t >= SIM.start && runT < 1 && k < done + lanes) Object.assign(c, { status: 'running', attempts: k === retryAt ? 2 : 1, startedAt: Math.min(startedAt, simWall(t)), progress: { out: Math.round(ev * clamp((simWall(t) - startedAt) / Math.max(1, at((k + 1) / n) - startedAt))) } });
  });
  const allDone = done >= n;
  const events = chunks.reduce((s, c) => s + (c.eventCount ?? 0), 0);
  const checkT = clamp((t - SIM.runEnd) / (SIM.checkEnd - SIM.runEnd));
  const deliverT = clamp((t - SIM.checkEnd) / (SIM.deliverEnd - SIM.checkEnd));
  const run: Run = {
    id: 'demo',
    v: 2,
    config,
    engine: 'backend',
    status: t >= SIM.notifyAt ? 'completed' : 'running',
    chunks,
    createdAt: SIM_ORIGIN_MS,
    startedAt: t >= SIM.start ? simWall(SIM.start) : undefined,
    updatedAt: simWall(t),
    ...(t >= SIM.notifyAt ? { finishedAt: simWall(SIM.notifyAt) } : {}),
    log: [],
  };
  if (config.delivery === 'lake') {
    const dests = runDestinations(config);
    const nb = Math.max(1, Math.min(4, Math.ceil(n / 24)));
    const batchesDone = Math.floor(deliverT * nb + 1e-9);
    const deliveries: DeliveryBatch[] = allDone && checkT >= 1
      ? dests.flatMap((d) => Array.from({ length: nb }, (_, i) => ({
          dest: d.id, n: i + 1, tags: [], earliest: 0, latest: 0, tries: 1,
          status: i < batchesDone ? 'completed' as const : i === batchesDone && deliverT < 1 ? 'running' as const : 'pending' as const,
          events: i < batchesDone ? Math.round(events / nb) : undefined,
        })))
      : [];
    run.cache = {
      create: 'completed',
      verify: !allDone ? 'pending' : checkT >= 1 ? 'completed' : 'running',
      verifyCount: allDone ? Math.round(events * (checkT >= 1 ? 1 : 0.4 + 0.6 * checkT)) : undefined,
      send: !deliveries.length ? 'pending' : deliverT >= 1 ? 'completed' : 'running',
      cleanup: 'pending',
      deliveries,
    };
  } else if (config.verifyCounts) {
    const checked = allDone ? Math.round(checkT * n) : 0;
    chunks.forEach((c, i) => { if (i < checked && c.eventCount !== undefined) c.check = { source: c.eventCount }; });
    run.countCheck = allDone ? { state: checkT >= 1 ? 'completed' : 'running', then: 'completed', startedAt: simWall(SIM.runEnd), checked, matched: checked, mismatched: [] } : undefined;
  } else if (config.delivery === 'export' && config.export?.tag) {
    run.cache = { create: 'completed', verify: !allDone ? 'pending' : checkT >= 1 ? 'completed' : 'running', verifyCount: allDone && checkT >= 1 ? events : undefined, send: 'skipped', cleanup: 'skipped' };
  }
  if (config.alert && t >= SIM.notifyAt) run.alerted = { at: simWall(SIM.notifyAt), sent: true, notified: config.alert.notify?.map((x) => x.id) };
  return run;
}

// ------------------------------------------------------------------ demo

export interface DemoChoices {
  method: FlowMethod;
  datasets: string[];
  /** Days covered. */
  days: number;
  /** Chunk size in seconds. */
  chunkSeconds: number;
  concurrency: number;
  verify: boolean;
  notify: boolean;
}

export const DEMO_DATASETS = ['firewall', 'proxy', 'vpc_flow', 'auth'] as const;
export const DEMO_DEFAULTS: DemoChoices = { method: 'lake', datasets: ['firewall', 'proxy'], days: 30, chunkSeconds: 86_400, concurrency: 4, verify: false, notify: true };
/** Made-up start for demos: 1 November 2026 00:00 UTC. */
export const DEMO_START = Date.UTC(2026, 10, 1) / 1000;

const sizeLabel = (s: number) => (s % 86_400 === 0 ? `${s / 86_400} ${s === 86_400 ? 'day' : 'days'}` : s % 3600 === 0 ? `${s / 3600} ${s === 3600 ? 'hour' : 'hours'}` : `${Math.round(s / 60)} minutes`);

/** A made-up RunConfig for the Welcome and Help demos. Nothing in it is read from Cribl. */
export function demoConfig(c: DemoChoices): RunConfig {
  const ds = c.datasets.length ? c.datasets : ['firewall'];
  const query = `${ds.length === 1 ? `dataset="${ds[0]}"` : `(${ds.map((d) => `dataset="${d}"`).join(' or ')})`} | where action="deny"`;
  const delivery = c.method === 'export-lake' || c.method === 'export-search' ? 'export' : c.method;
  return {
    name: 'Demo run',
    query,
    earliest: DEMO_START,
    latest: DEMO_START + c.days * 86_400,
    chunkSeconds: c.chunkSeconds,
    chunkLabel: sizeLabel(c.chunkSeconds),
    order: 'oldest',
    concurrency: c.concurrency,
    delivery,
    send: delivery === 'direct' ? { group: 'siem_replay', tee: false } : undefined,
    collect: delivery === 'collect' ? { group: 'siem_replay', source: { kind: 'lake', dataset: c.datasets[0] ?? 'firewall' }, output: 'splunk_siem' } : undefined,
    export: delivery === 'export' ? { kind: c.method === 'export-search' ? 'search' : 'lake', datasetId: c.method === 'export-search' ? 'fw_lakehouse' : 'fw_archive', tag: true } : undefined,
    lake: delivery === 'lake'
      ? {
          lakeId: 'default', datasetId: 'fw_cache', retentionDays: 7, exportClause: '', deleteAfterSend: true, autoSend: true,
          destinations: [
            { id: 'd1', kind: 'stream', send: { group: 'siem_replay', tee: false } },
            { id: 'd2', kind: 'lake', export: { kind: 'lake', datasetId: 'fw_archive', tag: true } },
            { id: 'd3', kind: 'search', export: { kind: 'search', datasetId: 'fw_lakehouse', tag: true } },
          ],
        }
      : undefined,
    rowLimit: 50_000,
    autoSplit: delivery === 'search',
    minChunkSeconds: 60,
    retries: 1,
    jobTimeoutMinutes: 60,
    timeZone: 'utc',
    extraFields: [],
    verifyCounts: c.verify || undefined,
    alert: c.notify ? { events: c.method === 'lake' ? ['failure', 'cache_ready', 'success'] : ['failure', 'success'], notify: [{ id: 'slack_soc', type: 'slack' }, { id: 'system_email', type: 'smtp', to: 'someuser@example.com' }] } : undefined,
  };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** UTC date for demo rows: "Nov 3" for day chunks, "Nov 3 14:00" otherwise. */
export function demoRowLabel(sec: number, chunkSeconds: number): string {
  const d = new Date(sec * 1000);
  const day = `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
  return chunkSeconds % 86_400 === 0 ? day : `${day} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

export function demoRangeLabel(c: RunConfig): string {
  const days = Math.round((c.latest - c.earliest) / 86_400);
  return `${demoRowLabel(c.earliest, 86_400)} – ${demoRowLabel(c.latest - 1, 86_400)}, ${numText(days)} ${days === 1 ? 'day' : 'days'}`;
}

/** The demo diagram at time t. */
export function demoModel(c: DemoChoices, t: number): FlowModel {
  const cfg = demoConfig(c);
  return modelFromRun(simulatedRun(cfg, t), { fmtRow: (s) => demoRowLabel(s, cfg.chunkSeconds), rangeLabel: demoRangeLabel(cfg) });
}

/** What each step does for a method, for the explanation under an interactive diagram. */
export function stepExplanation(step: FlowStepId, method: FlowMethod): string {
  switch (step) {
    case 'data':
      if (method === 'collect') return 'A Collector in Cribl Stream reads the data: one saved in the Worker Group (S3, Cribl Lake, Azure Blob, Google Cloud Storage, REST…), or one the app saves for a Cribl Lake dataset or an S3 bucket, then commits and deploys after you confirm at Start. No search runs.';
      return 'Pick one or more datasets (Cribl Lake, Lakehouse, Amazon S3 or any federated source Cribl Search can read) and write the query. Several datasets are read together in one search per chunk.';
    case 'plan':
      return 'The range is split into back-to-back chunks with no gaps or overlaps. Size them by time window (minutes to weeks) or by how many results each search should return, or let Recommended chunks measure the data and choose.';
    case 'run':
      if (method === 'collect') return 'Each chunk is one Collector run in Stream over its own window, several at a time, oldest or newest first, now or on a schedule. When the group is at its limit of Collector jobs the run waits and tries again, and you can pause, resume or resize.';
      return 'Chunks run on Cribl Search several at a time, oldest or newest first, now or on a schedule. Failed chunks retry, stalled ones restart, throughput tuning finds how many at a time move the most data, and you can pause, resume or resize.';
    case 'check':
      return method === 'lake'
        ? 'Every chunk is saved to a temporary Lake dataset. The app counts the cache until the total settles and checks it against what the chunks wrote, before anything is delivered.'
        : method === 'export-lake' || method === 'export-search'
          ? 'Events are tagged with sc_run and sc_try, so the app counts each chunk exactly in the dataset afterwards and reports anything left by retried attempts. Verify counts can also recount the source.'
          : method === 'collect'
            ? 'Each Collector run reports its tasks and what it read. A run whose tasks failed after sending some events is not run again on its own, so nothing is sent twice; one that sent nothing runs again.'
          : method === 'direct'
            ? 'Each chunk reports what it sent and dropped. Verify counts can recount the source for every chunk afterwards and compare.'
            : 'Each chunk is counted, and chunks that reach the row limit are split and run again. Verify counts can recount the source afterwards.';
    case 'deliver':
      return method === 'lake'
        ? 'The verified cache is delivered once to up to five destinations in any mix (Stream groups or URLs, Lake datasets, Lakehouse datasets) in batches, so the source is read only once.'
        : method === 'collect'
          ? 'Stream sends what each Collector run reads straight to the Destination you picked (Lake, Lakehouse, a SIEM, S3…) or by the group\'s Routes. New run checks the group has room first, and while a Destination backs up the run runs one fewer Collector at a time (this box turns yellow), then adds one back when it catches up.'
        : method === 'direct'
          ? 'Each chunk sends its events to a Stream Worker Group as it finishes, on every Search executor in parallel, and the group\'s Route takes them to Lake, Lakehouse, a SIEM or any other Destination. New run checks the group has room first, and while Stream backs up the run runs one fewer search at a time (this box turns yellow), then adds one back when it catches up.'
          : method === 'export-lake'
            ? 'Each chunk writes its events into a Cribl Lake dataset you keep, new or existing.'
            : method === 'export-search'
              ? 'Each chunk writes its events into a Lakehouse dataset, on an existing engine or one the run creates. Use it to migrate Lake or S3 data into Lakehouse.'
              : 'Results stay in Cribl Search history, so you can open every chunk\'s job, or summarize a long range without sending anything.';
    case 'notify':
      return 'When the run ends (or only if it fails), each chosen Cribl notification target is told, and the box says what each one gets: email to its recipients, a Slack message, a PagerDuty incident, a webhook call, an Amazon SNS message or a message in the Cribl bell. The run page and its report always show the outcome.';
  }
}

/** Row and range labels for a real run, in its time zone: "Nov 3 14:00" (with the year for long ranges). */
export function flowLabels(config: Pick<RunConfig, 'earliest' | 'latest' | 'chunkSeconds' | 'timeZone'>): ModelOptions {
  const utc = config.timeZone === 'utc';
  const parts = (sec: number) => {
    const d = new Date(sec * 1000);
    return utc
      ? { y: d.getUTCFullYear(), mo: d.getUTCMonth(), day: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes() }
      : { y: d.getFullYear(), mo: d.getMonth(), day: d.getDate(), h: d.getHours(), mi: d.getMinutes() };
  };
  const a = parts(config.earliest);
  const b = parts(Math.max(config.earliest, config.latest - 1));
  const years = a.y !== b.y;
  const date = (p: ReturnType<typeof parts>, withYear = years) => `${MONTHS[p.mo]} ${p.day}${withYear ? ` ${p.y}` : ''}`;
  const time = (p: ReturnType<typeof parts>) => `${String(p.h).padStart(2, '0')}:${String(p.mi).padStart(2, '0')}`;
  const span = config.latest - config.earliest;
  const spanText = span >= 2 * 86_400 ? `${numText(Math.round(span / 86_400))} days` : span >= 7200 ? `${Math.round(span / 3600)} hours` : `${Math.max(1, Math.round(span / 60))} minutes`;
  return {
    fmtRow: (sec) => {
      const p = parts(sec);
      return config.chunkSeconds % 86_400 === 0 && p.h === 0 && p.mi === 0 ? date(p) : `${date(p)} ${time(p)}`;
    },
    rangeLabel: span >= 2 * 86_400 ? `${date(a, years)} – ${date(b)}${years ? '' : `, ${spanText}`}` : `${date(a)}, ${spanText}`,
  };
}

/** Stream destination label; with routing, where the run's Route sends the events. */
function streamLabel(send: SendTarget | undefined): string {
  if (send?.group === '__url__') return 'Stream URL';
  const g = `Stream: ${send?.group || 'default'}`;
  const r = send?.routing;
  if (r?.mode !== 'route' || !r.outputs.length) return g;
  return `${g} → ${r.outputs.length === 1 ? r.outputs[0] : `${r.outputs.length} dests`}`;
}

/** The Notify step once Cribl's log was (or is being) checked for the alert (shared/alerts/alertConfirm.ts). */
function notifyConfirmStep(c: AlertConfirm): FlowStep {
  const sum = confirmSummary(c);
  if (sum.state === 'checking') return { state: 'active', detail: short(sum.text, 70) };
  return { state: sum.state === 'problem' ? 'warning' : 'done', progress: 1, detail: short(sum.text, 70) };
}
