// 1.3.91: Event breaking for Stream Replay. The group's rulesets, a suggestion for CloudTrail-like
// data, the sample check (Preview run + capture, nothing sent) and its verdict.
import { describe, expect, it } from 'vitest';
import { CriblApi } from '../shared/api.ts';
import { breakerAdvice, guessData, parseRulesets, rulesetsFor, rulesetSummary, sampleVerdict, savedRulesets } from '../shared/breakers.ts';
import { buildCollector } from '../shared/collect.ts';
import { FakeCribl } from './fakeCribl.ts';

const LIVE_AWS = { id: 'AWS Ruleset', description: 'AWS', rules: [
  { name: 'AWS CloudTrail', type: 'json_array', condition: '/CloudTrail/.test(source)', jsonArrayField: 'Records', timestampAnchorRegex: '/^/' },
  { name: 'AWS VPC Flow', type: 'regex', condition: "sourcetype=='aws:vpcflow'" },
] };

describe('breakers: pure', () => {
  it('reads the rulesets as Stream lists them', () => {
    const r = parseRulesets([LIVE_AWS, { id: 'Cribl', rules: [{ name: 'ndjson', type: 'json', disabled: true }] }, { nope: 1 }]);
    expect(r.map((x) => x.id)).toEqual(['AWS Ruleset', 'Cribl']);
    expect(r[0]!.rules[0]).toEqual({ name: 'AWS CloudTrail', type: 'json_array', condition: '/CloudTrail/.test(source)', jsonArrayField: 'Records' });
    expect(rulesetSummary(r[0]!)).toBe('2 rules: AWS CloudTrail, AWS VPC Flow');
    expect(rulesetSummary(r[1]!)).toBe('No rules');
    expect(parseRulesets(undefined)).toEqual([]);
  });

  it('guesses CloudTrail from the path, the dataset name or a Search Datatype', () => {
    expect(guessData({ path: '/AWSLogs/123/CloudTrail/us-east-1/' })?.kind).toBe('cloudtrail');
    expect(guessData({ name: 'CloudTrail_Expanded', path: '/' })?.kind).toBe('cloudtrail');
    expect(guessData({ types: ['aws_cloudtrail'] })).toMatchObject({ kind: 'cloudtrail', why: 'its Search Datatype aws_cloudtrail' });
    expect(guessData({ path: '/exports/users.csv' })?.kind).toBe('csv');
    expect(guessData({ path: '/firewall/' })).toBeUndefined();
  });

  it('suggests the AWS Ruleset for CloudTrail when none is picked, and says nothing once it is', () => {
    const rulesets = parseRulesets([LIVE_AWS, { id: 'Cribl Search', rules: [{ name: 'x', type: 'json' }] }]);
    expect(rulesetsFor('cloudtrail', rulesets).map((r) => r.id)).toEqual(['AWS Ruleset']);
    const a = breakerAdvice({ group: 'default', selected: [], rulesets, bucket: 'trail', path: '/AWSLogs/1/CloudTrail/' });
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ level: 'warning', add: ['AWS Ruleset'] });
    expect(a[0]!.text).toMatch(/Records array holds the events/);
    expect(breakerAdvice({ group: 'default', selected: ['AWS Ruleset'], rulesets, bucket: 'trail', path: '/AWSLogs/1/CloudTrail/' })).toEqual([]);
  });

  it('says when the CloudTrail rule\'s condition may not match the files', () => {
    const rulesets = parseRulesets([LIVE_AWS]);
    const a = breakerAdvice({ group: 'default', selected: ['AWS Ruleset'], rulesets, bucket: 'audit', path: '/trail/', name: 'cloudtrail_archive' });
    expect(a).toHaveLength(1);
    expect(a[0]!.text).toMatch(/applies only to files whose path matches \/CloudTrail\//);
  });

  it('warns when the group has no ruleset for it, and points at Stream', () => {
    const a = breakerAdvice({ group: 'prod', selected: [], rulesets: parseRulesets([{ id: 'Cribl', rules: [] }]), path: '/AWSLogs/1/CloudTrail/' });
    expect(a[0]).toMatchObject({ level: 'warning' });
    expect(a[0]!.text).toMatch(/prod has no Event Breaker ruleset for it.*JSON Array with Array field Records.*Event Breaker Rules/);
    expect(a[0]!.add).toBeUndefined();
  });

  it('a saved Collector: says what to change in Stream, no button', () => {
    const a = breakerAdvice({ group: 'default', selected: savedRulesets({ input: { breakerRulesets: [] } }), rulesets: parseRulesets([LIVE_AWS]), saved: true, name: 'cloudtrail_archive', path: '/AWSLogs/' });
    expect(a[0]!.text).toMatch(/Collector cloudtrail_archive has no ruleset that does\. Add AWS Ruleset/);
    expect(a[0]!.add).toBeUndefined();
    expect(savedRulesets({ input: { breakerRulesets: ['A', 2] } })).toEqual(['A']);
  });

  it('the verdict: a Records array in one event, cut events, and good events', () => {
    const records = Array.from({ length: 4 }, (_, i) => ({ eventName: `E${i}` }));
    const ctx = { selected: [], group: 'default', maxEvents: 200 };
    const whole = sampleVerdict([{ _raw: JSON.stringify({ Records: records }), __isBroken: false }], ctx);
    expect(whole).toMatchObject({ level: 'danger', array: { field: 'Records', count: 4 } });
    expect(whole.lines.join(' ')).toMatch(/JSON Array rule on Records/);
    // Cut at the limit: the JSON doesn't parse, but its opening says Records.
    const cut = sampleVerdict([{ _raw: `{"Records":[{"a":1},${'x'.repeat(60_000)}`, __isBroken: true }, { _raw: 'x', __isBroken: true }], ctx);
    expect(cut).toMatchObject({ level: 'danger', broken: 2, array: { field: 'Records', count: 0 } });
    expect(cut.lines.join(' ')).toMatch(/2 events were longer/);
    const good = sampleVerdict(records.map((r) => ({ _raw: JSON.stringify(r), __isBroken: false })), { ...ctx, selected: ['AWS Ruleset'] });
    expect(good).toMatchObject({ level: 'success', events: 4, broken: 0 });
    expect(good.lines[0]).toMatch(/4 events captured, broken with the ruleset AWS Ruleset/);
    expect(sampleVerdict([], ctx)).toMatchObject({ level: 'info', headline: 'No events came back' });
  });
});

describe('breakers: sample check', () => {
  const setup = () => {
    const cribl = new FakeCribl();
    const api = new CriblApi((u, i) => cribl.fetch(u, i), '/api/v1');
    return { cribl, api };
  };

  it('lists the group\'s rulesets with their rules', async () => {
    const { api } = setup();
    const r = await api.streamBreakers('default');
    expect(r.find((x) => x.id === 'AWS Ruleset')?.rules[0]).toMatchObject({ type: 'json_array', jsonArrayField: 'Records' });
    expect(await api.streamBreakerRulesets('default')).toEqual(['AWS Ruleset', 'Cribl Search', 'CSV Ruleset']);
  });

  it('runs a Preview (never run mode), captures its events by job, then cancels the job', async () => {
    const { cribl, api } = setup();
    const src = { kind: 's3' as const, bucket: 'trail', path: '/AWSLogs/1/CloudTrail/' };
    const before = await api.sampleCollect('default', buildCollector(src, 'd'), 1000, 4600);
    expect(before.events).toHaveLength(1);
    const g = cribl.stream.get('default')!;
    const run = g.collectRuns.get(before.jobId)!;
    expect(run.body.run).toMatchObject({ mode: 'preview', earliest: 1000, latest: 4600, capture: { duration: 20, maxEvents: 200, level: 0 } });
    expect(run.body.id).toBeUndefined();
    expect(run.state).toBe('cancelled');
    expect(cribl.captures[0]).toMatchObject({ filter: `__inputId=='collection:${before.jobId}'`, level: 0, duration: 20, maxEvents: 200 });
    expect(sampleVerdict(before.events, { selected: [], group: 'default', maxEvents: 200 }).array?.field).toBe('Records');
    const after = await api.sampleCollect('default', buildCollector({ ...src, breakerRulesets: ['AWS Ruleset'] }, 'd'), 1000, 4600);
    expect(after.events.length).toBe(6);
    expect(sampleVerdict(after.events, { selected: ['AWS Ruleset'], group: 'default', maxEvents: 200 }).level).toBe('success');
    // Nothing saved, nothing committed: no Collector, no pending files.
    expect(g.savedJobs.has('d')).toBe(false);
    expect([...g.pending]).toEqual([]);
  });

  it('a refused capture throws instead of reading as no events', async () => {
    const { api } = setup();
    await expect(api.captureEvents('default', { filter: 'true', duration: 1, maxEvents: 20_000 })).rejects.toThrow(/refused the capture: should be <= 10000/);
  });
});
