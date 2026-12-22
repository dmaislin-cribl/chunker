// Stream Replay Collector setup against responses captured from a live Cribl.Cloud workspace
// (tests/fixtures/collect-live.json; names and ids changed).
import { describe, expect, it } from 'vitest';
import { CriblApi, taskErrorText } from '../shared/api.ts';
import { buildCollector, readCollectStats, sameCollector } from '../shared/stream/collect.ts';
import RAW from './fixtures/collect-live.json?raw';
import { collectErrorAdvice, collectorGuide, identityFromEnv, principalFromError, providerAuth, rulesetNote, s3SourceFrom, searchS3Source, workerRoleArn } from '../shared/stream/collectSetup.ts';

const fx = JSON.parse(RAW);
const ds = (id: string) => fx.datasets.find((d: { id: string }) => d.id === id);

describe('Collector setup: live Cribl shapes', () => {
  it('reads files, events and bytes from real list and run jobs', () => {
    expect(readCollectStats(fx.listJobOk.stats)).toEqual({ discovered: 67 });
    expect(readCollectStats(fx.runJobOk.stats)).toEqual({ events: 13255, bytes: 2818798, discovered: 67, read: 27839, filtered: 14584 });
    expect(readCollectStats(fx.listJobFailed.stats)).toEqual({});
  });

  it('turns Stream\'s task errors into the S3 or STS reason, with the AWS link cut to its id', () => {
    expect(taskErrorText(fx.errorsS3Denied)).toBe("S3 bucket 'acme-vpc-flows' error: 403 message: UnknownError");
    expect(taskErrorText(`${fx.errorsS3Denied}\n${fx.errorsS3Denied}\n`)).toBe("S3 bucket 'acme-vpc-flows' error: 403 message: UnknownError");
    const sts = taskErrorText(fx.errorsAssumeRole)!;
    expect(sts).toBe('User: arn:aws:sts::111111111111:assumed-role/demo-default/i-0abc123def4567890 is not authorized to perform: sts:AssumeRole on resource: arn:aws:iam::222222222222:role/acme-search-reader (AWS authorization id abc123def456)');
    expect(taskErrorText(JSON.stringify({ items: [JSON.parse(fx.errorsS3Denied)] }))).toMatch(/403/);
    expect(taskErrorText('')).toBeUndefined();
    expect(collectErrorAdvice(taskErrorText(fx.errorsS3Denied), { bucket: 'acme-vpc-flows' })).toMatch(/AWS denied reading s3:\/\/acme-vpc-flows.*s3:ListBucket/);
  });

  it('AWS names the Workers\' role, which matches the ARN worked out from the workspace', () => {
    const sts = taskErrorText(fx.errorsAssumeRole);
    const id = identityFromEnv(fx.workerEnv);
    expect(principalFromError(sts)).toBe('arn:aws:iam::111111111111:role/demo-default');
    expect(workerRoleArn(id, 'default')).toBe(principalFromError(sts));
    expect(collectErrorAdvice(sts, { group: 'default', roleArn: 'arn:aws:iam::222222222222:role/acme-search-reader' })).toMatch(/add arn:aws:iam::111111111111:role\/demo-default to the role's trust policy/);
    // A failed check's named principal is used in the trust statement.
    const src = searchS3Source(ds('flows_v1'), fx.providers.flows);
    const steps = collectorGuide({ group: 'default', identity: {}, source: s3SourceFrom(src, src.locations[0]), fromSearch: src, check: { state: 'failed', at: 1, message: sts } });
    expect(steps.find((s) => s.id === 'identity')!.text).toMatch(/role\/demo-default \(AWS named it in Check access\)/);
    expect(steps.find((s) => s.id === 'trust')!.code!.text).toMatch(/role\/demo-default/);
  });

  it('copies the live datasets, with notes that fit each', () => {
    const v1 = searchS3Source(ds('flows_v1'), fx.providers.flows);
    expect(v1.locations).toEqual([{ bucket: 'acme-vpc-flows', path: '/cribl/${_time:%Y}/${_time:%m}/${_time:%d}/${_time:%H}/', region: 'us-east-2' }]);
    expect(v1.rulesets).toEqual(['Cribl Search']);
    expect(v1.notes.join(' ')).not.toMatch(/Datatypes/);
    const s3 = s3SourceFrom(v1, v1.locations[0], fx.streamRulesets);
    expect(s3).toMatchObject({ assumeRoleArn: 'arn:aws:iam::222222222222:role/acme-search-reader', externalId: 'ext-flows', breakerRulesets: ['Cribl Search'] });
    expect(buildCollector(s3, 'd').input).toMatchObject({ breakerRulesets: ['Cribl Search'] });
    expect(sameCollector(buildCollector({ ...s3, breakerRulesets: undefined }, 'd'), buildCollector(s3, 'd'))).toBe(false);

    // No auth method on the provider still means the Workers' own role underneath.
    expect(providerAuth(fx.providers.sample)).toEqual({ kind: 'role', roleArn: 'arn:aws:iam::222222222222:role/acme-sample-read', externalId: 'ext-sample', base: 'auto' });
    const sample = searchS3Source(ds('sample'), fx.providers.sample);
    expect(sample.locations[0].path).toBe('/data/${dataSource}/${_time:%Y}/${_time:%m}/${_time:%d}/${_time:%H}');
    expect(s3SourceFrom(sample, sample.locations[0], fx.streamRulesets).breakerRulesets).toEqual(['Cribl Search']);
    expect(rulesetNote(sample, fx.streamRulesets, 'default')).toMatch(/with the Event Breaker ruleset Cribl Search.*default has no ruleset named AWS Datatypes/);

    const v2 = searchS3Source(ds('pos_v2'), fx.providers.flows);
    expect(v2.rulesets).toEqual([]);
    expect(v2.notes.join(' ')).toMatch(/Datatypes \(generic_ndjson\) don't carry over/);

    const dip = searchS3Source(ds('splunk_dip'), fx.providers.flows);
    expect(dip.locations[0]).toMatchObject({ bucket: 'acme-ddss', path: '/${index}' });
    expect(dip.notes.join(' ')).toMatch(/Splunk DDSS/);
    expect(dip.notes.join(' ')).not.toMatch(/reads only the files matching/);
  });

  it('Check access sends an unsaved Collector without its id, and a saved one by its id', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const f = async (u: string, init?: RequestInit) => {
      if (u.endsWith('/jobs') && init?.method === 'POST') {
        const b = JSON.parse(String(init.body));
        bodies.push(b);
        if (b.id && b.id !== 'Windows') return new Response(JSON.stringify(fx.unsavedIdRefused.body), { status: 404 });
        return new Response(JSON.stringify({ items: [fx.listJobOk.id], count: 1 }));
      }
      if (u.includes('/jobs/')) return new Response(JSON.stringify({ items: [fx.listJobOk], count: 1 }));
      return new Response('{}', { status: 404 });
    };
    const api = new CriblApi(f, '/api/v1');
    const fast = { sleep: async () => {}, pollMs: 0 };
    const job = buildCollector({ kind: 'lake', dataset: 'cribl_logs' }, 'd');
    expect(await api.checkCollectorAccess('default', job, 1, 2, fast)).toMatchObject({ state: 'ok', found: 67 });
    expect(bodies[0].id).toBeUndefined();
    expect(bodies[0].run).toMatchObject({ mode: 'list', earliest: 1, latest: 2 });
    expect(await api.checkCollectorAccess('default', { ...job, id: 'Windows' }, 1, 2, { ...fast, saved: true })).toMatchObject({ state: 'ok' });
    expect(bodies[1].id).toBe('Windows');
    // Should Stream refuse an id anyway, the check says so instead of failing.
    expect(await api.checkCollectorAccess('default', { ...job, id: 'gone' }, 1, 2, { ...fast, saved: true })).toMatchObject({ state: 'unknown' });
  });
});
