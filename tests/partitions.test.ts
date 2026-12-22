import { describe, expect, it } from 'vitest';
import { approachAdvice } from '../shared/plan/advice.ts';
import { CriblApi } from '../shared/api.ts';
import { driveRun } from '../shared/app/driver.ts';
import { VERIFY_INTERVAL_MS } from '../shared/engine.ts';
import { dayPath, exampleEventQuery, exampleFields, hourPath, readEpoch, eventTimeCheckQuery, explainEventTimeCheck, parsePartitionPath, partitionAdvice, partitionLabel } from '../shared/sources/partitions.ts';
import { chunkQuery, eventTimeStage, validateEventTime, validateExportTarget, validateLakeLayout } from '../shared/plan/query.ts';
import { createRun, validateConfig } from '../shared/run/runs.ts';
import { KvStore, RunStore } from '../shared/store.ts';
import { suggestChunking } from '../shared/plan/suggest.ts';
import { DEFAULT_SETTINGS, type Run, type RunConfig } from '../shared/types.ts';
import { FakeCribl } from './fakeCribl.ts';
import { config } from './helpers.ts';

// The layout from the request: s3://aws-security-data-lake-us-west-2-lake-uid/ext/my-source/region=us-west-2/accountId=123456789012/eventDay=20230428/part-000.parquet
const SECURITY_LAKE = { type: 's3', provider: 'aws', lakehouse: false, bucket: 'aws-security-data-lake-us-west-2-lake-uid', path: '/ext/${source}/region=${region}/accountId=${accountId}/eventDay=${_time:%Y%m%d}' };

describe('partition paths', () => {
  it('reads the Amazon Security Lake layout: by day, then source, region, accountId', () => {
    expect(parsePartitionPath(SECURITY_LAKE.path)).toEqual({ timeUnit: 'day', timeKey: 'eventDay', fields: ['source', 'region', 'accountId'] });
  });
  it('reads split time tokens down to the hour', () => {
    expect(parsePartitionPath('/logs/${_time:%Y}/${_time:%m}/${_time:%d}/${_time:%H}/${host}')?.timeUnit).toBe('hour');
    expect(parsePartitionPath('/logs/${_time:year=%Y}/${_time:month=%m}/${_time:day=%d}')).toMatchObject({ timeUnit: 'day', timeKey: 'day' });
  });
  it('reads a path with no time tokens as not partitioned by time', () => {
    expect(parsePartitionPath('/archive/${sourcetype}/')).toEqual({ timeUnit: 'none', timeKey: undefined, fields: ['sourcetype'] });
    expect(parsePartitionPath(undefined)).toBeUndefined();
  });
});

describe('partition advice', () => {
  it('flags Security Lake as coarse, suggests time in ms, Parquet partitions without accountId', () => {
    const a = partitionAdvice(SECURITY_LAKE);
    expect(a.coarse).toBe(true);
    expect(a.securityLake).toBe(true);
    expect(a.eventTime).toEqual({ field: 'time', unit: 'ms' });
    expect(a.partitions).toEqual(['source', 'region']);
    expect(a.summary).toBe('Partitioned by day (eventDay), then source, region, accountId.');
    expect(partitionLabel(a)).toBe('By day');
  });
  it('knows a Security Lake bucket even without a path', () => {
    expect(partitionAdvice({ type: 's3', lakehouse: false, bucket: 'aws-security-data-lake-eu-west-1-x' }).coarse).toBe(true);
  });
  it('leaves hourly, Cribl Lake and Lakehouse datasets alone', () => {
    expect(partitionAdvice({ type: 's3', lakehouse: false, path: '/x/${_time:%Y/%m/%d/%H}' }).coarse).toBe(false);
    const lake = partitionAdvice({ type: 'cribl_lake', lakehouse: false });
    expect([lake.coarse, partitionLabel(lake)]).toEqual([false, 'By hour']);
    expect(partitionAdvice({ type: 'cribl_search', lakehouse: true }).coarse).toBe(false);
    expect(partitionAdvice({ type: 's3', lakehouse: false }).coarse).toBe(false);
  });
});

describe('event time', () => {
  it('builds the stage for a fixed unit, for text and for auto', () => {
    expect(eventTimeStage({ field: 'time', unit: 'ms' })).toBe("extend _time=coalesce(todouble(['time']) / 1000, _time)");
    expect(eventTimeStage({ field: 'ts', unit: 's' })).toBe("extend _time=coalesce(todouble(['ts']), _time)");
    expect(eventTimeStage({ field: 'eventTime', unit: 'text' })).toBe("extend _time=coalesce(todouble(todatetime(['eventTime'])), _time)");
    const auto = eventTimeStage({ field: 'ts', unit: 'auto' });
    expect(auto).toContain("iff(todouble(['ts']) > 100000000000000000, 1000000000, iff(todouble(['ts']) > 100000000000000, 1000000, iff(todouble(['ts']) > 100000000000, 1000, 1)))");
    expect(auto).toMatch(/^extend _time=coalesce\(coalesce\(todouble\(\['ts'\]\) \/ iff\(.*\), todouble\(todatetime\(\['ts'\]\)\)\), _time\)$/);
  });
  it('shifts zoneless text to the chosen zone and can keep the source time', () => {
    const s = eventTimeStage({ field: 'when', unit: 'text', zoneMinutes: -300, keepSource: true });
    expect(s).toBe(`extend _time_source=_time | extend _time=coalesce(iff(tostring(['when']) matches regex "(z|Z|[+-][0-9][0-9]:?[0-9][0-9]|GMT|UTC)$", todouble(todatetime(['when'])), todouble(todatetime(['when'])) - -18000), _time)`);
    expect(validateEventTime({ field: 'when', unit: 'text', zoneMinutes: 900 })).toMatch(/offset/);
    expect(validateEventTime({ field: '@timestamp', unit: 'auto' })).toBeUndefined();
  });
  it('writes no exponent literals, which Cribl KQL refuses (1e3 is a parse error)', () => {
    for (const unit of ['auto', 'text', 's', 'ms', 'us', 'ns'] as const) {
      expect(eventTimeStage({ field: 'time', unit })).not.toMatch(/\d[eE]\d/);
      expect(eventTimeCheckQuery('dataset="x"', { field: 'time', unit })).not.toMatch(/\d[eE]\d/);
    }
  });
  it('refuses bad fields', () => {
    expect(validateEventTime({ field: '_time', unit: 'ms' })).toMatch(/not _time/);
    expect(validateEventTime({ field: 'a b', unit: 'ms' })).toMatch(/not a valid field/);
    expect(validateEventTime({ field: 'time', unit: 'ms' })).toBeUndefined();
    expect(validateConfig(config({ eventTime: { field: '_time', unit: 'ms' } }), DEFAULT_SETTINGS).some((e) => /Event time/.test(e))).toBe(true);
  });
  it('rewrites _time before tags and sc_try, so the export still ends with them', () => {
    const q = chunkQuery(config({
      query: 'dataset="securitylake"', delivery: 'export', eventTime: { field: 'time', unit: 'ms' },
      tags: { field: 'ss_tags', templates: ['x'], values: ['x'] },
      export: { kind: 'lake', datasetId: 'sl_hourly', lakeId: 'default', tag: true },
    }), 'r1', 'r1-c1-1');
    expect(q).toMatch(/^dataset="securitylake" \| extend _time=coalesce\(.*\) \| extend ss_tags=pack_array\("x"\) \| extend sc_run="r1", sc_try="r1-c1-1" \| export to lake sl_hourly$/);
  });
  it('checks the hours the sampled events land in', () => {
    const et = { field: 'time', unit: 'ms' as const };
    expect(eventTimeCheckQuery('dataset="sl"', et)).toMatch(/^dataset="sl" \| limit 10000 \| extend sc_orig=_time, sc_new=.* \| extend _time=coalesce\(sc_new, _time\) \| summarize events=count\(\), with_field=.*, parsed=countif\(isnotnull\(sc_new\)\).*moved=.*sample=take_any/);
    const day = 1_682_640_000; // 2023-04-28
    expect(explainEventTimeCheck({ events: 100, with_field: 100, hours: 24, orig_hours: 1, first: day, last: day + 86_000 }, et, day, day + 86_400)).toMatchObject({ level: 'success', text: expect.stringMatching(/span 24 hours.*source put them in 1/) });
    expect(explainEventTimeCheck({ events: 100, with_field: 0 }, et, day, day + 86_400).level).toBe('danger');
    expect(explainEventTimeCheck({ events: 100, with_field: 100, hours: 1, orig_hours: 1, first: day, last: day }, et, day, day + 86_400).level).toBe('warning');
    expect(explainEventTimeCheck({ events: 100, with_field: 100, hours: 24, orig_hours: 1, first: day * 1000, last: day * 1000 }, et, day, day + 86_400)).toMatchObject({ level: 'danger', text: expect.stringMatching(/outside the checked window/) });
  });
});

describe('Lake dataset layout', () => {
  it('validates format and at most three distinct Lake Partitions', () => {
    expect(validateLakeLayout({ format: 'parquet', partitions: ['region', 'source'] })).toBeUndefined();
    expect(validateLakeLayout({ partitions: ['a', 'b', 'c', 'd'] })).toMatch(/at most 3/);
    expect(validateLakeLayout({ partitions: ['a', 'a'] })).toMatch(/twice/);
    expect(validateLakeLayout({ partitions: ['_time'] })).toMatch(/already partitioned/);
    expect(validateExportTarget({ kind: 'lake', datasetId: 'x', tag: true, create: { retentionDays: 30, partitions: ['a', 'b', 'c', 'd'] } })).toMatch(/at most 3/);
  });

  it('sends format and acceleratedFields only when set', async () => {
    const cribl = new FakeCribl();
    const api = new CriblApi((u, i) => cribl.fetch(u, i), '/api/v1');
    await api.createDataset('default', 'plain', 30, 'd');
    expect(cribl.datasetBodies.get('plain')).toEqual({ id: 'plain', retentionPeriodInDays: 30, description: 'd' });
    await api.createDataset('default', 'tuned', 30, 'd', 'v2', { format: 'parquet', partitions: ['source', 'region'] });
    expect(cribl.datasetBodies.get('tuned')).toMatchObject({ format: 'parquet', acceleratedFields: ['source', 'region'], searchConfig: { searchVersion: 'v2' } });
  });

  it('creates the dataset without the layout when Cribl refuses it, and says why', async () => {
    const cribl = new FakeCribl();
    cribl.refuseLakeLayout = true;
    const api = new CriblApi((u, i) => cribl.fetch(u, i), '/api/v1');
    const r = await api.createLakeDataset('default', 'tuned', 30, 'd', undefined, { format: 'parquet' });
    expect(r.created).toBe(true);
    expect(r.layoutRefused).toMatch(/additional properties/);
    expect(cribl.datasetBodies.get('tuned')?.format).toBeUndefined();
  });

  it('a re-partition run creates the Parquet dataset with Lake Partitions and exports with the new _time', async () => {
    const cribl = new FakeCribl();
    const f = (u: string, i?: RequestInit) => cribl.fetch(u, i);
    const api = new CriblApi(f, '/api/v1');
    const store = new RunStore(new KvStore(f, '/api/v1'));
    let clock = 1_700_000_000_000;
    const cfg: Partial<RunConfig> = {
      query: 'dataset="securitylake"', delivery: 'export', eventTime: { field: 'time', unit: 'ms' },
      export: { kind: 'lake', datasetId: 'sl_hourly', lakeId: 'default', tag: true, create: { retentionDays: 30, format: 'parquet', partitions: ['source', 'region'] } },
    };
    await store.saveRun(createRun(config(cfg), 'browser', 'r1', clock));
    let r: Run | undefined;
    for (let i = 0; i < 400 && r?.status !== 'completed' && r?.status !== 'failed'; i++) {
      r = await driveRun('r1', { api, store, engine: 'browser', now: () => clock });
      clock += VERIFY_INTERVAL_MS;
    }
    expect(r?.status).toBe('completed');
    expect(cribl.datasetBodies.get('sl_hourly')).toMatchObject({ format: 'parquet', acceleratedFields: ['source', 'region'] });
    expect(r!.log.some((l) => /Created Lake dataset sl_hourly.*Parquet, Lake Partitions source, region; hourly time partitions are automatic/.test(l.message))).toBe(true);
    const q = [...cribl.jobs.values()].find((j) => j.query.includes('export to'))!.query;
    expect(q).toContain("| extend _time=coalesce(todouble(['time']) / 1000, _time) | extend sc_run=");
  });
});

describe('chunks over a day-partitioned source', () => {
  const base = { earliest: 0, latest: 7 * 86_400, rowLimit: 0, maxChunks: 1000, maxConcurrency: 8 };
  it('grows hourly chunks to whole days', () => {
    const s = suggestChunking({ ...base, partitionSeconds: 86_400 })!;
    expect([s.amount, s.unit, s.limitedBy]).toEqual([1, 'days', 'partition']);
    expect(s.reason).toMatch(/partitioned by day/);
  });
  it('keeps shorter chunks when the timeout needs them, and says so', () => {
    const s = suggestChunking({ ...base, partitionSeconds: 86_400, searchCost: 0.1, timeoutSeconds: 3600 })!;
    expect(s.seconds).toBeLessThan(86_400);
    expect(s.partitionNote).toMatch(/lists that whole day of objects/);
  });
  it('advises Event time and whole-day chunks', () => {
    const a = approachAdvice({ delivery: 'export', exportKind: 'lake', query: 'dataset="sl"', concurrency: 2, tuneConcurrency: true, partition: { summary: 'Partitioned by day.', daySeconds: 86_400, eventTimeSet: false, field: 'time' }, chunkSeconds: 3600, earliest: 0 });
    expect(a.map((x) => x.id)).toEqual(['event-time', 'align-day']);
    expect(a[1].why).toMatch(/24 chunks read the same day's files 24 times/);
  });
});

describe('partition time from an example event', () => {
  it('reads epoch numbers in any unit and ignores other values', () => {
    expect(readEpoch(1682690400)).toEqual({ seconds: 1682690400, unit: 's' });
    expect(readEpoch(1682690400123)?.unit).toBe('ms');
    expect(readEpoch('1682690400123456')?.unit).toBe('us');
    expect(readEpoch(1682690400123456000)?.unit).toBe('ns');
    expect(readEpoch(443)).toBeUndefined();
    expect(readEpoch('2023-04-28T14:00:00Z')).toBeUndefined();
  });
  it('lists the fields, time fields first, without Cribl\'s own', () => {
    const f = exampleFields({ _time: 1, _raw: 'x', cribl_breaker: 'y', region: 'us-west-2', time: 1682690400123, eventTime: '2023-04-28T14:00:00Z', local: '2023-04-28 14:00:00' });
    expect(f.map((x) => x.name)).toEqual(['eventTime', 'local', 'time', 'region']);
    expect(f.find((x) => x.name === 'time')?.epochSeconds).toBeCloseTo(1682690400.123);
    expect(f[0]).toMatchObject({ text: true, epochSeconds: 1682690400 });
    expect(f[1]).toMatchObject({ text: true, zoneless: true });
    expect(exampleFields({ local: '2023-04-28 14:00:00' }, -300)[0].epochSeconds).toBe(1682690400 + 5 * 3600);
  });
  it('shows the day and hour folders', () => {
    expect(dayPath(1682690400)).toBe('2023/04/28');
    expect(hourPath(1682690400)).toBe('2023/04/28/14');
    expect(exampleEventQuery('dataset="x" |')).toBe('dataset="x" | limit 1');
  });
});
