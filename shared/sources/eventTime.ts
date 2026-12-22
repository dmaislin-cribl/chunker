import { numText } from '../text.js';
// Each event's own time (1.3.65): read a time from any field of an event, whatever it looks like, and
// suggest the field that holds each event's most accurate time. Pure, for tests (tests/eventTime.test.ts).
//
// The run itself converts with Cribl's KQL (shared/plan/query.ts eventTimeStage: todouble for epoch numbers,
// todatetime for text). Checked live 2026-12-17: todatetime reads ISO 8601 (Z, offsets, milliseconds,
// space or T), RFC 2822, Apache access-log, US mm/dd/yyyy and syslog times, and epoch seconds; a time
// without a zone is read as UTC, a syslog time (no year) as this year, a date alone as midnight.
// This module reads the same formats in JavaScript, only to show, suggest and warn before the run.

/** An epoch number in seconds, ms, µs or ns that falls between 1990 and 2100. */
export function readEpoch(v: unknown): { seconds: number; unit: 's' | 'ms' | 'us' | 'ns' } | undefined {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d{9,19}(\.\d+)?$/.test(v.trim()) ? Number(v) : NaN;
  if (!Number.isFinite(n) || n <= 0) return undefined;
  const [div, unit] = n > 1e17 ? [1e9, 'ns' as const] : n > 1e14 ? [1e6, 'us' as const] : n > 1e11 ? [1e3, 'ms' as const] : [1, 's' as const];
  const seconds = n / div;
  return plausible(seconds) ? { seconds, unit } : undefined;
}

const plausible = (sec: number) => sec >= 631_152_000 && sec <= 4_102_444_800; // 1990 to 2100

export interface ParsedTime {
  seconds: number;
  /** epoch: a number; text: a date and time written out. */
  kind: 'epoch' | 'text';
  unit?: 's' | 'ms' | 'us' | 'ns';
  /** Text with no zone or offset: Cribl reads it as UTC (or the run's zone for such times). */
  zoneless?: boolean;
  /** Text with no year (syslog): Cribl reads it as this year. */
  yearless?: boolean;
  /** A date with no time of day: every event of the day lands at midnight. */
  dateOnly?: boolean;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const mon = (s: string) => MONTHS.indexOf(s.slice(0, 3).toLowerCase());

/** Offset in minutes from a zone text: Z, UTC, GMT, +05:30, -0500. Undefined when there is none. */
function zoneMinutes(z: string | undefined): number | undefined {
  if (!z) return undefined;
  if (/^(z|utc|gmt)$/i.test(z)) return 0;
  const m = z.match(/^([+-])(\d{2}):?(\d{2})$/);
  return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : undefined;
}

function build(y: number, mo: number, d: number, h: number, mi: number, s: number, frac: string | undefined, zone: string | undefined, zoneless: number, extra: Partial<ParsedTime> = {}): ParsedTime | undefined {
  if (mo < 0 || mo > 11 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 60) return undefined;
  const off = zoneMinutes(zone);
  const ms = Date.UTC(y, mo, d, h, mi, s) + (frac ? Math.round(Number(`0${frac}`) * 1000) : 0);
  const seconds = ms / 1000 - (off ?? zoneless) * 60;
  if (!Number.isFinite(seconds) || !plausible(seconds)) return undefined;
  return { seconds, kind: 'text', ...(off === undefined ? { zoneless: true } : {}), ...extra };
}

/**
 * A time written as text, read as Cribl's todatetime reads it. `zoneless` is the offset in minutes for
 * text with no zone (0 = UTC). `now` gives the year of a syslog time.
 */
export function parseTimeText(text: string, zoneless = 0, now = Date.now()): ParsedTime | undefined {
  const s = text.trim();
  if (!s || s.length > 64) return undefined;
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?)?\s*(Z|[+-]\d{2}:?\d{2}|UTC|GMT)?$/i);
  if (m) {
    const dateOnly = m[4] === undefined;
    return build(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0), m[7], m[8], zoneless, dateOnly ? { dateOnly: true } : {});
  }
  // Apache access log: 17/Dec/2026:13:37:26 +0000
  m = s.match(/^(\d{1,2})\/([A-Za-z]{3})\/(\d{4}):(\d{2}):(\d{2}):(\d{2})(?:\s*([+-]\d{4}))?$/);
  if (m) return build(+m[3], mon(m[2]), +m[1], +m[4], +m[5], +m[6], undefined, m[7], zoneless);
  // RFC 2822: Thu, 17 Dec 2026 13:37:26 GMT
  m = s.match(/^(?:[A-Za-z]{3},\s*)?(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})\s+(\d{2}):(\d{2})(?::(\d{2}))?(?:\s*(GMT|UTC|Z|[+-]\d{4}))?$/i);
  if (m) return build(+m[3], mon(m[2]), +m[1], +m[4], +m[5], +(m[6] ?? 0), undefined, m[7], zoneless);
  // US: 12/17/2026 13:37:26 (optionally with AM/PM)
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*([AaPp][Mm]))?$/);
  if (m) {
    let h = +m[4];
    if (m[7]) h = (h % 12) + (/p/i.test(m[7]) ? 12 : 0);
    return build(+m[3], +m[1] - 1, +m[2], h, +m[5], +(m[6] ?? 0), undefined, undefined, zoneless);
  }
  // Syslog: Dec 17 13:37:26 (no year)
  m = s.match(/^([A-Za-z]{3})\s+(\d{1,2})\s+(\d{2}):(\d{2}):(\d{2})$/);
  if (m) return build(new Date(now).getUTCFullYear(), mon(m[1]), +m[2], +m[3], +m[4], +m[5], undefined, undefined, zoneless, { yearless: true });
  return undefined;
}

/** Any value read as a time: an epoch number (any unit, or a string of digits) or a date and time as text. */
export function parseTimeValue(v: unknown, zoneless = 0, now = Date.now()): ParsedTime | undefined {
  const e = readEpoch(v);
  if (e) return { seconds: e.seconds, kind: 'epoch', unit: e.unit };
  return typeof v === 'string' ? parseTimeText(v, zoneless, now) : undefined;
}

/** Field names that usually hold an event's own time, best first. */
const TIME_NAMES = [
  'eventtime', 'event_time', '@timestamp', 'timestamp', 'eventtimestamp', 'event_timestamp', 'timegenerated', 'time_generated',
  'timecreated', 'time', 'ts', 'datetime', 'date_time', 'logtime', 'log_time', 'receivetime', 'receive_time', 'starttime', 'start_time', 'created_at', 'createdat', 'date',
];
const nameRank = (name: string) => {
  const i = TIME_NAMES.indexOf(name.toLowerCase());
  return i < 0 ? (/time|date|stamp/i.test(name) ? TIME_NAMES.length : TIME_NAMES.length + 10) : i;
};

/** A field that can't be an event time: Cribl's own, internal, or not a plain name. */
export const notTimeField = (name: string) => name === '_time' || name === '_raw' || name.startsWith('__') || name.startsWith('cribl') || name.startsWith('sc_') || !EVENT_FIELD.test(name);

/** A top-level field name the run can read with ['name']. */
export const EVENT_FIELD = /^[A-Za-z_@][\w@.-]*$/;

export interface TimeSuggestion {
  field: string;
  /** Events in the sample, events with the field, and how many of those read as a time. */
  events: number;
  present: number;
  parsed: number;
  /** Parsed events whose time differs from _time by a second or more, and those that change hour. */
  differs: number;
  movesHour: number;
  /** Largest gap between the field and _time, in seconds. */
  maxShift: number;
  /** Distinct times: the field's, and _time's (one per file is a sign _time isn't each event's own). */
  distinct: number;
  distinctTime: number;
  /** One value as the event has it, and how it reads. */
  sample: string;
  kind: 'epoch' | 'text';
  zoneless: boolean;
  yearless: boolean;
}

/**
 * The field that holds each event's most accurate time, from sampled events (Test query's), or
 * undefined when _time already is it. A field qualifies when at least 90% of the events that have it
 * read as a time and it is in at least half the events; dates without a time of day never qualify.
 * It is suggested only when it is more precise than _time or differs from it in 5% of events or more.
 */
export function suggestEventTime(rows: Record<string, unknown>[], now = Date.now()): TimeSuggestion | undefined {
  if (rows.length < 2) return undefined;
  const times = rows.map((r) => Number(r._time));
  const distinctTime = new Set(times.filter(Number.isFinite)).size;
  const names = [...new Set(rows.flatMap((r) => Object.keys(r)))].filter((n) => !notTimeField(n));
  const out: TimeSuggestion[] = [];
  for (const field of names) {
    let present = 0, parsed = 0, differs = 0, movesHour = 0, maxShift = 0, zoneless = false, yearless = false, dateOnly = 0;
    let sample = '', kind: 'epoch' | 'text' = 'text';
    const distinct = new Set<number>();
    rows.forEach((r, i) => {
      const v = r[field];
      if (v === undefined || v === null || v === '') return;
      present++;
      const p = parseTimeValue(v, 0, now);
      if (!p) return;
      parsed++;
      if (!sample) { sample = typeof v === 'string' ? v : String(v); kind = p.kind; }
      zoneless ||= !!p.zoneless;
      yearless ||= !!p.yearless;
      if (p.dateOnly) dateOnly++;
      distinct.add(p.seconds);
      const t = times[i];
      if (Number.isFinite(t)) {
        const gap = Math.abs(p.seconds - t);
        if (gap >= 1) differs++;
        if (Math.floor(p.seconds / 3600) !== Math.floor(t / 3600)) movesHour++;
        maxShift = Math.max(maxShift, gap);
      }
    });
    if (!parsed || present < rows.length / 2 || parsed < present * 0.9 || dateOnly) continue;
    out.push({ field, events: rows.length, present, parsed, differs, movesHour, maxShift: Math.round(maxShift), distinct: distinct.size, distinctTime, sample: sample.length > 60 ? `${sample.slice(0, 57)}…` : sample, kind, zoneless, yearless });
  }
  const useful = out.filter((s) => s.distinct > s.distinctTime || s.differs >= Math.max(1, s.events * 0.05));
  useful.sort((a, b) => nameRank(a.field) - nameRank(b.field) || b.distinct - a.distinct || a.field.localeCompare(b.field));
  return useful[0];
}

/** "4 minutes 51 seconds", "2 hours", "3 days": the size of a time gap. */
export function gapText(sec: number): string {
  const s = Math.round(Math.abs(sec));
  const unit = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  if (s < 60) return unit(s, 'second');
  if (s < 3600) return [unit(Math.floor(s / 60), 'minute'), s % 60 ? unit(s % 60, 'second') : ''].filter(Boolean).join(' ');
  if (s < 86_400) return [unit(Math.floor(s / 3600), 'hour'), Math.floor((s % 3600) / 60) ? unit(Math.floor((s % 3600) / 60), 'minute') : ''].filter(Boolean).join(' ');
  return unit(Math.round(s / 86_400), 'day');
}

/** Plain words for a suggestion, as Test query shows it. */
export function suggestionText(s: TimeSuggestion): string {
  const why: string[] = [];
  if (s.distinct > s.distinctTime) why.push(`it has ${numText(s.distinct)} different times where _time has ${numText(s.distinctTime)}`);
  if (s.differs) why.push(`it differs from _time in ${numText(s.differs)} of ${numText(s.events)} sampled events, by up to ${gapText(s.maxShift)}`);
  const hours = s.movesHour ? ` Written by _time, ${numText(s.movesHour)} of them would be filed under another hour.` : '';
  const notes = [
    s.zoneless ? `Its times have no zone, so they are read as UTC unless you choose a zone.` : '',
    s.yearless ? `Its times have no year, so they are read as this year: check this before backfilling older data.` : '',
  ].filter(Boolean).join(' ');
  return `${s.field} looks like each event's own time (${s.sample}): ${why.join(', and ')}.${hours}${notes ? ` ${notes}` : ''}`;
}
