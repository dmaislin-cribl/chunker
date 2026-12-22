// 1.3.123: seeing a Stream Replay run work: live Collector job numbers, Live capture, what it is doing
// now, and new landing datasets named with _YYYYmmddHH.
import { describe, expect, it } from 'vitest';
import { CriblApi } from '../shared/api.ts';
import { collectNow } from '../shared/stream/collectNow.ts';
import { runDestination } from '../shared/run/examples.ts';
import { lakeOutputId } from '../shared/ids.ts';
import { CAPTURE_EVENTS, captureFilter, capturedEvent, collectSearchDataset } from '../shared/stream/liveCapture.ts';
import { collectLive, collectLiveShort, collectLiveText } from '../shared/run/liveCounts.ts';
import { landText } from '../shared/stream/landing.ts';
import { createRun, withDatasetSuffix } from '../shared/run/runs.ts';
import type { Run } from '../shared/types.ts';
import { config } from './helpers.ts';

const AT = Date.UTC(2026, 11, 21, 9, 30);
const collectCfg = (land: Record<string, unknown>, output?: string) => config({ delivery: 'collect', query: '', collect: { group: 'default', source: { kind: 'saved', id: 'ct' }, output, land } as never });

describe('live Collector numbers', () => {
  it('reads a running job the way Stream reports it (shape seen live on demo)', async () => {
    // GET /m/default/jobs/<id> while running, 2026-12-21: these grew 8 s apart.
    const body = { items: [{ status: { state: 'running' }, stats: { totalResults: 8300, collectedEvents: 455463, collectedBytes: 96822636, discoveredEvents: 455900, filteredEvents: 12, tasks: { finished: 82, failed: 0, cancelled: 0, orphaned: 0, inFlight: 6, count: 198 } } }] };
    const api = new CriblApi((async () => new Response(JSON.stringify(body))) as never, 'https://x/api/v1');
    const l = collectLive(await api.collectJob('default', 'j1'));
    expect(l).toEqual({ events: 455463, bytes: 96822636, files: 8300, tasks: 198, tasksDone: 82 });
    expect(collectLiveText(l)).toBe('8,300 files found, 82 of 198 tasks done, 455,463 events read.');
    expect(collectLiveText(undefined)).toMatch(/waiting for its first numbers/);
    expect(collectLive({})).toBeUndefined();
    expect(collectLiveShort(l)).toBe('8,300 files · 82 of 198 tasks');
  });
});

describe('Live capture', () => {
  it('filters on the job\'s input and hides Stream\'s own fields', () => {
    expect(captureFilter(["1797856051.5597.adhoc.ct"])).toBe("__inputId=='collection:1797856051.5597.adhoc.ct'");
    expect(captureFilter(['a', "b'x"])).toBe("['collection:a','collection:bx'].includes(__inputId)");
    expect(capturedEvent({ _raw: '{}', _time: 1, __raw: '{}', __inputId: 'collection:a', region: 'us-east-1' })).toEqual({ _raw: '{}', _time: 1, region: 'us-east-1' });
    expect(CAPTURE_EVENTS).toBeGreaterThan(0);
  });
  it('searches the dataset a run landed in, and nothing when it went to a Destination', () => {
    expect(collectSearchDataset({ land: { kind: 'lake', dataset: 'ct_2026122109' } })).toEqual({ datasetId: 'ct_2026122109', label: 'Lake dataset ct_2026122109' });
    expect(collectSearchDataset({})).toBeUndefined();
    const run = { config: collectCfg({ kind: 'lakehouse', dataset: 'lh1' }) } as Run;
    expect(runDestination(run)).toEqual({ datasetId: 'lh1', label: 'Lakehouse dataset lh1', tagged: false });
    expect(runDestination({ config: config({ delivery: 'collect', query: '', collect: { group: 'default', source: { kind: 'saved', id: 'ct' }, output: 'devnull' } as never }) } as Run)).toBeUndefined();
  });
});

describe('what it is doing now', () => {
  const base = (over: Partial<Run>) => ({ ...createRun(collectCfg({ kind: 'lake', dataset: 'ct' }, 'devnull'), 'backend', 'r1', AT), ...over }) as Run;
  it('says each set-up step, then that the first chunks run', () => {
    expect(collectNow(base({ collect: { state: 'pending' } }), AT)).toMatchObject({ value: 'Setting up Stream' });
    expect(collectNow(base({ collect: { state: 'pending', rulesetSaved: true, outputSaved: true } }), AT)?.text).toMatch(/saved its Event Breaker ruleset, the Lake Destination; next it commits and deploys/);
    expect(collectNow(base({ collect: { state: 'pending', deployedAt: AT - 120_000 } }), AT)?.text).toMatch(/Deployed to Worker Group default 2 minutes ago; waiting for every Worker/);
    expect(collectNow(base({ collect: { state: 'pending', hold: 'commit your changes' } }), AT)).toMatchObject({ value: 'On hold' });
    const r = base({ collect: { state: 'ready' } });
    r.chunks[0].status = 'running';
    expect(collectNow(r, AT)).toMatchObject({ value: 'First chunks running' });
    r.chunks[1].status = 'completed';
    expect(collectNow(r, AT)).toBeUndefined();
    expect(collectNow({ ...r, status: 'completed' }, AT)).toBeUndefined();
  });
});

describe('_YYYYmmddHH on new landing datasets', () => {
  it('stamps a new Lake dataset at Start and renames the app\'s own Lake Destination with it', () => {
    const c = withDatasetSuffix(collectCfg({ kind: 'lake', dataset: 'ct', create: { retentionDays: 365, suffix: true } }, lakeOutputId('ct')), AT);
    expect(c.collect?.land).toMatchObject({ dataset: 'ct_2026122109', create: { baseId: 'ct' } });
    expect(c.collect?.output).toBe(lakeOutputId('ct_2026122109'));
    // Run again: the name typed, with the new hour.
    expect(withDatasetSuffix(c, AT + 3_600_000).collect?.land?.dataset).toBe('ct_2026122110');
  });
  it('stamps a new Lakehouse dataset, keeps a Destination that isn\'t the app\'s, and leaves other runs alone', () => {
    const c = withDatasetSuffix(collectCfg({ kind: 'lakehouse', dataset: 'lh', engine: 'e1', create: { retentionDays: 30, suffix: true } }, 'lakehouse_out'), AT);
    expect(c.collect?.land?.dataset).toBe('lh_2026122109');
    expect(c.collect?.output).toBe('lakehouse_out');
    const off = collectCfg({ kind: 'lake', dataset: 'ct', create: { retentionDays: 365 } });
    expect(withDatasetSuffix(off, AT)).toBe(off);
    const existing = collectCfg({ kind: 'lake', dataset: 'ct' });
    expect(withDatasetSuffix(existing, AT)).toBe(existing);
    expect(createRun(collectCfg({ kind: 'lake', dataset: 'ct', create: { retentionDays: 365, suffix: true } }), 'backend', 'r2', AT).config.collect?.land?.dataset).toBe('ct_2026122109');
    expect(landText({ kind: 'lake', dataset: 'ct', create: { retentionDays: 365, suffix: true } })).toMatch(/ct_YYYYmmddHH \(new\)/);
  });
});
