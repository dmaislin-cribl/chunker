// Event breaking for Stream Replay (1.3.91). A Collector cuts each file it reads into events with the
// Event Breaker rulesets on its input (`input.breakerRulesets`); without one, Stream's System Default
// Rule cuts on new lines and caps an event at 51,200 bytes, splitting longer ones. A cut event carries
// `__truncatedBytes` (Cribl's EventBreakerRule.ts); `__isBroken: true` only means a full, broken event.
// Files that hold one JSON object with an array of records, like AWS CloudTrail's {"Records":[…]},
// then arrive as one huge event (or pieces of it) instead of one event per record.
//
// Pure, for tests: the rulesets as Stream lists them (GET /m/<group>/lib/breakers), a guess at what
// the data is from its path, dataset name and Search Datatypes, advice on which ruleset to pick, and
// a verdict on a sample of captured events (shared/api.ts sampleCollect). The app never creates or
// changes anyone else's ruleset: that is the group's configuration, made in Stream under Processing >
// Knowledge > Event Breaker Rules. It only makes its own (chunker_json_array_*, below).

import type { AppRulesetSpec, CollectSource } from './types.js';

export interface BreakerRule {
  name: string;
  /** regex, json, json_array, csv, header, timestamp… */
  type?: string;
  /** A JS expression on the event (e.g. `/CloudTrail/.test(source)`). */
  condition?: string;
  /** json_array: the field that holds the array. */
  jsonArrayField?: string;
  /** The rule's size limit in bytes; missing = Stream's default, 51,200. For json_array, per record. */
  maxEventBytes?: number;
  disabled?: boolean;
}

export interface BreakerRuleset {
  id: string;
  description?: string;
  rules: BreakerRule[];
  /** 1.3.118: the rules as Stream returned them (for a copy). */
  raw?: Array<Record<string, unknown>>;
  /** Stream's library: `cribl` for Cribl's own (read-only), `custom` for the group's. */
  lib?: string;
}

/** Stream's default event size limit (System Default Rule), in bytes. */
export const DEFAULT_MAX_EVENT_BYTES = 51_200;

/**
 * 1.3.110: the limit on the app's own JSON Array rule, Stream's highest (docs: "about 128 MB").
 * A JSON Array rule applies its limit to each record (live 2026-12-20: Cribl's CloudTrail rule at
 * 51,200 bytes gave whole 1-2 KB records from multi-MB files), and no record can be bigger than its
 * file, so at this limit no record is ever cut.
 */
export const RECORD_MAX_EVENT_BYTES = 134_217_728;

/** Where Stream keeps the rulesets, for the advice text. */
export const RULESETS_PLACE = 'Stream > Processing > Knowledge > Event Breaker Rules';

const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);

/** The rulesets from a GET /lib/breakers answer's items (anything unreadable is dropped). */
export function parseRulesets(items: unknown): BreakerRuleset[] {
  if (!Array.isArray(items)) return [];
  const out: BreakerRuleset[] = [];
  for (const it of items as Array<Record<string, unknown>>) {
    const id = str(it?.id);
    if (!id) continue;
    const rules = (Array.isArray(it.rules) ? (it.rules as Array<Record<string, unknown>>) : []).map((r) => ({
      name: str(r?.name) ?? '(unnamed rule)',
      ...(str(r?.type) ? { type: str(r.type) } : {}),
      ...(str(r?.condition) ? { condition: str(r.condition) } : {}),
      ...(str(r?.jsonArrayField) ? { jsonArrayField: str(r.jsonArrayField) } : {}),
      ...(typeof r?.maxEventBytes === 'number' && r.maxEventBytes > 0 ? { maxEventBytes: r.maxEventBytes } : {}),
      ...(r?.disabled === true ? { disabled: true } : {}),
    }));
    out.push({ id, ...(str(it.description) ? { description: str(it.description) } : {}), rules, ...(Array.isArray(it.rules) ? { raw: it.rules as Array<Record<string, unknown>> } : {}), ...(str(it.lib) ? { lib: str(it.lib) } : {}) });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

/** One line per ruleset for the picker: its rules' names. */
export function rulesetSummary(r: BreakerRuleset): string {
  const on = r.rules.filter((x) => !x.disabled);
  if (!on.length) return r.description ?? 'No rules';
  const names = on.slice(0, 4).map((x) => x.name).join(', ');
  return `${on.length === 1 ? '1 rule' : `${on.length} rules`}: ${names}${on.length > 4 ? ', …' : ''}`;
}

export type DataKind = 'cloudtrail' | 'vpcflow' | 'alb' | 'elb' | 'cloudfront' | 'csv' | 'ndjson';

interface KindInfo {
  label: string;
  /** Tests on the lower-cased path, dataset id and Datatype ids. */
  match: RegExp;
  /** The rule that breaks it, in any ruleset. */
  rule: (r: BreakerRule) => boolean;
  /** Ruleset ids Cribl ships for it, best first. */
  shipped: string[];
  /** What to build when the group has nothing for it. */
  build: string;
  /** Stream's default handles it (one event per line). */
  defaultOk?: boolean;
}

const named = (re: RegExp) => (r: BreakerRule) => re.test(r.name);

export const KINDS: Record<DataKind, KindInfo> = {
  cloudtrail: {
    label: 'AWS CloudTrail',
    match: /cloudtrail/,
    rule: (r) => (r.type === 'json_array' && /^records$/i.test(r.jsonArrayField ?? '')) || /cloudtrail/i.test(r.name),
    shipped: ['AWS Ruleset'],
    build: 'a rule of type JSON Array with Array field Records (timestamp field eventTime)',
  },
  vpcflow: { label: 'AWS VPC Flow Logs', match: /vpc[-_ ]?flow|flowlogs|vpcflowlogs/, rule: named(/vpc/i), shipped: ['AWS Ruleset'], build: 'a rule for VPC Flow Logs (one record per line, with the header line skipped)', defaultOk: true },
  alb: { label: 'AWS ALB access logs', match: /elasticloadbalancing.*app\.|(^|[^a-z])alb([^a-z]|$)/, rule: named(/alb/i), shipped: ['AWS Ruleset'], build: 'a rule for ALB access logs', defaultOk: true },
  elb: { label: 'AWS ELB access logs', match: /elasticloadbalancing|(^|[^a-z])elb([^a-z]|$)/, rule: named(/elb/i), shipped: ['AWS Ruleset'], build: 'a rule for ELB access logs', defaultOk: true },
  cloudfront: { label: 'AWS CloudFront logs', match: /cloudfront/, rule: named(/cloudfront/i), shipped: ['AWS Ruleset'], build: 'a rule for CloudFront logs (header lines start with #)', defaultOk: true },
  csv: { label: 'CSV files', match: /\.csv(\.gz)?$|\.csv\//, rule: (r) => r.type === 'csv' || /csv/i.test(r.name), shipped: ['CSV Ruleset'], build: 'a rule of type CSV', defaultOk: false },
  ndjson: { label: 'NDJSON', match: /\.ndjson|\.jsonl/, rule: (r) => r.type === 'json' || /ndjson/i.test(r.name), shipped: ['Cribl'], build: '', defaultOk: true },
};

const ORDER: DataKind[] = ['cloudtrail', 'vpcflow', 'cloudfront', 'alb', 'elb', 'csv', 'ndjson'];

export interface DataHints {
  bucket?: string;
  path?: string;
  /** A Cribl Search dataset the source came from, or a saved Collector's id. */
  name?: string;
  /** Cribl Search Datatype ids. */
  types?: string[];
}

/** What the data looks like from its names, or undefined when nothing says. */
export function guessData(h: DataHints): { kind: DataKind; why: string } | undefined {
  const parts: Array<[string, string]> = [
    ...(h.types ?? []).map((t): [string, string] => [t.toLowerCase(), `its Search Datatype ${t}`]),
    [(h.path ?? '').toLowerCase(), `the path ${h.path}`],
    [(h.name ?? '').toLowerCase(), `the name ${h.name}`],
    [(h.bucket ?? '').toLowerCase(), `the bucket ${h.bucket}`],
  ];
  for (const kind of ORDER) {
    for (const [text, why] of parts) if (text && KINDS[kind].match.test(text)) return { kind, why };
  }
  return undefined;
}

/** The rulesets in the group that can break `kind`, best first (Cribl's own first). */
export function rulesetsFor(kind: DataKind, rulesets: BreakerRuleset[]): BreakerRuleset[] {
  const k = KINDS[kind];
  const can = rulesets.filter((r) => r.rules.some((x) => !x.disabled && k.rule(x)));
  return can.sort((a, b) => rank(a.id, k.shipped) - rank(b.id, k.shipped) || a.id.localeCompare(b.id));
}
const rank = (id: string, shipped: string[]) => (shipped.includes(id) ? shipped.indexOf(id) : shipped.length);

export interface BreakerAdvice {
  level: 'info' | 'warning';
  text: string;
  /** Rulesets to add to the Collector (shown as one button). */
  add?: string[];
  /** A ruleset the app can make for it instead (1.3.92), shown as a button. */
  make?: AppRulesetSpec;
  /** 1.3.110: making it is the better choice (the group's ruleset cuts records), so it comes first. */
  preferMake?: boolean;
}

/** The ruleset to make for a kind of data, when one rule does it. */
const MAKE: Partial<Record<DataKind, AppRulesetSpec>> = { cloudtrail: { arrayField: 'Records', timeField: 'eventTime' } };

export interface AdviceInput extends DataHints {
  group: string;
  /** The Collector's rulesets now. */
  selected: string[];
  /** The group's rulesets (undefined: couldn't be read). */
  rulesets?: BreakerRuleset[];
  /** A saved Collector: the app doesn't change it, so advice says what to change in Stream. */
  saved?: boolean;
  /** The app already makes its own ruleset for this Collector: no further advice. */
  making?: boolean;
  /**
   * 1.3.94: the user keeps each file's array whole (Stream's default breaking), to unroll it in Search
   * with mv-expand and compare with records split at ingest. No ruleset is suggested then.
   */
  keepWhole?: boolean;
}

/**
 * The KQL that unrolls a kept-whole array in Cribl Search, one row per item. A whole event keeps the
 * object as text in _raw, so it is parsed first (checked live with print, 2026-12-19: one row per item).
 */
export function unrollExample(field: string, dataset = '<dataset>'): string {
  const ref = /^[A-Za-z_]\w*$/.test(field) ? `o.${field}` : `o['${field.replace(/'/g, "\\'")}']`;
  return `dataset="${dataset}" | extend o=parse_json(_raw) | extend item=${ref} | mv-expand item | project-away o`;
}

/** Why whole events are a fair choice, and the one thing to watch: Stream's default cut at 51,200 bytes. */
export function keepWholeText(field: string): string {
  return `Each file's object stays one event with its ${field} array inside, broken with Stream's default rule. In Cribl Search, ${unrollExample(field)} turns it into one row per item, so you can compare it with records split at ingest (in Lake, how it partitions; in Lakehouse, which fields get indexed). Stream's default rule cuts an event at 51,200 bytes: a bigger file is cut, and the sample check says so. For bigger files pick a ruleset with a larger Max event bytes.`;
}

/** Advice for the Collector's Event Breakers: which ruleset to pick, and what to watch for. */
export function breakerAdvice(a: AdviceInput): BreakerAdvice[] {
  const out: BreakerAdvice[] = [];
  const guess = guessData(a);
  if (!guess) return out;
  const k = KINDS[guess.kind];
  if (!a.rulesets) {
    out.push({ level: 'info', text: `This looks like ${k.label} (from ${guess.why}). The app couldn't list ${a.group}'s Event Breaker rulesets, so it can't suggest one.` });
    return out;
  }
  const can = rulesetsFor(guess.kind, a.rulesets);
  const chosen = can.filter((r) => a.selected.includes(r.id));
  const ct = guess.kind === 'cloudtrail';
  // 1.3.118: a saved Collector gets the same offers, for this run only (its own Event Breakers stay as they are).
  const make = a.making ? undefined : MAKE[guess.kind];
  const forRun = a.saved ? ` for this run only (Collector ${a.name ?? ''} itself is not changed)`.replace(/ +\)/, ')') : '';
  if (a.making) return out;
  if (a.keepWhole && MAKE[guess.kind]) {
    out.push({ level: 'info', text: `This looks like ${k.label} (from ${guess.why}), kept whole as chosen. ${keepWholeText(MAKE[guess.kind]!.arrayField)}` });
    return out;
  }
  if (!can.length) {
    if (k.defaultOk) return out;
    out.push({
      level: 'warning',
      text: `This looks like ${k.label} (from ${guess.why}), and ${a.group} has no Event Breaker ruleset for it. ${ct ? 'Each CloudTrail file is one JSON object whose Records array holds the events, so Stream\'s default would make one event per file (cut at 51,200 bytes) instead of one per record.' : ''} ${make ? `Let the app make one${forRun} (${k.build}, saved and deployed ${a.saved ? 'at Start' : 'with the Collector at Start'}), or add` : 'Add'} a ruleset with ${k.build} in ${RULESETS_PLACE} for ${a.group}, commit and deploy it, then pick it here.`.replace(/\s+/g, ' ').trim(),
      ...(make ? { make } : {}),
    });
    return out;
  }
  if (!chosen.length) {
    const best = can[0]!;
    const bestRule = best.rules.find((x) => !x.disabled && k.rule(x) && x.type === 'json_array');
    const bestLimit = bestRule ? (bestRule.maxEventBytes ?? DEFAULT_MAX_EVENT_BYTES) : undefined;
    const small = make && bestLimit !== undefined && bestLimit < RECORD_MAX_EVENT_BYTES;
    const how = a.saved
      ? `Collector ${a.name ?? ''} has no ruleset that does. ${small ? `Let the app make its own ruleset, which allows ${RECORD_MAX_EVENT_BYTES.toLocaleString('en-US')} bytes (Stream's highest) per record so no record is ever cut, or use ${best.id}, which cuts records over ${bestLimit!.toLocaleString('en-US')} bytes` : `Use ${best.id}`}${forRun}: the run's copy of the Collector breaks events with it. Or add it to the Collector's Event Breakers in Stream (Data > Sources > Collectors).`.replace(/ +/g, ' ')
      : small
        ? `Let the app make its own ruleset, which allows ${RECORD_MAX_EVENT_BYTES.toLocaleString('en-US')} bytes (Stream's highest) per record so no record is ever cut, or pick ${best.id}, which ${a.group} has but which cuts records over ${bestLimit!.toLocaleString('en-US')} bytes.`
        : `Pick ${best.id}, which ${a.group} has.`;
    out.push({
      level: ct ? 'warning' : 'info',
      text: `This looks like ${k.label} (from ${guess.why}). ${ct ? 'Each CloudTrail file is one JSON object whose Records array holds the events: without a JSON Array rule on Records, Stream makes one event per file (cut at 51,200 bytes). ' : ''}${how}`,
      add: [best.id],
      ...(small ? { make, preferMake: true } : {}),
    });
  }
  // 1.3.110: a JSON Array rule below Stream's highest limit cuts any record bigger than it. Cribl's
  // own rulesets can't be edited, so the fix is the app's ruleset (no record ever cut) or a copy.
  for (const r of chosen) {
    const rule = r.rules.find((x) => !x.disabled && k.rule(x) && x.type === 'json_array');
    const limit = rule ? (rule.maxEventBytes ?? DEFAULT_MAX_EVENT_BYTES) : undefined;
    if (rule && limit! < RECORD_MAX_EVENT_BYTES) {
      const mine = r.id.startsWith('chunker_');
      out.push({
        level: 'warning',
        text: mine
          ? `${r.id} cuts any record over ${limit!.toLocaleString('en-US')} bytes. At Start the app saves it again with ${RECORD_MAX_EVENT_BYTES.toLocaleString('en-US')} bytes, Stream's highest, so no record can be cut.`
          : `${r.id}'s rule ${rule.name} cuts any record over ${limit!.toLocaleString('en-US')} bytes (its Max event bytes). ${make ? `To make sure no record is ever cut, let the app make its own ruleset, which allows ${RECORD_MAX_EVENT_BYTES.toLocaleString('en-US')} bytes (Stream's highest) per record, or` : 'To make sure no record is ever cut,'} copy the ruleset in ${RULESETS_PLACE}${r.id === 'AWS Ruleset' || /^(Cribl|AWS|Azure|Apache|Bro|Cisco|CSV)\b/.test(r.id) ? ' (Cribl\'s own rulesets can\'t be edited)' : ''}, set the rule's Max event bytes to ${RECORD_MAX_EVENT_BYTES.toLocaleString('en-US')} and pick the copy.`,
        ...(make && !mine ? { make } : {}),
      });
    }
  }
  // A rule that only applies when its condition matches: Cribl's CloudTrail rule tests the source.
  for (const r of chosen.length ? chosen : can.slice(0, 1)) {
    const rule = r.rules.find((x) => !x.disabled && k.rule(x));
    const cond = rule?.condition ?? '';
    const m = cond.match(/^\/(.+)\/[a-z]*\.test\(\s*source\s*\)$/);
    if (rule && m) {
      let re: RegExp | undefined;
      try {
        re = new RegExp(m[1]!);
      } catch {
        re = undefined;
      }
      const where = `s3://${a.bucket ?? ''}${a.path ?? ''}`;
      if (re && !re.test(where)) {
        out.push({
          level: 'info',
          text: `${r.id}'s rule ${rule.name} applies only to files whose path matches ${m[0].slice(0, m[0].indexOf('.test'))} (its condition is ${cond}). AWS writes CloudTrail under AWSLogs/<account>/CloudTrail/, so that usually holds; if these files sit elsewhere, ${make ? 'let the app make a ruleset whose rule applies to every file, or ' : ''}copy the ruleset in ${RULESETS_PLACE} with the condition true and pick the copy. The sample check below shows which way it went.`,
          ...(make ? { make } : {}),
        });
      }
    }
  }
  return out;
}

/** A saved Collector's rulesets, from its job (`input.breakerRulesets`). */
export function savedRulesets(job: Record<string, unknown> | undefined): string[] {
  const input = job?.input as Record<string, unknown> | undefined;
  return Array.isArray(input?.breakerRulesets) ? (input.breakerRulesets as unknown[]).filter((x): x is string => typeof x === 'string') : [];
}

// ---- the sample check ----

export interface SampleVerdict {
  events: number;
  /** Events cut at the size limit: `__truncatedBytes` > 0, or (older Leaders) `_raw` filling the limit. */
  broken: number;
  /** The longest `_raw`, in bytes. */
  longest: number;
  /** An array field holding many records inside one event (e.g. Records): its name and the largest count. */
  array?: { field: string; count: number; time?: string };
  /** Events that carry Stream's internal breaker fields at all (`__isBroken`, `__truncatedBytes`). */
  sawInternal: boolean;
  level: 'success' | 'warning' | 'danger' | 'info';
  headline: string;
  lines: string[];
}

const bytes = (s: string) => new TextEncoder().encode(s).length;

/** Fields that usually hold a record's time, most likely first. */
const TIME_FIELDS = ['eventTime', '@timestamp', 'timestamp', 'time', 'eventTimestamp', 'EventTime', 'TimeGenerated', 'createdDateTime', 'created_at', 'date', 'ts'];
/** The record's field that holds its time, when one of the usual names holds a date. */
export function guessTimeField(record: unknown): string | undefined {
  if (!record || typeof record !== 'object') return undefined;
  const r = record as Record<string, unknown>;
  return TIME_FIELDS.find((f) => (typeof r[f] === 'string' && !Number.isNaN(Date.parse(r[f] as string))) || (typeof r[f] === 'number' && (r[f] as number) > 1e9));
}

export function arrayInside(raw: string): { field: string; count: number; time?: string } | undefined {
  const t = raw.trimStart();
  if (!t.startsWith('{')) return undefined;
  let v: unknown;
  try {
    v = JSON.parse(t);
  } catch {
    // Cut at the size limit: no full parse, but the opening tells.
    const m = t.match(/^\{\s*"([A-Za-z_][\w]*)"\s*:\s*\[\s*\{/);
    return m ? { field: m[1]!, count: 0 } : undefined;
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  let best: { field: string; count: number } | undefined;
  for (const [f, x] of Object.entries(v as Record<string, unknown>)) {
    if (Array.isArray(x) && x.length > 1 && x.every((e) => e && typeof e === 'object' && !Array.isArray(e)) && (!best || x.length > best.count)) {
      const time = guessTimeField(x[0]);
      best = { field: f, count: x.length, ...(time ? { time } : {}) };
    }
  }
  return best;
}

/** The time range Check a sample reads (1.3.94). The first chunk is the default; the rest end now. */
export type SampleWindowKey = 'chunk' | '24h' | '7d' | '30d' | 'all';
export const SAMPLE_WINDOWS: Array<{ key: SampleWindowKey; label: string; description: string }> = [
  { key: 'chunk', label: 'The first chunk', description: 'The run\'s first chunk, as Start would read it' },
  { key: '24h', label: 'Last 24 hours', description: 'Ending now' },
  { key: '7d', label: 'Last 7 days', description: 'Ending now' },
  { key: '30d', label: 'Last 30 days', description: 'Ending now' },
  { key: 'all', label: 'All time', description: 'From the oldest file to now' },
];
const WINDOW_SECONDS: Record<Exclude<SampleWindowKey, 'chunk' | 'all'>, number> = { '24h': 86_400, '7d': 7 * 86_400, '30d': 30 * 86_400 };

/**
 * 1.3.115 Ignore event time: the window ends this far in the future, so events stamped with the time
 * they were read (a ruleset that doesn't read their own time) still pass Stream's time filter. Live on
 * demo (1.3.95): with latest in the future every such event came through.
 */
export const IGNORE_TIME_AHEAD_SECONDS = 3600;

/** The [earliest, latest) a sample reads, in seconds. All time starts at 0, which Stream takes as the epoch (live, 2026-12-19). */
export function sampleWindow(key: SampleWindowKey, firstChunk: { earliest: number; latest: number }, nowSec: number, ignoreTime = false): { earliest: number; latest: number; label: string } {
  const label = SAMPLE_WINDOWS.find((w) => w.key === key)?.label ?? 'The first chunk';
  const w = key === 'chunk' ? { ...firstChunk } : key === 'all' ? { earliest: 0, latest: nowSec } : { earliest: nowSec - WINDOW_SECONDS[key], latest: nowSec };
  if (!ignoreTime) return { ...w, label };
  return { earliest: w.earliest, latest: nowSec + IGNORE_TIME_AHEAD_SECONDS, label: `${label}, ignoring event time` };
}

/** Text that says a Worker was restarting its processes (right after a deploy; live on demo, 2026-12-20). */
export const isRestarting = (text?: string) => /down processes|connection with worker .*lost/i.test(text ?? '');

/** What the sample check knows besides the events: the rules picked, and the Preview job's own report. */
export interface SampleContext {
  selected: string[];
  group: string;
  maxEvents: number;
  /** The Preview job after the capture (shared/api.ts sampleCollect). */
  job?: { state: string; tasks?: { failed?: number; inFlight?: number; finished?: number; count?: number }; events?: number; bytes?: number; discovered?: number; read?: number; filtered?: number; reason?: string };
  /** The job's task errors, as text. */
  errors?: string;
  /** What to do about the errors (collectErrorAdvice), when known. */
  advice?: string;
  /** The window the sample read, as words ("the first chunk", "all time"). */
  windowLabel?: string;
  /** The user keeps arrays whole on purpose (AdviceInput.keepWhole): an array inside an event is expected. */
  keepWhole?: boolean;
  /** 1.3.110: the size limit of the rule that breaks these events (ruleLimit); missing = Stream's default. */
  limit?: number;
  /** 1.3.115: the ruleset Start makes, when this sample ran without it (it isn't in Stream yet). */
  making?: AppRulesetSpec;
  /** 1.3.115 Ignore event time: when the sample started (seconds); events with _time from then on got the time they were read. */
  readSince?: number;
}

/** The lowest Max event bytes among the picked rulesets' JSON Array rules (the app's own: Stream's highest). */
export function ruleLimit(selected: string[], rulesets: BreakerRuleset[] | undefined, making?: boolean): number | undefined {
  if (making) return RECORD_MAX_EVENT_BYTES;
  const rules = selected.flatMap((id) => rulesets?.find((r) => r.id === id)?.rules ?? []).filter((x) => !x.disabled && x.type === 'json_array');
  return rules.length ? Math.min(...rules.map((x) => x.maxEventBytes ?? DEFAULT_MAX_EVENT_BYTES)) : undefined;
}

/**
 * Why a sample came back empty, from the job's own report (1.3.94). Live: a role the Workers can't
 * assume fails the job with AWS's AssumeRole message; a window with no files finds 0; a job still
 * reading when the capture ended has bytes but no events yet.
 */
function noEvents(ctx: SampleContext): Pick<SampleVerdict, 'level' | 'headline' | 'lines'> {
  const j = ctx.job;
  const win = ctx.windowLabel ?? 'the window';
  const failed = !!j && (j.state === 'failed' || (j.tasks?.failed ?? 0) > 0);
  if (failed || (ctx.errors && !j?.bytes)) {
    const lines = [ctx.errors ? `Stream said: ${ctx.errors}` : `The Preview job ${j?.state ?? 'failed'}${j?.reason ? `: ${j.reason}` : ''}.`];
    if (ctx.advice) lines.push(ctx.advice);
    lines.push('Event breaking can\'t be checked until the Workers can read the files. Check access below runs the same test without reading data.');
    return { level: 'danger', headline: 'The Collector couldn\'t read the files', lines };
  }
  if (j && j.discovered === 0 && (j.state === 'finished' || (j.tasks?.inFlight ?? 0) === 0)) {
    return { level: 'warning', headline: `No files in ${win}`, lines: [`The Preview job found no files to read in ${win}. Pick a wider window under Sample window (All time reads from the oldest file), or check the path.`] };
  }
  if (j && (j.filtered ?? 0) > 0 && !j.events && ctx.making) {
    const id = appRulesetId(ctx.making);
    return { level: 'info', headline: `The sample ran without ${id}`, lines: [
      `Stream made ${(j.read ?? j.filtered ?? 0).toLocaleString('en-US')} events and dropped ${(j.filtered ?? 0).toLocaleString('en-US')} of them as outside ${win}. Without ${id}, which isn't in Stream until Start saves and deploys it, each event got the time it was read, after the window.`,
      `${id} ${ctx.making.timeField ? `takes each event's time from ${ctx.making.timeField}` : 'looks for a time at the start of each item'}, so the run keeps them. To see it work now, press Test with the new ruleset; to see what breaking makes without it, turn on Ignore event time.`,
    ] };
  }
  if (j && (j.filtered ?? 0) > 0 && !j.events) {
    return { level: 'warning', headline: 'Events read, but all outside the window', lines: [`The breakers made ${(j.read ?? j.filtered ?? 0).toLocaleString('en-US')} events and Stream dropped ${(j.filtered ?? 0).toLocaleString('en-US')} of them as outside ${win}. That happens when the ruleset doesn't read each event's own time, so it gets the time it was read. Pick a ruleset that sets _time (Cribl's own NDJSON, what Lake writes, needs the Cribl ruleset; the app adds it for Lake Collectors that name none), or turn on Ignore event time to see the events anyway.`] };
  }
  if (j && (j.bytes ?? 0) > 0) {
    return { level: 'warning', headline: 'Files read, but no events yet', lines: [`The Preview job read ${(j.bytes ?? 0).toLocaleString('en-US')} bytes${j.discovered ? ` from ${j.discovered.toLocaleString('en-US')} files` : ''}${j.events !== undefined ? ` and reported ${j.events.toLocaleString('en-US')} events` : ''}, but none reached the capture in time. Check again, or open the Debug log to see each step.`] };
  }
  return { level: 'info', headline: 'No events came back', lines: [`The Preview job read nothing in ${win} before the capture ended. Pick a wider window under Sample window, or open the Debug log to see what Stream reported.`] };
}

/** What a sample of captured events says about the Collector's event breaking. */
export function sampleVerdict(events: Array<Record<string, unknown>>, ctx: SampleContext): SampleVerdict {
  let broken = 0;
  let longest = 0;
  let sawInternal = false;
  let array: { field: string; count: number; time?: string } | undefined;
  for (const e of events) {
    if ('__isBroken' in e || '__truncatedBytes' in e) sawInternal = true;
    // 1.3.94: __isBroken true is a normal, fully broken event (Cribl source); only a truncation means cut.
    const rawBytes = typeof e._raw === 'string' ? bytes(e._raw) : 0;
    if ((typeof e.__truncatedBytes === 'number' && e.__truncatedBytes > 0) || (e.__isBroken === true && rawBytes >= (ctx.limit ?? DEFAULT_MAX_EVENT_BYTES))) broken++;
    const raw = typeof e._raw === 'string' ? e._raw : undefined;
    if (raw !== undefined) {
      longest = Math.max(longest, bytes(raw));
      const a = arrayInside(raw);
      if (a && (!array || a.count > array.count)) array = a;
    }
  }
  const n = events.length;
  const lines: string[] = [];
  const rules = ctx.selected.length ? `the ruleset${ctx.selected.length === 1 ? '' : 's'} ${ctx.selected.join(', ')}` : 'Stream\'s default rule (no ruleset picked)';
  if (!n) return { events: 0, broken: 0, longest: 0, sawInternal, ...noEvents(ctx) };
  lines.push(`${n.toLocaleString('en-US')} event${n === 1 ? '' : 's'} captured${n >= ctx.maxEvents ? ' (the most it takes)' : ''}, broken with ${rules}. The longest is ${longest.toLocaleString('en-US')} bytes.`);
  let level: SampleVerdict['level'] = 'success';
  let headline = 'Events look right';
  const own = ctx.making ? appRulesetId(ctx.making) : undefined;
  if (array && ctx.making && !ctx.making.lines && array.field === ctx.making.arrayField) {
    // 1.3.115: the sample ran without the app's ruleset (not in Stream yet), so the array is expected.
    level = 'info';
    headline = `Without ${own}, each event holds the ${array.field} array`;
    lines.push(`As expected: this sample ran without ${own}, which isn't in Stream until Start saves it. It makes one event per item of ${array.field}${array.count ? ` (here up to ${array.count.toLocaleString('en-US')} per file)` : ''}. Test with the new ruleset checks it for real.`);
  } else if (array && ctx.keepWhole) {
    level = 'info';
    headline = `Each event holds its ${array.field} array, as chosen`;
    lines.push(`At least one event is a whole object with a ${array.field} array${array.count ? ` of ${array.count.toLocaleString('en-US')} records` : ''} inside, which is what keeping it whole means. In Cribl Search, ${unrollExample(array.field)} gives one row per item.`);
  } else if (array) {
    level = 'danger';
    headline = `Each event holds a ${array.field} array`;
    lines.push(`At least one event is a whole JSON object with a ${array.field} array${array.count ? ` of ${array.count.toLocaleString('en-US')} records` : ''} inside, so the records weren't split into their own events. Pick a ruleset with a JSON Array rule on ${array.field} (Cribl's AWS Ruleset does this for CloudTrail's Records), or add one in ${RULESETS_PLACE} for ${ctx.group}.`);
  }
  if (broken && own) {
    if (level === 'success') { level = 'info'; headline = `Without ${own}, ${broken.toLocaleString('en-US')} event${broken === 1 ? ' was' : 's were'} cut`; }
    lines.push(`${broken.toLocaleString('en-US')} event${broken === 1 ? ' was' : 's were'} cut by Stream's default rule at ${DEFAULT_MAX_EVENT_BYTES.toLocaleString('en-US')} bytes. ${own} allows up to ${RECORD_MAX_EVENT_BYTES.toLocaleString('en-US')} bytes per record.`);
  } else if (broken) {
    if (level === 'success' || level === 'info') { level = 'warning'; headline = 'Some events were cut'; }
    lines.push(`${broken.toLocaleString('en-US')} event${broken === 1 ? ' was' : 's were'} longer than the ruleset's size limit and cut (Stream marks them __truncatedBytes). ${ctx.limit ? `The rule's limit is ${ctx.limit.toLocaleString('en-US')} bytes` : `Stream's default limit is ${DEFAULT_MAX_EVENT_BYTES.toLocaleString('en-US')} bytes`}; raise Max event bytes on the rule (up to ${RECORD_MAX_EVENT_BYTES.toLocaleString('en-US')}), or break the file differently.`);
  } else if (!array && !ctx.limit && longest >= DEFAULT_MAX_EVENT_BYTES * 0.98) {
    if (level === 'success') { level = 'warning'; headline = 'Events reach the size limit'; }
    lines.push(`The longest event is at Stream's default limit of ${DEFAULT_MAX_EVENT_BYTES.toLocaleString('en-US')} bytes, which usually means it was cut.`);
  }
  if (ctx.readSince !== undefined) {
    const late = events.filter((e) => typeof e._time === 'number' && e._time >= ctx.readSince!).length;
    if (late) {
      if (level === 'success') { level = 'warning'; headline = 'Events got the time they were read'; }
      lines.push(`${late === n ? 'Every event' : `${late.toLocaleString('en-US')} of ${n.toLocaleString('en-US')} events`} got the time ${late === 1 ? 'it was' : 'they were'} read, not ${late === 1 ? 'its' : 'their'} own: ${ctx.making ? `this sample ran without ${appRulesetId(ctx.making)}, which ${ctx.making.timeField ? `takes the time from ${ctx.making.timeField}` : 'looks for a time in each item'}` : 'the ruleset doesn\'t read it'}. A run drops such events as outside its chunks.`);
    } else lines.push('Each event kept its own time (none got the time it was read).');
  }
  if (!sawInternal && level === 'success') lines.push('Stream didn\'t include its internal fields in the capture, so cut events can\'t be told apart; the sizes above still say a lot.');
  return { events: n, broken, longest, array, sawInternal, level, headline, lines };
}

// ---- a ruleset the app makes (1.3.92) ----
//
// For data that needs a JSON Array split Stream's group doesn't have (or whose condition won't match),
// the app can make its own ruleset with one rule: JSON Array on `arrayField`, condition `true`, the
// timestamp from `timeField`. Shaped like Cribl's own AWS CloudTrail rule (live, 2026-12-19). Its id
// starts with the app's prefix, so the app's write guards apply, and it is saved, committed and
// deployed with the Collector at Start: only the app's own files, never anyone else's changes.

const slug = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30) || 'x';

/** The id of the ruleset the app makes for a spec. */
export function appRulesetId(spec: AppRulesetSpec): string {
  if (spec.copyOf) return `chunker_${slug(spec.copyOf.from)}_large${spec.copyOf.opened?.length ? `_${rulesHash([...spec.copyOf.opened].sort())}` : ''}`;
  if (spec.lines) return 'chunker_lines_large';
  return `chunker_json_array_${slug(spec.arrayField)}${spec.timeField ? `_${slug(spec.timeField)}` : ''}`;
}

/** Field names a JSON Array rule takes (plain names or dotted paths). */
export const FIELD_NAME = /^[A-Za-z_][\w]*(\.[A-Za-z_][\w]*)*$/;

export function rulesetSpecProblem(spec: AppRulesetSpec): string | undefined {
  if (spec.copyOf) return spec.copyOf.rules.length ? undefined : `${spec.copyOf.from} has no rules to copy.`;
  if (spec.lines) return undefined;
  if (!FIELD_NAME.test(spec.arrayField)) return 'The array field must be a field name, like Records.';
  if (spec.timeField && !FIELD_NAME.test(spec.timeField)) return 'The time field must be a field name, like eventTime.';
  return undefined;
}

/** The ruleset body the app saves (POST/PATCH /m/<group>/lib/breakers). */
export function buildAppRuleset(spec: AppRulesetSpec): Record<string, unknown> {
  if (spec.copyOf) {
    const c = spec.copyOf;
    return {
      id: appRulesetId(spec),
      lib: 'custom',
      description: `Made by the Chunker app for Stream Replay: a copy of ${c.from} with every rule's Max event bytes at ${RECORD_MAX_EVENT_BYTES.toLocaleString('en-US')}${c.opened?.length ? ` and ${c.opened.join(', ')} applying to every file` : ''}.`,
      tags: 'chunker',
      // Cribl's own rules may leave `type` out (regex is the default), but Stream requires it on a custom ruleset (live, 2026-12-21).
      rules: c.rules.map((r) => ({ ...r, type: typeof r.type === 'string' && r.type ? r.type : 'regex', maxEventBytes: RECORD_MAX_EVENT_BYTES, ...(c.opened?.includes(String(r.name)) ? { condition: 'true' } : {}) })),
    };
  }
  if (spec.lines) {
    return {
      id: appRulesetId(spec),
      lib: 'custom',
      description: `Made by the Chunker app for Stream Replay: one event per line, up to ${RECORD_MAX_EVENT_BYTES.toLocaleString('en-US')} bytes each.`,
      tags: 'chunker',
      rules: [{
        name: 'Large lines',
        condition: 'true',
        type: 'regex',
        timestampAnchorRegex: '/^/',
        timestamp: { type: 'auto', length: 150 },
        timestampTimezone: 'utc',
        maxEventBytes: RECORD_MAX_EVENT_BYTES,
        eventBreakerRegex: '/[\\n\\r]+(?!\\s)/',
        disabled: false,
      }],
    };
  }
  return {
    id: appRulesetId(spec),
    lib: 'custom',
    description: `Made by the Chunker app for Stream Replay: one event per item of ${spec.arrayField}.`,
    tags: 'chunker',
    rules: [{
      name: `JSON Array ${spec.arrayField}`,
      condition: 'true',
      type: 'json_array',
      timestampAnchorRegex: '/^/',
      timestamp: { type: 'auto', length: 150 },
      timestampTimezone: 'utc',
      maxEventBytes: RECORD_MAX_EVENT_BYTES,
      jsonExtractAll: false,
      eventBreakerRegex: '/[\\n\\r]+(?!\\s)/',
      jsonArrayField: spec.arrayField,
      ...(spec.timeField ? { jsonTimeField: spec.timeField } : {}),
      disabled: false,
    }],
  };
}

/** The saved ruleset already does what the app wants (compares the rules, not descriptions). */
export function sameRuleset(have: Record<string, unknown> | undefined, want: Record<string, unknown>): boolean {
  if (!have) return false;
  const key = (r: Record<string, unknown>) => JSON.stringify((Array.isArray(r.rules) ? (r.rules as Array<Record<string, unknown>>) : []).map((x) => [x.type, x.condition, x.jsonArrayField, x.jsonTimeField ?? null, x.maxEventBytes, x.disabled === true]));
  return key(have) === key(want);
}

/** Stream's file for a group's rulesets. */
// 1.3.110: only the group's own local file, where Stream saves custom rulesets. Cribl's shipped
// default/cribl/breakers.yml can be uncommitted after an upgrade (live on demo, 2026-12-20); it is
// another file, so it never holds a run or goes into the app's commit.
export const isBreakersFile = (path: string) => /(^|\/)local\/cribl\/breakers\.yml$/.test(path);

/** The JSON Array ruleset the app makes for this source: an S3 bucket's, or (1.3.118) a saved Collector's run. */
export function ownRuleset(source: CollectSource): AppRulesetSpec | undefined {
  return source.kind === 'lake' ? undefined : source.newRuleset;
}

/**
 * The rulesets on the Collector the app saves for an S3 source, or (1.3.118) those a saved Collector's
 * runs use instead of its own: the app's own first, then the picked ones. Empty: none (S3) or the
 * Collector's own (saved).
 */
export function collectorRulesets(source: CollectSource): string[] {
  if (source.kind === 'lake') return [];
  const own = source.newRuleset ? [appRulesetId(source.newRuleset)] : [];
  return [...own, ...(source.breakerRulesets ?? []).filter((r) => !own.includes(r))];
}

/** A short hash for Collector ids (FNV-1a). */
export function rulesHash(ids: string[]): string {
  let h = 0x811c9dc5;
  const t = ids.join('|');
  for (let i = 0; i < t.length; i++) {
    h ^= t.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36).slice(0, 6);
}

/** What the ruleset the app would make does to the sample: the records one event held. */
export function splitPreview(events: Array<Record<string, unknown>>, spec: AppRulesetSpec): number | undefined {
  if (spec.lines) return undefined;
  if (spec.copyOf) {
    const f = spec.copyOf.rules.find((r) => r.type === 'json_array' && r.disabled !== true && typeof r.jsonArrayField === 'string')?.jsonArrayField;
    return typeof f === 'string' ? splitPreview(events, { arrayField: f }) : undefined;
  }
  let n = 0;
  let seen = false;
  for (const e of events) {
    if (typeof e._raw !== 'string') continue;
    let v: unknown;
    try {
      v = JSON.parse(e._raw);
    } catch {
      continue;
    }
    let x: unknown = v;
    for (const k of spec.arrayField.split('.')) x = x && typeof x === 'object' ? (x as Record<string, unknown>)[k] : undefined;
    if (Array.isArray(x)) {
      seen = true;
      n += x.length;
    }
  }
  return seen ? n : undefined;
}

/** What the app's ruleset does, in a few words (logs, approval lines, plans). */
export function rulesetWhat(spec: AppRulesetSpec): string {
  const max = RECORD_MAX_EVENT_BYTES.toLocaleString('en-US');
  if (spec.copyOf) return `a copy of ${spec.copyOf.from} (${spec.copyOf.rules.length} rule${spec.copyOf.rules.length === 1 ? '' : 's'}) with every rule's Max event bytes at ${max}${spec.copyOf.opened?.length ? `, and ${spec.copyOf.opened.join(', ')} applying to every file` : ''}`;
  return spec.lines
    ? `one event per line, up to ${max} bytes each`
    : `one event per item of ${spec.arrayField}${spec.timeField ? `, with each event's time from ${spec.timeField}` : ''}, up to ${max} bytes each`;
}

export interface AutoInput extends DataHints {
  /** The rulesets the run breaks with now (picked, or a saved Collector's own). */
  selected: string[];
  rulesets?: BreakerRuleset[];
  /** The latest sample's verdict, when it ran without an app ruleset. */
  verdict?: SampleVerdict;
  keepWhole?: boolean;
}

/** Cribl's own rulesets (shipped, read-only). */
export const isShippedRuleset = (r: Pick<BreakerRuleset, 'id' | 'lib'>) => r.lib === 'cribl' || /^(Cribl|AWS|Azure|Apache|Bro|Cisco|CSV|Palo Alto|Fortinet|Zscaler|Google|Microsoft)\b/.test(r.id);

/** The rule's condition tests the file path (`/x/.test(source)`) and the path doesn't match it. */
function conditionMisses(cond: string | undefined, where: string | undefined): boolean {
  const m = (cond ?? '').match(/^\/(.+)\/[a-z]*\.test\(\s*source\s*\)$/);
  if (!m || where === undefined) return false;
  try {
    return !new RegExp(m[1]!).test(where);
  } catch {
    return false;
  }
}

/**
 * 1.3.118: a copy of `r` with every rule at Stream's highest Max event bytes; rules that break `kind`
 * but whose condition misses the files (e.g. Cribl's CloudTrail rule wants CloudTrail in the path)
 * apply to every file instead. `why` says what changed, for the notice.
 */
export function copyRuleset(r: BreakerRuleset, opts: { where?: string; rule?: (x: BreakerRule) => boolean } = {}): { spec: AppRulesetSpec; changes: string[] } {
  const raw = r.raw ?? r.rules.map((x) => ({ ...x }));
  const opened = r.rules.filter((x) => !x.disabled && (opts.rule ? opts.rule(x) : true) && conditionMisses(x.condition, opts.where)).map((x) => x.name);
  const small = r.rules.filter((x) => !x.disabled && (x.maxEventBytes ?? DEFAULT_MAX_EVENT_BYTES) < RECORD_MAX_EVENT_BYTES);
  const changes = [
    ...(small.length ? [`raised Max event bytes from ${[...new Set(small.map((x) => (x.maxEventBytes ?? DEFAULT_MAX_EVENT_BYTES).toLocaleString('en-US')))].join(' / ')} to ${RECORD_MAX_EVENT_BYTES.toLocaleString('en-US')} on ${small.length === r.rules.length ? 'every rule' : small.map((x) => x.name).join(', ')}`] : []),
    ...(opened.length ? [`made ${opened.join(', ')} apply to every file (${opened.length === 1 ? 'its condition doesn\'t' : 'their conditions don\'t'} match ${opts.where})`] : []),
  ];
  return { spec: { arrayField: '', copyOf: { from: r.id, rules: raw, ...(opened.length ? { opened } : {}) } }, changes };
}

const ruleLimitOf = (x: BreakerRule) => x.maxEventBytes ?? DEFAULT_MAX_EVENT_BYTES;

/**
 * 1.3.118: the ruleset the app uses by itself, so nobody needs to know Stream's limits up front.
 * It prefers the group's own ruleset for the data (Cribl's AWS Ruleset for CloudTrail); when that
 * ruleset cuts events below Stream's highest limit (Cribl's are read-only, and the app never edits
 * anyone else's), it copies it with the limit raised. With nothing to copy it makes its own: a JSON
 * Array rule for records in an array, or one event per line for big single events.
 *  - A sample, when there is one: whole arrays of records, or events cut at the size limit.
 *  - Otherwise the names (CloudTrail, CSV): the group's ruleset for that kind of data.
 * `pick`: an existing ruleset already right (at Stream's highest), to select as it is.
 * Undefined when what the run uses is right (or files are kept whole).
 */
export type AutoChoice = { make: AppRulesetSpec } | { pick: string; why: string };

export function autoRuleset(a: AutoInput): AutoChoice | undefined {
  if (a.keepWhole) return undefined;
  const list = a.rulesets ?? [];
  const where = a.bucket !== undefined || a.path !== undefined ? `s3://${a.bucket ?? ''}${a.path ?? ''}` : undefined;
  const chosen = list.filter((r) => a.selected.includes(r.id));
  const copy = (r: BreakerRuleset, why: string, rule?: (x: BreakerRule) => boolean): AutoChoice => {
    const c = copyRuleset(r, { where, rule });
    return { make: { ...c.spec, auto: `${why}. ${r.id}${isShippedRuleset(r) ? ' is Cribl\'s own and can\'t be edited' : ' isn\'t the app\'s to edit'}, so the app copies it and ${c.changes.join(', and ') || 'keeps its rules as they are'}` } };
  };
  const v = a.verdict;
  if (v?.array && FIELD_NAME.test(v.array.field)) {
    const f = v.array.field;
    const why = `the sample shows each event holds a ${f} array${v.array.count ? ` of up to ${v.array.count.toLocaleString('en-US')} records` : ''}`;
    const splits = (x: BreakerRule) => x.type === 'json_array' && x.jsonArrayField === f && !x.disabled;
    const best = [...list].sort((x, y) => Number(isShippedRuleset(y)) - Number(isShippedRuleset(x))).find((r) => r.rules.some(splits));
    if (best) return copy(best, why, splits);
    return { make: { arrayField: f, ...(v.array.time ? { timeField: v.array.time } : {}), auto: `${why}, and ${a.selected.length ? 'no ruleset in use' : 'nothing in the group'} splits it, so the app makes one` } };
  }
  if (v && v.events && (v.broken || v.longest >= DEFAULT_MAX_EVENT_BYTES * 0.98)) {
    const why = `the sample shows ${v.broken ? `${v.broken.toLocaleString('en-US')} event${v.broken === 1 ? '' : 's'} cut` : 'events'} at the size limit`;
    const first = chosen.find((r) => r.rules.some((x) => !x.disabled && ruleLimitOf(x) < RECORD_MAX_EVENT_BYTES));
    if (first) return copy(first, why);
    return { make: { arrayField: '', lines: true, auto: `${why}, so the app makes a ruleset that allows ${RECORD_MAX_EVENT_BYTES.toLocaleString('en-US')} bytes per event` } };
  }
  const guess = guessData(a);
  if (!guess) return undefined;
  const k = KINDS[guess.kind];
  if (k.defaultOk) return undefined;
  const why = `this looks like ${k.label} (from ${guess.why})`;
  const fits = (r: BreakerRuleset) => r.rules.some((x) => !x.disabled && k.rule(x));
  const good = (r: BreakerRuleset) => r.rules.filter((x) => !x.disabled && k.rule(x)).every((x) => ruleLimitOf(x) >= RECORD_MAX_EVENT_BYTES && !conditionMisses(x.condition, where));
  const inUse = chosen.filter(fits);
  if (inUse.some(good)) return undefined;
  if (inUse.length) return copy(inUse[0]!, `${why}, and ${inUse[0]!.id} cuts records over ${Math.min(...inUse[0]!.rules.filter((x) => !x.disabled && k.rule(x)).map(ruleLimitOf)).toLocaleString('en-US')} bytes`, (x) => k.rule(x));
  const can = rulesetsFor(guess.kind, list);
  const ready = can.find(good);
  if (ready) return { pick: ready.id, why: `${why}, and ${ready.id} in the group breaks it with no limit to raise` };
  if (can.length) return copy(can[0]!, `${why}, and ${can[0]!.id} breaks it`, (x) => k.rule(x));
  const make = MAKE[guess.kind];
  return make ? { make: { ...make, auto: `${why}, and nothing in the group splits its records, so the app makes a ruleset that does` } } : undefined;
}

/** 1.3.118: the source with the app's choice applied (its own ruleset, or a ruleset of the group picked first). */
export function applyAuto<S extends Exclude<CollectSource, { kind: 'lake' }>>(s: S, c: AutoChoice): S {
  if ('make' in c) return { ...s, newRuleset: c.make };
  return { ...s, breakerRulesets: [c.pick, ...(s.breakerRulesets ?? []).filter((r) => r !== c.pick)], autoPick: { id: c.pick, why: c.why } };
}

/** 1.3.118: the source after the user said no to the app's choice (remembered: it won't choose again). */
export function declineAuto<S extends Exclude<CollectSource, { kind: 'lake' }>>(s: S): S {
  const { newRuleset, autoPick, ...rest } = s;
  const keepOwn = newRuleset && !newRuleset.auto ? { newRuleset } : {};
  const rules = autoPick ? (s.breakerRulesets ?? []).filter((r) => r !== autoPick.id) : s.breakerRulesets;
  return { ...(rest as S), ...keepOwn, breakerRulesets: rules?.length ? rules : undefined, noAutoRuleset: true };
}
