// Large records on Search v1 datasets (1.3.153). On v1, a dataset's "Datatypes" are Event Breaker
// rulesets (`breakerRulesets`, GET /m/default_search/lib/breakers), the same library as Stream's, so
// a rule can allow up to 134,217,728 bytes (RECORD_MAX_EVENT_BYTES). Cribl's shipped Search rulesets
// cut far lower (read live on demo, 2026-12-23): AWS Datatypes' AWS CloudTrail rule (type
// aws_cloudtrail, `/CloudTrail/.test(source)`) at 512,000, AWS WAF at 51,200, Azure Datatypes'
// Network Security Group (json_array records) at 51,200, and nothing for Event Hubs files
// (`{"records": [...]}`). Cribl's rulesets can't be edited, so the app makes its own two, which only
// it writes (chunker_ ids): a copy of AWS Datatypes with every rule raised, and one for records arrays.
// Pure: the API writes them (CriblData.saveSearchRuleset) only on a confirmed save.

import { numText } from '../text.js';
import {
  arrayInside, buildAppRuleset, copyRuleset, DEFAULT_MAX_EVENT_BYTES, guessData, parseRulesets, RECORD_MAX_EVENT_BYTES, ruleLimitOf, sameRuleset,
  type BreakerRule, type BreakerRuleset,
} from '../stream/breakers.js';

/** Search's default v1 ruleset (a dataset with no breakerRulesets uses it). */
export const SEARCH_DEFAULT_RULESET = 'Cribl Search';
/** Cribl's shipped AWS and Azure Search rulesets. */
export const SEARCH_AWS_SHIPPED = 'AWS Datatypes';
export const SEARCH_AZURE_SHIPPED = 'Azure Datatypes';
/** The app's copy of AWS Datatypes, every rule at RECORD_MAX_EVENT_BYTES (types kept: aws_cloudtrail splits Records). */
export const SEARCH_AWS_LARGE = 'chunker_search_aws_large';
/** The app's records ruleset: json_array rules on `records` (Event Hubs, Azure diagnostic logs) and `Records` (CloudTrail-shaped files). */
export const SEARCH_RECORDS_LARGE = 'chunker_search_records_large';
export const SEARCH_APP_RULESETS: readonly string[] = [SEARCH_AWS_LARGE, SEARCH_RECORDS_LARGE];

/** Conditions on the start of each file (the rule's filter sees `_raw`); unproven live, so the Search default stays last. */
export const RECORDS_CONDITION = '/^\\s*\\{\\s*"records"\\s*:\\s*\\[/.test(_raw)';
export const CLOUDTRAIL_RECORDS_CONDITION = '/^\\s*\\{\\s*"Records"\\s*:\\s*\\[/.test(_raw)';

export type SearchRecordKind = 'cloudtrail' | 'records';

export interface RecordHints {
  /** Dataset id, its bucket path(s), its Search datatypes (v2) or rulesets (v1), and a sample event's _raw. */
  id?: string;
  paths?: string[];
  datatypes?: string[];
  rulesets?: string[];
  sample?: string;
}

const EVENT_HUBS = /event[-_ ]?hubs?|insights-logs|insights-activity|azure[-_ ]?diag|azure[-_ ]?monitor/i;

/** CloudTrail or Event Hubs data, from the names or a sample; undefined when nothing says. */
export function searchRecordKind(h: RecordHints): { kind: SearchRecordKind; why: string } | undefined {
  const arr = h.sample ? arrayInside(h.sample) : undefined;
  if (arr?.field === 'Records') return { kind: 'cloudtrail', why: 'the sample holds a Records array' };
  if (arr?.field === 'records') return { kind: 'records', why: 'the sample holds a records array' };
  const types = [...(h.datatypes ?? []), ...(h.rulesets ?? []).filter((r) => !SEARCH_APP_RULESETS.includes(r))];
  const guess = guessData({ name: h.id, path: (h.paths ?? []).join(' '), types });
  if (guess?.kind === 'cloudtrail') return { kind: 'cloudtrail', why: `it looks like AWS CloudTrail (from ${guess.why})` };
  const named: Array<[string | undefined, string]> = [...types.map((t): [string, string] => [t, `its datatype ${t}`]), [h.id, `the name ${h.id}`], ...(h.paths ?? []).map((p): [string, string] => [p, `the path ${p}`])];
  const hit = named.find(([t]) => t && EVENT_HUBS.test(t));
  if (hit) return { kind: 'records', why: `it looks like Event Hubs data (from ${hit[1]})` };
  return undefined;
}

/** The rulesets a v1 dataset should break with for `kind`, best first, ending with Search's default. */
export function largeRulesetIds(kind: SearchRecordKind, haveAws = true): string[] {
  return kind === 'cloudtrail'
    ? [...(haveAws ? [SEARCH_AWS_LARGE] : []), SEARCH_RECORDS_LARGE, SEARCH_DEFAULT_RULESET]
    : [SEARCH_RECORDS_LARGE, SEARCH_DEFAULT_RULESET];
}

const RULE_TIME = { timestampAnchorRegex: '/^/', timestamp: { type: 'auto', length: 150 }, timestampTimezone: 'utc', eventBreakerRegex: '/[\\n\\r]+(?!\\s)/' };

/** The body of chunker_search_records_large. */
export function recordsLargeBody(): Record<string, unknown> {
  const rule = (name: string, condition: string, field: string, time: string) => ({
    name, condition, type: 'json_array', ...RULE_TIME, maxEventBytes: RECORD_MAX_EVENT_BYTES, jsonExtractAll: true, jsonArrayField: field, jsonTimeField: time, disabled: false,
  });
  return {
    id: SEARCH_RECORDS_LARGE,
    lib: 'custom',
    description: `Made by the Chunker app for Search datasets: one event per item of a records array (Event Hubs, Azure diagnostic logs) or a Records array (CloudTrail), up to ${numText(RECORD_MAX_EVENT_BYTES)} bytes each.`,
    tags: 'chunker',
    rules: [
      rule('Event Hubs records', RECORDS_CONDITION, 'records', 'time'),
      rule('CloudTrail Records', CLOUDTRAIL_RECORDS_CONDITION, 'Records', 'eventTime'),
    ],
  };
}

/** The body of chunker_search_aws_large, a copy of Cribl's AWS Datatypes with every rule at RECORD_MAX_EVENT_BYTES. */
export function awsLargeBody(shipped: BreakerRuleset): Record<string, unknown> {
  const { spec } = copyRuleset(shipped);
  return { ...buildAppRuleset(spec, { for: 'search' }), id: SEARCH_AWS_LARGE };
}

export interface RulesetWrite {
  id: string;
  body: Record<string, unknown>;
  /** POST (new) or PATCH (there, but older). */
  method: 'POST' | 'PATCH';
  /** One line for the review modal. */
  line: string;
}

/**
 * The ruleset writes a dataset using `ids` needs, given the Search group's rulesets (`items` as GET
 * lib/breakers returns them). Only the app's own rulesets are ever written; one that is there and
 * already the same is skipped. The AWS copy needs Cribl's AWS Datatypes to copy from.
 */
export function rulesetWrites(ids: readonly string[], items: unknown): RulesetWrite[] {
  const list = parseRulesets(items);
  const raw = new Map((Array.isArray(items) ? (items as Array<Record<string, unknown>>) : []).filter((r) => typeof r?.id === 'string').map((r) => [String(r.id), r]));
  const out: RulesetWrite[] = [];
  for (const id of ids) {
    let body: Record<string, unknown> | undefined;
    let what = '';
    if (id === SEARCH_RECORDS_LARGE) {
      body = recordsLargeBody();
      what = `json_array rules on records and Records with Max event bytes ${numText(RECORD_MAX_EVENT_BYTES)}`;
    } else if (id === SEARCH_AWS_LARGE) {
      const aws = list.find((r) => r.id === SEARCH_AWS_SHIPPED);
      if (!aws) continue;
      body = awsLargeBody(aws);
      what = `a copy of ${SEARCH_AWS_SHIPPED} with Max event bytes ${numText(RECORD_MAX_EVENT_BYTES)} on every rule`;
    }
    if (!body) continue;
    const have = raw.get(id);
    if (have && sameRuleset(have, body)) continue;
    out.push({ id, body, method: have ? 'PATCH' : 'POST', line: `${have ? 'Raises' : 'Creates'} Event Breaker ruleset ${id} in Cribl Search: ${what}.` });
  }
  return out;
}

const cuts = (r: BreakerRule, kind: SearchRecordKind) =>
  !r.disabled && (r.type === 'aws_cloudtrail' || /cloudtrail/i.test(r.name) || (r.type === 'json_array' && (kind === 'records' ? r.jsonArrayField === 'records' : /^records$/i.test(r.jsonArrayField ?? ''))));

export interface SearchRulesetAdvice {
  kind: SearchRecordKind;
  text: string;
  /** The breakerRulesets to use instead (Use the large-record copy). */
  use: string[];
}

/**
 * Advice for a v1 dataset's rulesets: CloudTrail or Event Hubs data whose rulesets cut records below
 * Search's highest limit, or don't split the array at all. Undefined when the app's rulesets already
 * come first, or the data isn't one of those.
 */
export function searchRulesetAdvice(current: readonly string[] | undefined, items: unknown, hints: RecordHints): SearchRulesetAdvice | undefined {
  const k = searchRecordKind({ ...hints, rulesets: [...(hints.rulesets ?? []), ...(current ?? [])] });
  if (!k) return undefined;
  const list = parseRulesets(items);
  const use = largeRulesetIds(k.kind, list.some((r) => r.id === SEARCH_AWS_SHIPPED) || list.some((r) => r.id === SEARCH_AWS_LARGE));
  const now = current?.length ? [...current] : [SEARCH_DEFAULT_RULESET];
  if (now[0] === use[0]) return undefined;
  const chosen = list.filter((r) => now.includes(r.id));
  const limits = chosen.flatMap((r) => r.rules.filter((x) => cuts(x, k.kind)).map((x) => ({ r: r.id, max: ruleLimitOf(x) })));
  const low = limits.filter((x) => x.max < RECORD_MAX_EVENT_BYTES);
  const label = k.kind === 'cloudtrail' ? 'CloudTrail records' : 'records';
  const text = low.length
    ? `${[...new Set(low.map((x) => x.r))].join(', ')} cuts ${label} over ${numText(Math.min(...low.map((x) => x.max)))} bytes (${k.why}). The app's large-record ruleset allows ${numText(RECORD_MAX_EVENT_BYTES)} bytes per record.`
    : limits.length
      ? `${k.why[0]!.toUpperCase()}${k.why.slice(1)}: the app's large-record ruleset goes first, so every record gets up to ${numText(RECORD_MAX_EVENT_BYTES)} bytes.`
      : `Nothing in ${now.join(', ')} splits the ${k.kind === 'cloudtrail' ? 'Records' : 'records'} array (${k.why}), so each file is one event, cut at ${numText(DEFAULT_MAX_EVENT_BYTES)} bytes or so. The app's large-record ruleset splits it, up to ${numText(RECORD_MAX_EVENT_BYTES)} bytes per record.`;
  return { kind: k.kind, text, use: [...use, ...now.filter((r) => !use.includes(r))] };
}
