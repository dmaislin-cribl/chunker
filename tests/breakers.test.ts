// 1.3.91: Event breaking for Stream Replay. The group's rulesets, a suggestion for CloudTrail-like
// data, the sample check (Preview run + capture, nothing sent) and its verdict.
// 1.3.94: Stream starts a Preview job paused, so the check resumes it after the capture starts (live).
import { describe, expect, it } from 'vitest';
import { CriblApi, maskSecrets } from '../shared/api.ts';
import { breakerAdvice, guessData, parseRulesets, rulesetsFor, rulesetSummary, sampleVerdict, sampleWindow, savedRulesets, unrollExample } from '../shared/stream/breakers.ts';
import { buildCollector, LAKE_RULESET, readCollectStats, runBody } from '../shared/stream/collect.ts';
import { jobLine } from '../shared/api.ts';
import { FakeCribl } from './fakeCribl.ts';

const LIVE_AWS = { id: 'AWS Ruleset', description: 'AWS', rules: [
  { name: 'AWS CloudTrail', type: 'json_array', condition: '/CloudTrail/.test(source)', jsonArrayField: 'Records', maxEventBytes: 51200, timestampAnchorRegex: '/^/' },
  { name: 'AWS VPC Flow', type: 'regex', condition: "sourcetype=='aws:vpcflow'" },
] };

describe('breakers: pure', () => {
  it('reads the rulesets as Stream lists them', () => {
    const r = parseRulesets([LIVE_AWS, { id: 'Cribl', rules: [{ name: 'ndjson', type: 'json', disabled: true }] }, { nope: 1 }]);
    expect(r.map((x) => x.id)).toEqual(['AWS Ruleset', 'Cribl']);
    expect(r[0]!.rules[0]).toEqual({ name: 'AWS CloudTrail', type: 'json_array', condition: '/CloudTrail/.test(source)', jsonArrayField: 'Records', maxEventBytes: 51200 });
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

  it('suggests the AWS Ruleset for CloudTrail when none is picked, then warns about its 51,200-byte record limit (1.3.110)', () => {
    const rulesets = parseRulesets([LIVE_AWS, { id: 'Cribl Search', rules: [{ name: 'x', type: 'json' }] }]);
    expect(rulesetsFor('cloudtrail', rulesets).map((r) => r.id)).toEqual(['AWS Ruleset']);
    const a = breakerAdvice({ group: 'default', selected: [], rulesets, bucket: 'trail', path: '/AWSLogs/1/CloudTrail/' });
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ level: 'warning', add: ['AWS Ruleset'], make: { arrayField: 'Records' } });
    expect(a[0]!.text).toMatch(/Let the app make its own ruleset.*cuts records over 51,200 bytes/);
    expect(a[0]!.text).toMatch(/Records array holds the events/);
    const picked = breakerAdvice({ group: 'default', selected: ['AWS Ruleset'], rulesets, bucket: 'trail', path: '/AWSLogs/1/CloudTrail/' });
    expect(picked).toHaveLength(1);
    expect(picked[0]).toMatchObject({ level: 'warning', make: { arrayField: 'Records', timeField: 'eventTime' } });
    expect(picked[0]!.text).toMatch(/cuts any record over 51,200 bytes.*134,217,728.*can't be edited/);
    // A copy at Stream's highest limit: nothing to say.
    const big = parseRulesets([{ id: 'CloudTrail big', rules: [{ name: 'AWS CloudTrail', type: 'json_array', condition: 'true', jsonArrayField: 'Records', maxEventBytes: 134217728 }] }]);
    expect(breakerAdvice({ group: 'default', selected: ['CloudTrail big'], rulesets: big, bucket: 'trail', path: '/AWSLogs/1/CloudTrail/' })).toEqual([]);
    // The app's own ruleset at the old limit: it is raised at Start.
    const old = parseRulesets([{ id: 'chunker_json_array_records_eventtime', rules: [{ name: 'JSON Array Records', type: 'json_array', condition: 'true', jsonArrayField: 'Records', maxEventBytes: 51200 }] }]);
    const mine = breakerAdvice({ group: 'default', selected: ['chunker_json_array_records_eventtime'], rulesets: old, bucket: 'trail', path: '/AWSLogs/1/CloudTrail/' });
    expect(mine[0]!.text).toMatch(/saves it again with 134,217,728/);
    expect(mine[0]!.make).toBeUndefined();
  });

  it('says when the CloudTrail rule\'s condition may not match the files', () => {
    const rulesets = parseRulesets([LIVE_AWS]);
    const a = breakerAdvice({ group: 'default', selected: ['AWS Ruleset'], rulesets, bucket: 'audit', path: '/trail/', name: 'cloudtrail_archive' });
    expect(a).toHaveLength(2);
    expect(a[0]!.text).toMatch(/cuts any record over 51,200 bytes/);
    expect(a[1]!.text).toMatch(/applies only to files whose path matches \/CloudTrail\//);
  });

  it('warns when the group has no ruleset for it, and points at Stream', () => {
    const a = breakerAdvice({ group: 'prod', selected: [], rulesets: parseRulesets([{ id: 'Cribl', rules: [] }]), path: '/AWSLogs/1/CloudTrail/' });
    expect(a[0]).toMatchObject({ level: 'warning' });
    expect(a[0]!.text).toMatch(/prod has no Event Breaker ruleset for it.*JSON Array with Array field Records.*Event Breaker Rules/);
    expect(a[0]!.add).toBeUndefined();
  });

  it('a saved Collector: offers the app\'s ruleset or AWS Ruleset for this run only (1.3.118)', () => {
    const a = breakerAdvice({ group: 'default', selected: savedRulesets({ input: { breakerRulesets: [] } }), rulesets: parseRulesets([LIVE_AWS]), saved: true, name: 'cloudtrail_archive', path: '/AWSLogs/' });
    expect(a[0]!.text).toMatch(/Collector cloudtrail_archive has no ruleset that does\. Let the app make its own ruleset, which allows 134,217,728 bytes/);
    expect(a[0]!.text).toMatch(/for this run only \(Collector cloudtrail_archive itself is not changed\)/);
    expect(a[0]!.add).toEqual(['AWS Ruleset']);
    expect(a[0]!).toMatchObject({ make: { arrayField: 'Records', timeField: 'eventTime' }, preferMake: true });
    expect(savedRulesets({ input: { breakerRulesets: ['A', 2] } })).toEqual(['A']);
  });

  it('the verdict: a Records array in one event, cut events, and good events', () => {
    const records = Array.from({ length: 4 }, (_, i) => ({ eventName: `E${i}` }));
    const ctx = { selected: [], group: 'default', maxEvents: 200 };
    const whole = sampleVerdict([{ _raw: JSON.stringify({ Records: records }), __isBroken: false }], ctx);
    expect(whole).toMatchObject({ level: 'danger', array: { field: 'Records', count: 4 } });
    expect(whole.lines.join(' ')).toMatch(/JSON Array rule on Records/);
    // Cut at the limit: the JSON doesn't parse, but its opening says Records.
    // Cut: Stream marks a truncated event with __truncatedBytes (EventBreakerRule.ts); older Leaders only fill the limit.
    const cut = sampleVerdict([{ _raw: `{"Records":[{"a":1},${'x'.repeat(51_200 - 21)}`, __isBroken: true, __truncatedBytes: 9000 }, { _raw: 'x'.repeat(51_200), __isBroken: true }], ctx);
    expect(cut).toMatchObject({ level: 'danger', broken: 2, array: { field: 'Records', count: 0 } });
    expect(cut.lines.join(' ')).toMatch(/2 events were longer/);
    // __isBroken true alone is a normal, fully broken event (live: a REST sample of 426-byte events).
    expect(sampleVerdict([{ _raw: '{"a":1}', __isBroken: true }, { _raw: '{"b":2}', __isBroken: true }], ctx)).toMatchObject({ level: 'success', broken: 0 });
    const good = sampleVerdict(records.map((r) => ({ _raw: JSON.stringify(r), __isBroken: false })), { ...ctx, selected: ['AWS Ruleset'] });
    expect(good).toMatchObject({ level: 'success', events: 4, broken: 0 });
    expect(good.lines[0]).toMatch(/4 events captured, broken with the ruleset AWS Ruleset/);
    expect(sampleVerdict([], ctx)).toMatchObject({ level: 'info', headline: 'No events came back' });
  });

  it('an empty sample says why, from the Preview job\'s own report', () => {
    const ctx = { selected: [], group: 'default', maxEvents: 200, windowLabel: 'last 7 days' };
    const denied = 'User: arn:aws:sts::1:assumed-role/w/i is not authorized to perform: sts:AssumeRole on resource: arn:aws:iam::2:role/r';
    expect(sampleVerdict([], { ...ctx, job: { state: 'failed', tasks: { failed: 1 } }, errors: denied, advice: 'Add the Workers to the trust policy.' })).toMatchObject({ level: 'danger', headline: 'The Collector couldn\'t read the files', lines: [`Stream said: ${denied}`, 'Add the Workers to the trust policy.', expect.stringMatching(/Check access/)] });
    expect(sampleVerdict([], { ...ctx, job: { state: 'finished', discovered: 0 } })).toMatchObject({ level: 'warning', headline: 'No files in last 7 days' });
    expect(sampleVerdict([], { ...ctx, job: { state: 'running', bytes: 5000, discovered: 3, tasks: { inFlight: 2 } } }).headline).toBe('Files read, but no events yet');
  });

  it('keeping arrays whole (Cribl\'s default breaking) is a choice: no ruleset pushed, the verdict says how to unroll', () => {
    const rulesets = parseRulesets([LIVE_AWS]);
    const a = breakerAdvice({ group: 'default', selected: [], rulesets, path: '/AWSLogs/1/CloudTrail/', keepWhole: true });
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ level: 'info' });
    expect(a[0]!.add).toBeUndefined();
    expect(a[0]!.make).toBeUndefined();
    expect(a[0]!.text).toMatch(/mv-expand item/);
    expect(a[0]!.text).toMatch(/51,200 bytes/);
    const whole = { _raw: JSON.stringify({ Records: [{ a: 1 }, { a: 2 }] }), __isBroken: true };
    const ctx = { selected: [], group: 'default', maxEvents: 200 };
    expect(sampleVerdict([whole], { ...ctx, keepWhole: true })).toMatchObject({ level: 'info', headline: 'Each event holds its Records array, as chosen' });
    // Kept whole but cut at the limit: still a warning.
    expect(sampleVerdict([{ _raw: `{"Records":[{"a":1},${'x'.repeat(51_200)}`, __isBroken: true, __truncatedBytes: 10 }], { ...ctx, keepWhole: true }).level).toBe('warning');
    // The unroll query, checked live with print: parse _raw, take the array, mv-expand.
    expect(unrollExample('Records', 'ct')).toBe('dataset="ct" | extend o=parse_json(_raw) | extend item=o.Records | mv-expand item | project-away o');
    expect(unrollExample('my-list')).toContain("o['my-list']");
  });

  it('sample windows: the first chunk, ranges ending now, and all time from 0', () => {
    const chunk = { earliest: 100, latest: 200 };
    expect(sampleWindow('chunk', chunk, 10_000_000)).toEqual({ earliest: 100, latest: 200, label: 'The first chunk' });
    expect(sampleWindow('7d', chunk, 10_000_000)).toEqual({ earliest: 10_000_000 - 7 * 86_400, latest: 10_000_000, label: 'Last 7 days' });
    expect(sampleWindow('all', chunk, 10_000_000)).toEqual({ earliest: 0, latest: 10_000_000, label: 'All time' });
  });

  it('a Lake Collector with no ruleset runs with Cribl\'s ruleset; the saved job and other Collectors are left alone', () => {
    // Live on demo (1.3.95): without it, all 14,400 events read were dropped by the time range.
    const lake = { id: 'Windows', type: 'collection', collector: { type: 'cribl_lake', conf: { storageLocationId: 'cribl_lake', dataset: 'windows_xml' } }, input: { type: 'collection', sendToRoutes: true } };
    const b = runBody(lake, {}, 1, 2, 'preview') as { input: { breakerRulesets?: string[] } };
    expect(b.input.breakerRulesets).toEqual([LAKE_RULESET]);
    expect((lake.input as { breakerRulesets?: string[] }).breakerRulesets).toBeUndefined();
    const own = runBody({ ...lake, input: { type: 'collection', breakerRulesets: ['Mine'] } }, {}, 1, 2) as { input: { breakerRulesets?: string[] } };
    expect(own.input.breakerRulesets).toEqual(['Mine']);
    const s3 = runBody(buildCollector({ kind: 's3', bucket: 'b' }, 'x'), {}, 1, 2) as { input: { breakerRulesets?: string[] } };
    expect(s3.input.breakerRulesets).toBeUndefined();
    const app = runBody(buildCollector({ kind: 'lake', dataset: 'windows_xml' }, 'x'), {}, 1, 2) as { input: { breakerRulesets?: string[] } };
    expect(app.input.breakerRulesets).toEqual([LAKE_RULESET]);
  });

  it('events read but all dropped by the time range: the stats, the log line and the verdict say so', () => {
    const stats = readCollectStats({ collectedEvents: 0, discoveredEvents: 14400, filteredEvents: 14400, collectedBytes: 2264622, totalResults: 1227 });
    expect(stats).toMatchObject({ events: 0, read: 14400, filtered: 14400 });
    const job = { state: 'finished', tasks: { finished: 4, count: 4 }, ...stats };
    expect(jobLine(job)).toContain('14,400 of 14,400 read dropped by the time range');
    const v = sampleVerdict([], { selected: [], group: 'default', maxEvents: 200, job, windowLabel: 'all time' });
    expect(v.headline).toBe('Events read, but all outside the window');
    expect(v.lines.join(' ')).toMatch(/Cribl ruleset/);
  });

  it('the debug log hides anything named like a secret', () => {
    expect(maskSecrets({ collector: { conf: { bucket: "'b'", assumeRoleExternalId: 'x', awsSecretKey: 's', path: '/p' } }, run: { mode: 'preview' } })).toEqual({ collector: { conf: { bucket: "'b'", assumeRoleExternalId: '(hidden)', awsSecretKey: '(hidden)', path: '/p' } }, run: { mode: 'preview' } });
  });
});

const FAST = { sleep: async () => undefined };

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

  it('runs a Preview (never run mode), resumes it, captures its events by job, then stops the job', async () => {
    const { cribl, api } = setup();
    const src = { kind: 's3' as const, bucket: 'trail', path: '/AWSLogs/1/CloudTrail/' };
    const before = await api.sampleCollect('default', buildCollector(src, 'd'), 1000, 4600, FAST);
    expect(before.events).toHaveLength(1);
    const g = cribl.stream.get('default')!;
    const run = g.collectRuns.get(before.jobId)!;
    expect(run.body.run).toMatchObject({ mode: 'preview', earliest: 1000, latest: 4600, capture: { duration: 20, maxEvents: 200, level: 0 } });
    expect(run.body.id).toBeUndefined();
    // Stream starts it paused; the check resumed it once the capture listened, then stopped it.
    expect(['finished', 'cancelled']).toContain(run.state);
    expect(before.log.map((l) => l.step)).toEqual(expect.arrayContaining(['job', 'capture', 'resume', 'status']));
    expect(before.log.find((l) => l.step === 'resume')?.text).toMatch(/resume: HTTP 200/);
    expect(cribl.captures[0]).toMatchObject({ filter: `__inputId=='collection:${before.jobId}'`, level: 0, duration: 20, maxEvents: 200 });
    expect(sampleVerdict(before.events, { selected: [], group: 'default', maxEvents: 200 }).array?.field).toBe('Records');
    const after = await api.sampleCollect('default', buildCollector({ ...src, breakerRulesets: ['AWS Ruleset'] }, 'd'), 1000, 4600, FAST);
    expect(after.events.length).toBe(6);
    expect(sampleVerdict(after.events, { selected: ['AWS Ruleset'], group: 'default', maxEvents: 200 }).level).toBe('success');
    // Nothing saved, nothing committed: no Collector, no pending files.
    expect(g.savedJobs.has('d')).toBe(false);
    expect([...g.pending]).toEqual([]);
  });

  it('a paused Preview job reads nothing until it is resumed (as live)', async () => {
    const { cribl, api } = setup();
    const job = buildCollector({ kind: 's3', bucket: 'trail', path: '/AWSLogs/1/CloudTrail/' }, 'd');
    const body = { ...job, run: { mode: 'preview', earliest: 1, latest: 2, capture: { duration: 20, maxEvents: 200, level: 0 } } } as Record<string, unknown>;
    delete body.id;
    const id = await api.runCollectJob('default', body);
    expect((await api.collectJob('default', id)).state).toBe('paused');
    const cap = api.captureEvents('default', { filter: `__inputId=='collection:${id}'`, duration: 20, maxEvents: 200 });
    await api.resumeCollectJob('default', id);
    expect((await cap).length).toBe(1);
    expect(cribl.stream.get('default')!.collectRuns.get(id)!.state).not.toBe('paused');
  });

  it('a Collector the Workers can\'t read: the check returns the job\'s errors with the log', async () => {
    const { cribl, api } = setup();
    cribl.collectAccessError = () => 'User: arn:aws:sts::1:assumed-role/w/i is not authorized to perform: sts:AssumeRole on resource: arn:aws:iam::2:role/r';
    const r = await api.sampleCollect('default', buildCollector({ kind: 's3', bucket: 'trail', path: '/x/', assumeRoleArn: 'arn:aws:iam::2:role/r', externalId: 'secret-ish' }, 'd'), 1, 2, FAST);
    expect(r.events).toEqual([]);
    expect(r.job?.state).toBe('failed');
    expect(r.errors).toMatch(/sts:AssumeRole/);
    expect(r.log.find((l) => l.step === 'errors')?.level).toBe('error');
    expect(r.log[0]!.text).not.toContain('secret-ish');
    expect(sampleVerdict(r.events, { selected: [], group: 'default', maxEvents: 200, job: r.job, errors: r.errors }).headline).toBe('The Collector couldn\'t read the files');
  });

  it('a refused capture throws instead of reading as no events', async () => {
    const { api } = setup();
    await expect(api.captureEvents('default', { filter: 'true', duration: 1, maxEvents: 20_000 })).rejects.toThrow(/refused the capture: should be <= 10000/);
  });
});

describe('record limits (1.3.110)', () => {
  it('uses the picked rule\'s limit to tell cut records from whole ones', async () => {
    const { ruleLimit, sampleVerdict, parseRulesets: parse } = await import('../shared/stream/breakers');
    const rs = parse([{ id: 'AWS Ruleset', rules: [{ name: 'AWS CloudTrail', type: 'json_array', jsonArrayField: 'Records', maxEventBytes: 51200 }] }]);
    expect(ruleLimit(['AWS Ruleset'], rs)).toBe(51200);
    expect(ruleLimit([], rs, true)).toBe(134217728);
    expect(ruleLimit([], rs)).toBeUndefined();
    const whole = { _raw: JSON.stringify({ eventName: 'PutBucketPolicy', p: 'x'.repeat(60_000) }), __isBroken: true };
    expect(sampleVerdict([whole], { selected: ['chunker_json_array_records_eventtime'], group: 'default', maxEvents: 20, limit: 134217728 }).broken).toBe(0);
    expect(sampleVerdict([whole], { selected: ['x'], group: 'default', maxEvents: 20 }).broken).toBe(1);
  });
});
