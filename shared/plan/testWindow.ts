// The window Test query (and the Fields sample of a built query) runs over: the run's own time range
// by default (picked in step 1, the same range step 2 shows), its first chunk, or a recent span.
// Since 1.3.61, Cribl datasets test over all time by default: `| limit N` (Events to read, 20 by default since 1.3.80), no sort, so Cribl stops
// at the first N events and nobody has to guess a range that holds data.
// Pure, so New run and the tests share it.

export type TestOver = 'all' | 'range' | 'first' | '15m' | '1h' | '24h' | '7d';

/** Events a test reads by default (1.3.76: New run's Events to read changes it; 1,000 until 1.3.80). */
export const ALL_TIME_LIMIT = 20;
/** The fewest Events to read takes (New run's field). */
export const TEST_MIN_EVENTS = 10;
/** The most events a test reads. */
export const TEST_MAX_EVENTS = 10_000;

/** Events to read, kept between 1 and TEST_MAX_EVENTS (the default when not a number). */
export const testEventsOf = (n: number | undefined): number => (n === undefined || !Number.isFinite(n) ? ALL_TIME_LIMIT : Math.min(TEST_MAX_EVENTS, Math.max(1, Math.floor(n))));
/** Events shown at first; the rest behind Show all (50 until 1.3.80). */
export const TEST_SHOWN = 5;

export const TEST_OVER_ITEMS: Array<{ id: TestOver; label: string }> = [
  { id: 'all', label: 'All time (the first events found)' },
  { id: 'range', label: "The run's time range" },
  { id: 'first', label: "The first chunk's window" },
  { id: '15m', label: 'Last 15 minutes' },
  { id: '1h', label: 'Last hour' },
  { id: '24h', label: 'Last 24 hours' },
  { id: '7d', label: 'Last 7 days' },
];

const SPAN: Record<Exclude<TestOver, 'all' | 'range' | 'first'>, number> = { '15m': 900, '1h': 3600, '24h': 86_400, '7d': 604_800 };

/** The window to test over, or an error to show. Times in epoch seconds. */
export function testWindow(
  over: TestOver,
  first: { earliest: number; latest: number } | undefined,
  nowSec: number,
  range?: { earliest?: number; latest?: number },
): { earliest: number; latest: number } | { error: string } {
  if (over === 'all') return { earliest: 0, latest: nowSec };
  if (over === 'first') return first ?? { error: 'Set the time range first: the test uses its first chunk.' };
  if (over === 'range') {
    const e = range?.earliest;
    const l = range?.latest;
    if (e === undefined || l === undefined) return { error: 'Set the time range start and end.' };
    if (l <= e) return { error: 'The end must be after the start.' };
    return { earliest: e, latest: l };
  }
  return { earliest: nowSec - SPAN[over], latest: nowSec };
}

/**
 * All time is for Cribl datasets only. Splunk, other tools and Generic HTTP API datasets get the
 * window passed on to a remote API (all time would ask it for everything), and a query with
 * {{earliest}}/{{latest}} would be filled with 1970.
 */
export const allTimeAllowed = (o: { builtBy?: string; httpSource?: boolean; timeTokens?: boolean }) => !o.builtBy && !o.httpSource && !o.timeTokens;

/** The Test over in effect: All time falls back to the run's range where it isn't allowed. */
export const effectiveTestOver = (over: TestOver, allowed: boolean): TestOver => (over === 'all' && !allowed ? 'range' : over);

/** The Test over choices where All time isn't allowed leave it out. */
export const testOverItems = (allowed: boolean) => (allowed ? TEST_OVER_ITEMS : TEST_OVER_ITEMS.filter((i) => i.id !== 'all'));

/** The all-time test query: the first `n` events Cribl finds (20 by default), unsorted so it stops early. */
export const allTimeQuery = (query: string, trim: (q: string) => string, n = ALL_TIME_LIMIT) => `${trim(query)} | limit ${testEventsOf(n)}`;

/** The oldest and newest _time (epoch seconds) among sample events, when they have one. */
export function eventSpan(rows: Array<Record<string, unknown>>): { earliest: number; latest: number } | undefined {
  let lo = Infinity;
  let hi = -Infinity;
  for (const r of rows) {
    const t = typeof r._time === 'number' ? r._time : typeof r._time === 'string' && r._time.trim() !== '' ? Number(r._time) : NaN;
    if (!Number.isFinite(t) || t <= 0) continue;
    if (t < lo) lo = t;
    if (t > hi) hi = t;
  }
  return lo <= hi ? { earliest: lo, latest: hi } : undefined;
}

/** A run range covering a span of events: from the hour the oldest falls in to the end of the newest one's hour. */
export function rangeForSpan(span: { earliest: number; latest: number }, floorToHour: (sec: number) => number): { earliest: number; latest: number } {
  return { earliest: floorToHour(span.earliest), latest: floorToHour(span.latest) + 3600 };
}
