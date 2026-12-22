// 1.3.113: Create Collector: a kept chunker_<name> Collector, from a bucket, a Search S3 provider or a
// Lake dataset; commits and deploys only its own files; never copies keys.
import { describe, expect, it } from 'vitest';
import { CriblApi } from '../shared/api.ts';
import { appRulesetId } from '../shared/stream/breakers.ts';
import { createCollector, createProblems, describeCreate, namedCollector, namedCollectorId, providerAuthText, s3Providers, sourceFromProvider } from '../shared/stream/collectorCreate.ts';
import { AGENT_TOOLS } from '../shared/agent/tools.ts';
import { KvStore, RunStore } from '../shared/store.ts';
import { HISTORY_PREFIX, recordKey, type ObjRecord } from '../shared/stream/streamObjects.ts';
import { FakeCribl } from './fakeCribl.ts';

const DIR = 'groups/default/local/cribl';

function setup() {
  const cribl = new FakeCribl();
  const f = (u: string, i?: RequestInit) => cribl.fetch(u, i);
  const api = new CriblApi(f, '/api/v1');
  const kv = new KvStore(f, '/api/v1');
  const ctx = { kv, by: 'tester', now: () => 1_700_000_000_000 };
  return { cribl, g: cribl.stream.get('default')!, api, kv, ctx };
}

const ROLE = { id: 'trail', type: 's3', region: 'us-west-2', awsAuthenticationMethod: 'auto', enableAssumeRole: true, assumeRoleArn: 'arn:aws:iam::123456789012:role/reader', assumeRoleExternalId: 'ext-1' };
const KEYS = { id: 'old', type: 's3', awsAuthenticationMethod: 'manual', awsApiKey: 'AKIAEXAMPLE', awsSecretKey: 'shh' };

describe('Create Collector: pure', () => {
  it('names it chunker_<name>, never twice, and refuses an empty one', () => {
    expect(namedCollectorId('CloudTrail Prod')).toBe('chunker_cloudtrail_prod');
    expect(namedCollectorId('chunker_trail')).toBe('chunker_trail');
    expect(namedCollectorId('  !!  ')).toBe('');
  });

  it('reads S3 providers: region and role only, with the datasets that use them', () => {
    const ps = s3Providers([ROLE, KEYS, { id: 'http', type: 'api_http' }], [{ id: 'ct', type: 's3', provider: 'trail' }, { id: 'x', type: 'cribl_lake', provider: 'trail' }]);
    expect(ps.map((p) => p.id)).toEqual(['old', 'trail']);
    expect(ps[1]).toEqual({ id: 'trail', region: 'us-west-2', auth: { kind: 'role', roleArn: ROLE.assumeRoleArn, externalId: 'ext-1', base: 'auto' }, datasets: ['ct'] });
    expect(JSON.stringify(ps)).not.toMatch(/AKIAEXAMPLE|shh/);
    expect(providerAuthText(ps[0]!.auth).usable).toBe(false);
    expect(providerAuthText(ps[1]!.auth).usable).toBe(true);
  });

  it('a provider gives the bucket its region and role; the body carries no keys', () => {
    const [p] = s3Providers([ROLE], []);
    const source = sourceFromProvider(p!, 'acme-trail', '/AWSLogs/');
    expect(source).toEqual({ kind: 's3', bucket: 'acme-trail', path: '/AWSLogs/', region: 'us-west-2', assumeRoleArn: ROLE.assumeRoleArn, externalId: 'ext-1' });
    const body = namedCollector({ group: 'default', name: 'trail', source, from: 'provider trail' });
    expect(body.id).toBe('chunker_trail');
    expect(body.description).toBe('Made in Chunker from provider trail.');
    expect(JSON.stringify(body)).not.toMatch(/awsApiKey|awsSecretKey/);
    expect(describeCreate({ group: 'default', name: 'trail', source }).join(' ')).toMatch(/No access keys/);
  });

  it('checks the bucket, the ARN and the name before anything is written', () => {
    expect(createProblems({ group: 'default', name: 'x', source: { kind: 's3', bucket: 's3://a/b' } })).toEqual(['Enter the bucket name alone (no s3:// and no path); put the prefix under Path.']);
    expect(createProblems({ group: 'default', name: 'x', source: { kind: 's3', bucket: 'a', assumeRoleArn: 'role/x' } })[0]).toMatch(/ARN/);
    expect(createProblems({ group: '', name: '', source: { kind: 'lake', dataset: '' } })).toHaveLength(3);
  });
});

describe('Create Collector: against the in-memory Cribl', () => {
  it('lists the S3 providers through the API', async () => {
    const t = setup();
    t.cribl.searchProviders.set('trail', ROLE);
    t.cribl.searchProviders.set('old', KEYS);
    t.cribl.searchDatasetList = [{ id: 'ct', type: 's3', provider: 'trail' }];
    const ps = await t.api.searchS3Providers();
    expect(ps.map((p) => [p.id, p.datasets])).toEqual([['old', []], ['trail', ['ct']]]);
    expect(JSON.stringify(ps)).not.toMatch(/AKIAEXAMPLE|shh/);
  });

  it('saves it, commits only jobs.yml, deploys, and keeps it', async () => {
    const t = setup();
    const res = await createCollector(t.api, { group: 'default', name: 'trail', source: { kind: 's3', bucket: 'acme', path: '/logs/', assumeRoleArn: ROLE.assumeRoleArn } }, t.ctx);
    expect(res.error).toBeUndefined();
    expect(res).toMatchObject({ id: 'chunker_trail', deployed: true, files: [`${DIR}/jobs.yml`] });
    expect(t.g.savedJobs.get('chunker_trail')).toMatchObject({ collector: { type: 's3', conf: { path: '/logs/', enableAssumeRole: true } } });
    expect(t.g.commits.at(-1)).toMatchObject({ files: [`${DIR}/jobs.yml`], message: 'Chunker: create Collector chunker_trail' });
    expect(await t.kv.get<ObjRecord>(recordKey('default', 'collector', 'chunker_trail'))).toMatchObject({ keep: true });
    expect((await t.kv.keys(HISTORY_PREFIX)).length).toBe(1);
  });

  it('with a new ruleset, saves and commits breakers.yml too', async () => {
    const t = setup();
    const ct = { arrayField: 'Records', timeField: 'eventTime' };
    const res = await createCollector(t.api, { group: 'default', name: 'ct', source: { kind: 's3', bucket: 'acme', newRuleset: ct } }, t.ctx);
    expect(res.error).toBeUndefined();
    expect(res.ruleset).toBe(appRulesetId(ct));
    expect([...t.g.commits.at(-1)!.files].sort()).toEqual([`${DIR}/breakers.yml`, `${DIR}/jobs.yml`]);
    expect(t.g.savedJobs.get('chunker_ct')).toMatchObject({ input: { breakerRulesets: [appRulesetId(ct)] } });
  });

  it('refuses a name that exists, and holds when someone else\'s change is in jobs.yml', async () => {
    const t = setup();
    await createCollector(t.api, { group: 'default', name: 'lake', source: { kind: 'lake', dataset: 'windows_xml' } }, t.ctx);
    const again = await createCollector(t.api, { group: 'default', name: 'lake', source: { kind: 'lake', dataset: 'windows_xml' } }, t.ctx);
    expect(again.error).toMatch(/already has a Collector named chunker_lake/);
    t.g.pending.add(`${DIR}/jobs.yml`);
    const held = await createCollector(t.api, { group: 'default', name: 'other', source: { kind: 'lake', dataset: 'windows_xml' } }, t.ctx);
    expect(held).toMatchObject({ holdFor: 'commit' });
    expect(held.hold).toMatch(/this would commit/);
    expect(t.g.savedJobs.has('chunker_other')).toBe(false);
  });
});

describe('Ask Chunker: create_collector', () => {
  it('lists providers with no source, asks first, then creates from a provider and its dataset; refuses a keys provider', async () => {
    const t = setup();
    t.cribl.searchProviders.set('trail', ROLE);
    t.cribl.searchProviders.set('old', KEYS);
    t.cribl.searchDatasetList = [{ id: 'ct', type: 's3', provider: 'trail', bucket: 'acme-trail', path: '/AWSLogs/' }];
    const tool = AGENT_TOOLS.find((x) => x.name === 'create_collector')!;
    const f = (u: string, i?: RequestInit) => t.cribl.fetch(u, i);
    const ctx = { api: t.api, store: new RunStore(new KvStore(f, '/api/v1')), where: 'browser' as const, user: 'tester' };
    const list = await tool.run(ctx, { group: 'default', name: 'trail' }, { confirm: false });
    expect(list).toMatchObject({ status: 'ok' });
    expect(JSON.stringify(list)).not.toMatch(/AKIAEXAMPLE|shh/);
    expect(await tool.run(ctx, { group: 'default', name: 'x', provider: 'old', bucket: 'b' }, { confirm: true })).toMatchObject({ status: 'error' });
    const ask = await tool.run(ctx, { group: 'default', name: 'trail', provider: 'trail', searchDataset: 'ct' }, { confirm: false });
    expect(ask.status).toBe('needs_confirmation');
    expect(t.g.savedJobs.has('chunker_trail')).toBe(false);
    const done = await tool.run(ctx, { group: 'default', name: 'trail', provider: 'trail', searchDataset: 'ct' }, { confirm: true });
    expect(done).toMatchObject({ status: 'ok', result: { collector: 'chunker_trail', deployed: true } });
    expect(t.g.savedJobs.get('chunker_trail')).toMatchObject({ collector: { conf: { path: '/AWSLogs/', assumeRoleArn: ROLE.assumeRoleArn, assumeRoleExternalId: 'ext-1' } } });
  });
});
