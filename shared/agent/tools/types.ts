import type { Toolset } from '../toolsets.js';
// Part of Chunker's tool list (shared/agent/tools.ts; 1.3.109: split by area, same tools in the same order).

import { collectText } from '../../stream/collect.js';
import { arrivalApplies, arrivalDelayText, arrivalWaitSeconds, stagedLakeOutputs } from '../../run/arrival.js';
import { describeDestination } from '../../plan/deliver.js';
import { alertEvents, alertLimit, alertLimitText } from '../../alerts/notify.js';
import type { CriblApi } from '../../api.js';
import { countChunks } from '../../run/chunking.js';
import { type RunStore } from '../../store.js';
import type { EngineKind, RunConfig } from '../../types.js';
import { type RunSpec } from '../spec.js';
import { iso } from '../kit.js';
import type { BenchmarkSpec } from '../../bench/benchmark.js';

export interface ToolContext {
  api: CriblApi;
  store: RunStore;
  now?: () => number;
  user?: string;
  /** Where the tool runs. The backend has a small per-minute call budget, so it samples less. */
  where: 'browser' | 'backend';
  wake?: (engine: EngineKind) => void;
  /**
   * Plans from plan_run in this chat (the browser keeps one map per conversation). With it, plan_run
   * returns a planId and start_run, create_schedule and update_schedule take it instead of the
   * whole spec, so Billy's tool list doesn't repeat the spec schema four times.
   */
  plans?: Map<string, RunSpec>;
  /** Benchmark plans from `benchmarks {action: plan}` in this chat (1.3.117), started by planId. */
  benchPlans?: Map<string, BenchmarkSpec>;
  /** The app's own chat only (1.3.115): opens New run filled in with `from` at wizard step `step` (0-2). */
  ui?: { openNewRun(state: { from: RunConfig; step: number }): void };
  /** The app's id as the platform gives it (window.CRIBL_APP_ID), to tell this app's search jobs apart. */
  appId?: string;
  /** 1.3.127: the app's own chat only: the areas of tools Chunker has loaded (shared/agent/toolsets.ts). */
  toolset?: Toolset;
}

export type ToolOutcome =
  | { status: 'ok'; result: unknown; message?: string }
  | { status: 'error'; error: string; details?: unknown }
  | { status: 'needs_confirmation'; summary: string[]; proposal?: unknown; hint: string };

export type Json = Record<string, unknown>;

export interface AgentTool {
  name: string;
  title: string;
  description: string;
  readOnly: boolean;
  inputSchema: Json;
  run(ctx: ToolContext, args: Json, opts: { confirm: boolean }): Promise<ToolOutcome>;
}

export function destination(c: RunConfig): string {
  switch (c.delivery) {
    case 'collect':
      return `Stream Replay: ${collectText(c.collect)}`;
    case 'search':
      return 'results stay in Cribl Search';
    case 'direct':
      return `send to Stream ${c.send?.url ? `at ${c.send.url}` : `Worker Group ${c.send?.group ?? 'default'}`}`;
    case 'lake':
      return c.lake?.destinations?.length
        ? `stage in Lake dataset ${c.lake.datasetId}, verify, then deliver to ${c.lake.destinations.map(describeDestination).join(', ')}`
        : `stage in Lake dataset ${c.lake?.datasetId}, verify, then send once to Stream ${c.send?.url ?? `Worker Group ${c.send?.group ?? 'default'}`}`;
    case 'export':
      return `export to ${c.export?.kind === 'search' ? 'Lakehouse (Search)' : 'Lake'} dataset ${c.export?.datasetId}${c.export?.create ? ' (created if it does not exist)' : ''}`;
  }
}

export function configSummary(c: RunConfig) {
  return {
    name: c.name,
    query: c.query,
    earliest: iso(c.earliest),
    latest: iso(c.latest),
    delivery: c.delivery,
    destination: destination(c),
    chunk: c.chunkLabel,
    chunks: countChunks(c.earliest, c.latest, c.chunkSeconds),
    concurrency: c.concurrency,
    tee: c.send?.tee ?? c.export?.tee ?? c.lake?.tee,
    adaptive: !!c.adaptive,
    stallMinutes: c.stallMinutes ?? 0,
    tuneConcurrency: !!c.tuneConcurrency,
    ...(c.delivery === 'direct' || c.lake?.destinations?.some((d) => d.kind === 'stream') ? { streamPressure: c.streamPressure !== false } : {}),
    alertEvents: alertEvents(c.alert),
    ...(alertEvents(c.alert).includes('progress') ? { progressEveryJobs: c.alert?.progressEveryJobs, progressEveryMinutes: c.alert?.progressEveryMinutes } : {}),
    alertTargets: c.alert?.notify?.map((t) => t.id),
    ...(c.alert ? { alertLimit: alertLimitText(alertLimit(c.alert)) } : {}),
    verifyCounts: !!c.verifyCounts,
    lateRecountMinutes: c.lateRecountMinutes ?? 0,
    ...(stagedLakeOutputs(c).length ? { checkLakeArrival: arrivalApplies(c), lakeArrivalWaitSeconds: arrivalWaitSeconds(c), lakeArrivalNote: arrivalApplies(c) ? arrivalDelayText(c) : 'Lake arrival check off: nothing confirms the events reached Lake.' } : {}),
  };
}
