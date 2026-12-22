// Stream Replay landing (1.3.116): sending a replay into one Cribl Lake dataset or one Lakehouse
// dataset, and picking the datatype Search should read it with. Pure; the engine part is in
// shared/engine/collect.ts and the UI in src/components/newrun/LandTargetPanel.tsx.
//
// How Cribl lands events (docs.cribl.io Lakehouse ingest, and read on a Cloud workspace 2026-12-20):
// - A Lakehouse engine takes Stream's events on its Cribl HTTP Source, gives each a datatype (Auto-
//   Datatyping, then the Datatype rules) and a dataset (the Dataset rules: one shared, ordered list,
//   first match wins, used by every ingest on the workspace).
// - Fields set upstream override both: an event with `dataset` skips the Dataset rules, one with
//   `datatype` skips the Datatype rules. A dataset that doesn't exist sends the event to `main`, with
//   `_dataset_reason`; an unknown datatype falls back to Auto-Datatyping. So the app sets those two
//   fields on each run's Collector body (the run's own copy; nothing saved changes) and never edits
//   the shared rules, which would also catch other people's data.
// - Every Lakehouse dataset has an expected time range (on that workspace every dataset said
//   earliest -30d, latest 7d). An event outside it gets `_time` = now, its real time kept in
//   `_original_time`. A replay of older data must widen it first, or every event is re-timed.
// - A Cribl Lake dataset is written by a cribl_lake Destination; Search reads it with the datatypes in
//   its `searchConfig.datatypes` (generic_ndjson for JSON, cribl_lake_parquet for Parquet, or one that
//   fits the data better).
import type { DataKind } from './breakers.js';
import { lakeOutputId } from '../ids.js';
import type { CollectConfig, LandTarget } from '../types.js';
import { numText } from '../text.js';

/** Stock (lib cribl) datatypes per kind of data, best first; checked against the workspace's list. */
export const KIND_DATATYPES: Record<DataKind, string[]> = {
  cloudtrail: ['cloudtrail_event'],
  vpcflow: ['aws_vpc_v2', 'aws_vpc_v5'],
  alb: ['aws_alb_accesslog'],
  elb: ['aws_elb_accesslog'],
  cloudfront: ['aws_cloudfront_accesslog'],
  csv: ['generic_csv'],
  ndjson: ['generic_ndjson'],
};
export const GENERIC_JSON = 'generic_ndjson';
export const LAKE_PARQUET = 'cribl_lake_parquet';

/** Quotes a value as the JavaScript string expression a Collector field takes. */
const jsString = (t: string) => `'${t.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

/** The fields each run's Collector adds for a Lakehouse landing (none for Lake: its Destination writes the dataset). */
export function landFields(land: LandTarget | undefined): Array<{ name: string; value: string }> {
  if (!land || land.kind !== 'lakehouse' || !land.dataset) return [];
  return [{ name: 'dataset', value: jsString(land.dataset) }, ...(land.datatype ? [{ name: 'datatype', value: jsString(land.datatype) }] : [])];
}

/** A Collector input with the landing fields added (replacing any of the same name it already had). */
export function withLandFields(input: Record<string, unknown>, land: LandTarget | undefined): Record<string, unknown> {
  const add = landFields(land);
  if (!add.length) return input;
  const names = new Set(add.map((f) => f.name));
  const have = Array.isArray(input.metadata) ? (input.metadata as Array<{ name?: unknown }>).filter((m) => !names.has(String(m?.name))) : [];
  return { ...input, metadata: [...have, ...add] };
}

export interface DatatypeInfo { id: string; lib?: string; dataFormat?: string; description?: string }

export interface DatatypeHints {
  /** What the data looks like from its names (guessData). */
  kind?: DataKind;
  /** Stream makes one event per record of an array (a JSON Array ruleset): events are records, not files. */
  splits?: boolean;
  /** Kept whole on purpose: each event is a whole file. */
  keepWhole?: boolean;
  /** Datatypes the Search dataset the source came from uses. */
  sourceTypes?: string[];
  /** Events from the sample check. */
  events?: Array<Record<string, unknown>>;
  /** The Lake dataset's format, when landing in Lake. */
  format?: 'json' | 'parquet';
}

export interface DatatypeGuess {
  datatype?: string;
  /** Where it came from, for the sentence the UI shows. */
  from: 'sample' | 'kind' | 'source' | 'generic' | 'none';
  why: string;
}

const CLOUDTRAIL_KEYS = ['eventVersion', 'eventSource', 'eventName'];

/** What one sample event looks like, from its _raw. */
export function sniffEvent(e: Record<string, unknown>): DataKind | 'records' | 'json' | undefined {
  const raw = typeof e._raw === 'string' ? e._raw.trim() : '';
  if (raw.startsWith('{')) {
    try {
      const o = JSON.parse(raw) as Record<string, unknown>;
      if (CLOUDTRAIL_KEYS.every((k) => k in o)) return 'cloudtrail';
      if (Array.isArray(o.Records)) return 'records';
      return 'json';
    } catch {
      // A cut event (__isBroken) still names its keys at the start.
      if (CLOUDTRAIL_KEYS.every((k) => raw.includes(`"${k}"`)) && !raw.startsWith('{"Records"')) return 'cloudtrail';
      return raw.startsWith('{"Records"') ? 'records' : 'json';
    }
  }
  if (/^\d+ \d{12} eni-[0-9a-f]+ /.test(raw)) return 'vpcflow';
  if (/^(http|https|h2|grpcs|ws|wss) \d{4}-\d\d-\d\dT/.test(raw)) return 'alb';
  if (/^\d{4}-\d\d-\d\dT\S+ \S+ \d+\.\d+\.\d+\.\d+:\d+ /.test(raw)) return 'elb';
  if (/^\d{4}-\d\d-\d\d\t\d\d:\d\d:\d\d\t/.test(raw)) return 'cloudfront';
  return undefined;
}

/**
 * The datatype Search should read the landed events with: what a sample shows first, then what the
 * names say, then the source dataset's own, then a generic one for the format; none (Auto-Datatyping
 * decides) when nothing fits. Only ids the workspace has are picked, when its list is given.
 */
export function detectDatatype(h: DatatypeHints, available?: DatatypeInfo[]): DatatypeGuess {
  const have = available ? new Set(available.map((d) => d.id)) : undefined;
  const pickFrom = (ids: string[]) => ids.find((id) => !have || have.has(id));
  const looks = (h.events ?? []).map(sniffEvent).filter((k): k is NonNullable<typeof k> => !!k);
  const most = looks.length ? [...new Set(looks)].map((k) => ({ k, n: looks.filter((x) => x === k).length })).sort((a, b) => b.n - a.n)[0]!.k : undefined;
  if (most && most !== 'json' && most !== 'records') {
    const id = pickFrom(KIND_DATATYPES[most]);
    if (id) return { datatype: id, from: 'sample', why: `The sample's events look like ${KIND_LABEL[most]}.` };
  }
  const whole = h.keepWhole || most === 'records';
  // A record-per-event kind fits only when Stream breaks the files into records (CloudTrail).
  if (h.kind && !(h.kind === 'cloudtrail' && (whole || (!h.splits && !most)))) {
    const id = pickFrom(KIND_DATATYPES[h.kind]);
    if (id) return { datatype: id, from: 'kind', why: `The source looks like ${KIND_LABEL[h.kind]}${h.kind === 'cloudtrail' ? ', one event per record' : ''}.` };
  }
  const src = (h.sourceTypes ?? []).find((t) => !have || have.has(t));
  if (src) return { datatype: src, from: 'source', why: `The Search dataset it came from reads it with ${src}.` };
  if (h.format === 'parquet' && (!have || have.has(LAKE_PARQUET))) return { datatype: LAKE_PARQUET, from: 'generic', why: 'Parquet files in Lake.' };
  if (most === 'json' || most === 'records' || h.kind === 'ndjson' || h.kind === 'cloudtrail' || h.format === 'json') {
    const why = whole ? 'Each event is a whole JSON file.' : most || h.kind ? 'The events are JSON.' : 'Lake stores the events as JSON; nothing more specific is known about them.';
    if (!have || have.has(GENERIC_JSON)) return { datatype: GENERIC_JSON, from: 'generic', why };
  }
  return { from: 'none', why: 'Nothing says what the data is; Search\'s Auto-Datatyping will decide.' };
}

const KIND_LABEL: Record<DataKind, string> = {
  cloudtrail: 'AWS CloudTrail', vpcflow: 'AWS VPC Flow Logs', alb: 'AWS ALB access logs', elb: 'AWS ELB access logs', cloudfront: 'AWS CloudFront logs', csv: 'CSV', ndjson: 'NDJSON',
};

// ------------------------------------------------------------------ expected time range

const UNIT_S: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86_400, w: 604_800, mon: 2_592_000, y: 31_536_000 };

/** Seconds of a Search relative time like -30d (negative = in the past); undefined when empty or not one. */
export function relSeconds(expr: string | undefined): number | undefined {
  const m = /^\s*([+-]?)(\d+)\s*(s|m|h|d|w|mon|y)\s*$/.exec(expr ?? '');
  if (!m) return undefined;
  return (m[1] === '-' ? -1 : 1) * Number(m[2]) * UNIT_S[m[3]!]!;
}

export interface TimeRangeCheck {
  /** Some of the run's events are older than the dataset expects. */
  narrow: boolean;
  /** The dataset's earliest now, as it says it. */
  earliest?: string;
  /** What to widen it to (covers the run's oldest event, a week to spare). */
  widenTo?: string;
}

/** Whether a Lakehouse dataset's expected time range keeps the run's oldest event's own time. */
export function checkTimeRange(range: { earliest?: string; latest?: string } | undefined, runEarliestSec: number, nowSec: number): TimeRangeCheck {
  const rel = relSeconds(range?.earliest);
  if (rel === undefined) return { narrow: false, earliest: range?.earliest };
  const narrow = nowSec + rel > runEarliestSec;
  return { narrow, earliest: range?.earliest, ...(narrow ? { widenTo: widenEarliest(runEarliestSec, nowSec) } : {}) };
}

/** A relative earliest that covers `earliestSec` with a week to spare, in whole days. */
export function widenEarliest(earliestSec: number, nowSec: number): string {
  return `-${Math.max(1, Math.ceil((nowSec - earliestSec) / 86_400)) + 7}d`;
}

/** The expected time range a new Lakehouse dataset gets: as far back as the run reaches, Cribl's usual 7 days ahead. */
export function newDatasetRange(runEarliestSec: number, nowSec: number): { earliest: string; latest: string } {
  return { earliest: widenEarliest(runEarliestSec, nowSec), latest: '7d' };
}

// ------------------------------------------------------------------ checks and advice

const LAND_ID = /^[A-Za-z0-9][A-Za-z0-9_]{0,99}$/;

/** What's missing or wrong in a landing (New run's Destinations step); empty when ready. */
export function validateLand(land: LandTarget | undefined, output?: string): string[] {
  if (!land) return [];
  const out: string[] = [];
  const what = land.kind === 'lake' ? 'Cribl Lake dataset' : 'Lakehouse dataset';
  if (!land.dataset.trim()) out.push(`Stream Replay: choose the ${what}, or name a new one.`);
  else if (land.create && !LAND_ID.test(land.dataset)) out.push(`Stream Replay: "${land.dataset}" can't be a ${what} name (letters, digits and _, starting with a letter or digit).`);
  if (land.kind === 'lakehouse') {
    if (land.create && !land.engine) out.push('Stream Replay: choose the Lakehouse engine for the new dataset.');
    if (!output) out.push('Stream Replay: the Worker Group has no Lakehouse Destination (type Cribl Search) to send through. Add one in Stream first.');
  }
  if (land.create && !(land.create.retentionDays >= 1)) out.push(`Stream Replay: the new ${what} needs a retention of at least a day.`);
  return out;
}

export interface LandFacts {
  /** The run's range (seconds) and now. */
  earliest: number;
  latest: number;
  now: number;
  /** Existing dataset: its retention (days) and, for Lakehouse, its expected time range. */
  retentionDays?: number;
  range?: { earliest?: string; latest?: string };
  datatype?: DatatypeGuess;
}

export interface LandAdvice { level: 'info' | 'warning'; title: string; text: string; fix?: 'widen' }

/** Plain-words advice on a landing; never applied by itself. */
export function landAdvice(land: LandTarget, f: LandFacts): LandAdvice[] {
  const out: LandAdvice[] = [];
  if (land.kind === 'lakehouse') {
    out.push({
      level: 'info',
      title: 'How the events find the dataset',
      text: `Each Collector run adds dataset="${land.dataset || '…'}"${land.datatype ? ` and datatype="${land.datatype}"` : ''} to its events, so Lakehouse puts them there without its Dataset rules. Those rules are shared by every ingest on the workspace, so the app never changes them. If the dataset is missing when events arrive, Lakehouse sends them to main, with _dataset_reason saying why.`,
    });
    const tr = land.create ? undefined : checkTimeRange(f.range, f.earliest, f.now);
    if (tr?.narrow && !land.widen) out.push({ level: 'warning', fix: 'widen', title: 'Older events would get today\'s time', text: `${land.dataset} expects events from ${tr.earliest} on. Lakehouse gives older ones the time they arrive (keeping the real one in _original_time), so searches by time would miss them. Widen it to ${tr.widenTo} before the run.` });
  }
  // 1.3.123: Cribl Lake counts retention from when the data is written, not from each event's _time
  // (docs.cribl.io/lake/datasets, "How Lake Datasets Retention Is Calculated"), and Lakehouse does the
  // same since 4.13 (ingestion time). So old events are not at risk of being removed early; the old
  // "Retention is shorter than the data is old" warning was wrong and is gone.
  // The panel says how long the dataset keeps them (retentionText), so there is no advice for it.
  if (land.kind === 'lake' && land.create) {
    out.push({ level: 'info', title: land.create.format === 'parquet' ? 'Parquet' : 'JSON', text: land.create.format === 'parquet' ? 'Parquet stores fields in columns: faster and smaller when you search a few fields over a long time, but each event is rebuilt from its fields.' : 'JSON keeps each event as it is; the usual choice for a replay. Parquet is better when you will search a few fields over a long time.' });
  }
  if (f.datatype) out.push({ level: 'info', title: f.datatype.datatype ? `Datatype ${f.datatype.datatype}` : 'No datatype set', text: `${f.datatype.why}${land.kind === 'lake' ? ' Search reads the dataset with it.' : ' Lakehouse parses each event with it.'}` });
  return out;
}

/** A retention in words: 1 year, 2 years, 90 days. */
export function retentionText(days: number): string {
  return days % 365 === 0 ? `${days / 365} ${days === 365 ? 'year' : 'years'}` : `${numText(days)} ${days === 1 ? 'day' : 'days'}`;
}

/** 1.3.123: the retention choices for a new Lake or Lakehouse dataset (Cribl's default is a year). */
export const RETENTION_CHOICES = [
  { key: '365', days: 365, label: '1 year (Cribl\'s default)' },
  { key: '90', days: 90, label: '90 days' },
  { key: '30', days: 30, label: '30 days' },
] as const;

/** One line for logs, the summary and the review. */
export function landText(land: LandTarget): string {
  // 1.3.123: before Start a suffixed name isn't known yet; once the run is made it is in `dataset`.
  const name = land.create?.suffix && !land.create.baseId ? `${land.dataset}_YYYYmmddHH` : land.dataset;
  return land.kind === 'lake'
    ? `Cribl Lake dataset ${name}${land.create ? ' (new)' : ''}${land.datatype ? `, read as ${land.datatype}` : ''}`
    : `Lakehouse dataset ${name}${land.engine ? ` on engine ${land.engine}` : ''}${land.create ? ' (new)' : ''}${land.datatype ? `, datatype ${land.datatype}` : ''}`;
}

/** Searches that show where a landing's events went (dataset, and main for any that missed it). */
export function landChecks(land: LandTarget, earliest: number, latest: number): Array<{ label: string; query: string; earliest: number; latest: number }> {
  const ds = land.dataset;
  const out = [{ label: `Events in ${ds}`, query: `dataset="${ds}" | summarize events=count(), first=min(_time), last=max(_time)`, earliest, latest }];
  if (land.kind === 'lakehouse') out.push({ label: 'Events that went to main instead', query: `dataset="main" | where isnotempty(_dataset_reason) | summarize events=count() by _dataset_reason`, earliest: 0, latest: Math.max(latest, earliest) + 7 * 86_400 });
  return out;
}

/** Where a Stream Replay sends, as a short label: the landing dataset, the Destination, or the Routes. */
export function collectDestination(c: { group?: string; output?: string; land?: LandTarget } | undefined): string | undefined {
  if (c?.land?.dataset) return `${c.land.kind === 'lake' ? 'Lake' : 'Lakehouse'}: ${c.land.dataset}`;
  return c?.output || undefined;
}

/** The Lake Destination a dataset lands through: one already writing to it (not dynamic), else the app's own. */
export function lakeOutputFor(dataset: string, lake: Array<{ id: string; dataset?: string; dynamic?: boolean }> | undefined): string {
  return lake?.find((o) => o.dataset === dataset && !o.dynamic)?.id ?? lakeOutputId(dataset);
}

/** Fills in a landing's Destination from the group's Destinations (raw Stream outputs), when it has none. */
export function withLandOutput(c: CollectConfig, outputs: Array<Record<string, unknown>>): CollectConfig {
  if (!c.land || c.output) return c;
  if (c.land.kind === 'lakehouse') {
    const lh = outputs.filter((o) => o.type === 'cribl_search_engine').map((o) => String(o.id)).sort();
    return { ...c, output: lh[0] ?? '' };
  }
  const lake = outputs.filter((o) => o.type === 'cribl_lake').map((o) => ({ id: String(o.id), dataset: typeof o.destPath === 'string' ? o.destPath : undefined, dynamic: o.dynamicDataset === true }));
  return { ...c, output: lakeOutputFor(c.land.dataset, lake) };
}
