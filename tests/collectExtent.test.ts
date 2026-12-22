// Stream Replay's All time (1.3.120): the first event from the folders a Collector lists.
import { describe, expect, it } from 'vitest';
import { CriblApi } from '../shared/api.ts';
import { buildCollector } from '../shared/stream/collect.ts';
import { collectorAllTimeBlocked, collectorFirstEvent, hasPathTime, pathStep } from '../shared/stream/collectExtent.ts';
import { allTimeRange } from '../shared/sources/dataExtent.ts';
import { FakeCribl } from './fakeCribl.ts';

const CT = '/AWSLogs/${account_id}/CloudTrail/${region}/${_time:%Y}/${_time:%m}/${_time:%d}/';
const day = (s: string) => Date.parse(`${s}T00:00:00Z`) / 1000;

describe('paths', () => {
  it('needs the date in the path', () => {
    expect(hasPathTime(CT)).toBe(true);
    expect(hasPathTime('/fw/')).toBe(false);
    expect(pathStep(CT)).toBe(86_400);
    expect(pathStep('/fw/${_time:%Y-%m-%d}/${_time:%H}/')).toBe(3600);
    expect(collectorAllTimeBlocked(buildCollector({ kind: 's3', bucket: 'b', path: '/fw/' }, 'd'))).toMatch(/time tokens/);
    expect(collectorAllTimeBlocked(buildCollector({ kind: 's3', bucket: 'b', path: CT }, 'd'))).toBeUndefined();
  });
});

describe('collectorFirstEvent', () => {
  const fast = { sleep: async () => {}, pollMs: 0 };
  const now = day('2026-12-21') + 5 * 3600;
  function setup(times: number[], path = CT) {
    const cribl = new FakeCribl();
    cribl.collectFileTimes = times;
    const api = new CriblApi((u, i) => cribl.fetch(u, i), '/api/v1');
    return { cribl, api, job: buildCollector({ kind: 's3', bucket: 'acme', path }, 'd') };
  }
  it('finds the oldest day a year at a time, then by halves, and saves nothing', async () => {
    const { cribl, api, job } = setup([day('2026-11-05'), day('2025-02-01') + 7200, day('2026-12-01')]);
    const asked: Array<[string, boolean]> = [];
    const x = await collectorFirstEvent(api, 'default', job, { ...fast, nowSec: now, onStep: (t, f) => asked.push([new Date(t * 1000).toISOString().slice(0, 10), f]) });
    expect(x).toMatchObject({ method: 'collector', first: day('2025-02-01') });
    expect(asked.slice(0, 3)).toEqual([['2026-12-21', true], ['2026-01-01', true], ['2025-01-01', false]]);
    expect(asked.length).toBeLessThan(16);
    const g = cribl.stream.get('default')!;
    const runs = [...g.collectRuns.values()];
    expect(runs.every((r) => r.body.run.mode === 'list' && r.body.run.earliest === 0)).toBe(true);
    expect(runs.every((r) => r.state === 'cancelled' || r.state === 'finished')).toBe(true);
    expect(g.savedJobs.has(String(job.id))).toBe(false);
    expect([...g.pending]).toEqual([]);
    expect(allTimeRange(x, now)?.earliest).toBe(day('2025-02-01'));
  });
  it('goes to the hour when the path has one', async () => {
    const { api, job } = setup([day('2026-12-20') + 13 * 3600], '/fw/${_time:%Y}/${_time:%m}/${_time:%d}/${_time:%H}/');
    expect((await collectorFirstEvent(api, 'default', job, { ...fast, nowSec: now })).first).toBe(day('2026-12-20') + 13 * 3600);
  });
  it('says the source is empty when no file is listed', async () => {
    const { api, job } = setup([]);
    expect(await collectorFirstEvent(api, 'default', job, { ...fast, nowSec: now })).toMatchObject({ method: 'collector', empty: true });
  });
  it('passes on Stream\'s refusal', async () => {
    const { cribl, api, job } = setup([day('2026-11-05')]);
    cribl.collectAccessError = () => 'Access Denied';
    await expect(collectorFirstEvent(api, 'default', job, { ...fast, nowSec: now })).rejects.toThrow(/couldn't list the files: .*Access Denied/);
  });
});
