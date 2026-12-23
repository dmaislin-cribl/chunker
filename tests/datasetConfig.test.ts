// Dataset settings (1.3.153): the pure model in shared/sources/datasetConfig.ts.
import { describe, expect, it } from 'vitest';
import {
  changeLines, configHash, configProblems, guessV2Datatype, copyIdFor, datasetIdProblem, duplicateConfig, editable, fieldModel, forSave, getPath, keepable,
  parseConfigJson, pathTokenProblem, READ_ONLY_FIELDS, relativeSeconds, setPath, SPLUNK_JOURNAL_DATATYPE, SPLUNK_JOURNAL_GLOB, toVersion, versionOf, type Rec,
} from '../shared/sources/datasetConfig.ts';
import { editability } from '../shared/sources/datasets.ts';
import { SEARCH_AWS_LARGE, SEARCH_DEFAULT_RULESET, SEARCH_RECORDS_LARGE } from '../shared/sources/searchRulesets.ts';

// CloudTrail_V2's real shape on demo (values made up).
const v2 = (): Rec => ({
  id: 'CloudTrail_V2', type: 's3', provider: 'aws_role', searchVersion: 'v2', description: 'CloudTrail', timeCreated: 1_700_000_000_000,
  paths: [{ bucket: 'example-trail/AWSLogs/${accountId}/CloudTrail/${region}/${_time:%Y}/${_time:%m}/${_time:%d}/', autoDetectRegion: true, partitioningScheme: 'none', filters: [{ filter: '**', dataTypeId: 'CloudTrail_NDJSON' }] }],
  storageClasses: ['STANDARD'], searchExecution: { backendId: 'dynamic' }, metadata: { latestRunInfo: { at: 1 } },
  lastUsed: 5, favorites: [], isFavorited: false, favoriteCount: 0, searchCount30d: 12, intelligenceEnabled: false, criblLakeCacheServerId: 'x', engine: 'junk',
});
const v1 = (): Rec => ({
  id: 'ct_v1', type: 's3', provider: 'aws_role', description: 'CloudTrail v1',
  bucket: 'example-trail/AWSLogs/${accountId}/CloudTrail/${region}/${_time:%Y}/${_time:%m}/${_time:%d}/', filter: 'true', autoDetectRegion: false, region: 'us-east-1', partitioningScheme: 'none',
  breakerRulesets: ['AWS Datatypes', 'Cribl Search'], extraPaths: [{ bucket: 'example-dr/${_time:%Y}/', filter: 'true', autoDetectRegion: true, partitioningScheme: 'none' }],
});

describe('reading a record', () => {
  it('drops read-only fields and engine on non-Lakehouse types', () => {
    const e = editable(v2());
    for (const k of READ_ONLY_FIELDS) expect(e).not.toHaveProperty(k);
    expect(e).not.toHaveProperty('engine');
    expect(e.timeCreated).toBe(1_700_000_000_000);
    expect(editable({ id: 'lh', type: 'cribl_search', engine: 'e1' }).engine).toBe('e1');
  });

  it('reads the version: v2 only when it says so', () => {
    expect(versionOf(v2())).toBe('v2');
    expect(versionOf(v1())).toBe('v1');
    expect(versionOf({ type: 'cribl_lake', searchConfig: { searchVersion: 'v2' } })).toBe('v2');
    expect(versionOf({ type: 'gcs' })).toBeUndefined();
  });

  it('forSave keeps unknown fields, the fixed ones from the fresh read, and nothing read-only', () => {
    const fresh = { ...v2(), futureField: { a: 1 } };
    const edited = { ...editable(fresh), description: 'new', id: 'other', type: 'gcs', lastUsed: 9 };
    const body = forSave(fresh, edited);
    expect(body.futureField).toEqual({ a: 1 });
    expect(body.description).toBe('new');
    expect(body.id).toBe('CloudTrail_V2');
    expect(body.type).toBe('s3');
    expect(body).not.toHaveProperty('lastUsed');
    // A field removed in the JSON editor is left out (PATCH removes it).
    const { storageClasses: _x, ...noClasses } = editable(fresh);
    expect(forSave(fresh, noClasses)).not.toHaveProperty('storageClasses');
  });

  it('forSave keeps a Lakehouse dataset on its engine and its rulesets', () => {
    const fresh = { id: 'lh', type: 'cribl_search', provider: 'lakehouse', engine: 'e1', retentionPeriod: 30, breakerRulesets: ['Cribl Search'] };
    const body = forSave(fresh, { ...fresh, engine: 'e2', breakerRulesets: ['x'], retentionPeriod: 60 });
    expect(body).toMatchObject({ engine: 'e1', breakerRulesets: ['Cribl Search'], retentionPeriod: 60 });
  });

  it('hashes the editable record, so read-only churn and key order do not count', () => {
    const a = v2();
    const b = { ...v2(), lastUsed: 999, searchCount30d: 0 };
    expect(configHash(a)).toBe(configHash(b));
    expect(configHash(a)).toBe(configHash(Object.fromEntries(Object.entries(a).reverse())));
    expect(configHash(a)).not.toBe(configHash({ ...a, description: 'changed' }));
  });

  it('gets and sets dotted paths without touching the original', () => {
    const r = v2();
    const s = setPath(r, 'paths.0.filters.0.dataTypeId', 'generic_ndjson');
    expect(getPath(s, 'paths.0.filters.0.dataTypeId')).toBe('generic_ndjson');
    expect(getPath(r, 'paths.0.filters.0.dataTypeId')).toBe('CloudTrail_NDJSON');
    expect(getPath(setPath({}, 'metadata.earliest', '-30d'), 'metadata.earliest')).toBe('-30d');
    expect(setPath({ a: 1 }, 'a', undefined)).toEqual({});
  });
});

describe('field models', () => {
  const keys = (type: string, v?: 'v1' | 'v2') => fieldModel(type, v).flatMap((s) => s.fields.map((f) => `${s.id}:${f.key}`));
  it('s3 v1: bucket, JS filter, region, scheme, More paths, rulesets', () => {
    const k = keys('s3', 'v1');
    for (const want of ['location:bucket', 'location:filter', 'location:autoDetectRegion', 'location:region', 'location:partitioningScheme', 'location:extraPaths', 'processing:breakerRulesets', 'processing:staleChannelFlushMs', 'advanced:storageClasses', 'advanced:skipEventTimeFilter', 'version:searchVersion']) expect(k).toContain(want);
    expect(k).not.toContain('location:paths');
  });
  it('s3 v2: one path with filters, the executor; no rulesets', () => {
    const k = keys('s3', 'v2');
    expect(k).toContain('location:paths');
    expect(k).toContain('location:searchExecution');
    expect(k.some((x) => x.startsWith('processing:'))).toBe(false);
    const paths = fieldModel('s3', 'v2').find((s) => s.id === 'location')!.fields.find((f) => f.key === 'paths')!;
    expect(paths.max).toBe(1);
    expect(paths.item!.map((f) => f.key)).toEqual(['bucket', 'autoDetectRegion', 'region', 'partitioningScheme', 'filters']);
  });
  it('azure_blob has containerName on v1 and no region; gcs is v1 only', () => {
    expect(keys('azure_blob', 'v1')).toContain('location:containerName');
    expect(keys('azure_blob', 'v1')).not.toContain('location:region');
    expect(keys('gcs')).not.toContain('version:searchVersion');
    expect(keys('gcs')).not.toContain('location:region');
  });
  it('Security Lake, Lake and Lakehouse', () => {
    expect(keys('amazon_security_lake')).toEqual(expect.arrayContaining(['location:path', 'location:selectedBuckets']));
    expect(keys('cribl_lake', 'v1').some((k) => k.startsWith('location:'))).toBe(false);
    expect(keys('cribl_lake', 'v2')).toContain('location:paths');
    const lh = fieldModel('cribl_search').find((s) => s.id === 'lakehouse')!.fields;
    expect(lh.find((f) => f.key === 'engine')!.readOnly).toBe(true);
    expect(lh.find((f) => f.key === 'breakerRulesets')!.readOnly).toBe(true);
    expect(lh.find((f) => f.key === 'retentionPeriod')).toMatchObject({ min: 1, max: 3650 });
  });
  it('other types get no form (JSON only)', () => {
    expect(fieldModel('api_http')).toEqual([]);
    expect(fieldModel('snowflake')).toEqual([]);
  });
});

describe('toVersion', () => {
  it('v2 → v1 moves the path up, maps CloudTrail to the large-record rulesets, and says what was lost', () => {
    const r = toVersion(v2(), 'v1');
    expect(r.problem).toBeUndefined();
    const c = r.config!;
    expect(c.searchVersion).toBe('v1');
    expect(c.bucket).toBe(v2().paths && (v2().paths as Rec[])[0]!.bucket);
    expect(c).toMatchObject({ filter: 'true', autoDetectRegion: true, partitioningScheme: 'none' });
    expect(c).not.toHaveProperty('paths');
    expect(c).not.toHaveProperty('searchExecution');
    expect(c.breakerRulesets).toEqual([SEARCH_AWS_LARGE, SEARCH_RECORDS_LARGE, SEARCH_DEFAULT_RULESET]);
    expect(r.lost).toEqual(['CloudTrail_NDJSON']);
    expect(configProblems(c)).toEqual([]);
  });
  it('v2 → v1: without AWS Datatypes the records ruleset leads; other data gets the default', () => {
    expect(toVersion(v2(), 'v1', { haveAws: false }).config!.breakerRulesets).toEqual([SEARCH_RECORDS_LARGE, SEARCH_DEFAULT_RULESET]);
    const flows = { id: 'flows', type: 's3', searchVersion: 'v2', paths: [{ bucket: 'b/flows/', filters: [{ filter: '*.log.gz', dataTypeId: 'aws_vpcflow' }] }, { bucket: 'b2/flows/', region: 'eu-west-1', autoDetectRegion: false, filters: [{ filter: '**', dataTypeId: 'aws_vpcflow' }] }] };
    const r = toVersion(flows, 'v1');
    expect(r.config!.breakerRulesets).toEqual([SEARCH_DEFAULT_RULESET]);
    expect(r.config!.extraPaths).toEqual([{ bucket: 'b2/flows/', filter: 'true', autoDetectRegion: false, region: 'eu-west-1', partitioningScheme: 'none' }]);
    expect(r.notes.join(' ')).toMatch(/\*\.log\.gz/);
  });
  it('Event Hubs data goes to the records ruleset', () => {
    const hub = { id: 'azure_eventhubs_archive', type: 'azure_blob', searchVersion: 'v2', paths: [{ bucket: 'insights-logs-signinlogs/', filters: [{ filter: '**', dataTypeId: 'generic_ndjson' }] }] };
    const c = toVersion(hub, 'v1').config!;
    expect(c.breakerRulesets).toEqual([SEARCH_RECORDS_LARGE, SEARCH_DEFAULT_RULESET]);
    expect(c.containerName).toBe('insights-logs-signinlogs/');
    expect(c).not.toHaveProperty('bucket');
    expect(c).not.toHaveProperty('region');
  });
  it('refuses a v2 dataset with acceleration on', () => {
    const r = toVersion({ ...v2(), metadata: { enableAcceleration: true } }, 'v1');
    expect(r.problem).toMatch(/searchVersion mismatch/);
    expect(r.config).toBeUndefined();
  });
  it('v1 → v2: one path, one ** filter, a guessed datatype; v1 fields kept', () => {
    const r = toVersion(v1(), 'v2', { datatypes: ['generic_ndjson', 'CloudTrail_NDJSON'] });
    const c = r.config!;
    expect(c.searchVersion).toBe('v2');
    expect(c.paths).toEqual([{ bucket: v1().bucket, autoDetectRegion: false, region: 'us-east-1', partitioningScheme: 'none', filters: [{ filter: '**', dataTypeId: 'CloudTrail_NDJSON' }] }]);
    expect(c.bucket).toBe(v1().bucket);
    expect(c.breakerRulesets).toEqual(['AWS Datatypes', 'Cribl Search']);
    expect(r.notes.join(' ')).toMatch(/More paths/);
    expect(configProblems(c)).toEqual([]);
  });
  it('v1 → v2 for Splunk buckets uses the journal glob and datatype', () => {
    const c = toVersion({ id: 'splunk', type: 's3', bucket: 'b/idx/', partitioningScheme: 'ddss' }, 'v2').config!;
    expect((c.paths as Rec[])[0]!.filters).toEqual([{ filter: SPLUNK_JOURNAL_GLOB, dataTypeId: SPLUNK_JOURNAL_DATATYPE }]);
  });
  it('a round trip v2 → v1 → v2 is valid', () => {
    const back = toVersion(toVersion(v2(), 'v1').config!, 'v2', { datatypes: ['CloudTrail_NDJSON'] }).config!;
    expect(configProblems(back)).toEqual([]);
    expect((back.paths as Rec[])[0]!.bucket).toBe((v2().paths as Rec[])[0]!.bucket);
  });
});

describe('configProblems', () => {
  const keysOf = (c: unknown, b?: Rec) => configProblems(c, b).map((p) => p.key);
  it('only takes an object', () => {
    expect(keysOf([])).toEqual(['']);
    expect(parseConfigJson('{').problem).toMatch(/Not valid JSON/);
    expect(parseConfigJson('[1]').problem).toMatch(/object/);
    expect(parseConfigJson('{"a":1}').config).toEqual({ a: 1 });
  });
  it('fixed fields, Lakehouse engine and rulesets, the acceleration switch', () => {
    expect(keysOf({ ...v2(), id: 'x' }, v2())).toContain('id');
    const lh = { id: 'lh', type: 'cribl_search', provider: 'lakehouse', engine: 'e1', retentionPeriod: 30, breakerRulesets: ['Cribl Search'] };
    expect(keysOf({ ...lh, engine: 'e2', breakerRulesets: ['x'] }, lh)).toEqual(expect.arrayContaining(['engine', 'breakerRulesets']));
    const acc = { ...v2(), metadata: { enableAcceleration: true } };
    expect(keysOf({ ...acc, searchVersion: 'v1', bucket: 'b' }, acc)).toContain('searchVersion');
  });
  it('required bucket, region when auto-detect is off, extra paths', () => {
    expect(keysOf({ type: 's3', bucket: '' })).toContain('bucket');
    expect(keysOf({ type: 's3', bucket: 'b', autoDetectRegion: false })).toContain('region');
    expect(keysOf({ type: 's3', bucket: 'b', extraPaths: [{ bucket: '', autoDetectRegion: false }] })).toEqual(expect.arrayContaining(['extraPaths.0.bucket', 'extraPaths.0.region']));
    expect(keysOf({ type: 'azure_blob', containerName: '' })).toContain('containerName');
    expect(keysOf({ type: 'azure_blob', containerName: 'c', autoDetectRegion: false })).toEqual([]);
  });
  it('v2: a path, filters, globs and datatypes', () => {
    expect(keysOf({ type: 's3', searchVersion: 'v2', paths: [] })).toContain('paths');
    expect(keysOf({ type: 's3', searchVersion: 'v2', paths: [{ bucket: 'b', filters: [] }] })).toContain('paths.0.filters');
    expect(keysOf({ type: 's3', searchVersion: 'v2', paths: [{ bucket: '', filters: [{ filter: '', dataTypeId: '' }] }] })).toEqual(expect.arrayContaining(['paths.0.bucket', 'paths.0.filters.0.filter', 'paths.0.filters.0.dataTypeId']));
    expect(keysOf({ type: 'cribl_lake', searchVersion: 'v2', paths: [{ filters: [{ filter: '**', dataTypeId: 'x' }] }] })).toEqual([]);
  });
  it('the executor oneOf', () => {
    const base = { type: 's3', searchVersion: 'v2', paths: [{ bucket: 'b', filters: [{ filter: '**', dataTypeId: 'x' }] }] };
    expect(keysOf({ ...base, searchExecution: { backendId: 'dynamic' } })).toEqual([]);
    expect(keysOf({ ...base, searchExecution: { backendId: 'byo', poolRoutingKey: 'pool-a' } })).toEqual([]);
    expect(keysOf({ ...base, searchExecution: { backendId: 'byo', poolRoutingKey: ' pad ' } })).toContain('searchExecution');
    expect(keysOf({ ...base, searchExecution: { backendId: 'dynamic', poolRoutingKey: 'x' } })).toContain('searchExecution');
    expect(keysOf({ ...base, searchExecution: { backendId: 'other' } })).toContain('searchExecution');
    expect(keysOf({ ...base, type: 'cribl_lake', searchExecution: { backendId: 'byo', poolRoutingKey: 'x' } })).toContain('searchExecution');
  });
  it('path time tokens: no unit twice, larger first', () => {
    expect(pathTokenProblem('b/${_time:%Y}/${_time:%m}/${_time:%d}/${_time:%H}')).toBeUndefined();
    expect(pathTokenProblem('b/${_time:%Y%m%d}/')).toBeUndefined();
    expect(pathTokenProblem('b/${_time:%Y}/${_time:%Y%m}/')).toMatch(/year appears twice/);
    expect(pathTokenProblem('b/${_time:%d}/${_time:%m}/')).toMatch(/larger to smaller/);
    expect(keysOf({ type: 's3', bucket: 'b/${_time:%H}/${_time:%d}/' })).toContain('bucket');
    expect(keysOf({ type: 's3', searchVersion: 'v2', paths: [{ bucket: 'b/${_time:%m}/${_time:%Y}/', filters: [{ filter: '**', dataTypeId: 'x' }] }] })).toContain('paths.0.bucket');
  });
  it('skip event time filter needs time in every path, or Splunk', () => {
    expect(keysOf({ type: 's3', bucket: 'b/${_time:%Y}/', skipEventTimeFilter: true })).toEqual([]);
    expect(keysOf({ type: 's3', bucket: 'b/${__earliest}/', skipEventTimeFilter: true })).toEqual([]);
    expect(keysOf({ type: 's3', bucket: 'b/idx/', partitioningScheme: 'ddss', skipEventTimeFilter: true })).toEqual([]);
    expect(keysOf({ type: 's3', bucket: 'b/${_time:%Y}/', extraPaths: [{ bucket: 'c/' }], skipEventTimeFilter: true })).toContain('skipEventTimeFilter');
  });
  it('SmartStore is not mixed; schemes are known', () => {
    expect(keysOf({ type: 's3', bucket: 'b', partitioningScheme: 'smart_store', extraPaths: [{ bucket: 'c', partitioningScheme: 'none' }] })).toContain('partitioningScheme');
    expect(keysOf({ type: 's3', bucket: 'b', partitioningScheme: 'weird' })).toContain('partitioningScheme');
  });
  it('storage classes, buffer timeout, scan mode', () => {
    expect(keysOf({ type: 's3', bucket: 'b', storageClasses: [] })).toContain('storageClasses');
    expect(keysOf({ type: 's3', bucket: 'b', storageClasses: ['Hot'] })).toContain('storageClasses');
    expect(keysOf({ type: 'azure_blob', containerName: 'c', storageClasses: ['Hot', 'Cold'] })).toEqual([]);
    expect(keysOf({ type: 's3', bucket: 'b', staleChannelFlushMs: 5 })).toContain('staleChannelFlushMs');
    expect(keysOf({ type: 's3', bucket: 'b', staleChannelFlushMs: 43_200_001 })).toContain('staleChannelFlushMs');
    expect(keysOf({ type: 's3', bucket: 'b', metadata: { scanMode: 'deep' } })).toContain('metadata.scanMode');
  });
  it('Lakehouse retention and expected range', () => {
    const lh = { type: 'cribl_search', engine: 'e', retentionPeriod: 30, expectedRelativeTimeRange: { earliest: '-30d', latest: '1d' } };
    expect(keysOf(lh)).toEqual([]);
    expect(keysOf({ ...lh, retentionPeriod: 0 })).toContain('retentionPeriod');
    expect(keysOf({ ...lh, retentionPeriod: 3651 })).toContain('retentionPeriod');
    expect(keysOf({ ...lh, retentionPeriod: 1.5 })).toContain('retentionPeriod');
    expect(keysOf({ ...lh, expectedRelativeTimeRange: { latest: '8d' } })).toContain('expectedRelativeTimeRange.latest');
    expect(keysOf({ ...lh, expectedRelativeTimeRange: { latest: '7d' } })).toEqual([]);
    expect(keysOf({ ...lh, expectedRelativeTimeRange: { latest: 'soon' } })).toContain('expectedRelativeTimeRange.latest');
    expect(relativeSeconds('+2h')).toBe(7200);
    expect(relativeSeconds('-1w')).toBe(-604_800);
  });
  it('Security Lake buckets: at least one, named, unique, with a region', () => {
    expect(keysOf({ type: 'amazon_security_lake', selectedBuckets: [] })).toContain('selectedBuckets');
    expect(keysOf({ type: 'amazon_security_lake', selectedBuckets: [{ name: 'a', region: 'us-east-1' }, { name: 'a', region: '' }] })).toEqual(expect.arrayContaining(['selectedBuckets.1.name', 'selectedBuckets.1.region']));
  });
});

describe('changeLines', () => {
  it('one line per field, paths and filters by row, read-only ignored', () => {
    const before = v2();
    const after = setPath(setPath({ ...v2(), description: 'Trail', lastUsed: 99 }, 'paths.0.filters.0.dataTypeId', 'generic_ndjson'), 'storageClasses', ['STANDARD', 'GLACIER_IR']);
    expect(changeLines(before, after)).toEqual([
      'Description: CloudTrail → Trail',
      'Path 1 · Filter 1 · Datatype: CloudTrail_NDJSON → generic_ndjson',
      'Storage classes: STANDARD → STANDARD, GLACIER_IR',
    ]);
    expect(changeLines(before, before)).toEqual([]);
  });
  it('added and removed rows, and a version switch', () => {
    const r = toVersion(v2(), 'v1').config!;
    const lines = changeLines(v2(), r);
    expect(lines).toContain('Search version: v2 → v1');
    expect(lines.some((l) => l.startsWith('Path 1: removed'))).toBe(true);
    expect(lines.some((l) => l.startsWith('Bucket path: — → example-trail'))).toBe(true);
    expect(changeLines(v1(), { ...v1(), extraPaths: [] })).toEqual(['More path 1: removed']);
  });
  it('hides secret-looking values', () => {
    expect(changeLines({ a: 1 }, { a: 1, sasToken: 'abc' })).toEqual(['sasToken: — → (hidden)']);
  });
});

describe('duplicate', () => {
  it('checks the id', () => {
    expect(datasetIdProblem('', [])).toMatch(/ID/);
    expect(datasetIdProblem('a b', [])).toMatch(/letters/);
    expect(datasetIdProblem('x'.repeat(513), [])).toMatch(/512/);
    expect(datasetIdProblem('CloudTrail_V2', ['CloudTrail_V2'])).toMatch(/already exists/);
    expect(datasetIdProblem('cloudtrail_v2', ['CloudTrail_V2'])).toMatch(/case/);
    expect(datasetIdProblem('CloudTrail_V2_v1', ['CloudTrail_V2'])).toBeUndefined();
  });
  it('names the copy after the version, avoiding taken ids', () => {
    expect(copyIdFor('CloudTrail_V2', 'v1', ['CloudTrail_V2'])).toBe('CloudTrail_V2_v1');
    expect(copyIdFor('CloudTrail_V2', 'v1', ['CloudTrail_V2_v1'])).toBe('CloudTrail_V2_v1_2');
    expect(copyIdFor('flows_v2', 'v1', [])).toBe('flows_v2_v1');
  });
  it('a v1 copy of a v2 dataset: converted, no read-only fields, no timeCreated or run info', () => {
    const d = duplicateConfig(v2(), 'CloudTrail_V2_v1', 'v1', { description: 'v1 test' });
    const c = d.config!;
    expect(c).toMatchObject({ id: 'CloudTrail_V2_v1', type: 's3', provider: 'aws_role', searchVersion: 'v1', description: 'v1 test' });
    expect(c).not.toHaveProperty('timeCreated');
    expect(c).not.toHaveProperty('lastUsed');
    expect(c.metadata).toEqual({});
    expect(c.breakerRulesets).toEqual([SEARCH_AWS_LARGE, SEARCH_RECORDS_LARGE, SEARCH_DEFAULT_RULESET]);
    expect(configProblems(c)).toEqual([]);
  });
  it('refuses Lakehouse', () => {
    expect(duplicateConfig({ id: 'lh', type: 'cribl_search', engine: 'e' }, 'x').problem).toMatch(/Lakehouse/);
  });
});

describe('keepable and editability', () => {
  it('a record with a credential-looking field or value is not kept', () => {
    expect(keepable(v2())).toEqual({ ok: true });
    expect(keepable({ ...v2(), awsSecretKey: 'abc' }).ok).toBe(false);
    expect(keepable({ a: { b: ['AKIAABCDEFGHIJKLMNOP'] } }).ok).toBe(false);
    expect(keepable({ secretKey: '' }).ok).toBe(true);
  });
  it('which datasets can be changed, and how', () => {
    const d = (type: string, more: Partial<{ id: string; provider: string; view: boolean; lakehouse: boolean }> = {}) => editability({ id: 'x', type, lakehouse: false, ...more });
    expect(d('s3')).toMatchObject({ ok: true, mode: 'form', versioned: true, duplicable: true });
    expect(d('gcs')).toMatchObject({ ok: true, mode: 'form', versioned: false });
    expect(d('cribl_search', { lakehouse: true })).toMatchObject({ ok: true, mode: 'form', duplicable: false });
    expect(d('api_http')).toMatchObject({ ok: true, mode: 'json' });
    expect(d('cribl_lake').ok && d('cribl_lake')).toMatchObject({ note: expect.stringMatching(/Cribl Lake/) });
    for (const t of ['cribl_edge', 'cribl_leader', 'cribl_meta']) expect(d(t).ok).toBe(false);
    expect(d('dataset_view', { view: true }).ok).toBe(false);
    expect(d('cribl_lake', { id: 'SearchChunker2_Cache_r1' }).ok).toBe(false);
  });
});

describe('guessV2Datatype on a real datatype list', () => {
  it('skips CloudTrail digest datatypes (live on demo the list holds cloudtrail_digest first)', () => {
    const raw = { id: 'CloudTrail_V2_v1', type: 's3', searchVersion: 'v1', bucket: 'b/AWSLogs/CloudTrail/', breakerRulesets: ['chunker_search_aws_large'] };
    expect(guessV2Datatype(raw, ['cloudtrail_digest', 'cloudtrail_insight', 'CloudTrail_NDJSON', 'generic_ndjson'])).toBe('CloudTrail_NDJSON');
    expect(guessV2Datatype(raw, ['cloudtrail_digest', 'generic_ndjson'])).toBe('generic_ndjson');
  });
});

describe('benchDatasetUse (the in-use warning before a save, 1.3.154)', () => {
  it('names a benchmark that reads the dataset or writes a copy of it', async () => {
    const { benchDatasetUse } = await import('../shared/bench/benchModel.ts');
    const b = { source: 'CloudTrail_V2', copies: [{ datasetId: 'chunker_bench_ct_flat', shape: 'flat', dest: 'lake' }], others: ['CloudTrail_V2_v1'] } as never;
    expect(benchDatasetUse(b, 'CloudTrail_V2')).toBe('reads');
    expect(benchDatasetUse(b, 'CloudTrail_V2_v1')).toBe('reads');
    expect(benchDatasetUse(b, 'chunker_bench_ct_flat')).toBe('writes');
    expect(benchDatasetUse(b, 'vpc_flows')).toBeUndefined();
  });
});
