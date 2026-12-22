// The alert limit a customer sets (RunAlert.limit): at most N alerts in any time frame, the finish
// alert going out anyway unless it counts, held-back alerts logged and mentioned in the next one, and
// the limit changed on a running run.
import { describe, expect, it } from 'vitest';
import { CriblApi } from '../shared/api.ts';
import { driveRun } from '../shared/app/driver.ts';
import { ALERT_SEARCH_PREFIX } from '../shared/ids.ts';
import { ALERT_LIMIT_DEFAULT, alertCap, alertFor, alertLimit, alertLimitText, alertText, heldText, validateAlertLimit, windowText } from '../shared/alerts/notify.ts';
import { configFromSpec } from '../shared/agent/spec.ts';
import { createRun, validateConfig } from '../shared/run/runs.ts';
import { KvStore, RunStore } from '../shared/store.ts';
import { DEFAULT_SETTINGS, type RunConfig } from '../shared/types.ts';
import { FakeCribl } from './fakeCribl.ts';
import { config } from './helpers.ts';

const email = { id: 'system_email', type: 'smtp' as const, to: 'ops@example.com' };

function setup(cfg: Partial<RunConfig>) {
  const cribl = new FakeCribl();
  cribl.planner = () => ({ polls: 0, final: 'completed', count: 5 });
  const api = new CriblApi(cribl.fetch, '/api/v1');
  const store = new RunStore(new KvStore(cribl.fetch, '/api/v1'));
  let clock = 1_700_000_000_000;
  const drive = async (stepMs = 6 * 60_000) => {
    await driveRun('r1', { api, store, engine: 'backend', now: () => clock });
    clock += stepMs;
  };
  const alerts = () => [...cribl.saved.keys()].filter((k) => k.startsWith(ALERT_SEARCH_PREFIX));
  return { cribl, store, drive, alerts, run: createRun(config(cfg), 'backend', 'r1', clock), now: () => clock };
}

// 24 hourly chunks, one at a time, a digest after every job: far more digests than a tight limit allows.
const digests = (limit?: RunConfig['alert'] extends infer A ? A extends { limit?: infer L } ? L : never : never): Partial<RunConfig> => ({
  earliest: 0, latest: 86_400, chunkSeconds: 3_600, concurrency: 1,
  alert: { events: ['progress', 'success', 'failure'], notify: [email], progressEveryJobs: 1, ...(limit ? { limit } : {}) },
});

describe('alert limit', () => {
  it('has defaults, bounds and plain wording', () => {
    expect(alertLimit(undefined)).toEqual({ ...ALERT_LIMIT_DEFAULT, finishCounts: false });
    expect(alertLimit({ limit: { count: 0, minutes: 1 } })).toMatchObject({ count: 1, minutes: 5 });
    expect(alertLimit({ limit: { count: 9_999, minutes: 99_999 } })).toMatchObject({ count: 500, minutes: 10_080 });
    expect(windowText(60)).toBe('1 hour');
    expect(windowText(1440)).toBe('1 day');
    expect(windowText(90)).toBe('90 minutes');
    expect(alertLimitText(alertLimit({ limit: { count: 3, minutes: 1440 } }))).toBe('at most 3 alerts in any day; the finish alert always goes out');
    expect(validateAlertLimit({ count: 0, minutes: 60 })).toHaveLength(1);
    expect(validateAlertLimit({ count: 5, minutes: 2 })).toHaveLength(1);
    expect(validateAlertLimit({ count: 5, minutes: 60 })).toEqual([]);
    expect(validateConfig(config({ alert: { events: ['failure'], notify: [email], limit: { count: 0, minutes: 60 } } }), DEFAULT_SETTINGS).join(' ')).toMatch(/alert limit/);
    expect(alertCap(alertLimit(undefined), 'finish:0')).toBe(Infinity);
    expect(alertCap(alertLimit({ limit: { count: 2, minutes: 60, finishCounts: true } }), 'finish:0')).toBe(2);
    expect(alertCap(alertLimit(undefined), 'progress:3')).toBe(20);
  });

  it('New run and Billy keep the limit on the run', () => {
    expect(alertFor(['failure'], false, [email], undefined, { limit: { count: 4, minutes: 240 } })?.limit).toEqual({ count: 4, minutes: 240 });
    expect(alertFor(['failure'], false, [email])?.limit).toBeUndefined();
    const { config: c } = configFromSpec({ query: 'dataset="x"', earliest: '-2h', latest: 'now', chunk: '1h', alertEvents: ['failure'], alertTargets: [email], alertLimitCount: 2, alertLimitMinutes: 1440, alertLimitFinishCounts: true }, DEFAULT_SETTINGS, { runId: 'r', nowSec: 1_700_000_000 });
    expect(c?.alert?.limit).toEqual({ count: 2, minutes: 1440, finishCounts: true });
  });

  it('sends at most the limit in the time frame, holds back the rest, and the finish alert still goes out', async () => {
    const t = setup(digests({ count: 2, minutes: 1440 }));
    await t.store.saveRun(t.run);
    for (let i = 0; i < 40; i++) await t.drive();
    const r = (await t.store.getRun('r1'))!;
    expect(r.status).toBe('completed');
    // Two digests, then the finish alert over the limit.
    expect(t.alerts()).toHaveLength(3);
    expect(r.alertsHeld?.count).toBeGreaterThan(0);
    expect(r.log.some((l) => /^Progress digest \d+ held back: the alert limit is at most 2 alerts in any day/.test(l.message))).toBe(true);
    expect(r.log.filter((l) => l.level === 'warn' && /held back/.test(l.message))).toEqual([]);
    expect(r.alerted?.notified).toEqual(['system_email']);
    // The finish alert said how many were held back; they aren't mentioned twice.
    expect(r.alertsHeld?.told).toBe(r.alertsHeld?.count);
    expect(heldText(r.alertsHeld)).toBeUndefined();
  });

  it('with finishCounts the finish alert can be held back too', async () => {
    const t = setup(digests({ count: 2, minutes: 1440, finishCounts: true }));
    await t.store.saveRun(t.run);
    for (let i = 0; i < 40; i++) await t.drive();
    const r = (await t.store.getRun('r1'))!;
    expect(t.alerts()).toHaveLength(2);
    expect(r.log.some((l) => /^The finish alert held back/.test(l.message))).toBe(true);
  });

  it('the next alert says how many were held back', () => {
    const run = { id: 'r1', status: 'completed' as const, chunks: [], alertsHeld: { count: 3, first: Date.UTC(2026, 11, 15, 9, 0), last: Date.UTC(2026, 11, 15, 10, 0) }, config: { name: 'x', delivery: 'search' as const } };
    expect(alertText(run).body).toMatch(/The alert limit held back 3 alerts since 2026-12-15 09:00 UTC\./);
    expect(alertText({ ...run, alertsHeld: { ...run.alertsHeld, told: 3 } }).body).not.toMatch(/held back/);
  });

  it('the limit can be changed on a running run', async () => {
    const t = setup(digests());
    await t.store.saveRun(t.run);
    await t.drive();
    await t.store.queueCommand({ id: 'l1', runId: 'r1', type: 'alertLimit', at: t.now(), by: 'ops', alertLimit: { count: 1, minutes: 10_080 } });
    for (let i = 0; i < 40; i++) await t.drive();
    const r = (await t.store.getRun('r1'))!;
    expect(r.config.alert?.limit).toEqual({ count: 1, minutes: 10_080 });
    expect(r.log.some((l) => /ops set the alert limit to at most 1 alert in any 7 days/.test(l.message))).toBe(true);
    // At most one digest (maybe sent before the change took effect, then one more) plus the finish alert.
    expect(t.alerts().length).toBeLessThanOrEqual(3);
    // Back to the default.
    await t.store.queueCommand({ id: 'l2', runId: 'r1', type: 'alertLimit', at: t.now(), by: 'ops', alertLimit: null });
    await t.drive();
    expect((await t.store.getRun('r1'))!.config.alert?.limit).toBeUndefined();
  });
});
