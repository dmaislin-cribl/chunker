// 1.3.115: Check a sample when the app's ruleset isn't in Stream yet: say so, Ignore event time, and
// Test with the new ruleset (save it alone, commit only breakers.yml, deploy, wait, remove).
import { describe, expect, it } from 'vitest';
import { CriblApi } from '../shared/api.ts';
import { appRulesetId, IGNORE_TIME_AHEAD_SECONDS, isRestarting, sampleVerdict, sampleWindow } from '../shared/stream/breakers.ts';
import { describeSampleRuleset, saveSampleRuleset, waitGroupLive } from '../shared/stream/sampleRuleset.ts';
import { KvStore } from '../shared/store.ts';
import { cleanupGroup, recordKey } from '../shared/stream/streamObjects.ts';
import { FakeCribl } from './fakeCribl.ts';

const CT = { arrayField: 'Records', timeField: 'eventTime' };
const ID = appRulesetId(CT);
const BREAKERS = 'groups/default/local/cribl/breakers.yml';
const base = { selected: [], group: 'default', maxEvents: 200, windowLabel: 'the first chunk' };

function setup() {
  const cribl = new FakeCribl();
  const f = (u: string, i?: RequestInit) => cribl.fetch(u, i);
  const api = new CriblApi(f, '/api/v1');
  const kv = new KvStore(f, '/api/v1');
  return { cribl, g: cribl.stream.get('default')!, api, kv, ctx: { kv, by: 'tester', now: () => 1_700_000_000_000 } };
}

describe('Check a sample: pure', () => {
  it('Ignore event time keeps the start and ends the window an hour from now', () => {
    const w = sampleWindow('chunk', { earliest: 1000, latest: 2000 }, 5000, true);
    expect(w).toEqual({ earliest: 1000, latest: 5000 + IGNORE_TIME_AHEAD_SECONDS, label: 'The first chunk, ignoring event time' });
    expect(sampleWindow('all', { earliest: 1, latest: 2 }, 5000)).toEqual({ earliest: 0, latest: 5000, label: 'All time' });
  });

  it('every event dropped, while the ruleset Start makes is missing: says so, not "pick another ruleset"', () => {
    const job = { state: 'finished', read: 6344, filtered: 6344, events: 0 };
    const v = sampleVerdict([], { ...base, job, making: CT });
    expect(v.level).toBe('info');
    expect(v.headline).toBe(`The sample ran without ${ID}`);
    expect(v.lines.join(' ')).toMatch(/from eventTime/);
    expect(v.lines.join(' ')).toMatch(/Test with the new ruleset/);
    const plain = sampleVerdict([], { ...base, job });
    expect(plain.headline).toBe('Events read, but all outside the window');
    expect(plain.lines[0]).toMatch(/Ignore event time/);
  });

  it('Ignore event time: counts events stamped with the time they were read', () => {
    const ev = (t: number) => ({ _raw: '{"a":1}', _time: t, __isBroken: true });
    const v = sampleVerdict([ev(900), ev(1_000), ev(1_010)], { ...base, readSince: 1_000 });
    expect(v.level).toBe('warning');
    expect(v.lines.join(' ')).toMatch(/2 of 3 events got the time they were read/);
    expect(sampleVerdict([ev(10)], { ...base, readSince: 1_000 }).lines.join(' ')).toMatch(/kept its own time/);
  });

  it('knows a Worker restarting after a deploy', () => {
    expect(isRestarting('connection with worker 290819c2 has been lost for following reason: worker=290819c2 has down processes')).toBe(true);
    expect(isRestarting('AccessDenied')).toBe(false);
    expect(describeSampleRuleset('default', CT).join(' ')).toMatch(/Commit only breakers\.yml and deploy default/);
  });
});

describe('Test with the new ruleset: against the in-memory Cribl', () => {
  it('saves only the ruleset, commits only breakers.yml, deploys; then nothing to do; Remove does the same back', async () => {
    const t = setup();
    t.g.pending.add('groups/default/data/lookups/misp_ip.csv');
    const r = await saveSampleRuleset(t.api, 'default', CT, t.ctx);
    expect(r.error).toBeUndefined();
    expect(r).toMatchObject({ id: ID, deployed: true, files: [BREAKERS] });
    expect(t.g.commits.at(-1)).toMatchObject({ files: [BREAKERS], message: `Chunker: Event Breaker ruleset ${ID} for a sample check` });
    expect(t.g.pending.has('groups/default/data/lookups/misp_ip.csv')).toBe(true);
    expect(await t.kv.get(recordKey('default', 'ruleset', ID))).toMatchObject({ kind: 'ruleset', id: ID });
    const commits = t.g.commits.length;
    expect(await saveSampleRuleset(t.api, 'default', CT, t.ctx)).toMatchObject({ already: true });
    expect(t.g.commits.length).toBe(commits);
    const up = await waitGroupLive(t.api, 'default', r.commit!, { sleep: async () => undefined, timeoutMs: 60_000 });
    expect(up.ok).toBe(true);
    const c = await cleanupGroup(t.api, 'default', [{ kind: 'ruleset', id: ID }], new Map(), t.ctx);
    expect(c.removed.map((x) => x.id)).toEqual([ID]);
    expect(c.files).toEqual([BREAKERS]);
    expect(await t.api.streamBreaker('default', ID)).toBeUndefined();
  });

  it("holds, writing nothing, when someone else's change is in breakers.yml", async () => {
    const t = setup();
    t.g.pending.add(BREAKERS);
    const r = await saveSampleRuleset(t.api, 'default', CT, t.ctx);
    expect(r.holdFor).toBe('commit');
    expect(r.hold).toMatch(/this would commit/);
    expect(await t.api.streamBreaker('default', ID)).toBeUndefined();
  });
});

describe('Check a sample: without the ruleset Start makes', () => {
  it("an array and Stream's default cuts are expected, not errors", () => {
    const whole = JSON.stringify({ Records: [{ eventTime: 'a' }, { eventTime: 'b' }, { eventTime: 'c' }] });
    const v = sampleVerdict([{ _raw: whole }, { _raw: 'x'.repeat(51_200), __truncatedBytes: 9 }], { ...base, making: CT });
    expect(v.level).toBe('info');
    expect(v.headline).toBe(`Without ${ID}, each event holds the Records array`);
    expect(v.lines.join(' ')).toMatch(/allows up to 134,217,728 bytes per record/);
    expect(sampleVerdict([{ _raw: whole }], base).level).toBe('danger');
  });
});
