// The event list's logic (1.3.64), shaped like Cribl Search's Events view: one line per event (#, Time,
// the event as JSON); expanded, a field per line with a type glyph, objects and arrays folded. Pure, for
// tests (tests/events.test.ts).
import type { TimeZoneMode } from '../../shared/types';
import { fmtTime } from './format';

/** The type glyphs Search shows: # number, α string, b boolean, {} object, [] array, ∅ null. */
export type Glyph = '#' | 'α' | 'b' | '{}' | '[]' | '∅';

export function glyphOf(v: unknown): Glyph {
  if (v === null || v === undefined) return '∅';
  if (Array.isArray(v)) return '[]';
  switch (typeof v) {
    case 'number':
    case 'bigint':
      return '#';
    case 'boolean':
      return 'b';
    case 'object':
      return '{}';
    default:
      return 'α';
  }
}

/** Fields shown first, in this order (1.3.123: _raw, then _time, as Cribl Search shows an event); the rest follow by name. */
const LEAD = ['_raw', '_time', 'dataset', 'source', 'datatype', 'host', 'sourcetype', 'index'];

/** An event's fields in display order. Internal fields (`__…`) are hidden, as in Search. */
export function eventFields(row: Record<string, unknown>): string[] {
  const keys = Object.keys(row).filter((k) => !k.startsWith('__'));
  const lead = LEAD.filter((k) => keys.includes(k));
  const rest = keys
    .filter((k) => !LEAD.includes(k))
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  return [...lead, ...rest];
}

/** Column order for event tables: _raw, then _time, then the rest as they came. */
export function leadKeys(keys: string[]): string[] {
  const lead = ['_raw', '_time'].filter((k) => keys.includes(k));
  return [...lead, ...keys.filter((k) => !lead.includes(k))];
}

/** `_raw` read as JSON when it holds an object or array (shown as a tree), else undefined. */
export function rawJson(raw: unknown): object | undefined {
  if (typeof raw !== 'string') return undefined;
  const t = raw.trim();
  if (!(t.startsWith('{') && t.endsWith('}')) && !(t.startsWith('[') && t.endsWith(']'))) return undefined;
  try {
    const v: unknown = JSON.parse(t);
    return typeof v === 'object' && v !== null ? v : undefined;
  } catch {
    return undefined;
  }
}

/** The event's own time as Search shows it: 2026-12-17T08:42:17.000, or undefined if it has none. */
export function eventTimeText(t: unknown, tz: TimeZoneMode): string | undefined {
  const n = typeof t === 'string' && t.trim() !== '' ? Number(t) : t;
  if (typeof n !== 'number' || !Number.isFinite(n)) return undefined;
  const sec = n > 1e12 ? n / 1000 : n; // milliseconds from some sources
  const whole = Math.floor(sec);
  const ms = Math.round((sec - whole) * 1000) % 1000;
  return `${fmtTime(whole, tz).replace(' ', 'T')}.${String(ms).padStart(3, '0')}`;
}

/** Longest one-line text kept per event; the line is cut by CSS anyway. */
export const ONE_LINE_MAX = 4000;

/** The event on one line: its _raw when it has one (as Search shows it), else its fields as JSON in display order. */
export function oneLine(row: Record<string, unknown>): string {
  const ordered = Object.fromEntries(eventFields(row).map((k) => [k, row[k]]));
  const s = typeof row._raw === 'string' ? row._raw : JSON.stringify(ordered) ?? '';
  return s.length > ONE_LINE_MAX ? `${s.slice(0, ONE_LINE_MAX)}…` : s;
}

/** A leaf value's text: strings as they are, everything else as JSON. */
export function valueText(v: unknown): string {
  if (v === undefined) return '';
  if (typeof v === 'string') return v;
  return JSON.stringify(v) ?? String(v);
}

/** What a folded object or array says: "2 items…", "1 item…", "empty". */
export function foldText(v: object): string {
  const n = Array.isArray(v) ? v.length : Object.keys(v).length;
  return n === 0 ? 'empty' : `${n} ${n === 1 ? 'item' : 'items'}…`;
}

/** A query whose results are a table, not events (summarize, timestats, top…): shown as a Table first. */
export const aggregated = (query: string | undefined) => !!query && /\|\s*(summarize|timestats|top|rare|stats|chart|project|distinct|count|make-series)\b/i.test(query);

/** True for a value that opens into children. */
export const isBranch = (v: unknown): v is object => typeof v === 'object' && v !== null && (Array.isArray(v) ? v.length > 0 : Object.keys(v).length > 0);
