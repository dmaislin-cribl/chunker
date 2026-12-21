import { describe, expect, it } from 'vitest';
import { CriblApi } from '../shared/api.ts';
import { runBody, validateCollectTarget } from '../shared/collect.ts';
import { driveRun } from '../shared/driver.ts';
import { checkTimeRange, detectDatatype, landAdvice, landChecks, landFields, relSeconds, sniffEvent, validateLand, widenEarliest, withLandFields } from '../shared/landing.ts';
import { createRun } from '../shared/runs.ts';
import { KvStore, RunStore } from '../shared/store.ts';
import type { CollectConfig, Run } from '../shared/types.ts';
import { FakeCribl } from './fakeCribl.ts';
import { config } from './helpers.ts';

const DIR = 'groups/default/local/cribl';
const DAY = 86_400;
const AVAILABLE = ['cloudtrail_event', 'aws_vpc_v2', 'aws_alb_accesslog', 'generic_ndjson', 'generic_csv', 'cribl_lake_parquet', 'CloudTrail_NDJSON'].map((id) => ({ id }));
const trail = (n: number) => ({ _raw: JSON.stringify({ eventVersion: '1.08', eventSource: 's3.amazonaws.com', eventName: `Get${n}`, eventTime: '2025-01-01T00:00:00Z' }) });

describe('landing: datatype detection', () => {
  it('reads what a sample event is', () => {
    expect(sniffEvent(trail(1))).toBe('cloudtrail');
    expect(sniffEvent({ _raw: '{"Records":[{"eventVersion":"1"}]}' })).toBe('records');
    expect(sniffEvent({ _raw: '{"a":1}' })).toBe('json');
    expect(sniffEvent({ _raw: '2 123456789012 eni-0abc 10.0.0.1 10.0.0.2 443 49152 6 10 840 1600000000 1600000060 ACCEPT OK' })).toBe('vpcflow');
    expect(sniffEvent({ _raw: '{"eventVersion":"1.08","eventSource":"s3","eventName":"Get' })).toBe('cloudtrail'); // cut, still named
    expect(sniffEvent({ _raw: 'plain text' })).toBeUndefined();
  });

  it('picks the sample first, then the kind, then the source dataset, then a generic one', () => {
    expect(detectDatatype({ events: [trail(1), trail(2)] }, AVAILABLE)).toMatchObject({ datatype: 'cloudtrail_event', from: 'sample' });
    // Records kept whole: each event is a file, so not cloudtrail_event; the source's own type fits.
    expect(detectDatatype({ kind: 'cloudtrail', keepWhole: true, sourceTypes: ['CloudTrail_NDJSON'] }, AVAILABLE)).toMatchObject({ datatype: 'CloudTrail_NDJSON', from: 'source' });
    expect(detectDatatype({ kind: 'cloudtrail', splits: true }, AVAILABLE)).toMatchObject({ datatype: 'cloudtrail_event', from: 'kind' });
    expect(detectDatatype({ kind: 'vpcflow' }, AVAILABLE)).toMatchObject({ datatype: 'aws_vpc_v2' });
    expect(detectDatatype({ events: [{ _raw: '{"a":1}' }] }, AVAILABLE)).toMatchObject({ datatype: 'generic_ndjson', from: 'generic' });
    expect(detectDatatype({ format: 'parquet' }, AVAILABLE)).toMatchObject({ datatype: 'cribl_lake_parquet' });
    expect(detectDatatype({ events: [{ _raw: 'plain' }] }, AVAILABLE)).toEqual({ from: 'none', why: expect.stringMatching(/Auto-Datatyping/) });
    // Only ids the workspace has.
    expect(detectDatatype({ kind: 'elb' }, AVAILABLE).datatype).toBeUndefined();
  });
});

describe('landing: fields, time range, advice', () => {
  it('adds dataset and datatype to the run\'s own Collector body, for Lakehouse only', () => {
    const land = { kind: 'lakehouse' as const, dataset: "o'k", datatype: 'cloudtrail_event' };
    expect(landFields(land)).toEqual([{ name: 'dataset', value: "'o\\'k'" }, { name: 'datatype', value: "'cloudtrail_event'" }]);
    expect(landFields({ kind: 'lake', dataset: 'x' })).toEqual([]);
    expect(withLandFields({ metadata: [{ name: 'dataset', value: "'old'" }, { name: 'env', value: "'p'" }] }, land).metadata).toEqual([{ name: 'env', value: "'p'" }, ...landFields(land)]);
    const b = runBody({ id: 'Windows', input: { type: 'collection' } }, { output: 'CS_Lakehouse_Engine', land }, 1, 2);
    expect(b.input).toMatchObject({ output: 'CS_Lakehouse_Engine', sendToRoutes: false, metadata: landFields(land) });
  });

  it('spots an expected time range that would re-time old events, and widens it with room', () => {
    expect(relSeconds('-30d')).toBe(-30 * DAY);
    expect(relSeconds('7d')).toBe(7 * DAY);
    expect(relSeconds('')).toBeUndefined();
    const now = 1_800_000_000;
    expect(checkTimeRange({ earliest: '-30d', latest: '7d' }, now - 400 * DAY, now)).toEqual({ narrow: true, earliest: '-30d', widenTo: '-407d' });
    expect(checkTimeRange({ earliest: '-30d' }, now - 10 * DAY, now).narrow).toBe(false);
    expect(checkTimeRange({}, now - 4000 * DAY, now).narrow).toBe(false);
    expect(widenEarliest(now - 1, now)).toBe('-8d');
  });

  it('advises in plain words and checks what is missing', () => {
    const now = 1_800_000_000;
    const f = { earliest: now - 400 * DAY, latest: now - 399 * DAY, now, retentionDays: 30, range: { earliest: '-30d', latest: '7d' } };
    const a = landAdvice({ kind: 'lakehouse', dataset: 'trail' }, f);
    expect(a.map((x) => x.title)).toEqual(['How the events find the dataset', 'Older events would get today\'s time', 'Retention is shorter than the data is old']);
    expect(a[1]).toMatchObject({ fix: 'widen', level: 'warning' });
    expect(a[0]!.text).toMatch(/never changes them/);
    expect(landAdvice({ kind: 'lakehouse', dataset: 'trail', widen: '-407d' }, f).some((x) => x.fix)).toBe(false);
    expect(validateLand({ kind: 'lakehouse', dataset: '', create: { retentionDays: 30 } })).toEqual([
      'Stream Replay: choose the Lakehouse dataset, or name a new one.',
      'Stream Replay: choose the Lakehouse engine for the new dataset.',
      'Stream Replay: the Worker Group has no Lakehouse Destination (type Cribl Search) to send through. Add one in Stream first.',
    ]);
    expect(validateLand({ kind: 'lake', dataset: 'bad name', create: { retentionDays: 30 } })[0]).toMatch(/can't be a Cribl Lake dataset name/);
    expect(validateCollectTarget({ group: 'default', source: { kind: 'saved', id: 'W' }, output: 'x', land: { kind: 'lake', dataset: 'ok' } })).toEqual([]);
    expect(landChecks({ kind: 'lakehouse', dataset: 'trail' }, 1, 2).map((c) => c.label)).toEqual(['Events in trail', 'Events that went to main instead']);
  });
});

function setup(collect: CollectConfig) {
  const cribl = new FakeCribl();
  const f = (u: string, i?: RequestInit) => cribl.fetch(u, i);
  const api = new CriblApi(f, '/api/v1');
  const store = new RunStore(new KvStore(f, '/api/v1'));
  let clock = 1_800_000_000_000;
  const run = createRun(config({ delivery: 'collect', query: '', collect, concurrency: 2, earliest: 1_800_000_000 - 400 * DAY, latest: 1_800_000_000 - 400 * DAY + 3 * 3600, chunkSeconds: 3600, chunkLabel: '1 hour' }), 'browser', 'r1', clock);
  const until = async (pred: (r: Run) => boolean, max = 60) => {
    let r: Run | undefined;
    for (let i = 0; i < max; i++) {
      r = await driveRun('r1', { api, store, engine: 'browser', now: () => clock });
      if (r && pred(r)) return r;
      clock += 20_000;
    }
    throw new Error(`condition not met; last status ${r?.status}: ${r?.log.at(-1)?.message}`);
  };
  const g = cribl.stream.get('default')!;
  g.outputs.set('CS_Lakehouse_Engine', { id: 'CS_Lakehouse_Engine', type: 'cribl_search_engine' });
  return { cribl, g, store, run, until };
}
const finished = (r: Run) => r.status !== 'running';

describe('landing: the engine', () => {
  it('Lakehouse: creates the dataset with a range that keeps old times, changes nothing in Stream, and tags each run', async () => {
    const t = setup({ group: 'default', source: { kind: 'saved', id: 'Windows' }, output: 'CS_Lakehouse_Engine', land: { kind: 'lakehouse', dataset: 'trail', engine: 'CloudTrail_Engine', create: { retentionDays: 500 }, datatype: 'cloudtrail_event' } });
    await t.store.saveRun(t.run);
    const r = await t.until(finished);
    expect(r.status).toBe('completed');
    const ds = t.cribl.searchDatasetList.find((d) => d.id === 'trail');
    expect(ds).toMatchObject({ provider: 'lakehouse', type: 'cribl_search', engine: 'CloudTrail_Engine', retentionPeriod: 500 });
    expect((ds!.expectedRelativeTimeRange as { earliest: string }).earliest).toBe('-407d');
    expect(t.g.commits).toHaveLength(0);
    expect(t.g.deploys).toHaveLength(0);
    const runs = [...t.g.collectRuns.values()];
    expect(runs.length).toBe(3);
    expect(runs.every((x) => x.body.input.output === 'CS_Lakehouse_Engine' && JSON.stringify(x.body.input.metadata) === JSON.stringify([{ name: 'dataset', value: "'trail'" }, { name: 'datatype', value: "'cloudtrail_event'" }]))).toBe(true);
    // The saved Collector itself is untouched.
    expect(t.g.savedJobs.get('Windows')?.input.metadata).toBeUndefined();
    expect(r.log.some((l) => /Created Lakehouse dataset trail on engine CloudTrail_Engine .*expecting events from -407d on/.test(l.message))).toBe(true);
  });

  it('Lakehouse: widens an existing dataset only when asked, once', async () => {
    const t = setup({ group: 'default', source: { kind: 'saved', id: 'Windows' }, output: 'CS_Lakehouse_Engine', land: { kind: 'lakehouse', dataset: 'old', widen: '-407d' } });
    t.cribl.searchDatasetList.push({ id: 'old', type: 'cribl_search', provider: 'lakehouse', engine: 'e', expectedRelativeTimeRange: { earliest: '-30d', latest: '7d' } });
    await t.store.saveRun(t.run);
    await t.until(finished);
    expect(t.cribl.datasetPatches).toEqual(['old']);
    expect(t.cribl.searchDatasetList.find((d) => d.id === 'old')?.expectedRelativeTimeRange).toEqual({ earliest: '-407d', latest: '7d' });
  });

  it('Lake: creates the dataset with its datatype and the app\'s Lake Destination, commits only its own files', async () => {
    const t = setup({ group: 'default', source: { kind: 'lake', dataset: 'windows_xml' }, output: 'chunker_lake_replayed', land: { kind: 'lake', dataset: 'replayed', create: { retentionDays: 400, format: 'parquet' }, datatype: 'cribl_lake_parquet' } });
    await t.store.saveRun(t.run);
    const r = await t.until(finished);
    expect(r.status).toBe('completed');
    expect(t.cribl.datasetBodies.get('replayed')).toMatchObject({ retentionPeriodInDays: 400, format: 'parquet', searchConfig: { datatypes: ['cribl_lake_parquet'] } });
    expect(t.g.outputs.get('chunker_lake_replayed')).toMatchObject({ type: 'cribl_lake', destPath: 'replayed', format: 'parquet' });
    expect(t.g.commits).toHaveLength(1);
    expect(t.g.commits[0].files.sort()).toEqual([`${DIR}/jobs.yml`, `${DIR}/outputs.yml`]);
    expect(t.g.commits[0].message).toMatch(/^Chunker: Collector chunker_lake_windows_xml and Lake Destination chunker_lake_replayed for Stream Replay run /);
    expect(r.collect?.createdOutputs).toEqual(['chunker_lake_replayed']);
    expect([...t.g.collectRuns.values()].every((x) => x.body.input.output === 'chunker_lake_replayed' && !x.body.input.metadata)).toBe(true);
  });

  it('Lake: a saved Collector commits only outputs.yml, and holds on someone else\'s pending Destinations', async () => {
    const t = setup({ group: 'default', source: { kind: 'saved', id: 'Windows' }, output: 'chunker_lake_x', land: { kind: 'lake', dataset: 'x' } });
    t.g.pending.add(`${DIR}/outputs.yml`);
    await t.store.saveRun(t.run);
    const held = await t.until((r) => !!r.collect?.hold);
    expect(held.collect?.hold).toMatch(/outputs\.yml.*its Lake Destination/);
    expect(t.g.outputs.has('chunker_lake_x')).toBe(false);
    t.cribl.userCommitAndDeploy('default', [`${DIR}/outputs.yml`], 'theirs', true);
    const r = await t.until(finished);
    expect(r.status).toBe('completed');
    expect(t.g.commits.at(-1)?.files).toEqual([`${DIR}/outputs.yml`]);
    // A repeat run finds it in place: nothing more to write or commit.
    const n = t.g.commits.length;
    const again = createRun(config({ delivery: 'collect', query: '', collect: { group: 'default', source: { kind: 'saved', id: 'Windows' }, output: 'chunker_lake_x', land: { kind: 'lake', dataset: 'x' } } }), 'browser', 'r2', 1);
    await t.store.saveRun(again);
    for (let i = 0; i < 20; i++) await driveRun('r2', { api: new CriblApi((u, i2) => t.cribl.fetch(u, i2), '/api/v1'), store: t.store, engine: 'browser', now: () => 1_900_000_000_000 + i * 20_000 });
    expect((await t.store.getRun('r2'))?.status).toBe('completed');
    expect(t.g.commits.length).toBe(n);
  });
});
