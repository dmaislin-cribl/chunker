// 1.3.76: Test query reads a chosen number of events, tuning starts at 2, a run with Stream left-overs
// isn't deleted quietly, and Commit and deploy refuses what it can't review.
import { describe, expect, it } from 'vitest';
import { flowStartLimit } from '../shared/app/flow.ts';
import { streamLeftovers } from '../shared/stream/streamRouting.ts';
import { commitAndDeploy, type CommitReview } from '../shared/stream/streamCommit.ts';
import { ALL_TIME_LIMIT, TEST_MAX_EVENTS, allTimeQuery, testEventsOf } from '../shared/plan/testWindow.ts';
import type { StreamSetup } from '../shared/types.ts';

describe('Test query: events to read', () => {
  it('defaults to 20 (1.3.80) and stays between 1 and 10,000', () => {
    expect(testEventsOf(undefined)).toBe(ALL_TIME_LIMIT);
    expect(testEventsOf(Number.NaN)).toBe(ALL_TIME_LIMIT);
    expect(testEventsOf(250.7)).toBe(250);
    expect(testEventsOf(0)).toBe(1);
    expect(testEventsOf(1e9)).toBe(TEST_MAX_EVENTS);
    expect(allTimeQuery('dataset="a" |', (q) => q.replace(/\s*\|\s*$/, ''), 5000)).toBe('dataset="a" | limit 5000');
    expect(allTimeQuery('dataset="a"', (q) => q)).toBe('dataset="a" | limit 20');
  });
});

describe('Throughput tuning start', () => {
  it('starts at 2 (or the setting, when lower), and at half for larger settings', () => {
    expect(flowStartLimit(1)).toBe(1);
    expect(flowStartLimit(2)).toBe(2);
    expect(flowStartLimit(3)).toBe(2);
    expect(flowStartLimit(5)).toBe(3);
    expect(flowStartLimit(10)).toBe(5);
  });
});

describe('Stream left-overs before delete', () => {
  const base = { group: 'g', routeId: 'chunker_r1_send' } as StreamSetup;
  it('lists Routes not cleaned up and cleanups not live', () => {
    expect(streamLeftovers({ streamSetup: [{ ...base, written: true, cleanup: 'pending' }] })).toEqual(["Route chunker_r1_send in Worker Group g isn't cleaned up yet"]);
    expect(streamLeftovers({ streamSetup: [{ ...base, written: true, cleanup: 'completed', cleanupUncommitted: true }] })[0]).toMatch(/isn't committed and deployed yet/);
    expect(streamLeftovers({ streamSetup: [{ ...base, written: true, cleanup: 'completed', cleanupUncommitted: true, cleanupLiveAt: 1 }] })).toEqual([]);
    expect(streamLeftovers({ streamSetup: [{ ...base, written: true, cleanup: 'skipped' }] })).toEqual([]);
    expect(streamLeftovers({ streamSetup: [{ ...base }] })).toEqual([]);
    expect(streamLeftovers({})).toEqual([]);
  });
});

describe('Commit and deploy commits only what was reviewed', () => {
  const file = 'groups/g/local/cribl/pipelines/route.yml';
  const review = { stage: 'setup', group: 'g', files: [file], diffs: { [file]: ['+ id: chunker_r1_send'] }, added: [], othersInFiles: [], leftAlone: [], undeployed: [], message: 'm' } as unknown as CommitReview;
  const api = (status: unknown, diff: string[]) => {
    const calls: string[] = [];
    return {
      calls,
      api: {
        versionStatus: async () => status,
        versionDiff: async () => diff,
        groupConfigVersion: async () => 'v1',
        filesChangedSince: async () => [],
        commitFiles: async () => { calls.push('commit'); return 'abc'; },
        deployGroup: async () => { calls.push('deploy'); },
      } as never,
    };
  };
  it('refuses when the status can not be read', async () => {
    const a = api(undefined, review.diffs[file]!);
    await expect(commitAndDeploy(a.api, review, { message: '', alsoUndeployed: false })).rejects.toThrow(/couldn't read/);
    expect(a.calls).toEqual([]);
  });
  it('refuses when the file changed since the review', async () => {
    const a = api({ modified: [file] }, ['+ id: chunker_r1_send', '+ id: someone_else']);
    await expect(commitAndDeploy(a.api, review, { message: '', alsoUndeployed: false })).rejects.toThrow(/changed since you reviewed/);
    expect(a.calls).toEqual([]);
  });
  it('commits and deploys when nothing changed', async () => {
    const a = api({ modified: [file, 'groups/g/local/cribl/outputs.yml'] }, review.diffs[file]!);
    await expect(commitAndDeploy(a.api, review, { message: '', alsoUndeployed: false })).resolves.toEqual({ commit: 'abc' });
    expect(a.calls).toEqual(['commit', 'deploy']);
  });
});

describe('Stream Replay: an interrupted commit continues', () => {
  it('a Collector saved before the commit failed is committed and deployed on the next pass, once', async () => {
    const { CriblApi } = await import('../shared/api.ts');
    const { driveRun } = await import('../shared/app/driver.ts');
    const { createRun } = await import('../shared/run/runs.ts');
    const { KvStore, RunStore } = await import('../shared/store.ts');
    const { FakeCribl } = await import('./fakeCribl.ts');
    const { config } = await import('./helpers.ts');
    const cribl = new FakeCribl();
    let failCommit = 1;
    const f = (u: string, i?: RequestInit) => {
      if (/\/version\/commit$/.test(new URL(u, 'https://x').pathname) && failCommit-- > 0) return Promise.resolve(new Response('busy', { status: 503 }));
      return cribl.fetch(u, i);
    };
    const api = new CriblApi(f, '/api/v1');
    const store = new RunStore(new KvStore(f, '/api/v1'));
    let clock = 1_700_000_000_000;
    const run = createRun(config({ delivery: 'collect', query: '', collect: { group: 'default', source: { kind: 'lake', dataset: 'windows_xml' } }, concurrency: 2 }), 'browser', 'r1', clock);
    await store.saveRun(run);
    let r;
    for (let i = 0; i < 60; i++) {
      r = await driveRun('r1', { api, store, engine: 'browser', now: () => clock });
      if (r && r.status !== 'running') break;
      clock += 20_000;
    }
    const g = cribl.stream.get('default')!;
    expect(r?.status).toBe('completed');
    expect(g.commits).toHaveLength(1);
    expect(g.commits[0].files).toEqual(['groups/default/local/cribl/jobs.yml']);
    expect(g.deploys).toHaveLength(1);
    expect(failCommit).toBeLessThan(1); // the first commit really was refused
    expect(r?.log.some((l) => /Nothing changed/.test(l.message))).toBe(false);
  });
});

describe('1.3.79: export dataset names', () => {
  it('quotes a dataset name that starts with a digit or holds a hyphen, and leaves plain names bare', async () => {
    const { exportClause, datasetName } = await import('../shared/plan/query');
    expect(exportClause({ kind: 'lake', datasetId: '1218A_2026121810' } as never)).toBe('export to lake "1218A_2026121810"');
    expect(exportClause({ kind: 'lake', datasetId: 'fw-replay', tee: true } as never)).toBe('export to lake "fw-replay" tee=true');
    expect(exportClause({ kind: 'search', datasetId: 'palo_alto' } as never)).toBe('export to search palo_alto');
    expect(datasetName('_x1')).toBe('_x1');
  });
});

describe('1.3.80: the dataset an export job wrote to', () => {
  it('reads the export target, quoted or bare, and builds a search of it', async () => {
    const { exportedDataset, destinationQuery } = await import('../shared/app/jobs');
    expect(exportedDataset('dataset="aws" | project _time | export to lake "1218_A_2026121811"')).toEqual({ kind: 'lake', dataset: '1218_A_2026121811' });
    expect(exportedDataset('dataset="aws" | export to search palo_alto tee=true')).toEqual({ kind: 'search', dataset: 'palo_alto' });
    expect(exportedDataset('dataset="aws" | send group="default"')).toBeUndefined();
    expect(destinationQuery('1218_A')).toBe('dataset="1218_A" | limit 1000');
  });
});
