// 1.3.134 "On hold or stuck" alerts: the reason, one episode per reason, alerted once, and the engine
// sending it through the notification targets (FakeCribl) only when the run asked for it.
import { describe, expect, it } from 'vitest';
import { STUCK_AFTER_MS, STUCK_IDLE_MS, stuckDue, stuckReason, trackStuck } from '../shared/alerts/stuck';
import { createRun } from '../shared/run/runs';
import { finish } from '../shared/engine/step';
import { raiseStuckAlert, stuckAlertDue } from '../shared/engine/alerts';
import { CriblApi } from '../shared/api';
import { FakeCribl } from './fakeCribl';
import { config } from './helpers';
import type { Run } from '../shared/types';

const base = (over: Partial<Run> = {}): Run => ({ ...createRun(config(), 'backend', 'r1', 0), status: 'running', startedAt: 0, ...over });

describe('stuckReason', () => {
  it('names holds, other people\'s searches and an hour with nothing finished', () => {
    expect(stuckReason(base({ streamSetup: [{ group: 'g1', awaiting: 'commit' } as never] }), 1)?.key).toBe('commit');
    expect(stuckReason(base({ collect: { hold: 'someone changed jobs.yml' } as never }), 1)?.text).toContain('someone changed jobs.yml');
    expect(stuckReason(base({ sharing: { state: 'paused', since: 0 } }), 1)?.key).toBe('sharing');
    const r = base();
    r.chunks[0]!.status = 'running';
    expect(stuckReason(r, STUCK_IDLE_MS - 1)).toBeUndefined();
    expect(stuckReason(r, STUCK_IDLE_MS)?.key).toBe('idle');
    expect(stuckReason({ ...r, status: 'paused' }, STUCK_IDLE_MS * 2)).toBeUndefined();
  });

  it('keeps one episode per reason and alerts it once', () => {
    const a = trackStuck(undefined, { key: 'commit', text: 'x' }, 100)!;
    expect(trackStuck(a, { key: 'commit', text: 'x' }, 500)!.since).toBe(100);
    expect(trackStuck(a, { key: 'collect', text: 'y' }, 500)!.since).toBe(500);
    expect(trackStuck(a, undefined, 500)).toBeUndefined();
    expect(stuckDue(a, 100 + STUCK_AFTER_MS - 1)).toBe(false);
    expect(stuckDue(a, 100 + STUCK_AFTER_MS)).toBe(true);
    expect(stuckDue({ ...a, alertedAt: 1 }, 100 + STUCK_AFTER_MS)).toBe(false);
    expect(stuckDue({ key: 'idle', since: 5, text: '' }, 5)).toBe(true);
  });

  it('the engine records the episode in finish and alerts it once', async () => {
    const f = new FakeCribl();
    const api = new CriblApi(f.fetch, '/api/v1');
    let t = 0;
    const deps = { api, now: () => t, engine: 'backend' as const } as never;
    const run = base({ config: { ...config(), alert: { events: ['stuck'] } }, collect: { hold: 'someone changed jobs.yml' } as never });
    finish(run, '', t, deps);
    expect(run.stuck?.key).toBe('collect');
    expect(stuckAlertDue(run, t)).toBe(false);
    t = STUCK_AFTER_MS;
    finish(run, '', t, deps);
    expect(run.stuck?.since).toBe(0);
    expect(stuckAlertDue(run, t)).toBe(true);
    await raiseStuckAlert(run, deps);
    expect(stuckAlertDue(run, t)).toBe(false);
    expect(run.log.filter((l) => /is on hold: someone changed jobs.yml/.test(l.message))).toHaveLength(1);
    // Not asked for: never due.
    const quiet = base({ collect: { hold: 'x' } as never });
    finish(quiet, '', 0, deps);
    expect(stuckAlertDue(quiet, STUCK_AFTER_MS * 2)).toBe(false);
    // The hold ends: so does the episode.
    delete run.collect;
    finish(run, '', t, deps);
    expect(run.stuck).toBeUndefined();
  });
});
