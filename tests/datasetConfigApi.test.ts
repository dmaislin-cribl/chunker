// Dataset settings (1.3.153) against FakeCribl: save (whole-record PATCH, changed-since), Duplicate as…,
// the app's Search rulesets, and the Put back history in KV.
import { describe, expect, it } from 'vitest';
import { ChangedSinceError, CriblApi } from '../shared/api.ts';
import { KvStore, RunStore, datasetConfigPrefix } from '../shared/store.ts';
import { configHash, duplicateConfig, editable, toVersion, CONFIG_HISTORY_KEEP, type Rec } from '../shared/sources/datasetConfig.ts';
import { SEARCH_AWS_LARGE, SEARCH_RECORDS_LARGE } from '../shared/sources/searchRulesets.ts';
import { FakeCribl } from './fakeCribl.ts';

const ct = (): Rec => ({
  id: 'CloudTrail_V2', type: 's3', provider: 'aws_role', searchVersion: 'v2', description: 'CloudTrail', timeCreated: 1, lastUsed: 2, searchCount30d: 3,
  paths: [{ bucket: 'example-trail/AWSLogs/${accountId}/CloudTrail/${region}/${_time:%Y}/${_time:%m}/${_time:%d}/', autoDetectRegion: true, partitioningScheme: 'none', filters: [{ filter: '**', dataTypeId: 'CloudTrail_NDJSON' }] }],
  storageClasses: ['STANDARD'], futureField: 'kept',
});

function setup() {
  const cribl = new FakeCribl();
  cribl.searchDatasetList = [ct(), { id: 'lh', type: 'cribl_search', provider: 'lakehouse', engine: 'e1', retentionPeriod: 30 }, { id: 'edge_logs', type: 'cribl_meta' }];
  return { cribl, api: new CriblApi(cribl.fetch, '/api/v1'), store: new RunStore(new KvStore(cribl.fetch, '/api/v1')) };
}

describe('updateSearchDataset', () => {
  it('PATCHes the whole record (unknown fields kept, read-only dropped) and keeps the old one first', async () => {
    const { cribl, api, store } = setup();
    const raw = (await api.searchDatasetConfig('CloudTrail_V2'))!;
    const next = { ...editable(raw), description: 'Trail' };
    let kept: Rec | undefined;
    const { before, after } = await api.updateSearchDataset('CloudTrail_V2', next, configHash(raw), async (fresh) => {
      kept = fresh;
      await store.keepDatasetConfig('CloudTrail_V2', fresh, next, { by: 'alice', via: 'save', now: 1000 });
    });
    expect(kept).toEqual(before);
    expect(cribl.datasetPatchBodies).toHaveLength(1);
    const body = cribl.datasetPatchBodies[0]!;
    expect(body).toMatchObject({ description: 'Trail', futureField: 'kept', timeCreated: 1, id: 'CloudTrail_V2', type: 's3' });
    expect(body).not.toHaveProperty('lastUsed');
    expect(body).not.toHaveProperty('searchCount30d');
    expect(after.description).toBe('Trail');
    const hist = await store.datasetConfigHistory('CloudTrail_V2');
    expect(hist).toHaveLength(1);
    expect(hist[0]).toMatchObject({ by: 'alice', via: 'save', changes: ['Description: CloudTrail → Trail'] });
    expect(hist[0]!.record!.description).toBe('CloudTrail');
    expect(hist[0]!.record).not.toHaveProperty('lastUsed');
  });

  it('refuses when the dataset changed since it was read, writing nothing', async () => {
    const { cribl, api } = setup();
    const raw = (await api.searchDatasetConfig('CloudTrail_V2'))!;
    const hash = configHash(raw);
    cribl.searchDatasetList[0] = { ...cribl.searchDatasetList[0]!, description: 'someone else' };
    let wrote = false;
    const err = await api.updateSearchDataset('CloudTrail_V2', { ...editable(raw), description: 'mine' }, hash, async () => { wrote = true; }).catch((e) => e);
    expect(err).toBeInstanceOf(ChangedSinceError);
    expect((err as ChangedSinceError).current.description).toBe('someone else');
    expect(wrote).toBe(false);
    expect(cribl.datasetPatches).toEqual([]);
  });

  it('a read-only change (lastUsed) is not a change', async () => {
    const { cribl, api } = setup();
    const raw = (await api.searchDatasetConfig('CloudTrail_V2'))!;
    cribl.searchDatasetList[0] = { ...cribl.searchDatasetList[0]!, lastUsed: 999 };
    await api.updateSearchDataset('CloudTrail_V2', { ...editable(raw), description: 'x' }, configHash(raw));
    expect(cribl.datasetPatches).toEqual(['CloudTrail_V2']);
  });

  it('switches v2 → v1 in place; Cribl\'s refusals come through', async () => {
    const { cribl, api } = setup();
    const raw = (await api.searchDatasetConfig('CloudTrail_V2'))!;
    const v1 = toVersion(raw, 'v1').config!;
    const { after } = await api.updateSearchDataset('CloudTrail_V2', v1, configHash(raw));
    expect(after).toMatchObject({ searchVersion: 'v1', bucket: (raw.paths as Rec[])[0]!.bucket, breakerRulesets: [SEARCH_AWS_LARGE, SEARCH_RECORDS_LARGE, 'Cribl Search'] });
    expect(after).not.toHaveProperty('paths');
    // Back to v2 without a license: the reason says so.
    cribl.v2Forbidden = true;
    const now = (await api.searchDatasetConfig('CloudTrail_V2'))!;
    await expect(api.updateSearchDataset('CloudTrail_V2', toVersion(now, 'v2').config!, configHash(now))).rejects.toThrow(/Enterprise license/);
  });

  it('refuses bad settings, Cribl-managed datasets and Lakehouse engine changes before any write', async () => {
    const { cribl, api } = setup();
    const raw = (await api.searchDatasetConfig('CloudTrail_V2'))!;
    await expect(api.updateSearchDataset('CloudTrail_V2', { ...editable(raw), paths: [] }, configHash(raw))).rejects.toThrow(/needs a path/);
    const meta = (await api.searchDatasetConfig('edge_logs'))!;
    await expect(api.updateSearchDataset('edge_logs', meta, configHash(meta))).rejects.toThrow(/Cribl manages/);
    const lh = (await api.searchDatasetConfig('lh'))!;
    // The engine comes from the fresh read, so asking for another is ignored, not sent.
    await api.updateSearchDataset('lh', { ...lh, engine: 'e2', retentionPeriod: 60 }, configHash(lh));
    expect(cribl.datasetPatchBodies.at(-1)).toMatchObject({ engine: 'e1', retentionPeriod: 60 });
    expect(cribl.datasetPatches).toEqual(['lh']);
  });
});

describe('createSearchDatasetRaw (Duplicate as…)', () => {
  it('POSTs a v1 copy; a taken id answers false; v2 without a license is explained', async () => {
    const { cribl, api } = setup();
    const raw = (await api.searchDatasetConfig('CloudTrail_V2'))!;
    const copy = duplicateConfig(raw, 'CloudTrail_V2_v1', 'v1').config!;
    expect(await api.createSearchDatasetRaw(copy)).toBe(true);
    expect(cribl.datasetPosts).toEqual(['CloudTrail_V2_v1']);
    const made = cribl.searchDatasetList.find((d) => d.id === 'CloudTrail_V2_v1')!;
    expect(made).toMatchObject({ searchVersion: 'v1', type: 's3', provider: 'aws_role' });
    expect(made).not.toHaveProperty('timeCreated');
    expect(await api.createSearchDatasetRaw(copy)).toBe(false);
    cribl.v2Forbidden = true;
    await expect(api.createSearchDatasetRaw({ ...duplicateConfig(raw, 'CloudTrail_V2_b').config! })).rejects.toThrow(/Enterprise license/);
    // The original is untouched.
    expect(cribl.datasetPatches).toEqual([]);
  });
  it('refuses Lakehouse copies', async () => {
    const { api } = setup();
    await expect(api.createSearchDatasetRaw({ id: 'lh2', type: 'cribl_search', engine: 'e1', retentionPeriod: 30 })).rejects.toThrow(/Lakehouse/);
  });
});

describe('Search rulesets', () => {
  it('writes the app rulesets once, then only when they differ; never anyone else\'s', async () => {
    const { cribl, api } = setup();
    const writes = await api.searchRulesetWrites([SEARCH_AWS_LARGE, SEARCH_RECORDS_LARGE, 'Cribl Search']);
    expect(writes.map((w) => w.id)).toEqual([SEARCH_AWS_LARGE, SEARCH_RECORDS_LARGE]);
    for (const w of writes) expect(await api.saveSearchRuleset(w.body)).toBe('created');
    expect(cribl.searchRulesetWrites).toEqual([`POST ${SEARCH_AWS_LARGE}`, `POST ${SEARCH_RECORDS_LARGE}`]);
    expect(await api.searchRulesetWrites([SEARCH_AWS_LARGE, SEARCH_RECORDS_LARGE])).toEqual([]);
    expect(await api.saveSearchRuleset(writes[1]!.body)).toBe('same');
    const older = { ...writes[1]!.body, rules: [] };
    cribl.searchBreakerList = cribl.searchBreakerList.map((r) => (r.id === SEARCH_RECORDS_LARGE ? older : r));
    expect(await api.saveSearchRuleset(writes[1]!.body)).toBe('updated');
    await expect(api.saveSearchRuleset({ id: 'AWS Datatypes', rules: [] })).rejects.toThrow(/only changes its own/);
    expect(await api.searchRulesetWrites(['Cribl Search'])).toEqual([]);
  });
});

describe('history', () => {
  it('keeps the newest ten, drops the old, encodes odd ids, and never keeps credential-looking records', async () => {
    const { cribl, store } = setup();
    const day = 86_400_000;
    const now = 200 * day;
    await store.keepDatasetConfig('odd id', { id: 'odd id', description: 'old' }, { id: 'odd id', description: 'new' }, { now: now - 100 * day });
    for (let i = 0; i < 12; i++) await store.keepDatasetConfig('odd id', { id: 'odd id', description: `d${i}` }, { id: 'odd id', description: `d${i + 1}` }, { now: now + i });
    const hist = await store.datasetConfigHistory('odd id');
    expect(hist).toHaveLength(CONFIG_HISTORY_KEEP);
    expect(hist[0]!.at).toBe(now + 11);
    expect(hist.every((h) => h.key.startsWith(datasetConfigPrefix('odd id')))).toBe(true);
    expect([...cribl.kv.keys()].every((k) => /^[A-Za-z0-9/_.-]+$/.test(k))).toBe(true);
    const v = await store.keepDatasetConfig('s', { id: 's', awsSecretKey: 'shh', description: 'a' }, { id: 's', description: 'b' }, { now });
    expect(v.record).toBeUndefined();
    expect(v.notKept).toMatch(/credential/);
    expect(JSON.stringify([...cribl.kv.values()])).not.toContain('shh');
  });
});
