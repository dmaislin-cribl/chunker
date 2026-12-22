// 1.3.118: the app chooses the ruleset the data needs by itself (New run, Easy or Expert, and Ask
// Chunker's plan_run): from the names (CloudTrail), from the rulesets in use (records cut below Stream's
// highest), and from a sample (whole arrays, events cut at the size limit).
import { describe, expect, it } from 'vitest';
import { appRulesetId, applyAuto, autoRuleset, buildAppRuleset, declineAuto, type AutoChoice, guessTimeField, parseRulesets, rulesetSpecProblem, rulesetWhat, sameRuleset, sampleVerdict, splitPreview } from '../shared/stream/breakers.ts';

const AWS = parseRulesets([{ id: 'AWS Ruleset', rules: [{ name: 'AWS CloudTrail', type: 'json_array', condition: '/CloudTrail/.test(source)', jsonArrayField: 'Records', maxEventBytes: 51200 }] }]);
const BIG = parseRulesets([{ id: 'ct_big', rules: [{ name: 'ct', type: 'json_array', condition: 'true', jsonArrayField: 'Records', maxEventBytes: 134217728 }] }]);
const ctx = { selected: [], group: 'default', maxEvents: 200 };
const trail = (n: number) => JSON.stringify({ Records: Array.from({ length: n }, (_, i) => ({ eventTime: '2026-12-20T10:00:00Z', eventName: `E${i}` })) });

describe('the app chooses its ruleset (1.3.118)', () => {
  const RAW = [{ name: 'AWS CloudTrail', type: 'json_array', condition: '/CloudTrail/.test(source)', jsonArrayField: 'Records', jsonTimeField: 'eventTime', maxEventBytes: 51200, timestampAnchorRegex: '/^/' }, { name: 'AWS VPC Flow', type: 'regex', condition: "sourcetype=='aws:vpcflow'" }];
  const SHIPPED = parseRulesets([{ id: 'AWS Ruleset', lib: 'cribl', rules: RAW }]);
  const make = (c: AutoChoice | undefined) => (c && 'make' in c ? c.make : undefined);

  it('CloudTrail with Cribl\'s AWS Ruleset in the group: copies it with every rule at 134,217,728 bytes and says so', () => {
    const c = make(autoRuleset({ name: 'chunker_cloudtrail_v2', path: '/AWSLogs/1/CloudTrail/', selected: [], rulesets: SHIPPED }));
    expect(c?.copyOf?.from).toBe('AWS Ruleset');
    expect(appRulesetId(c!)).toBe('chunker_aws_ruleset_large');
    expect(c!.auto).toMatch(/looks like AWS CloudTrail.*AWS Ruleset breaks it\. AWS Ruleset is Cribl's own and can't be edited, so the app copies it and raised Max event bytes from 51,200 to 134,217,728 on every rule$/);
    const body = buildAppRuleset(c!);
    expect(body).toMatchObject({ id: 'chunker_aws_ruleset_large', lib: 'custom', rules: [{ name: 'AWS CloudTrail', condition: '/CloudTrail/.test(source)', jsonArrayField: 'Records', jsonTimeField: 'eventTime', maxEventBytes: 134217728, timestampAnchorRegex: '/^/' }, { name: 'AWS VPC Flow', type: 'regex', maxEventBytes: 134217728 }] });
    expect(rulesetWhat(c!)).toMatch(/a copy of AWS Ruleset \(2 rules\) with every rule's Max event bytes at 134,217,728/);
    expect(splitPreview([{ _raw: trail(4) }], c!)).toBe(4);
    // In use already (a saved Collector's own): copied too.
    expect(make(autoRuleset({ path: '/AWSLogs/1/CloudTrail/', selected: ['AWS Ruleset'], rulesets: SHIPPED }))!.auto).toMatch(/AWS Ruleset cuts records over 51,200 bytes/);
  });

  it('a path its condition misses: the copy\'s CloudTrail rule applies to every file (another id)', () => {
    const c = make(autoRuleset({ name: 'trail_archive', bucket: 'acme', path: '/exports/', selected: [], rulesets: parseRulesets([{ id: 'AWS Ruleset', lib: 'cribl', rules: RAW }]), types: ['aws_cloudtrail'] }));
    expect(c!.copyOf!.opened).toEqual(['AWS CloudTrail']);
    expect(appRulesetId(c!)).toMatch(/^chunker_aws_ruleset_large_[0-9a-z]+$/);
    expect(c!.auto).toMatch(/made AWS CloudTrail apply to every file \(its condition doesn't match s3:\/\/acme\/exports\/\)/);
    expect((buildAppRuleset(c!).rules as Array<{ condition: string }>)[0]!.condition).toBe('true');
  });

  it('with nothing to copy it makes its own; a ruleset already at the limit is picked as it is; right already: nothing', () => {
    const none = make(autoRuleset({ name: 'chunker_cloudtrail_v2', selected: [], rulesets: [] }));
    expect(none).toMatchObject({ arrayField: 'Records', timeField: 'eventTime' });
    expect(none!.auto).toMatch(/nothing in the group splits its records, so the app makes a ruleset that does$/);
    expect(autoRuleset({ name: 'cloudtrail', selected: [], rulesets: BIG })).toEqual({ pick: 'ct_big', why: expect.stringMatching(/ct_big in the group breaks it with no limit to raise/) });
    expect(autoRuleset({ name: 'cloudtrail', selected: ['ct_big'], rulesets: BIG })).toBeUndefined();
    expect(autoRuleset({ name: 'cloudtrail', selected: [], rulesets: AWS, keepWhole: true })).toBeUndefined();
    expect(autoRuleset({ name: 'firewall', selected: [], rulesets: AWS })).toBeUndefined();
  });

  it('applies a choice to a source, and saying no is remembered (the user\'s own ruleset stays)', () => {
    const src = { kind: 'saved' as const, id: 'ct' };
    const picked = applyAuto(src, { pick: 'ct_big', why: 'w' });
    expect(picked).toEqual({ kind: 'saved', id: 'ct', breakerRulesets: ['ct_big'], autoPick: { id: 'ct_big', why: 'w' } });
    expect(declineAuto(picked)).toEqual({ kind: 'saved', id: 'ct', noAutoRuleset: true });
    const made = applyAuto(src, { make: { arrayField: 'Records', auto: 'x' } });
    expect(declineAuto(made)).toEqual({ kind: 'saved', id: 'ct', noAutoRuleset: true });
    expect(declineAuto({ ...src, newRuleset: { arrayField: 'Records' } })).toEqual({ kind: 'saved', id: 'ct', newRuleset: { arrayField: 'Records' }, noAutoRuleset: true });
  });

  it('from a sample: a whole array (copying the group\'s ruleset that splits it, else its own), or events cut at the limit', () => {
    const arr = sampleVerdict([{ _raw: trail(3) }], ctx);
    expect(make(autoRuleset({ selected: [], verdict: arr, rulesets: [] }))).toMatchObject({ arrayField: 'Records', timeField: 'eventTime', auto: expect.stringMatching(/each event holds a Records array of up to 3 records, and nothing in the group splits it/) });
    expect(make(autoRuleset({ selected: [], verdict: arr, rulesets: SHIPPED }))!.copyOf!.from).toBe('AWS Ruleset');
    const cut = sampleVerdict([{ _raw: 'x'.repeat(51_200), __truncatedBytes: 900 }, { _raw: '{"a":1}' }], ctx);
    const l = make(autoRuleset({ selected: [], verdict: cut }));
    expect(l).toMatchObject({ lines: true, auto: expect.stringMatching(/1 event cut at the size limit/) });
    const mine = parseRulesets([{ id: 'fw_lines', rules: [{ name: 'lines', type: 'regex', maxEventBytes: 10_000 }] }]);
    expect(make(autoRuleset({ selected: ['fw_lines'], rulesets: mine, verdict: cut }))!.auto).toMatch(/fw_lines isn't the app's to edit, so the app copies it and raised Max event bytes from 10,000/);
    expect(autoRuleset({ selected: [], verdict: sampleVerdict([{ _raw: '{"a":1}' }], ctx) })).toBeUndefined();
    const again = sampleVerdict([{ _raw: 'x'.repeat(51_200), __truncatedBytes: 900 }], { ...ctx, making: l });
    expect(again).toMatchObject({ level: 'info', headline: 'Without chunker_lines_large, 1 event was cut' });
  });

  it('guesses the time field of a record', () => {
    expect(guessTimeField({ eventTime: '2026-12-20T10:00:00Z' })).toBe('eventTime');
    expect(guessTimeField({ '@timestamp': '2026-12-20T10:00:00Z', time: 'later' })).toBe('@timestamp');
    expect(guessTimeField({ ts: 1_766_000_000 })).toBe('ts');
    expect(guessTimeField({ name: 'x' })).toBeUndefined();
  });

  it('the large-events ruleset: one event per line, up to Stream\'s highest', () => {
    const spec = { arrayField: '', lines: true as const };
    expect(appRulesetId(spec)).toBe('chunker_lines_large');
    expect(rulesetSpecProblem(spec)).toBeUndefined();
    expect(splitPreview([{ _raw: trail(2) }], spec)).toBeUndefined();
    const r = buildAppRuleset(spec);
    expect(r).toMatchObject({ id: 'chunker_lines_large', rules: [{ type: 'regex', condition: 'true', maxEventBytes: 134217728, eventBreakerRegex: '/[\\n\\r]+(?!\\s)/' }] });
    expect(sameRuleset(r, buildAppRuleset(spec))).toBe(true);
    expect(sameRuleset(r, buildAppRuleset({ arrayField: 'Records' }))).toBe(false);
    expect(rulesetWhat(spec)).toBe('one event per line, up to 134,217,728 bytes each');
    expect(rulesetWhat({ arrayField: 'Records', timeField: 'eventTime' })).toBe('one event per item of Records, with each event\'s time from eventTime, up to 134,217,728 bytes each');
    // The choice's reason isn't part of the ruleset.
    expect(appRulesetId({ arrayField: 'Records', timeField: 'eventTime', auto: 'x' })).toBe('chunker_json_array_records_eventtime');
  });
});
