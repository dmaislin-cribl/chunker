// 1.3.134 alert flood guard: the workspace gate (RunStore.claimFlood + passFloodGate), a copy's or a
// schedule's runs sharing one limit (finish alerts included), and stage System Messages held back.
import { describe, expect, it } from 'vitest';
import { alertFloodLimit, alertGroup, floodNotice, passFloodGate } from '../shared/alerts/flood';
import { KvStore, RunStore } from '../shared/store';
import { FakeCribl } from './fakeCribl';

function store() {
  const c = new FakeCribl();
  return { c, s: new RunStore(new KvStore(c.fetch, '/api/v1')) };
}

describe('alert flood guard', () => {
  it('lets at most the limit through in any hour, workspace-wide, and posts one notice', async () => {
    const { s } = store();
    await s.saveSettings({ ...(await s.settings()), alertFloodLimit: 5 });
    const posted: string[] = [];
    const post = async (m: { title: string }) => { posted.push(m.title); };
    const t0 = 10 * 3_600_000;
    const out: boolean[] = [];
    for (let i = 0; i < 12; i++) out.push(await passFloodGate(s, post, t0 + i * 1000));
    expect(out.filter(Boolean)).toHaveLength(5);
    expect(out.slice(5).every((x) => !x)).toBe(true);
    expect(posted).toEqual(['Chunker is holding back alerts']);
    // An hour after the first ones, slots free up again.
    expect(await passFloodGate(s, post, t0 + 3_600_000 + 1000)).toBe(true);
  });

  it('clamps the setting and names the group of a copy or schedule', () => {
    expect(alertFloodLimit({})).toBe(60);
    expect(alertFloodLimit({ alertFloodLimit: 1 })).toBe(5);
    expect(alertFloodLimit({ alertFloodLimit: 99_999 })).toBe(1000);
    expect(alertGroup({ copyId: 'c1' })).toBe('copy_c1');
    expect(alertGroup({ scheduleId: 's1' })).toBe('schedule_s1');
    expect(alertGroup({})).toBeUndefined();
    expect(floodNotice(60, 0).text).toContain('Settings > Alert flood guard');
  });

  it("shares one limit between a copy's runs", async () => {
    const { s } = store();
    const at = 5_000_000;
    const r: string[] = [];
    for (let i = 0; i < 4; i++) r.push(await s.claimAlert(`run${i}`, 'finish:0', at + i, 3, 3_600_000, 'copy_c1'));
    expect(r).toEqual(['new', 'new', 'new', 'cap']);
    // Without a group each run has its own limit.
    expect(await s.claimAlert('run9', 'finish:0', at, 3)).toBe('new');
    // A repeat of the same alert is still "seen", never sent twice.
    expect(await s.claimAlert('run0', 'finish:0', at + 10, 3, 3_600_000, 'copy_c1')).toBe('seen');
  });

  it('fails closed: an unreadable ledger holds the message back', async () => {
    const broken = { settings: async () => ({}), claimFlood: async () => { throw new Error('kv down'); } };
    expect(await passFloodGate(broken, undefined, 0)).toBe(false);
  });
});

import { queueAlert } from '../shared/engine';
import { postStageMessage } from '../shared/engine/stages';
import { CriblApi } from '../shared/api';
import { createRun } from '../shared/run/runs';
import { config } from './helpers';

describe('engine under the flood gate', () => {
  it('holds a finish alert back when the workspace is full, and says which limit', async () => {
    const c = new FakeCribl();
    const api = new CriblApi(c.fetch, '/api/v1');
    const run = { ...createRun(config(), 'backend', 'r1', 0), status: 'failed' as const };
    const r = await queueAlert(api, run, [{ id: 'ops_slack', type: 'slack' }], 1_700_000_000_000, undefined, undefined, { key: 'finish:0', claim: async () => 'flood' });
    expect(r.held).toBe(true);
    expect(r.flood).toBe(true);
    expect(r.problems[0]).toContain("workspace's alert limit");
    expect(c.saved.size).toBe(0);
    expect(run.alertsHeld?.count).toBe(1);
  });

  it("counts a copy's finish alerts toward the shared limit", async () => {
    const c = new FakeCribl();
    const api = new CriblApi(c.fetch, '/api/v1');
    const seen: Array<{ max: number; group?: string }> = [];
    const run = { ...createRun(config({ copyId: 'c1' }), 'backend', 'r1', 0), status: 'completed' as const };
    await queueAlert(api, run, [{ id: 'ops_slack', type: 'slack' }], 1_700_000_000_000, undefined, undefined, { key: 'finish:0', claim: async (_r, _k, _a, l) => { seen.push(l); return 'cap'; } });
    expect(seen[0]).toEqual({ max: 20, windowMs: 3_600_000, group: 'copy_c1' });
  });

  it('holds stage System Messages back, once in the log, and the run carries on', async () => {
    const c = new FakeCribl();
    const api = new CriblApi(c.fetch, '/api/v1');
    const run = { ...createRun(config({ stageMessages: true }), 'backend', 'r1', 0), status: 'completed' as const };
    const posts: unknown[] = [];
    const deps = { api: { ...api, postSystemMessage: async (m: unknown) => { posts.push(m); } }, now: () => 1000, engine: 'backend', floodGate: async () => false } as never;
    await postStageMessage(run, deps);
    expect(posts).toHaveLength(0);
    expect(run.log.filter((l) => l.message.startsWith('Stage System Messages held back'))).toHaveLength(1);
  });
});
