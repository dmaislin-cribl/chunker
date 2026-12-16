// The New run time range picker's logic (1.3.60), matching Cribl Search's time picker:
// relative expressions ("-1h", "-7d@d", "now"), absolute times, and the copy/paste format
// Search uses, {"value":{"earliest":…,"latest":…},"timezone":"…"} (numbers are epoch seconds).
import type { TimeZoneMode } from '../../shared/types';
import { fmtTime, fromInputValue } from './format';

type Unit = 's' | 'm' | 'h' | 'd' | 'w' | 'mon' | 'q' | 'y';
const UNIT_ALIASES: Record<string, Unit> = {
  s: 's', sec: 's', secs: 's', second: 's', seconds: 's',
  m: 'm', min: 'm', mins: 'm', minute: 'm', minutes: 'm',
  h: 'h', hr: 'h', hrs: 'h', hour: 'h', hours: 'h',
  d: 'd', day: 'd', days: 'd',
  w: 'w', week: 'w', weeks: 'w',
  mon: 'mon', month: 'mon', months: 'mon',
  q: 'q', qtr: 'q', quarter: 'q', quarters: 'q',
  y: 'y', yr: 'y', year: 'y', years: 'y',
};
const FIXED: Partial<Record<Unit, number>> = { s: 1, m: 60, h: 3600, d: 86_400, w: 7 * 86_400 };

// Wall-clock parts in the zone, and back.
type Parts = { y: number; mo: number; d: number; h: number; mi: number; s: number; wd: number };
function partsOf(sec: number, tz: TimeZoneMode): Parts {
  const t = new Date(sec * 1000);
  return tz === 'utc'
    ? { y: t.getUTCFullYear(), mo: t.getUTCMonth(), d: t.getUTCDate(), h: t.getUTCHours(), mi: t.getUTCMinutes(), s: t.getUTCSeconds(), wd: t.getUTCDay() }
    : { y: t.getFullYear(), mo: t.getMonth(), d: t.getDate(), h: t.getHours(), mi: t.getMinutes(), s: t.getSeconds(), wd: t.getDay() };
}
function fromParts(p: Omit<Parts, 'wd'>, tz: TimeZoneMode): number {
  const ms = tz === 'utc' ? Date.UTC(p.y, p.mo, p.d, p.h, p.mi, p.s) : new Date(p.y, p.mo, p.d, p.h, p.mi, p.s).getTime();
  return Math.floor(ms / 1000);
}

function shift(sec: number, n: number, unit: Unit, tz: TimeZoneMode): number {
  const fixed = FIXED[unit];
  if (fixed && unit !== 'd' && unit !== 'w') return sec + n * fixed;
  const p = partsOf(sec, tz);
  if (unit === 'd') return fromParts({ ...p, d: p.d + n }, tz);
  if (unit === 'w') return fromParts({ ...p, d: p.d + 7 * n }, tz);
  const months = unit === 'mon' ? n : unit === 'q' ? 3 * n : 12 * n;
  return fromParts({ ...p, mo: p.mo + months }, tz);
}

function snap(sec: number, unit: Unit, tz: TimeZoneMode): number {
  const p = partsOf(sec, tz);
  switch (unit) {
    case 's': return sec;
    case 'm': return fromParts({ ...p, s: 0 }, tz);
    case 'h': return fromParts({ ...p, mi: 0, s: 0 }, tz);
    case 'd': return fromParts({ ...p, h: 0, mi: 0, s: 0 }, tz);
    case 'w': return fromParts({ ...p, d: p.d - p.wd, h: 0, mi: 0, s: 0 }, tz);
    case 'mon': return fromParts({ ...p, d: 1, h: 0, mi: 0, s: 0 }, tz);
    case 'q': return fromParts({ ...p, mo: p.mo - (p.mo % 3), d: 1, h: 0, mi: 0, s: 0 }, tz);
    case 'y': return fromParts({ ...p, mo: 0, d: 1, h: 0, mi: 0, s: 0 }, tz);
  }
}

/** True for a relative expression: "now", "-1h", "+30m", "-7d@d", "@w". */
export const isRelative = (expr: string) => /^\s*(now|[+-]\s*\d*\s*[a-z]+(\s*@\s*[a-z]+)?|@\s*[a-z]+)\s*$/i.test(expr);

/**
 * A relative expression as Cribl Search reads it, resolved at `now` (epoch seconds) in the zone:
 * "now", "-1h", "-90m", "+2d", "-1mon", "-7d@d" (go back 7 days, then snap to the start of the day),
 * "@w" (start of this week). Returns undefined when it isn't one.
 */
export function resolveRelative(expr: string, now: number, tz: TimeZoneMode): number | undefined {
  const e = expr.trim().toLowerCase().replace(/\s+/g, '');
  if (e === 'now') return now;
  const m = e.match(/^(?:([+-])(\d*)([a-z]+))?(?:@([a-z]+))?$/);
  if (!m || (!m[1] && !m[4])) return undefined;
  let t = now;
  if (m[1]) {
    const unit = UNIT_ALIASES[m[3]];
    if (!unit) return undefined;
    const n = (m[2] === '' ? 1 : Number(m[2])) * (m[1] === '-' ? -1 : 1);
    t = shift(t, n, unit, tz);
  }
  if (m[4]) {
    const unit = UNIT_ALIASES[m[4]];
    if (!unit) return undefined;
    t = snap(t, unit, tz);
  }
  return t;
}

/** A time typed in the picker: relative, "YYYY-MM-DD HH:mm[:ss]", or epoch seconds. */
export function parseTimeExpr(expr: string | number, now: number, tz: TimeZoneMode): number | undefined {
  if (typeof expr === 'number') return Number.isFinite(expr) ? Math.floor(expr) : undefined;
  const v = expr.trim();
  if (/^\d{9,11}(\.\d+)?$/.test(v)) return Math.floor(Number(v));
  return resolveRelative(v, now, tz) ?? fromInputValue(v, tz);
}

/** What Search's Copy date range puts on the clipboard. The end stays "now" when the range ends now. */
export function rangeToClipboard(earliest: number, latest: number | 'now', tz: TimeZoneMode): string {
  return JSON.stringify({ value: { earliest, latest }, timezone: tz === 'utc' ? 'UTC' : localZone() });
}

export type PastedRange = { earliest: number; latest: number; endsNow: boolean; tz?: TimeZoneMode };

/**
 * Reads a range copied from Cribl Search (or this app): {"value":{"earliest","latest"},"timezone"}.
 * `latest` defaults to "now", as in Search. Relative values resolve at `now` in the pasted zone.
 * Throws Search's own messages when the text isn't a range.
 */
export function rangeFromClipboard(text: string, now: number, current: TimeZoneMode): PastedRange {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Clipboard does not contain a date range.');
  }
  const value = (parsed as { value?: { earliest?: unknown; latest?: unknown } })?.value;
  if (!value || value.earliest === undefined || value.earliest === null) throw new Error('Clipboard does not contain a date range.');
  const zone = (parsed as { timezone?: unknown }).timezone;
  const tz: TimeZoneMode | undefined = typeof zone === 'string' && zone.trim() ? (/^(utc|etc\/utc|gmt|z|\+00:?00)$/i.test(zone.trim()) ? 'utc' : 'local') : undefined;
  const at = tz ?? current;
  const latestRaw = value.latest ?? 'now';
  const toTime = (v: unknown) => (typeof v === 'number' || typeof v === 'string' ? parseTimeExpr(v, now, at) : undefined);
  const earliest = toTime(value.earliest);
  const endsNow = typeof latestRaw === 'string' && latestRaw.trim().toLowerCase() === 'now';
  const latest = endsNow ? Math.floor(now / 60) * 60 : toTime(latestRaw);
  if (earliest === undefined || latest === undefined) throw new Error('Invalid date range format.');
  if (earliest === 0) throw new Error('All time can’t be split into chunks: paste a range with a start.');
  if (latest <= earliest) throw new Error('Invalid date range format: the end must be after the start.');
  return { earliest, latest, endsNow, ...(tz ? { tz } : {}) };
}

/** The browser's IANA zone, e.g. America/New_York. */
export function localZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'local';
  } catch {
    return 'local';
  }
}

/** The zone line under the picker: "America/New_York (EST)" or "UTC". */
export function zoneText(tz: TimeZoneMode, at = Date.now()): string {
  if (tz === 'utc') return 'UTC';
  const name = localZone();
  try {
    const abbr = new Intl.DateTimeFormat('en-US', { timeZoneName: 'short' }).formatToParts(new Date(at)).find((p) => p.type === 'timeZoneName')?.value;
    return abbr ? `${name} (${abbr})` : name;
  } catch {
    return name;
  }
}

/** The range display: "2025-11-01 00:00:00 - 2026-12-16 05:00:00", or "… - now". */
export function rangeText(earliest: number | undefined, latest: number | undefined, endsNow: boolean, tz: TimeZoneMode): string {
  const e = earliest === undefined ? '…' : fmtTime(earliest, tz);
  const l = endsNow ? 'now' : latest === undefined ? '…' : fmtTime(latest, tz);
  return `${e} - ${l}`;
}

/** Quick selections, grouped by unit as in Search. `expr` is the relative earliest; the range ends now. */
export const QUICK_SELECTIONS: Array<{ group: string; items: Array<{ label: string; expr: string; sec: number }> }> = [
  { group: 'Minutes', items: [
    { label: 'Last 5 minutes', expr: '-5m', sec: 300 },
    { label: 'Last 15 minutes', expr: '-15m', sec: 900 },
    { label: 'Last 30 minutes', expr: '-30m', sec: 1800 },
  ] },
  { group: 'Hours', items: [
    { label: 'Last hour', expr: '-1h', sec: 3600 },
    { label: 'Last 4 hours', expr: '-4h', sec: 4 * 3600 },
    { label: 'Last 12 hours', expr: '-12h', sec: 12 * 3600 },
    { label: 'Last 24 hours', expr: '-24h', sec: 86_400 },
  ] },
  { group: 'Days', items: [
    { label: 'Last 7 days', expr: '-7d', sec: 7 * 86_400 },
    { label: 'Last 30 days', expr: '-30d', sec: 30 * 86_400 },
    { label: 'Last 90 days', expr: '-90d', sec: 90 * 86_400 },
  ] },
];

/** The quick range buttons beside the display (at most five, per Capra). */
export const QUICK_BUTTONS = [
  { key: '1h', sec: 3600 },
  { key: '4h', sec: 4 * 3600 },
  { key: '24h', sec: 86_400 },
  { key: '7d', sec: 7 * 86_400 },
  { key: '30d', sec: 30 * 86_400 },
];

/** Around: `sec` ± `spanSec`. */
export const aroundRange = (sec: number, spanSec: number) => ({ earliest: sec - spanSec, latest: sec + spanSec });

/**
 * A day picked on a field's calendar (1.3.62), as the field's new text: that day at the field's
 * current time of day (`current`, epoch seconds, from whatever the field says now, relative or not),
 * or at 00:00:00 when the field has no time yet.
 */
export function withDay(day: string, current: number | undefined, tz: TimeZoneMode): string {
  const time = current !== undefined ? fmtTime(current, tz).slice(11) : '00:00:00';
  return `${day} ${time}`;
}
