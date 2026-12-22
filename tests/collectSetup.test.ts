import { describe, expect, it } from 'vitest';
import { CriblApi } from '../shared/api.ts';
import { buildCollector, validateCollect } from '../shared/stream/collect.ts';
import {
  collectErrorAdvice, collectorGuide, identityFromEnv, permissionsPolicyText, providerAuth, s3SourceFrom, savedS3, searchRoleArn,
  searchS3Source, splitBucketTemplate, staticPrefix, trustPolicyText, workerRoleArn, type GuideInput,
} from '../shared/stream/collectSetup.ts';
import { driveRun } from '../shared/app/driver.ts';
import { createRun } from '../shared/run/runs.ts';
import { KvStore, RunStore } from '../shared/store.ts';
import { FAKE_CRIBL_ACCOUNT, FakeCribl } from './fakeCribl.ts';
import { config } from './helpers.ts';

// Shapes copied from a live workspace (read-only, 2026-12-14), names changed.
const V1 = { id: 'flows_v1', type: 's3', provider: 'flows', bucket: 'acme-vpc-flows/cribl/${_time:%Y}/${_time:%m}/${_time:%d}/${_time:%H}/', region: 'us-east-2', breakerRulesets: ['Cribl Search'] };
const V2 = { id: 'pos_v2', type: 's3', provider: 'hist', searchVersion: 'v2', paths: [{ filters: [{ filter: '**', dataTypeId: 'generic_ndjson' }], partitioningScheme: 'none', bucket: 'acme-history/${_time:%Y}/${_time:%m}/${_time:%d}/${_time:%H}/pos-json', region: 'us-west-2' }] };
const DDSS = { id: 'ddss', type: 's3', provider: 'ddss', paths: [{ partitioningScheme: 'ddss', bucket: 'acme-ddss/', region: 'us-east-2' }] };
const ROLE = 'arn:aws:iam::222222222222:role/cribl-reader';
const PROVIDER = { type: 's3', awsAuthenticationMethod: 'auto', enableAssumeRole: true, assumeRoleArn: ROLE, assumeRoleExternalId: 'ext-123', awsApiKey: '', awsSecretKey: '' };

describe('Collector setup: reading Cribl Search', () => {
  it('splits Search\'s bucket templates into a bucket and a Collector path', () => {
    expect(splitBucketTemplate(V1.bucket, undefined, 'us-east-2')).toEqual({ bucket: 'acme-vpc-flows', path: '/cribl/${_time:%Y}/${_time:%m}/${_time:%d}/${_time:%H}/', region: 'us-east-2' });
    expect(splitBucketTemplate('acme', '/AWSLogs/${accountId}')).toEqual({ bucket: 'acme', path: '/AWSLogs/${accountId}' });
    expect(splitBucketTemplate('ddss-bucket/')).toEqual({ bucket: 'ddss-bucket', path: '' });
    expect(splitBucketTemplate('${env}-logs/x')).toBeUndefined();
    expect(staticPrefix('/cribl/${_time:%Y}/x')).toBe('cribl/');
  });

  it('copies only the role ARN and External ID from a provider, never keys', () => {
    expect(providerAuth(PROVIDER)).toEqual({ kind: 'role', roleArn: ROLE, externalId: 'ext-123', base: 'auto' });
    expect(providerAuth({ awsAuthenticationMethod: 'manual', awsApiKey: 'AKIA…', awsSecretKey: '***' })).toEqual({ kind: 'keys' });
    expect(providerAuth({ awsAuthenticationMethod: 'auto' })).toEqual({ kind: 'auto' });
    const src = searchS3Source(V1, PROVIDER);
    expect(src.locations).toHaveLength(1);
    const s3 = s3SourceFrom(src, src.locations[0]);
    expect(s3).toEqual({ kind: 's3', bucket: 'acme-vpc-flows', path: '/cribl/${_time:%Y}/${_time:%m}/${_time:%d}/${_time:%H}/', region: 'us-east-2', assumeRoleArn: ROLE, externalId: 'ext-123', fromDataset: 'flows_v1' });
    expect(validateCollect({ group: 'default', source: s3 })).toEqual([]);
    expect(JSON.stringify(s3)).not.toMatch(/AKIA|secret/i);
    const v2 = searchS3Source(V2, PROVIDER);
    expect(v2.locations[0]).toMatchObject({ bucket: 'acme-history', path: '/${_time:%Y}/${_time:%m}/${_time:%d}/${_time:%H}/pos-json', region: 'us-west-2' });
    expect(v2.notes.join(' ')).toMatch(/Datatypes \(generic_ndjson\) don't carry over/);
    expect(searchS3Source(DDSS, PROVIDER).notes.join(' ')).toMatch(/Splunk DDSS/);
    expect(searchS3Source(V1, { awsAuthenticationMethod: 'manual' }).notes.join(' ')).toMatch(/access keys, which the app never copies/);
  });

  it('builds the S3 Collector with the External ID, and refuses a bad one', () => {
    const job = buildCollector({ kind: 's3', bucket: 'b', path: '/p/', assumeRoleArn: ROLE, externalId: 'ext-123' }, 'd');
    expect(job.collector).toMatchObject({ conf: { enableAssumeRole: true, assumeRoleArn: ROLE, assumeRoleExternalId: 'ext-123', durationSeconds: 3600 } });
    expect(savedS3(job)).toEqual({ bucket: 'b', path: '/p/', region: undefined, method: 'auto', roleArn: ROLE, externalId: 'ext-123' });
    expect(validateCollect({ group: 'g', source: { kind: 's3', bucket: 'bb1', externalId: 'has space' } }).join(' ')).toMatch(/External ID can only use.*goes with a role/);
    expect(validateCollect({ group: 'g', source: { kind: 's3', bucket: '', fromDataset: '' } })).toEqual(['Stream Replay: choose the Cribl Search dataset to copy the bucket from.']);
  });
});

describe('Collector setup: Cribl\'s AWS principals and the policies', () => {
  const id = identityFromEnv({ CRIBL_WORKSPACE_NAME: 'main', CRIBL_CLOUD_TENANT_CONFIG: 's3://tenant-config-x/111111111111/org/main' });
  it('derives the Worker Group and Search ARNs from the workspace', () => {
    expect(id).toEqual({ account: '111111111111', workspace: 'main' });
    expect(identityFromEnv({ CRIBL_CLOUD_TENANT_CONFIG: 's3://b/111111111111/org/demo' })).toEqual({ account: '111111111111', workspace: 'demo' });
    expect(workerRoleArn(id, 'default')).toBe('arn:aws:iam::111111111111:role/main-default');
    expect(searchRoleArn(id)).toBe('arn:aws:iam::111111111111:role/search-exec-main');
    expect(workerRoleArn({}, 'default')).toBeUndefined();
  });
  it('writes a trust statement with the External ID and a least-privilege read policy', () => {
    const t = JSON.parse(trustPolicyText('arn:aws:iam::111111111111:role/main-default', 'ext-123'));
    expect(t.Statement[0]).toEqual({ Sid: 'CriblStreamWorkers', Effect: 'Allow', Principal: { AWS: 'arn:aws:iam::111111111111:role/main-default' }, Action: 'sts:AssumeRole', Condition: { StringEquals: { 'sts:ExternalId': 'ext-123' } } });
    const p = JSON.parse(permissionsPolicyText('acme', '/cribl/${_time:%Y}/', 'arn:aws-us-gov:iam::222222222222:role/r'));
    expect(p.Statement).toEqual([{ Effect: 'Allow', Action: 's3:ListBucket', Resource: 'arn:aws-us-gov:s3:::acme' }, { Effect: 'Allow', Action: 's3:GetObject', Resource: 'arn:aws-us-gov:s3:::acme/cribl/*' }]);
  });
});

describe('Collector setup: the guide', () => {
  const base: GuideInput = { group: 'default', cloud: { provider: 'aws', region: 'us-west-2', onPrem: false, provisioned: true, workers: 2 }, identity: { account: '111111111111', workspace: 'main' }, source: { kind: 'saved', id: '' }, collectors: [] };
  const ids = (g: GuideInput) => collectorGuide(g).map((s) => `${s.id}:${s.state}`);

  it('a saved Collector with the app\'s own ruleset for this run: only breakers.yml is committed, the Collector is not changed (1.3.118)', () => {
    const g: GuideInput = { ...base, collectors: [{ id: 'ct', type: 's3' } as never], source: { kind: 'saved', id: 'ct', newRuleset: { arrayField: 'Records', timeField: 'eventTime' } }, preflight: { uncommittedJobs: [], undeployed: [] } };
    const steps = collectorGuide(g);
    expect(steps.find((x) => x.id === 'collector')!.text).toMatch(/breaks events with chunker_json_array_records_eventtime in its own copy.*not changed.*breakers\.yml/);
    expect(steps.find((x) => x.id === 'deploy')!.text).toMatch(/breakers\.yml, for its ruleset; the saved Collector is not changed/);
    expect(collectorGuide({ ...g, source: { kind: 'saved', id: 'ct' } }).some((x) => x.id === 'deploy')).toBe(false);
  });

  it('guides a group with nothing set up in Stream', () => {
    const steps = collectorGuide(base);
    expect(steps.map((s) => s.id)).toEqual(['group', 'collector']);
    expect(steps[1]).toMatchObject({ state: 'blocked', text: expect.stringMatching(/no saved Collectors.*the app saves one.*Data > Sources > Collectors/) });
  });

  it('from a Search dataset: names both principals, the trust statement to add and Search\'s permissions', () => {
    const src = searchS3Source(V1, PROVIDER);
    const g: GuideInput = { ...base, source: s3SourceFrom(src, src.locations[0]), fromSearch: src, preflight: { uncommittedJobs: [], undeployed: [] } };
    const steps = collectorGuide(g);
    expect(ids(g)).toEqual(['group:done', 'collector:done', 'identity:info', 'trust:todo', 'permissions:info', 'check:todo', 'deploy:done']);
    const who = steps.find((s) => s.id === 'identity')!.text;
    expect(who).toMatch(/role\/main-default.*confirm it in Cribl.Cloud under Access > Trust.*search-exec-main/);
    const trust = steps.find((s) => s.id === 'trust')!;
    expect(trust.text).toMatch(new RegExp(`open role ${ROLE}.*keep the one for Cribl Search`));
    expect(JSON.parse(trust.code!.text).Statement[0].Condition.StringEquals['sts:ExternalId']).toBe('ext-123');
    // A confirmed Worker ARN wins over the derived one; a passed check marks the AWS steps done.
    const ok = collectorGuide({ ...g, workerArn: 'arn:aws:iam::111111111111:role/main-replay2', check: { state: 'ok', at: 1, found: 4 } });
    expect(ok.find((s) => s.id === 'trust')!.code!.text).toMatch(/main-replay2/);
    expect(ok.find((s) => s.id === 'trust')!.state).toBe('done');
    expect(ok.find((s) => s.id === 'check')!.text).toMatch(/4 files/);
  });

  it('with no role: a bucket policy for the Workers; on Azure or with others\' changes: blocked', () => {
    const g: GuideInput = { ...base, source: { kind: 's3', bucket: 'acme', path: '/fw/' } };
    const bp = collectorGuide(g).find((s) => s.id === 'bucket')!;
    expect(JSON.parse(bp.code!.text).Statement[0].Principal.AWS).toBe('arn:aws:iam::111111111111:role/main-default');
    expect(ids({ ...g, cloud: { ...base.cloud!, provider: 'azure' } })[0]).toBe('group:blocked');
    expect(ids({ ...g, cloud: { ...base.cloud!, workers: 0 } })[0]).toBe('group:blocked');
    const blocked = collectorGuide({ ...g, preflight: { uncommittedJobs: [], undeployed: ['outputs.yml'] } }).find((s) => s.id === 'deploy')!;
    expect(blocked).toMatchObject({ state: 'todo', text: expect.stringMatching(/wait on hold here: .*committed but not deployed \(outputs.yml\).*carries on by itself/) });
    // A saved S3 Collector with keys needs no AWS steps.
    const saved = collectorGuide({ ...base, collectors: [{ id: 'arch', type: 's3' }], source: { kind: 'saved', id: 'arch' }, saved: { bucket: 'acme', method: 'manual' } });
    expect(saved.map((s) => s.id)).toEqual(['group', 'collector', 'identity', 'check']);
  });

  it('turns AWS errors into what to change', () => {
    expect(collectErrorAdvice('User: arn:aws:sts::111111111111:assumed-role/main-default/x is not authorized to perform: sts:AssumeRole on resource: arn:aws:iam::2:role/r', { roleArn: ROLE, group: 'default' })).toMatch(/trust policy/);
    expect(collectErrorAdvice('AccessDenied: Access Denied', { bucket: 'acme' })).toMatch(/s3:ListBucket.*s3:GetObject/);
    expect(collectErrorAdvice('PermanentRedirect: The bucket you are attempting to access must be addressed using the specified endpoint')).toMatch(/region/);
    expect(collectErrorAdvice('NoSuchBucket')).toMatch(/no bucket/);
    expect(collectErrorAdvice('KMS.AccessDeniedException')).toMatch(/kms:Decrypt/);
    expect(collectErrorAdvice('all good')).toBeUndefined();
  });
});

describe('Collector setup: against the in-memory Cribl', () => {
  function setup() {
    const cribl = new FakeCribl();
    const api = new CriblApi((u, i) => cribl.fetch(u, i), '/api/v1');
    return { cribl, api };
  }
  it('reads the group\'s cloud, the workspace identity and a Search dataset\'s settings', async () => {
    const { cribl, api } = setup();
    expect(await api.groupCloud('default')).toEqual({ provider: 'aws', region: 'us-west-2', onPrem: false, provisioned: true, workers: 2 });
    expect(await api.cloudIdentity()).toEqual({ account: FAKE_CRIBL_ACCOUNT, workspace: 'main' });
    cribl.searchDatasetList = [V1, { id: 'lake1', type: 'cribl_lake' }];
    cribl.searchProviders.set('flows', PROVIDER);
    const ds = await api.searchS3Datasets();
    expect(ds.map((d) => d.id)).toEqual(['flows_v1']);
    const src = await api.searchS3Source(ds[0]);
    expect(src.auth).toEqual({ kind: 'role', roleArn: ROLE, externalId: 'ext-123', base: 'auto' });
  });
  it('Check access lists without saving, and explains a refusal', async () => {
    const { cribl, api } = setup();
    const g = cribl.stream.get('default')!;
    const job = buildCollector({ kind: 's3', bucket: 'acme', path: '/fw/', assumeRoleArn: ROLE }, 'd');
    const fast = { sleep: async () => {}, pollMs: 0 };
    const ok = await api.checkCollectorAccess('default', job, 100, 200, fast);
    expect(ok).toMatchObject({ state: 'ok', found: 12 });
    expect(g.savedJobs.has(String(job.id))).toBe(false);
    expect(g.pending.size).toBe(0);
    expect([...g.collectRuns.values()][0].body.run).toMatchObject({ mode: 'list', earliest: 100, latest: 200 });
    cribl.collectAccessError = () => 'User: arn:aws:sts::111111111111:assumed-role/main-default/w is not authorized to perform: sts:AssumeRole on resource: ' + ROLE;
    const bad = await api.checkCollectorAccess('default', job, 100, 200, fast);
    expect(bad).toMatchObject({ state: 'failed', message: expect.stringMatching(/not authorized/), advice: expect.stringMatching(/trust policy/) });
  });
  it('the engine refuses an app-saved S3 Collector on an Azure group, and explains AWS failures on chunks', async () => {
    const cribl = new FakeCribl();
    const f = (u: string, i?: RequestInit) => cribl.fetch(u, i);
    const api = new CriblApi(f, '/api/v1');
    const store = new RunStore(new KvStore(f, '/api/v1'));
    let clock = 1_700_000_000_000;
    cribl.groupCloudProvider.default = 'azure';
    const run = createRun(config({ delivery: 'collect', query: '', collect: { group: 'default', source: { kind: 's3', bucket: 'acme', assumeRoleArn: ROLE } } }), 'browser', 'r1', clock);
    await store.saveRun(run);
    let r = await driveRun('r1', { api, store, engine: 'browser', now: () => clock });
    expect(r?.status).toBe('failed');
    expect(r?.collect?.error).toMatch(/runs on Azure/);
    expect(cribl.stream.get('default')!.savedJobs.size).toBe(1); // only the seeded Windows Collector

    cribl.groupCloudProvider.default = 'aws';
    cribl.collectAccessError = (b) => (b.run?.mode === 'run' ? 'AccessDenied: Access Denied' : undefined);
    const run2 = createRun(config({ delivery: 'collect', query: '', retries: 0, collect: { group: 'default', source: { kind: 'saved', id: 'Windows' } } }), 'browser', 'r2', clock);
    await store.saveRun(run2);
    r = undefined;
    for (let i = 0; i < 30 && r?.status !== 'failed' && r?.status !== 'completed_with_errors'; i++) {
      r = await driveRun('r2', { api, store, engine: 'browser', now: () => clock });
      clock += 20_000;
    }
    expect(r?.chunks[0].error).toMatch(/AccessDenied.*s3:ListBucket on the bucket and s3:GetObject/);
  });
});
