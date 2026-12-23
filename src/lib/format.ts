import type { TimeZoneMode } from '../../shared/types';
import { durationText } from '../../shared/text';

const pad = (n: number) => String(n).padStart(2, '0');

/** Epoch seconds -> "YYYY-MM-DD HH:mm:ss" in local time or UTC. */
/** Now, in whole seconds. */
export const nowSec = () => Math.floor(Date.now() / 1000);

export function fmtTime(sec: number, tz: TimeZoneMode): string {
  const d = new Date(sec * 1000);
  return tz === 'utc'
    ? `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`
    : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export const tzLabel = (tz: TimeZoneMode) => (tz === 'utc' ? 'UTC' : 'local time');

/** Epoch ms -> short local timestamp. */
export function fmtStamp(ms?: number): string {
  if (!ms) return '—';
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const fmtDuration = (ms?: number): string => durationText(ms, 'short');

export function fmtAgo(ms?: number, now = Date.now()): string {
  if (!ms) return 'never';
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  return `${Math.round(s / 3600)}h ago`;
}

export const fmtNum = (n?: number) => (n === undefined ? '—' : n.toLocaleString());

/** "2026-12-04T10:30" (datetime-local input value) <-> epoch seconds, honouring the zone. */
export function toInputValue(sec: number, tz: TimeZoneMode): string {
  return fmtTime(sec, tz).slice(0, 16).replace(' ', 'T');
}

/** Like toInputValue, keeping the seconds: "2026-12-04T10:30:15". */
export const toInputSeconds = (sec: number, tz: TimeZoneMode) => fmtTime(sec, tz).replace(' ', 'T');

/** The start of the hour `sec` falls in, in the chosen zone (so +05:30 zones also land on :00). */
export function floorToHour(sec: number, tz: TimeZoneMode): number {
  return fromInputValue(`${toInputValue(sec, tz).slice(0, 13)}:00`, tz) ?? Math.floor(sec / 3600) * 3600;
}

/**
 * A "Last …" quick range ending now. Under a day it ends at the current minute (the inputs show
 * minutes); a day or more ends at the start of the hour, so day and hour chunks line up.
 */
export function quickRange(seconds: number, now: number, tz: TimeZoneMode): { earliest: number; latest: number } {
  const latest = seconds < 86_400 ? Math.floor(now / 60) * 60 : floorToHour(now, tz);
  return { earliest: latest - seconds, latest };
}

/** True when an End field says "now" (any case). The run then ends at the current minute. */
export const isNowText = (value: string) => /^\s*now\s*$/i.test(value);

/** An End field: "now" (the current minute) or a date and time as fromInputValue reads it. */
export function parseEnd(value: string, tz: TimeZoneMode, nowSec: number): number | undefined {
  return isNowText(value) ? Math.floor(nowSec / 60) * 60 : fromInputValue(value, tz);
}

/** "2026-12-04T10:30" or "2026-12-04 10:30" (seconds optional) -> epoch seconds in the zone. */
export function fromInputValue(value: string, tz: TimeZoneMode): number | undefined {
  const m = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return undefined;
  const [y, mo, d, h, mi, s] = m.slice(1).map((x) => Number(x ?? 0));
  const ms = tz === 'utc' ? Date.UTC(y, mo - 1, d, h, mi, s) : new Date(y, mo - 1, d, h, mi, s).getTime();
  if (!Number.isFinite(ms)) return undefined;
  // 1.3.152: Date rolls over quietly (2026-02-31 is 3 March, 25:70 the next day); a typed time must read back
  // as typed, else it isn't a real time (also a local time inside a DST gap).
  const t = new Date(ms);
  const back = tz === 'utc'
    ? [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate(), t.getUTCHours(), t.getUTCMinutes(), t.getUTCSeconds()]
    : [t.getFullYear(), t.getMonth() + 1, t.getDate(), t.getHours(), t.getMinutes(), t.getSeconds()];
  if (back.some((v, i) => v !== [y, mo, d, h, mi, s][i])) return undefined;
  return Math.floor(ms / 1000);
}
