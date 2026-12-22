// 1.3.127: Runs > Benchmark searches. Each selected run gives its source (the dataset it read) or its
// destination (the Lake or Lakehouse dataset it wrote), and its own time range, as datasets a benchmark
// searches as they are. Pure, for the wizard and the tests.
import type { BenchOther } from './benchmark.js';
import { otherKey } from './benchmark.js';
import { datasetsWrittenBy } from '../sources/datasets.js';
import { CACHE_DATASET_PREFIX } from '../ids.js';
import { datasetsInQuery } from '../plan/query.js';
import type { Run, TimeZoneMode } from '../types.js';

export type RunSide = 'source' | 'destination' | 'both';

export interface RunSides {
  runId: string;
  runName: string;
  earliest: number;
  latest: number;
  timeZone?: TimeZoneMode;
  /** The Search dataset it read, when it read one. */
  source?: string;
  /** Why there is no source dataset to search. */
  sourceWhy?: string;
  /** The Lake or Lakehouse datasets it wrote. */
  destinations: string[];
  destWhy?: string;
}

export function runSides(run: Run): RunSides {
  const cfg = run.config;
  const base = { runId: run.id, runName: cfg.name, earliest: cfg.earliest, latest: cfg.latest, ...(cfg.timeZone ? { timeZone: cfg.timeZone } : {}) };
  let source: string | undefined;
  let sourceWhy: string | undefined;
  const c = cfg.collect;
  if (cfg.splunk) sourceWhy = 'It read from Splunk, not a Cribl Search dataset.';
  else if (cfg.vendor) sourceWhy = 'It read from another tool\'s API, not a Cribl Search dataset.';
  else if (c) {
    if (c.source.kind === 'lake') source = c.source.dataset;
    else if (c.source.kind === 's3' && c.source.fromDataset) source = c.source.fromDataset;
    else sourceWhy = 'Its Collector reads files, not a Cribl Search dataset.';
  } else {
    const ids = datasetsInQuery(cfg.query ?? '').filter((d) => !d.startsWith('$') && !d.includes('*'));
    source = ids[0];
    if (!source) sourceWhy = 'Its query names no single dataset.';
  }
  const written = datasetsWrittenBy(cfg).filter((d) => !d.startsWith(CACHE_DATASET_PREFIX));
  const destinations = [...new Set([...written, ...(c?.land?.dataset ? [c.land.dataset] : [])])];
  return {
    ...base,
    ...(source ? { source } : { sourceWhy }),
    destinations,
    ...(destinations.length ? {} : { destWhy: c ? 'It sent to a Stream Destination, not a Lake or Lakehouse dataset.' : 'It didn\'t write a Lake or Lakehouse dataset (it sent to Stream or kept results).' }),
  };
}

/** The side to start with: the destination when there is one (what the run made), else the source. */
export const defaultSide = (s: RunSides): RunSide | undefined => (s.destinations.length ? 'destination' : s.source ? 'source' : undefined);

export interface BenchPick {
  datasetId: string;
  from?: BenchOther['from'];
  earliest?: number;
  latest?: number;
}

/** The datasets the chosen sides give, in run order, each once. */
export function picksFromRuns(sides: RunSides[], chosen: Record<string, RunSide | undefined>): BenchPick[] {
  const out: BenchPick[] = [];
  const seen = new Set<string>();
  const add = (s: RunSides, datasetId: string, side: 'source' | 'destination') => {
    if (seen.has(datasetId)) return;
    seen.add(datasetId);
    out.push({ datasetId, from: { runId: s.runId, runName: s.runName, side }, earliest: s.earliest, latest: s.latest });
  };
  for (const s of sides) {
    const c = chosen[s.runId];
    if ((c === 'source' || c === 'both') && s.source) add(s, s.source, 'source');
    if (c === 'destination' || c === 'both') for (const d of s.destinations) add(s, d, 'destination');
  }
  return out;
}

/**
 * The window every dataset shares: where the runs' ranges overlap (undefined when they don't). Used
 * for "Same window for every dataset", so a benchmark of runs stays apples to apples when it can.
 */
export function sharedWindow(picks: Array<Pick<BenchPick, 'earliest' | 'latest'>>): { earliest: number; latest: number } | undefined {
  const ws = picks.filter((p) => p.earliest !== undefined && p.latest !== undefined);
  if (!ws.length) return undefined;
  const earliest = Math.max(...ws.map((p) => p.earliest!));
  const latest = Math.min(...ws.map((p) => p.latest!));
  return latest > earliest ? { earliest, latest } : undefined;
}

/** The spec's `others`: every pick after the baseline, with its own window only when asked for. */
export function othersOf(picks: BenchPick[], own: boolean, arrays: ReadonlySet<string>): BenchOther[] {
  return picks.slice(1).map((p, i) => ({
    key: otherKey(i),
    datasetId: p.datasetId,
    ...(arrays.has(p.datasetId) ? { hasArray: true } : {}),
    ...(p.from ? { from: p.from } : {}),
    ...(own && p.earliest !== undefined && p.latest !== undefined ? { earliest: p.earliest, latest: p.latest } : {}),
  }));
}
