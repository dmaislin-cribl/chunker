// Part of Chunker's tool list (shared/agent/tools.ts; 1.3.109: split by area, same tools in the same order).

import { newRunId } from '../../run/runs.js';
import { describeSchedule, newScheduleId, validateSchedule, windowFor, type RepeatUnit, type Schedule } from '../../schedule/schedules.js';
import { copyTarget, describeCopy, isCopy } from '../../schedule/copies.js';
import { CONCURRENCY_LIMIT } from '../../plan/searchCapacity.js';
import type { Settings } from '../../types.js';
import { configFromSpec, parseTime, type RunSpec } from '../spec.js';
import { fail, iso, nowMs, str } from '../kit.js';
import { type ToolContext, type ToolOutcome, type Json, destination } from './types.js';
import { SPEC_SCHEMA } from './plan.js';

// ---------------------------------------------------------------------------------------------
// Settings an AI may change (everything except the export operator and engine choice)

export const SETTINGS_RANGES: Partial<Record<keyof Settings, [number, number]>> = {
  defaultConcurrency: [1, CONCURRENCY_LIMIT],
  maxConcurrency: [1, CONCURRENCY_LIMIT],
  retries: [0, 10],
  jobTimeoutMinutes: [1, 1440],
  defaultRowLimit: [0, 10_000_000],
  maxChunks: [1, 5000],
  historyMarginPct: [0, 90],
  keepRuns: [1, 10_000],
  cacheRetentionDays: [1, 365],
  backendPollSeconds: [5, 50],
  approvalBytes: [0, 1e17],
  approvalSearchHours: [0, 100_000],
};
export const SETTINGS_TEXT: (keyof Settings)[] = ['lakeId', 'sendGroup', 'defaultTimeZone'];

// ---------------------------------------------------------------------------------------------
// Schedules

export const SCHEDULE_PROPS: Json = {
  name: { type: 'string' },
  spec: { ...SPEC_SCHEMA, description: 'The run to start. For repeat schedules the time range is replaced each time; give earliest as e.g. -1d and a chunk size.' },
  mode: { type: 'string', enum: ['once', 'repeat'] },
  startAt: { type: 'string', description: 'When it (first) starts: ISO time or relative (+ not supported; use ISO). Default: the next whole hour.' },
  everyAmount: { type: 'number', description: 'repeat: every N units.' },
  everyUnit: { type: 'string', enum: ['hours', 'days', 'weeks'] },
  lagMinutes: { type: 'number', description: 'repeat: start this long after each period ends, for late data. Default 15.' },
  jitterMinutes: { type: 'number', description: 'Spread each start by a stable 0 to N minutes so schedules due at the same time don\'t all launch together. The time range is unchanged. 0 = off.' },
  continueFromLastGood: { type: 'boolean', description: 'repeat: when a run ends without completing every chunk, start the next run where its completed chunks stop (at most 7 periods back), so a missed period is searched again. Chunks after the gap are searched again too, so their events can arrive twice.' },
};

export function nextHour(nowSec: number): number {
  return Math.ceil((nowSec + 60) / 3600) * 3600;
}

export function scheduleView(s: Schedule) {
  if (isCopy(s)) {
    return {
      id: s.id, name: s.name, enabled: s.enabled, copy: true, how: describeCopy(s.copy),
      copiedUntil: iso(s.copy.copiedUntil), windowsWaiting: Math.max(0, Math.round((copyTarget(s.copy, Date.now() / 1000) - s.copy.copiedUntil) / s.copy.windowSeconds)),
      lastRunId: s.copy.runId, lastError: s.lastError, query: s.config.query, destination: destination(s.config),
      recent: s.copy.history.slice(0, 5).map((h) => ({ from: iso(h.earliest), to: iso(h.latest), status: h.status, events: h.events })),
    };
  }
  return {
    id: s.id,
    name: s.name,
    enabled: s.enabled,
    how: describeSchedule(s),
    next: s.nextAt ? iso(s.nextAt) : undefined,
    last: s.lastAt ? iso(s.lastAt) : undefined,
    lastRunId: s.lastRunId,
    lastError: s.lastError,
    query: s.config.query,
    delivery: s.config.delivery,
    destination: destination(s.config),
    chunk: s.config.chunkLabel,
  };
}

export async function buildSchedule(ctx: ToolContext, args: Json, existing?: Schedule): Promise<Schedule | ToolOutcome> {
  const settings = await ctx.store.settings();
  const nowSec = Math.floor(nowMs(ctx) / 1000);
  const mode = (str(args.mode) ?? existing?.mode ?? 'once') as Schedule['mode'];
  let config = existing?.config;
  if (args.spec) {
    const spec = args.spec as RunSpec;
    if (!spec.chunk) return fail('Give spec.chunk (for example 1h) for a schedule.');
    const built = configFromSpec({ ...spec, earliest: spec.earliest ?? '-1d' }, settings, { runId: newRunId(nowMs(ctx)), nowSec });
    if (!built.config) return fail(built.errors.join(' '));
    config = built.config;
  }
  if (!config) return fail('Give spec, the run to start.');
  const startAt = args.startAt !== undefined ? parseTime(args.startAt as string, nowSec) : existing?.nextAt ?? existing?.startAt ?? nextHour(nowSec);
  if (startAt === undefined) return fail(`Can't read startAt "${String(args.startAt)}".`);
  const every =
    mode === 'repeat'
      ? { amount: typeof args.everyAmount === 'number' ? Math.round(args.everyAmount) : existing?.every?.amount ?? 1, unit: (str(args.everyUnit) ?? existing?.every?.unit ?? 'days') as RepeatUnit }
      : undefined;
  const lagSeconds = mode === 'repeat' ? (typeof args.lagMinutes === 'number' ? Math.max(0, args.lagMinutes) * 60 : existing?.lagSeconds ?? 900) : undefined;
  const now = nowMs(ctx);
  const name = (str(args.name) ?? existing?.name ?? config.name).trim();
  const jitterMinutes = typeof args.jitterMinutes === 'number' ? (args.jitterMinutes > 0 ? Math.round(args.jitterMinutes) : undefined) : existing?.jitterMinutes;
  const continueFromLastGood = mode === 'repeat' ? (typeof args.continueFromLastGood === 'boolean' ? args.continueFromLastGood || undefined : existing?.continueFromLastGood) : undefined;
  const draft: Schedule = existing
    ? { ...existing, name, mode, config, every, lagSeconds, jitterMinutes, continueFromLastGood, startAt: existing.lastAt ? existing.startAt : startAt, nextAt: startAt, enabled: existing.enabled || !!existing.lastError, lastError: undefined, updatedAt: now }
    : { id: newScheduleId(now), name, enabled: true, mode, config, startAt, nextAt: startAt, every, lagSeconds, jitterMinutes, continueFromLastGood, runIds: [], createdAt: now, createdBy: ctx.user, updatedAt: now };
  const problems = validateSchedule(draft, settings, nowSec);
  if (problems.length) return fail(problems.join(' '));
  return draft;
}

export function scheduleLines(s: Schedule, verb: string): string[] {
  const first = windowFor(s, s.nextAt ?? s.startAt);
  return [
    `${verb} schedule "${s.name}": ${describeSchedule(s)}.`,
    `Next start ${iso(s.nextAt ?? s.startAt)}, covering ${iso(first.earliest)} to ${iso(first.latest)}.`,
    `Each run: ${s.config.query} → ${destination(s.config)}, chunks of ${s.config.chunkLabel}, ${s.config.concurrency} at a time.`,
  ];
}

// ---------------------------------------------------------------------------------------------
