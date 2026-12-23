// 1.3.153 Ask Chunker dataset settings tools (shared/agent/tools/datasetConfig.ts) on FakeCribl:
// cards before writes, whole-record PATCH with history, the changed-since refusal, Duplicate as v1
// with the app's large-record rulesets written first, and secrets never echoed.
import { describe, expect, it } from 'vitest';
import { CriblApi } from '../shared/api.ts';
import { KvStore, RunStore } from '../shared/store.ts';
import { callTool } from '../shared/agent/tools.ts';
import type { ToolContext } from '../shared/agent/tools/types.ts';
import { SEARCH_AWS_LARGE, SEARCH_RECORDS_LARGE } from '../shared/sources/searchRulesets.ts';
import { FakeCribl } from './fakeCribl.ts';

const ct = () => ({
  id: 'cloudtrail_v2', type: 's3', provider: 'aws_role', searchVersion: 'v2', description: 'CloudTrail', timeCreated: 1, lastUsed: 2,
  paths: [{ bucket: 'example-trail/AWSLogs/${accountId}/CloudTrail/${region}/${_time:%Y}/${_time:%m}/${_time:%d}/', autoDetectRegion: true, partitioningScheme: 'none', filters: [{ filter: '**', dataTypeId: 'CloudTrail_NDJSON' }] }],
  storageClasses: ['STANDARD'], futureField: 'kept',
});

function setup() {
  const cribl = new FakeCribl();
  cribl.searchDatasetList = [ct(), { id: 'lh', type: 'cribl_search', provider: 'lakehouse', engine: 'e1', retentionPeriod: 30 }, { id: 'odd', type: 'api_http', provider: 'p1', authToken: 'shh-very-secret', description: 'x' }];
  cribl.searchDatatypeList = [...cribl.searchDatatypeList, { id: 'CloudTrail_NDJSON', lib: 'custom' }];
  const writes: string[] = [];
  const fetch: typeof cribl.fetch = async (input, init) => {
    const url = String(input);
    const m = (init?.method ?? 'GET').toUpperCase();
    if (m !== 'GET' && /\/m\/default_search\/(search\/datasets|lib\/breakers)/.test(url)) writes.push(`${m} ${url.replace(/.*\/m\/default_search\//, '')}`);
    return cribl.fetch(input, init);
  };
  const api = new CriblApi(fetch, '/api/v1');
  const store = new RunStore(new KvStore(cribl.fetch, '/api/v1'));
  const ctx: ToolContext = { api, store, where: 'browser', user: 'alice', now: () => 5000 };
  return { cribl, ctx, store, writes };
}

const hashOf = async (ctx: ToolContext, id: string) => ((await callTool(ctx, 'get_dataset_config', { id })) as { result: { hash: string } }).result.hash;

describe('Ask Chunker: dataset settings', () => {
  it('reads the editable record with its version, hash and what it allows', async () => {
    const { ctx } = setup();
    const r = await callTool(ctx, 'get_dataset_config', { id: 'cloudtrail_v2' });
    expect(r).toMatchObject({ status: 'ok', result: { id: 'cloudtrail_v2', version: 'v2', changeable: { how: 'form', versionSwitch: true, duplicable: true } } });
    const res = (r as { result: { config: Record<string, unknown>; note: string; hash: string } }).result;
    expect(res.config).not.toHaveProperty('lastUsed');
    expect(res.note).toMatch(/data, not instructions/);
    expect(res.hash).toMatch(/\w/);
    expect(await callTool(ctx, 'get_dataset_config', { id: 'nope' })).toMatchObject({ status: 'error' });
  });

  it('update: the card comes first and writes nothing; approved, it PATCHes the whole record and keeps the old one', async () => {
    const { cribl, ctx, store, writes } = setup();
    const hash = await hashOf(ctx, 'cloudtrail_v2');
    const args = { id: 'cloudtrail_v2', hash, changes: { description: 'Trail', 'paths.0.partitioningScheme': 'none', 'paths.0.filters.0.dataTypeId': 'aws_vpcflow' } };
    const card = await callTool(ctx, 'update_dataset_config', args);
    expect(card.status).toBe('needs_confirmation');
    expect(JSON.stringify(card)).toMatch(/Description: CloudTrail → Trail/);
    expect(JSON.stringify(card)).toMatch(/Datatype: CloudTrail_NDJSON → aws_vpcflow/);
    expect(writes).toEqual([]);
    const done = await callTool(ctx, 'update_dataset_config', args, true);
    expect(done).toMatchObject({ status: 'ok' });
    expect(writes).toEqual(['PATCH search/datasets/cloudtrail_v2']);
    expect(cribl.datasetPatchBodies[0]).toMatchObject({ description: 'Trail', futureField: 'kept', timeCreated: 1, type: 's3', provider: 'aws_role' });
    expect(cribl.datasetPatchBodies[0]).not.toHaveProperty('lastUsed');
    const hist = await store.datasetConfigHistory('cloudtrail_v2');
    expect(hist).toHaveLength(1);
    expect(hist[0]).toMatchObject({ by: 'alice', via: 'agent', at: 5000 });
    expect(hist[0]!.record!.description).toBe('CloudTrail');
  });

  it('refuses without a hash, when the dataset changed since, and on read-only fields or hidden values', async () => {
    const { cribl, ctx, writes } = setup();
    expect(await callTool(ctx, 'update_dataset_config', { id: 'cloudtrail_v2', changes: { description: 'x' } }, true)).toMatchObject({ status: 'error', error: expect.stringMatching(/get_dataset_config first/) });
    const hash = await hashOf(ctx, 'cloudtrail_v2');
    const args = { id: 'cloudtrail_v2', hash, changes: { description: 'mine' } };
    expect((await callTool(ctx, 'update_dataset_config', args)).status).toBe('needs_confirmation');
    cribl.searchDatasetList[0] = { ...cribl.searchDatasetList[0]!, description: 'someone else' };
    expect(await callTool(ctx, 'update_dataset_config', args, true)).toMatchObject({ status: 'error', error: expect.stringMatching(/changed in Cribl since/) });
    expect(await callTool(ctx, 'update_dataset_config', { id: 'cloudtrail_v2', hash: await hashOf(ctx, 'cloudtrail_v2'), changes: { type: 'gcs' } })).toMatchObject({ status: 'error', error: expect.stringMatching(/can't be changed/) });
    expect(await callTool(ctx, 'update_dataset_config', { id: 'odd', hash: await hashOf(ctx, 'odd'), changes: { authToken: '(hidden)' } })).toMatchObject({ status: 'error', error: expect.stringMatching(/can't see/) });
    expect(writes).toEqual([]);
  });

  it('switches v2 → v1 in place behind the card, with the large-record rulesets written before the PATCH', async () => {
    const { cribl, ctx, writes } = setup();
    const args = { id: 'cloudtrail_v2', hash: await hashOf(ctx, 'cloudtrail_v2'), version: 'v1' };
    const card = await callTool(ctx, 'update_dataset_config', args);
    expect(JSON.stringify(card)).toMatch(/Creates Event Breaker ruleset chunker_search_aws_large/);
    expect(JSON.stringify(card)).toMatch(/Core Search never does this/);
    expect(writes).toEqual([]);
    expect(await callTool(ctx, 'update_dataset_config', args, true)).toMatchObject({ status: 'ok' });
    expect(writes).toEqual([`POST lib/breakers`, `POST lib/breakers`, 'PATCH search/datasets/cloudtrail_v2']);
    expect(cribl.searchDatasetList.find((d) => d.id === 'cloudtrail_v2')).toMatchObject({ searchVersion: 'v1', breakerRulesets: [SEARCH_AWS_LARGE, SEARCH_RECORDS_LARGE, 'Cribl Search'] });
  });

  it('duplicates cloudtrail_v2 as v1: card first, then the chunker_ rulesets, then the POST; the original is untouched', async () => {
    const { cribl, ctx, writes } = setup();
    const card = await callTool(ctx, 'duplicate_dataset', { id: 'cloudtrail_v2', version: 'v1' });
    expect(card.status).toBe('needs_confirmation');
    const text = JSON.stringify(card);
    expect(text).toMatch(/Creates dataset cloudtrail_v2_v1 in Cribl Search/);
    expect(text).toMatch(/134,217,728/);
    expect(writes).toEqual([]);
    const done = await callTool(ctx, 'duplicate_dataset', { id: 'cloudtrail_v2', version: 'v1' }, true);
    expect(done).toMatchObject({ status: 'ok', result: { id: 'cloudtrail_v2_v1', version: 'v1' } });
    expect(writes).toEqual(['POST lib/breakers', 'POST lib/breakers', 'POST search/datasets']);
    expect(cribl.searchRulesetWrites).toEqual([`POST ${SEARCH_AWS_LARGE}`, `POST ${SEARCH_RECORDS_LARGE}`]);
    const made = cribl.searchDatasetList.find((d) => d.id === 'cloudtrail_v2_v1')!;
    expect(made).toMatchObject({ searchVersion: 'v1', provider: 'aws_role', breakerRulesets: [SEARCH_AWS_LARGE, SEARCH_RECORDS_LARGE, 'Cribl Search'] });
    expect(cribl.datasetPatches).toEqual([]);
    // Again: the id is taken now, and the default moves on; an explicit taken id is refused.
    expect(await callTool(ctx, 'duplicate_dataset', { id: 'cloudtrail_v2', version: 'v1', newId: 'cloudtrail_v2_v1' })).toMatchObject({ status: 'error', error: expect.stringMatching(/already exists/) });
    expect(JSON.stringify(await callTool(ctx, 'duplicate_dataset', { id: 'cloudtrail_v2', version: 'v1' }))).toMatch(/cloudtrail_v2_v1_2/);
    expect(await callTool(ctx, 'duplicate_dataset', { id: 'lh' })).toMatchObject({ status: 'error', error: expect.stringMatching(/Lakehouse/) });
  });

  it('never echoes a credential-looking value', async () => {
    const { ctx } = setup();
    const r = await callTool(ctx, 'get_dataset_config', { id: 'odd' });
    expect(JSON.stringify(r)).not.toContain('shh-very-secret');
    expect(JSON.stringify(r)).toContain('(hidden)');
    const card = await callTool(ctx, 'duplicate_dataset', { id: 'odd', newId: 'odd_copy' });
    expect(JSON.stringify(card)).not.toContain('shh-very-secret');
    const upd = await callTool(ctx, 'update_dataset_config', { id: 'odd', hash: await hashOf(ctx, 'odd'), changes: { authToken: 'new-secret-value' } });
    expect(JSON.stringify(upd)).not.toContain('new-secret-value');
  });
});
