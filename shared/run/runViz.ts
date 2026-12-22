// Run visualizations (1.3.112): what the Flow tab, the run's architecture view and the Architecture page
// draw, worked out from the run document alone. Pure, so every picture is tested against the numbers it
// shows: a particle, a lane or a link only ever stands for something the run recorded.
//
// Times: data time (a chunk's window) is epoch seconds, as in the run; wall-clock times (when a search
// started and finished) are epoch ms.

import { collectDestination } from '../stream/landing.js';
import { leafChunks } from './chunking.js';
import { datasetsInQuery } from '../plan/query.js';
import { runDestinations, describeDestination } from '../plan/deliver.js';
import { VENDORS } from '../sources/vendors.js';
import { TARGET_SEP } from '../store.js';
import type { Chunk, ChunkStatus, Run, RunSummary } from '../types.js';
import { numText } from '../text.js';

export type VizState = 'waiting' | 'running' | 'done' | 'failed' | 'canceled';

export interface VizChunk {
  id: string;
  /** Data window, epoch seconds. */
  earliest: number;
  latest: number;
  status: ChunkStatus;
  /** Events found (or delivered so far while running); undefined when unknown. */
  events?: number;
  /** Wall clock, epoch ms. */
  start?: number;
  end?: number;
  attempts: number;
  /** Made by splitting a bigger chunk (too many events, or too heavy). */
  split: boolean;
  /** Split because it ran out of memory or time. */
  heavy: boolean;
  error?: string;
  bytes?: number;
  /** Parallel search lane (0-based) while it ran; undefined if it never started. */
  lane?: number;
}

const stateOf = (s: ChunkStatus): VizState =>
  s === 'completed' ? 'done' : s === 'failed' ? 'failed' : s === 'canceled' ? 'canceled' : s === 'running' || s === 'launching' ? 'running' : 'waiting';

/** The run's leaf chunks in data-time order, with their parallel lanes assigned. */
export function vizChunks(run: Run, now = Date.now()): VizChunk[] {
  const out: VizChunk[] = leafChunks(run.chunks)
    .map((c: Chunk) => ({
      id: c.id,
      earliest: c.earliest,
      latest: c.latest,
      status: c.status,
      events: c.eventCount ?? (c.status === 'running' && c.progress?.out ? c.progress.out : undefined),
      start: c.startedAt ?? c.launchedAt,
      end: c.completedAt,
      attempts: Math.max(1, c.attempts + (c.reruns ?? 0)),
      split: !!c.splitFrom,
      heavy: !!c.heavy || !!c.heavyOom,
      error: c.error,
      bytes: c.bytesRead,
    }))
    .sort((a, b) => a.earliest - b.earliest);
  assignLanes(out, now);
  return out;
}

/**
 * Lanes: the parallel searches, as a picture of "a few at a time". Each started chunk takes the lowest
 * lane free at its start (interval colouring), so the number of lanes is the most that ran at once.
 */
export function assignLanes(chunks: VizChunk[], now = Date.now()): number {
  const started = chunks.filter((c) => c.start !== undefined).sort((a, b) => a.start! - b.start! || a.earliest - b.earliest);
  const busyUntil: number[] = [];
  for (const c of started) {
    const end = c.end ?? now;
    let lane = busyUntil.findIndex((t) => t <= c.start!);
    if (lane < 0) lane = busyUntil.length;
    busyUntil[lane] = Math.max(end, c.start! + 1);
    c.lane = lane;
  }
  return busyUntil.length;
}

/** The wall-clock span the run's searches took (for replay and the lanes chart), epoch ms. */
export function runClock(run: Run, chunks: VizChunk[], now = Date.now()): { t0: number; t1: number } {
  const starts = chunks.map((c) => c.start).filter((t): t is number => t !== undefined);
  const ends = chunks.map((c) => c.end).filter((t): t is number => t !== undefined);
  const t0 = starts.length ? Math.min(...starts) : run.startedAt ?? run.createdAt;
  const going = run.status === 'running' || run.status === 'paused';
  const t1 = going ? now : Math.max(t0 + 1, run.finishedAt ?? (ends.length ? Math.max(...ends) : now));
  return { t0, t1: Math.max(t1, t0 + 1) };
}

/** A chunk's state at wall-clock time t (replay). */
export function stateAt(c: VizChunk, t: number): VizState {
  if (c.start === undefined || t < c.start) return 'waiting';
  if (c.end === undefined) return stateOf(c.status);
  return t < c.end ? 'running' : stateOf(c.status);
}

/** Events per second at wall-clock time t: each chunk's events spread evenly over the time it ran. */
export function rateAt(chunks: VizChunk[], t: number, now = Date.now()): number {
  let r = 0;
  for (const c of chunks) {
    if (c.start === undefined || !c.events) continue;
    const end = c.end ?? now;
    if (t >= c.start && t < end) r += c.events / Math.max(1, (end - c.start) / 1000);
  }
  return r;
}

export interface Throughput {
  /** Bin start times, epoch ms. */
  at: number[];
  /** Events per second in each bin. */
  rate: number[];
  stepMs: number;
}

/** Events per second over the run's wall clock, in `bins` steps. */
export function throughput(run: Run, chunks: VizChunk[], bins = 120, now = Date.now()): Throughput {
  const { t0, t1 } = runClock(run, chunks, now);
  const stepMs = Math.max(1000, Math.ceil((t1 - t0) / bins));
  const n = Math.max(1, Math.ceil((t1 - t0) / stepMs));
  const events = Array.from({ length: n }, () => 0);
  for (const c of chunks) {
    if (c.start === undefined || !c.events) continue;
    const end = Math.max(c.start + 1, c.end ?? now);
    const perMs = c.events / (end - c.start);
    for (let i = Math.max(0, Math.floor((c.start - t0) / stepMs)); i < n; i++) {
      const b0 = t0 + i * stepMs;
      const b1 = b0 + stepMs;
      if (b0 >= end) break;
      const overlap = Math.min(b1, end) - Math.max(b0, c.start);
      if (overlap > 0) events[i] += overlap * perMs;
    }
  }
  return { at: events.map((_, i) => t0 + i * stepMs), rate: events.map((e) => e / (stepMs / 1000)), stepMs };
}

export interface Density {
  /** Data time of the first bin, epoch seconds. */
  earliest: number;
  stepSeconds: number;
  /** Events in each bin; null where no finished chunk covers it (not searched, failed or still running). */
  values: (number | null)[];
}

/** Events across the data time range: each finished chunk's events spread evenly over its window. */
export function density(run: Run, chunks: VizChunk[], bins = 96): Density {
  const e = run.config.earliest;
  const l = Math.max(run.config.latest, e + 1);
  const stepSeconds = Math.max(1, Math.ceil((l - e) / bins));
  const n = Math.ceil((l - e) / stepSeconds);
  const values: (number | null)[] = Array.from({ length: n }, () => null);
  for (const c of chunks) {
    if (c.status !== 'completed' || c.events === undefined) continue;
    const span = Math.max(1, c.latest - c.earliest);
    for (let i = Math.max(0, Math.floor((c.earliest - e) / stepSeconds)); i < n; i++) {
      const b0 = e + i * stepSeconds;
      if (b0 >= c.latest) break;
      const overlap = Math.min(b0 + stepSeconds, c.latest) - Math.max(b0, c.earliest);
      if (overlap > 0) values[i] = (values[i] ?? 0) + (c.events * overlap) / span;
    }
  }
  return { earliest: e, stepSeconds, values };
}

/** Where the data comes from, in a few words. */
export function sourceLabel(c: Run['config']): { kind: 'dataset' | 'collector' | 'splunk' | 'vendor' | 'history'; label: string; detail?: string } {
  if (c.collect) {
    const s = c.collect.source;
    const label = s.kind === 'saved' ? `Collector ${s.id}` : s.kind === 'lake' ? `Lake dataset ${s.dataset}` : `S3 bucket ${s.bucket}`;
    return { kind: 'collector', label, detail: `Stream Replay in ${c.collect.group}` };
  }
  if (c.splunk) return { kind: 'splunk', label: 'Splunk', detail: 'search head' };
  if (c.vendor) return { kind: 'vendor', label: VENDORS.find((v) => v.id === c.vendor!.vendor)?.name ?? c.vendor.vendor, detail: c.vendor.backend };
  if (c.source?.kind === 'history') return { kind: 'history', label: 'Search history', detail: `${c.source.jobs.length} earlier searches` };
  const ds = datasetsInQuery(c.query);
  return { kind: 'dataset', label: ds.length ? ds.join(', ') : 'Cribl Search', detail: ds.length > 1 ? `${ds.length} datasets` : 'dataset' };
}

const sum = (xs: (number | undefined)[]) => xs.reduce<number>((n, x) => n + (x ?? 0), 0);

export interface FlowNode { name: string; kind: 'source' | 'search' | 'cache' | 'stream' | 'destination' | 'dropped' | 'kept' }
export interface FlowLink { source: string; target: string; value: number }

/** Where every event went, for a Sankey. Only links with events; an empty run has no links. */
export function eventFlow(run: Run, chunks: VizChunk[]): { nodes: FlowNode[]; links: FlowLink[] } {
  const c = run.config;
  const leaves = leafChunks(run.chunks);
  const found = sum(chunks.map((x) => x.events));
  const src = sourceLabel(c).label;
  const nodes = new Map<string, FlowNode>();
  const links: FlowLink[] = [];
  const node = (name: string, kind: FlowNode['kind']) => (nodes.has(name) ? name : (nodes.set(name, { name, kind }), name));
  const link = (s: string, t: string, v: number) => {
    if (v > 0) links.push({ source: s, target: t, value: Math.round(v) });
  };
  const from = node(src, 'source');
  const searched = node(c.delivery === 'collect' ? `Collector in ${c.collect?.group ?? 'Stream'}` : 'Cribl Search', 'search');
  link(from, searched, found);
  const dropped = sum(leaves.map((x) => x.droppedCount));
  if (c.delivery === 'search') link(searched, node('Kept in Search history', 'kept'), found);
  else if (c.delivery === 'export' && c.export) {
    const written = sum(leaves.map((x) => x.writtenCount ?? (x.status === 'completed' ? x.eventCount : undefined)));
    link(searched, node(`${c.export.kind === 'search' ? 'Lakehouse' : 'Lake'} ${c.export.datasetId}`, 'destination'), Math.min(found, written));
  } else if (c.delivery === 'direct' || c.delivery === 'collect') {
    const group = c.send?.group ?? c.collect?.group ?? 'Stream';
    const stream = c.delivery === 'collect' ? searched : node(`Stream ${group}`, 'stream');
    const sent = sum(leaves.map((x) => x.sentCount ?? (x.status === 'completed' ? x.eventCount : undefined)));
    if (c.delivery === 'direct') link(searched, stream, sent);
    const outs = collectDestination(c.collect) ? [collectDestination(c.collect)!] : c.send?.routing?.outputs?.length ? c.send.routing.outputs : ['Routes in Stream'];
    for (const o of outs) link(stream, node(o, 'destination'), (sent - dropped) / outs.length);
  } else if (c.delivery === 'lake' && c.lake) {
    const cache = node(`Lake cache ${c.lake.datasetId}`, 'cache');
    link(searched, cache, found);
    const dests = runDestinations(c);
    const deliveries = run.cache?.deliveries ?? [];
    for (const d of dests) {
      const ev = sum(deliveries.filter((b) => b.dest === d.id && b.status === 'completed').map((b) => b.events));
      link(cache, node(describeDestination(d), 'destination'), ev);
    }
  }
  if (dropped > 0) link(searched, node('Dropped', 'dropped'), dropped);
  const used = new Set(links.flatMap((l) => [l.source, l.target]));
  return { nodes: [...nodes.values()].filter((n) => used.has(n.name)), links };
}

export type ArchKind = 'source' | 'search' | 'cache' | 'stream' | 'route' | 'destination' | 'dataset';
export interface ArchNode { id: string; kind: ArchKind; label: string; detail?: string }
export interface ArchEdge { id: string; source: string; target: string; label?: string; active: boolean; /** Events along it, when known (system Sankey). */ value?: number }

/** The run's path through Cribl, left to right, for the architecture view. */
export function architecture(run: Run, chunks: VizChunk[]): { nodes: ArchNode[]; edges: ArchEdge[] } {
  const c = run.config;
  const going = run.status === 'running';
  const running = chunks.filter((x) => x.status === 'running' || x.status === 'launching').length;
  const found = sum(chunks.map((x) => x.events));
  const fmt = (n: number) => `${numText(Math.round(n))} events`;
  const nodes: ArchNode[] = [];
  const edges: ArchEdge[] = [];
  const add = (n: ArchNode) => (nodes.push(n), n.id);
  const edge = (a: string, b: string, label?: string, active = going) => edges.push({ id: `${a}->${b}`, source: a, target: b, label, active });
  const s = sourceLabel(c);
  const src = add({ id: 'source', kind: 'source', label: s.label, detail: s.detail });
  if (c.delivery === 'collect' && c.collect) {
    const col = add({ id: 'collector', kind: 'stream', label: `Collector in ${c.collect.group}`, detail: `${chunks.length} chunks, one Collector run each` });
    edge(src, col, found ? fmt(found) : undefined);
    const outs = collectDestination(c.collect) ? [collectDestination(c.collect)!] : [];
    if (!outs.length) {
      const r = add({ id: 'routes', kind: 'route', label: 'Routes', detail: `Worker Group ${c.collect.group}` });
      edge(col, r);
    } else for (const o of outs) edge(col, add({ id: `out:${o}`, kind: 'destination', label: o, detail: 'Destination' }));
    return { nodes, edges };
  }
  const search = add({ id: 'search', kind: 'search', label: 'Cribl Search', detail: `${c.concurrency} at a time${going && running ? `, ${running} running` : ''}` });
  edge(src, search, found ? fmt(found) : undefined);
  if (c.delivery === 'search') {
    edge(search, add({ id: 'kept', kind: 'dataset', label: 'Search history', detail: 'results kept per chunk' }));
  } else if (c.delivery === 'export' && c.export) {
    edge(search, add({ id: 'export', kind: 'dataset', label: c.export.datasetId, detail: c.export.kind === 'search' ? 'Lakehouse dataset' : 'Lake dataset' }), found ? fmt(found) : undefined);
  } else if (c.delivery === 'direct' && c.send) {
    const stream = add({ id: 'stream', kind: 'stream', label: `Stream ${c.send.group}`, detail: 'Cribl HTTP Source' });
    edge(search, stream, found ? fmt(found) : undefined);
    const outs = c.send.routing?.outputs ?? [];
    if (!outs.length) edge(stream, add({ id: 'routes', kind: 'route', label: 'Routes', detail: 'as Stream decides' }));
    else {
      const route = add({ id: 'route', kind: 'route', label: 'Route', detail: run.streamSetup?.[0]?.routeId ?? 'passthru' });
      edge(stream, route);
      for (const o of outs) edge(route, add({ id: `out:${o}`, kind: 'destination', label: o, detail: 'Destination' }));
    }
  } else if (c.delivery === 'lake' && c.lake) {
    const cache = add({ id: 'cache', kind: 'cache', label: `Lake cache ${c.lake.datasetId}`, detail: `kept ${c.lake.retentionDays} days` });
    edge(search, cache, found ? fmt(found) : undefined);
    const sending = run.status === 'running' && !!run.cache?.deliveries?.some((b) => b.status === 'running' || b.status === 'pending');
    for (const d of runDestinations(c)) {
      const id = add({ id: `dest:${d.id}`, kind: d.kind === 'stream' ? 'stream' : 'dataset', label: describeDestination(d), detail: d.kind === 'stream' ? 'Stream' : d.kind === 'lake' ? 'Lake dataset' : 'Lakehouse dataset' });
      edge(cache, id, undefined, sending);
    }
  }
  return { nodes, edges };
}

export interface SystemFlow { nodes: ArchNode[]; edges: ArchEdge[]; runs: number }

/** Every run in the list, joined where they share a source or a target (the Architecture page). */
export function systemFlow(summaries: RunSummary[], opts: { onlyActive?: boolean } = {}): SystemFlow {
  const rows = summaries.filter((s) => !opts.onlyActive || s.status === 'running' || s.status === 'paused' || s.status === 'waiting_to_send');
  const nodes = new Map<string, ArchNode>();
  const edges = new Map<string, ArchEdge>();
  const add = (n: ArchNode) => (nodes.has(n.id) ? n.id : (nodes.set(n.id, n), n.id));
  for (const s of rows) {
    const going = s.status === 'running';
    const sources = s.query ? datasetsInQuery(s.query) : [];
    const run = add({ id: `run:${s.id}`, kind: 'search', label: s.name, detail: `${s.done}/${s.total} chunks · ${s.status.replace(/_/g, ' ')}` });
    for (const ds of sources.length ? sources : [s.delivery === 'collect' ? 'Stream Replay' : 'Cribl Search']) {
      const id = add({ id: `src:${ds}`, kind: 'source', label: ds, detail: 'source' });
      edges.set(`${id}->${run}`, { id: `${id}->${run}`, source: id, target: run, active: going, value: s.events ? s.events / Math.max(1, sources.length) : undefined });
    }
    const targets = s.target ? s.target.split(TARGET_SEP).map((t) => t.trim()).filter(Boolean) : [];
    const outs = targets.length ? targets : [s.delivery === 'search' ? 'Search history' : s.datasetId ?? s.delivery];
    for (const t of outs) {
      const id = add({ id: `dst:${t}`, kind: s.delivery === 'direct' || s.delivery === 'collect' ? 'destination' : 'dataset', label: t, detail: 'destination' });
      edges.set(`${run}->${id}`, { id: `${run}->${id}`, source: run, target: id, label: s.events ? `${numText(s.events)} events` : undefined, active: going, value: s.events ? s.events / outs.length : undefined });
    }
  }
  return { nodes: [...nodes.values()], edges: [...edges.values()], runs: rows.length };
}

/** Where a run's events end up, one label per destination (the styles' terminals and bins). */
export function destinationLabels(run: Run): string[] {
  const c = run.config;
  if (c.delivery === 'search') return ['Search history'];
  if (c.delivery === 'export' && c.export) return [`${c.export.kind === 'search' ? 'Lakehouse' : 'Lake'} ${c.export.datasetId}`];
  if (c.delivery === 'collect') return [collectDestination(c.collect) ?? `Routes in ${c.collect?.group ?? 'Stream'}`];
  const d = runDestinations(c);
  if (d.length) return d.map(describeDestination);
  return c.delivery === 'lake' ? [`Lake cache ${c.lake?.datasetId ?? ''}`.trim()] : [`Stream ${c.send?.group ?? 'default'}`];
}

/** What every visualization style draws (1.3.116), from a real run or a simulated one. */
export interface VizScene {
  chunks: VizChunk[];
  /** Wall-clock span of the searches, epoch ms. */
  t0: number;
  t1: number;
  source: string;
  /** Cribl Search, or the Collector for Stream Replay. */
  hub: string;
  destinations: string[];
  flow: { nodes: FlowNode[]; links: FlowLink[] };
  lanes: number;
  going: boolean;
}

export function vizScene(run: Run, now = Date.now()): VizScene {
  const chunks = vizChunks(run, now);
  const { t0, t1 } = runClock(run, chunks, now);
  return {
    chunks,
    t0,
    t1,
    source: sourceLabel(run.config).label,
    hub: run.config.delivery === 'collect' ? `Collector in ${run.config.collect?.group ?? 'Stream'}` : 'Cribl Search',
    destinations: destinationLabels(run),
    flow: eventFlow(run, chunks),
    lanes: Math.max(1, run.config.concurrency, ...chunks.map((c) => (c.lane ?? -1) + 1)),
    going: run.status === 'running' || run.status === 'paused',
  };
}
