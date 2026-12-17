// How a Search dataset's objects are partitioned, read from its path template, and whether that is
// coarser than an hour. A search over a day-partitioned source (Amazon Security Lake writes
// .../eventDay=20230428/...) lists and reads every object of that day even for one hour, so the app
// offers to rewrite it into a Lake dataset, which Cribl Lake lays out by _time down to the hour.
// Pure, so the rules are tested.

import type { SearchDataset } from './api.js';
import { eventTimeValue, fieldRef, trimTrailingPipe } from './query.js';
import { gapText, notTimeField, parseTimeText, parseTimeValue, readEpoch } from './eventTime.js';

export { readEpoch };
import type { EventTime } from './types.js';

export type TimeUnit = 'none' | 'year' | 'month' | 'day' | 'hour' | 'minute';

const UNIT_RANK: Record<TimeUnit, number> = { none: 0, year: 1, month: 2, day: 3, hour: 4, minute: 5 };

export interface PartitionLayout {
  /** The finest time component in the path. */
  timeUnit: TimeUnit;
  /** Name of the time segment when it is key=value (eventDay), else undefined. */
  timeKey?: string;
  /** Field tokens and key=${field} segments, in path order (broad first). */
  fields: string[];
}

/** strftime directives by the unit they fix. %s / %Q are full timestamps (finer than a minute). */
const DIRECTIVE_UNIT: Record<string, TimeUnit> = {
  Y: 'year', y: 'year', G: 'year',
  m: 'month', b: 'month', B: 'month', h: 'month',
  d: 'day', e: 'day', j: 'day', F: 'day', D: 'day', x: 'day',
  H: 'hour', I: 'hour', k: 'hour', l: 'hour',
  M: 'minute', R: 'minute', T: 'minute', S: 'minute', s: 'minute', Q: 'minute', c: 'minute',
};

function finer(a: TimeUnit, b: TimeUnit): TimeUnit {
  return UNIT_RANK[b] > UNIT_RANK[a] ? b : a;
}

/** Reads a Cribl Search path template such as `/ext/${source}/region=${region}/eventDay=${_time:%Y%m%d}`. */
export function parsePartitionPath(path: string | undefined): PartitionLayout | undefined {
  if (!path || !path.trim()) return undefined;
  let timeUnit: TimeUnit = 'none';
  let timeKey: string | undefined;
  const fields: string[] = [];
  // Tokens are read across the whole path: a time token can hold slashes (${_time:%Y/%m/%d/%H}).
  for (const m of path.matchAll(/(?:([A-Za-z_][\w-]*)=)?\$\{([^}]*)\}/g)) {
    const [, outerKey, tok] = m;
    const time = /^_time:(.*)$/.exec(tok);
    if (time) {
      const fmt = time[1];
      for (const d of fmt.matchAll(/%([A-Za-z])/g)) {
        const u = DIRECTIVE_UNIT[d[1]];
        if (u) timeUnit = finer(timeUnit, u);
      }
      // ${_time:eventDay=%Y%m%d} or eventDay=${_time:%Y%m%d}; the finest one names the partition.
      timeKey = /^([A-Za-z_][\w-]*)=/.exec(fmt)?.[1] ?? outerKey ?? timeKey;
      continue;
    }
    const name = tok.split(':')[0].trim();
    if (/^[A-Za-z_]\w*$/.test(name) && name !== '_time' && !fields.includes(name)) fields.push(name);
  }
  return { timeUnit, timeKey, fields };
}

export interface PartitionAdvice {
  layout?: PartitionLayout;
  /** Partitioned by something coarser than an hour (or not by time at all). */
  coarse: boolean;
  /** Plain words: "Partitioned by day (eventDay), then source, region, accountId." */
  summary: string;
  /** Amazon Security Lake layout. */
  securityLake: boolean;
  /** A Cribl Lake dataset: _time is already each event's own time. */
  criblLake?: boolean;
  /** Event time field and unit to suggest for the rewrite. */
  eventTime?: EventTime;
  /** Lake Partitions to suggest for the new dataset (at most 3, broad first). */
  partitions: string[];
}

const UNIT_WORD: Record<TimeUnit, string> = {
  none: 'not by time', year: 'by year', month: 'by month', day: 'by day', hour: 'by hour', minute: 'by minute',
};

/** Most Lake Partitions a Lake dataset takes (Cribl's MAX_ACCELERATED_FIELDS_COUNT). */
export const MAX_LAKE_PARTITIONS = 3;

/** Path fields that are usually many-valued, so poor Lake Partitions. */
const HIGH_CARDINALITY = /^(account_?id|accountid|host(name)?|ip|src_?ip|dest_?ip|user(name)?|id|uid|guid|file|path)$/i;

export function partitionAdvice(ds: Pick<SearchDataset, 'type' | 'provider' | 'lakehouse'> & { path?: string; bucket?: string }): PartitionAdvice {
  const kind = `${ds.type ?? ''} ${ds.provider ?? ''}`;
  if (ds.type === 'dataset_view') return { coarse: false, summary: 'Dataset view: reads the datasets its query names, partitioned as they are.', securityLake: false, partitions: [] };
  if (ds.lakehouse) return { coarse: false, summary: 'Lakehouse dataset: indexed by time.', securityLake: false, partitions: [] };
  if (/cribl_lake/i.test(kind) && !ds.path) {
    return { coarse: false, summary: 'Cribl Lake dataset: partitioned by hour.', securityLake: false, criblLake: true, partitions: [] };
  }
  const layout = parsePartitionPath(ds.path);
  const securityLake = /^aws-security-data-lake-/i.test(ds.bucket ?? '') || /eventDay=/i.test(ds.path ?? '') || /security.?lake/i.test(kind);
  if (!layout) {
    if (!securityLake) return { coarse: false, summary: 'Partitioning not known.', securityLake, partitions: [] };
    return {
      coarse: true,
      summary: 'Amazon Security Lake: partitioned by day (eventDay).',
      securityLake,
      eventTime: { field: 'time', unit: 'ms' },
      partitions: ['region'],
    };
  }
  const coarse = UNIT_RANK[layout.timeUnit] < UNIT_RANK.hour;
  const unit = `${UNIT_WORD[layout.timeUnit]}${layout.timeKey ? ` (${layout.timeKey})` : ''}`;
  const summary = `Partitioned ${unit}${layout.fields.length ? `, then ${layout.fields.join(', ')}` : ''}.`;
  return {
    layout,
    coarse,
    summary,
    securityLake,
    eventTime: coarse ? (securityLake ? { field: 'time', unit: 'ms' } : undefined) : undefined,
    partitions: layout.fields.filter((f) => !HIGH_CARDINALITY.test(f)).slice(0, MAX_LAKE_PARTITIONS),
  };
}

/** Seconds of one partition, for chunk alignment (day = 86400). Undefined for hour and finer. */
export function partitionSeconds(unit: TimeUnit): number | undefined {
  return unit === 'day' ? 86_400 : undefined;
}


// ---- Checking the event time before a run ------------------------------------------------------

/** Events the check reads from the start of the range. */
export const EVENT_TIME_CHECK_EVENTS = 10_000;

/**
 * Counts, over a sample, how the events' times change (1.3.65): how many have the field and read as a
 * time, the hours they fall in before and after, how many change hour, and how far the field is from
 * the source's _time. `sc_orig` is the _time the source gave them (often one per file or per day).
 */
export function eventTimeCheckQuery(query: string, et: EventTime): string {
  const q = trimTrailingPipe(query);
  const f = fieldRef(et.field);
  return `${q} | limit ${EVENT_TIME_CHECK_EVENTS} | extend sc_orig=_time, sc_new=${eventTimeValue(et)} | extend _time=coalesce(sc_new, _time)`
    + ` | summarize events=count(), with_field=countif(isnotnull(${f})), parsed=countif(isnotnull(sc_new)), hours=dcount(bin(_time, 1h)), orig_hours=dcount(bin(sc_orig, 1h)),`
    + ` moved=countif(isnotnull(sc_new) and floor(sc_new / 3600) != floor(sc_orig / 3600)), ahead=max(sc_new - sc_orig), behind=min(sc_new - sc_orig),`
    + ` first=min(_time), last=max(_time), sample=take_any(tostring(${f}))`;
}

export interface EventTimeCheck {
  level: 'success' | 'warning' | 'danger';
  text: string;
}

const iso = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 19).replace('T', ' ');

const zoneName = (min: number) => (min ? `UTC${min < 0 ? '−' : '+'}${String(Math.floor(Math.abs(min) / 60)).padStart(2, '0')}:${String(Math.abs(min) % 60).padStart(2, '0')}` : 'UTC');

/** A short label for a table cell: "By day", "By hour", or "" when not known. */
export function partitionLabel(a: PartitionAdvice): string {
  if (a.layout) return a.layout.timeUnit === 'none' ? 'Not by time' : `By ${a.layout.timeUnit}`;
  if (a.securityLake) return 'By day';
  if (/Lakehouse/.test(a.summary)) return 'Indexed';
  if (/Cribl Lake/.test(a.summary)) return 'By hour';
  if (/^Dataset view/.test(a.summary)) return 'As its datasets';
  return '';
}


// ---- Picking the partition time field from an example event -------------------------------------

/** Plain words for the check's one row, given the window it searched. */
export function explainEventTimeCheck(row: Record<string, unknown> | undefined, et: EventTime, earliest: number, latest: number, where = 'the checked window'): EventTimeCheck {
  const n = (k: string) => Number(row?.[k] ?? 0);
  const events = n('events');
  if (!row || !events) return { level: 'warning', text: `No events in ${where}, so the event time could not be checked. Run Test query over a window that has data (All time finds the first events there are).` };
  const withField = n('with_field');
  if (!withField) return { level: 'danger', text: `None of ${events.toLocaleString()} sampled events has ${et.field}. Choose the field that holds each event's time.` };
  // Older rows (before 1.3.65) have no parsed count: every event with the field was read.
  const parsed = row.parsed === undefined ? withField : n('parsed');
  const sample = typeof row.sample === 'string' ? row.sample : '';
  if (!parsed) return { level: 'danger', text: `None of the ${withField.toLocaleString()} values of ${et.field} reads as a time${sample ? ` (for example ${sample})` : ''}. Choose another field, or check how it is written.` };
  const first = n('first');
  const last = n('last');
  const hours = n('hours');
  const orig = n('orig_hours');
  const moved = n('moved');
  const shift = Math.max(Math.abs(n('ahead')), Math.abs(n('behind')));
  const span = `Sampled events span ${hours.toLocaleString()} hour${hours === 1 ? '' : 's'} (${iso(first)} to ${iso(last)} UTC)`;
  const was = orig < hours ? `, where the source put them in ${orig.toLocaleString()}` : '';
  const notes: string[] = [];
  if (moved) notes.push(`${moved.toLocaleString()} of ${parsed.toLocaleString()} move to another hour (${et.field} is up to ${gapText(shift)} from the source's _time).`);
  else if (shift >= 1) notes.push(`${et.field} is up to ${gapText(shift)} from the source's _time, within the same hour.`);
  const missing = events - withField;
  if (missing) notes.push(`${missing.toLocaleString()} of ${events.toLocaleString()} have no ${et.field} and keep their time.`);
  const unread = withField - parsed;
  if (unread) notes.push(`${unread.toLocaleString()} values of ${et.field} don't read as a time and keep the source's time.`);
  const text = sample && typeof row.sample === 'string' && et.unit !== 's' && et.unit !== 'ms' && et.unit !== 'us' && et.unit !== 'ns' && !readEpoch(sample) ? parseTimeText(sample, et.zoneMinutes ?? 0) : undefined;
  if (text?.zoneless) notes.push(`Its times have no zone (${sample}), so they are read as ${zoneName(et.zoneMinutes ?? 0)}${et.zoneMinutes ? '' : '; choose a zone if they are local times'}.`);
  if (text?.yearless) notes.push(`Its times have no year (${sample}), so they are read as this year: don't use it to backfill earlier years.`);
  if (text?.dateOnly) notes.push(`It holds a date with no time of day (${sample}), so every event of a day lands at midnight.`);
  const tail = notes.length ? ` ${notes.join(' ')}` : '';
  // Allow a day either side of the window searched; before 1990 is a wrong unit even over all time.
  if (first < 631_152_000 || last < earliest - 86_400 || first > latest + 86_400) {
    return { level: 'danger', text: `${span}, outside ${where}. Check the unit of ${et.field}.${tail}` };
  }
  // One hour is only suspicious when the checked window is longer than an hour.
  const window = latest - earliest;
  if ((hours <= 1 && events > 1 && window > 3600) || text?.dateOnly) return { level: 'warning', text: `${span}${was}. Every sampled event lands in one hour; check that ${et.field} is each event's own time.${tail}` };
  if (text?.yearless || unread > withField * 0.05) return { level: 'warning', text: `${span}${was}.${tail}` };
  return { level: 'success', text: `${span}${was}. Each is written to its own hour.${tail}` };
}

export function exampleEventQuery(query: string): string {
  return `${trimTrailingPipe(query)} | limit 1`;
}

export interface ExampleField {
  name: string;
  /** The value as shown (clipped). */
  value: string;
  /** Seconds since 1970 when the value reads as a time (an epoch number, or date and time text) between 1990 and 2100. */
  epochSeconds?: number;
  /** The unit an epoch number was read in; unset for text. */
  unit?: 's' | 'ms' | 'us' | 'ns';
  /** The value is a date and time written as text (1.3.65). */
  text?: boolean;
  /** Text without a zone (read as UTC), without a year (syslog), or a date without a time. */
  zoneless?: boolean;
  yearless?: boolean;
  dateOnly?: boolean;
}

/** The example event's top-level fields, time ones (epoch numbers or date and time text) first. Cribl's own fields (cribl_*, _raw...) are left out. */
export function exampleFields(row: Record<string, unknown> | undefined, zoneMinutes = 0): ExampleField[] {
  if (!row) return [];
  const out: ExampleField[] = [];
  for (const [name, v] of Object.entries(row)) {
    if (notTimeField(name)) continue;
    const text = typeof v === 'string' ? v : JSON.stringify(v) ?? String(v);
    const p = parseTimeValue(v, zoneMinutes);
    out.push({
      name, value: text.length > 60 ? `${text.slice(0, 57)}…` : text, epochSeconds: p?.seconds, unit: p?.unit,
      ...(p?.kind === 'text' ? { text: true, ...(p.zoneless ? { zoneless: true } : {}), ...(p.yearless ? { yearless: true } : {}), ...(p.dateOnly ? { dateOnly: true } : {}) } : {}),
    });
  }
  return out.sort((a, b) => Number(b.epochSeconds !== undefined) - Number(a.epochSeconds !== undefined) || a.name.localeCompare(b.name));
}

const pad = (n: number) => String(n).padStart(2, '0');

/** The Lake folder an event at this time is written to: 2023/04/28/14 (UTC, %Y/%m/%d/%H). */
export function hourPath(seconds: number): string {
  const d = new Date(seconds * 1000);
  return `${d.getUTCFullYear()}/${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())}/${pad(d.getUTCHours())}`;
}

/** The day folder of the same time: 2023/04/28 (%Y/%m/%d). */
export function dayPath(seconds: number): string {
  return hourPath(seconds).split('/').slice(0, 3).join('/');
}
