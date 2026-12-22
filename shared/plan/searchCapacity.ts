// How many searches Cribl Search lets the app run at once (1.3.57), from the Usage Groups, the search
// limits (dynamic concurrency) and the Leader's CPU count, and how many of those are free right now.
//
// Cribl's rules (docs.cribl.io/search/dynamic-search-concurrency, /search/usage-groups):
// - Dynamic concurrency (on by default) replaces the system group's Overall limit with a live cap,
//   `dynamicMaxConcurrentSearches.dynamicCap`, that Cribl moves between `min` and `max` with CPU and
//   memory load. `max` is a percentage of the Leader's CPUs (up to 1000%): 800% of 32 CPUs is 256.
// - A percentage on another group's limit is a share of that group's Overall limit when it has a
//   number, else of the system's current cap. Fractions round up.
// - With dynamic concurrency off, a percentage is a share of the Leader's CPUs (at least 1).
// - A number without % is a count. The tightest limit that applies wins.
//
// REST (live, 2026-12-15): GET /m/default_search/system/search-limits →
//   { maxConcurrentSearches: "50%", dynamicMaxConcurrentSearches: { enabled, min: "2", max: "800%", dynamicCap: 4, … } }
// (`dynamicCap` only on the group-scoped path), GET /system/info → items[0].cpus (one entry per CPU).

import { groupFor, SYSTEM_GROUP, type UsageGroup } from '../sources/usageGroups.js';
import { numText } from '../text.js';
import { quiet } from '../app/bestEffort.js';

/** Cribl's search limits, as GET /m/default_search/system/search-limits returns them. */
export interface SearchLimits {
  maxConcurrentSearches?: number | string;
  /** Jobs Search history keeps (Search history job limit, 1,000 by default) and for how long ("7d"). */
  searchHistoryMaxJobs?: number;
  searchHistoryTTL?: string;
  dynamicMaxConcurrentSearches?: { enabled?: boolean; min?: number | string; max?: number | string; initial?: number | string; dynamicCap?: number };
}

/** Parallel searches at a time when nothing about Cribl's limits could be read (the app's old fixed maximum). */
export const FALLBACK_MAX = 20;
/** The most parallel searches at a time a run may ask for, whatever Cribl allows (Settings' range). */
export const CONCURRENCY_LIMIT = 1000;

export interface SearchCapacity {
  /** Searches the app can run at once now: the tightest cap that applies. */
  now: number;
  /** The most it can grow to: dynamic concurrency's ceiling, through the same caps. Equals `now` when dynamic is off. */
  ceiling: number;
  dynamic: boolean;
  cpus?: number;
  /** What sets `now`, in words ("the system's dynamic cap", "Usage Group default_api_credentials: 25% of …"). */
  setBy: string;
  /** Searches running in Cribl Search right now (everyone's), when read. */
  running?: number;
  /** Searches free now: `now - running`, never below 0. */
  available?: number;
}

type Limit = number | string | undefined;

const pctOf = (v: Limit): number | undefined => {
  if (typeof v !== 'string' || !v.trim().endsWith('%')) return undefined;
  const n = Number(v.trim().slice(0, -1));
  return Number.isFinite(n) && n > 0 ? n : undefined;
};
const countOf = (v: Limit): number | undefined => {
  if (pctOf(v) !== undefined) return undefined;
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined;
};

/** A limit as a count: a number as is, a percentage of `base` rounded up (at least 1). */
export function resolveLimit(v: Limit, base: number | undefined): number | undefined {
  const c = countOf(v);
  if (c !== undefined) return c;
  const p = pctOf(v);
  return p !== undefined && base !== undefined && base > 0 ? Math.max(1, Math.ceil((base * p) / 100)) : undefined;
}

const limitOf = (g: UsageGroup | undefined, key: string): Limit => g?.rules?.[key]?.limit;

/** The CPU count in GET /system/info. */
export function cpusOf(info: unknown): number | undefined {
  const item = (info as { items?: Array<{ cpus?: unknown }> })?.items?.[0];
  const cpus = item?.cpus;
  const n = Array.isArray(cpus) ? cpus.length : typeof cpus === 'number' ? cpus : undefined;
  return n && n > 0 ? n : undefined;
}

/**
 * Resolves the app's search capacity. `memberIds` are the ids the app's searches run as (its app id).
 * `running` is everyone's running searches, when read. Returns undefined when nothing could be read.
 */
export function resolveCapacity(p: { groups?: UsageGroup[]; memberIds: string[]; limits?: SearchLimits; cpus?: number; running?: number }): SearchCapacity | undefined {
  const { groups = [], limits, cpus } = p;
  const dyn = limits?.dynamicMaxConcurrentSearches;
  const dynamic = dyn?.enabled === true;
  const system = groups.find((g) => g.id === SYSTEM_GROUP);
  // The system's Overall limit, now and at most.
  let sysNow: number | undefined;
  let sysMax: number | undefined;
  let setBy = '';
  if (dynamic) {
    sysMax = resolveLimit(dyn?.max, cpus);
    const live = typeof dyn?.dynamicCap === 'number' && dyn.dynamicCap > 0 ? dyn.dynamicCap : undefined;
    sysNow = live ?? resolveLimit(dyn?.initial, cpus) ?? sysMax;
    if (sysNow !== undefined && sysMax !== undefined) sysNow = Math.min(sysNow, sysMax);
    sysMax ??= sysNow;
    setBy = `dynamic concurrency${cpus ? ` on a ${cpus}-CPU Leader` : ''}${live === undefined ? ', starting value' : ''}`;
  } else {
    const v = limitOf(system, 'maxConcurrentSearches') ?? limits?.maxConcurrentSearches;
    sysNow = sysMax = resolveLimit(v, cpus);
    if (sysNow !== undefined) setBy = `the system's Overall limit (${typeof v === 'string' && pctOf(v) ? `${v} of ${cpus} CPUs = ` : ''}${sysNow})`;
  }

  // Caps from a group: its Overall limit, and its per-user ad hoc limit (the app is one user).
  // Percentages are shares of the group's own Overall count, else of the system's cap.
  const caps = (g: UsageGroup | undefined, sys: number | undefined) => {
    if (!g) return [] as Array<{ n: number; why: string }>;
    const overallV = limitOf(g, 'maxConcurrentSearches');
    const base = dynamic ? sys : cpus;
    const overall = resolveLimit(overallV, base);
    const perUserV = limitOf(g, 'maxConcurrentAdhocSearchesPerUser');
    const perUser = resolveLimit(perUserV, countOf(overallV) ?? (dynamic ? sys : cpus));
    const show = (v: Limit, n: number) => (pctOf(v) ? `${v} = ${n}` : `${n}`);
    return [
      ...(overall !== undefined ? [{ n: overall, why: `Usage Group ${g.id}: Overall limit ${show(overallV, overall)}` }] : []),
      ...(perUser !== undefined ? [{ n: perUser, why: `Usage Group ${g.id}: ad hoc searches per user ${show(perUserV, perUser)}` }] : []),
    ];
  };
  const mine = groupFor(groups, p.memberIds);
  const group = mine && mine.id !== SYSTEM_GROUP ? mine : undefined;
  // The system group's own per-user rule applies to everyone too.
  const sysPerUser = (s: number | undefined) => caps(system ? { ...system, rules: { maxConcurrentAdhocSearchesPerUser: system.rules?.maxConcurrentAdhocSearchesPerUser } } : undefined, s);
  const at = (s: number | undefined) => [
    ...(s !== undefined ? [{ n: s, why: setBy }] : []),
    ...caps(group, s),
    ...sysPerUser(s),
  ];
  const nowCaps = at(sysNow);
  if (!nowCaps.length) return undefined;
  const tight = nowCaps.reduce((a, b) => (b.n < a.n ? b : a));
  const maxCaps = at(sysMax);
  const ceiling = Math.max(tight.n, maxCaps.length ? Math.min(...maxCaps.map((c) => c.n)) : tight.n);
  const running = p.running;
  return {
    now: tight.n,
    ceiling: dynamic ? ceiling : tight.n,
    dynamic,
    ...(cpus ? { cpus } : {}),
    setBy: tight.why,
    ...(running !== undefined ? { running, available: Math.max(0, tight.n - running) } : {}),
  };
}

/** The largest "parallel searches at a time" a run may ask for: what Cribl can allow, under Settings' maximum. */
export function concurrencyMax(settingsMax: number, cap?: Pick<SearchCapacity, 'ceiling'>): number {
  return Math.max(1, Math.min(settingsMax, cap?.ceiling ?? FALLBACK_MAX, CONCURRENCY_LIMIT));
}

const n = (x: number) => numText(x);

/** One line for New run and the Parallel searches dialog. */
export function capacityText(cap: SearchCapacity): string {
  const parts = [`Cribl Search allows ${n(cap.now)} ${cap.now === 1 ? 'search' : 'searches'} at a time now (set by ${cap.setBy})`];
  if (cap.dynamic && cap.ceiling > cap.now) parts[0] += `, and it can grow to ${n(cap.ceiling)} as load allows`;
  if (cap.running !== undefined) parts.push(`${n(cap.running)} ${cap.running === 1 ? 'is' : 'are'} running, so ${n(cap.available ?? 0)} ${cap.available === 1 ? 'is' : 'are'} free`);
  return `${parts.join('; ')}.`;
}

/** Said when a run asks for more than is free now: the extra searches wait in Cribl's queue. */
export function overCapacityText(concurrency: number, cap: SearchCapacity): string | undefined {
  const free = cap.available ?? cap.now;
  if (concurrency <= free) return undefined;
  return `${n(concurrency)} at a time is more than the ${n(free)} free now: Cribl Search queues the rest until searches finish${cap.dynamic && cap.ceiling > cap.now ? ' or the dynamic cap grows' : ''}, and the app slows to match.`;
}

/** Reads everything resolveCapacity needs, in parallel (four calls); any that fails is left out. */
export async function readCapacity(
  api: { listUsageGroups(): Promise<UsageGroup[]>; searchLimits(): Promise<SearchLimits | undefined>; leaderCpus(): Promise<number | undefined>; listJobs(o: { limit?: number }): Promise<{ items: Array<{ status: string }> }> },
  memberIds: string[],
  o: { running?: boolean } = {},
): Promise<SearchCapacity | undefined> {
  const soft = <T>(p: Promise<T>) => p.catch(quiet('searchCapacity'));
  const [groups, limits, cpus, jobs] = await Promise.all([
    soft(api.listUsageGroups()),
    soft(api.searchLimits()),
    soft(api.leaderCpus()),
    o.running === false ? Promise.resolve(undefined) : soft(api.listJobs({ limit: RUNNING_CHECK_JOBS })),
  ]);
  const running = jobs ? jobs.items.filter((j) => j.status.toLowerCase() === 'running').length : undefined;
  return resolveCapacity({ groups, memberIds, limits, cpus, running });
}

/** Newest searches read to count what is running (running searches are recent). */
export const RUNNING_CHECK_JOBS = 100;
