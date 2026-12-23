// Large records on Search v1 (1.3.153): shared/sources/searchRulesets.ts.
import { describe, expect, it } from 'vitest';
import { RECORD_MAX_EVENT_BYTES } from '../shared/stream/breakers.ts';
import {
  awsLargeBody, largeRulesetIds, recordsLargeBody, rulesetWrites, searchRecordKind, searchRulesetAdvice,
  SEARCH_AWS_LARGE, SEARCH_DEFAULT_RULESET, SEARCH_RECORDS_LARGE,
} from '../shared/sources/searchRulesets.ts';
import { parseRulesets } from '../shared/stream/breakers.ts';
import { FakeCribl } from './fakeCribl.ts';

const shipped = () => new FakeCribl().searchBreakerList;

describe('the app rulesets', () => {
  it('AWS copy: every rule at 134,217,728, types and conditions kept, Search wording', () => {
    const aws = parseRulesets(shipped()).find((r) => r.id === 'AWS Datatypes')!;
    const body = awsLargeBody(aws);
    expect(body.id).toBe(SEARCH_AWS_LARGE);
    expect(body.lib).toBe('custom');
    expect(String(body.description)).toMatch(/^Made by the Chunker app for Search datasets: a copy of AWS Datatypes/);
    const rules = body.rules as Array<Record<string, unknown>>;
    expect(rules.map((r) => r.maxEventBytes)).toEqual([RECORD_MAX_EVENT_BYTES, RECORD_MAX_EVENT_BYTES]);
    expect(rules[0]).toMatchObject({ name: 'AWS CloudTrail', type: 'aws_cloudtrail', condition: '/CloudTrail/.test(source)' });
  });
  it('records ruleset: json_array on records and Records, extract all, time fields', () => {
    const body = recordsLargeBody();
    expect(body.id).toBe(SEARCH_RECORDS_LARGE);
    const rules = body.rules as Array<Record<string, unknown>>;
    expect(rules.map((r) => [r.type, r.jsonArrayField, r.jsonTimeField, r.jsonExtractAll, r.maxEventBytes])).toEqual([
      ['json_array', 'records', 'time', true, RECORD_MAX_EVENT_BYTES],
      ['json_array', 'Records', 'eventTime', true, RECORD_MAX_EVENT_BYTES],
    ]);
    const cond = new Function('_raw', `return ${String(rules[0]!.condition)}`) as (r: string) => boolean;
    expect(cond('{ "records": [ {"time": "x"} ] }')).toBe(true);
    expect(cond('{"Records":[]}')).toBe(false);
    const ct = new Function('_raw', `return ${String(rules[1]!.condition)}`) as (r: string) => boolean;
    expect(ct('{"Records":[{"eventTime":"x"}]}')).toBe(true);
  });
  it('the Stream wording is unchanged by default', async () => {
    const { buildAppRuleset } = await import('../shared/stream/breakers.ts');
    expect(String(buildAppRuleset({ arrayField: 'Records' }).description)).toMatch(/^Made by the Chunker app for Stream Replay/);
  });
});

describe('what data it is', () => {
  it('CloudTrail from names, datatypes or a sample; Event Hubs from names or a sample', () => {
    expect(searchRecordKind({ datatypes: ['CloudTrail_NDJSON'] })?.kind).toBe('cloudtrail');
    expect(searchRecordKind({ paths: ['b/AWSLogs/1/CloudTrail/'] })?.kind).toBe('cloudtrail');
    expect(searchRecordKind({ sample: '{"Records":[{"eventTime":"a"},{"eventTime":"b"}]}' })?.kind).toBe('cloudtrail');
    expect(searchRecordKind({ id: 'azure_eventhubs' })?.kind).toBe('records');
    expect(searchRecordKind({ paths: ['insights-logs-auditlogs/'] })?.kind).toBe('records');
    expect(searchRecordKind({ sample: '{"records":[{"time":"a"},{"time":"b"}]}' })?.kind).toBe('records');
    expect(searchRecordKind({ id: 'web_access', paths: ['b/web/'] })).toBeUndefined();
    // The app's own ruleset names don't count as evidence.
    expect(searchRecordKind({ rulesets: [SEARCH_RECORDS_LARGE] })).toBeUndefined();
  });
  it('orders the rulesets, Search default last', () => {
    expect(largeRulesetIds('cloudtrail')).toEqual([SEARCH_AWS_LARGE, SEARCH_RECORDS_LARGE, SEARCH_DEFAULT_RULESET]);
    expect(largeRulesetIds('cloudtrail', false)).toEqual([SEARCH_RECORDS_LARGE, SEARCH_DEFAULT_RULESET]);
    expect(largeRulesetIds('records')).toEqual([SEARCH_RECORDS_LARGE, SEARCH_DEFAULT_RULESET]);
  });
});

describe('writes and advice', () => {
  it('writes only the app rulesets that are missing or older', () => {
    const items = shipped();
    const w = rulesetWrites([SEARCH_AWS_LARGE, SEARCH_RECORDS_LARGE, SEARCH_DEFAULT_RULESET, 'AWS Datatypes'], items);
    expect(w.map((x) => [x.id, x.method])).toEqual([[SEARCH_AWS_LARGE, 'POST'], [SEARCH_RECORDS_LARGE, 'POST']]);
    expect(w[0]!.line).toMatch(/^Creates Event Breaker ruleset chunker_search_aws_large in Cribl Search: a copy of AWS Datatypes with Max event bytes 134,217,728 on every rule\.$/);
    const saved = [...items, w[0]!.body, { ...w[1]!.body, rules: (w[1]!.body.rules as Array<Record<string, unknown>>).map((r) => ({ ...r, maxEventBytes: 51_200 })) }];
    const again = rulesetWrites([SEARCH_AWS_LARGE, SEARCH_RECORDS_LARGE], saved);
    expect(again.map((x) => [x.id, x.method])).toEqual([[SEARCH_RECORDS_LARGE, 'PATCH']]);
    expect(again[0]!.line).toMatch(/^Raises/);
    // No AWS Datatypes to copy: nothing for the AWS copy.
    expect(rulesetWrites([SEARCH_AWS_LARGE], items.filter((r) => r.id !== 'AWS Datatypes'))).toEqual([]);
  });
  it('advice for a v1 CloudTrail dataset on AWS Datatypes: the 512,000 limit', () => {
    const a = searchRulesetAdvice(['AWS Datatypes', 'Cribl Search'], shipped(), { id: 'ct', paths: ['b/AWSLogs/1/CloudTrail/'] })!;
    expect(a.kind).toBe('cloudtrail');
    expect(a.text).toMatch(/AWS Datatypes cuts CloudTrail records over 512,000 bytes/);
    expect(a.use).toEqual([SEARCH_AWS_LARGE, SEARCH_RECORDS_LARGE, SEARCH_DEFAULT_RULESET, 'AWS Datatypes']);
  });
  it('advice for Event Hubs on the default: nothing splits the array', () => {
    const a = searchRulesetAdvice(undefined, shipped(), { id: 'eventhubs_signins' })!;
    expect(a.text).toMatch(/Nothing in Cribl Search splits the records array/);
    expect(a.use).toEqual([SEARCH_RECORDS_LARGE, SEARCH_DEFAULT_RULESET]);
  });
  it('no advice once the app rulesets come first, or for other data', () => {
    expect(searchRulesetAdvice([SEARCH_AWS_LARGE, SEARCH_RECORDS_LARGE, SEARCH_DEFAULT_RULESET], shipped(), { id: 'ct', paths: ['CloudTrail/'] })).toBeUndefined();
    expect(searchRulesetAdvice(['Cribl Search'], shipped(), { id: 'web_access' })).toBeUndefined();
  });
});
