// 1.3.98: the run's Controls panel. Auto/Manual per run, why the run goes at its speed, and the other
// searches in Cribl Search by kind, from the shapes Search history returned live (demo, 2026-12-19).
import { describe, expect, it } from 'vitest';
import { toJobInfo } from '../shared/api.ts';
import { applyCommand } from '../shared/engine.ts';
import { controlMode, effectiveSharing, runSpeed, setControl } from '../shared/run/runControl.ts';
import { createRun } from '../shared/run/runs.ts';
import { DEFAULT_SHARING } from '../shared/plan/sharing.ts';
import { kindOf, mixWords, searchMix, STALE_MS } from '../shared/plan/searchKinds.ts';
import type { Run } from '../shared/types.ts';
import { config } from './helpers.ts';

const NOW = 50 * 3600_000;
const mk = (over: Parameters<typeof config>[0] = {}): Run =>
  createRun(config({ latest: 1_000 + 12 * 3600, chunkSeconds: 3600, chunkLabel: '1 hour', concurrency: 4, ...over }), 'backend', 'r1', NOW);

// Short listing (output=short) shapes as Cribl returned them.
const job = (over: Record<string, unknown>) => toJobInfo({ status: 'running', timeCreated: NOW - 60_000, timeStarted: NOW - 50_000, ...over });

describe('run control: Auto and Manual', () => {
  it('older runs read as Auto when tuning is on, Manual otherwise, and keep Settings\' sharing either way', () => {
    expect(controlMode({ tuneConcurrency: true })).toBe('auto');
    expect(controlMode({})).toBe('manual');
    expect(controlMode({ control: 'auto' })).toBe('auto');
    const ask = { ...DEFAULT_SHARING, mode: 'ask' as const };
    expect(effectiveSharing({}, ask)).toBe(ask);
    expect(effectiveSharing({ control: 'auto' }, ask)).toBe(ask);
    expect(effectiveSharing({ control: 'manual' }, ask)?.mode).toBe('advise');
    expect(effectiveSharing({ control: 'manual' }, { ...ask, mode: 'off' })?.mode).toBe('off');
  });

  it('turning Auto on starts tuning from the current speed, never lower; Manual drops tuning and sharing holds', () => {
    const run = mk({ concurrency: 6 });
    run.flow = { limit: 3, since: 0, movedAtStart: 0, rates: {} };
    run.config.tuneConcurrency = false;
    delete run.flow;
    expect(setControl(run, 'auto', NOW)).toMatch(/starting from 6 at a time/);
    expect(run.config).toMatchObject({ control: 'auto', tuneConcurrency: true });
    expect((run as Run).flow?.limit).toBe(6);
    expect(setControl(run, 'auto', NOW)).toBeUndefined();

    run.sharing = { state: 'lowered', limit: 3, since: NOW } as Run['sharing'];
    expect(setControl(run, 'manual', NOW)).toMatch(/Manual: 6 at a time/);
    expect(run.config).toMatchObject({ control: 'manual', tuneConcurrency: false });
    expect(run.flow).toBeUndefined();
    expect(run.sharing).toBeUndefined();
  });

  it('the resize command switches the mode and logs it', async () => {
    const run = mk();
    const next = await applyCommand(run, { id: 'c1', runId: run.id, type: 'resize', at: NOW, control: 'auto' }, { now: () => NOW, engine: 'backend' } as never);
    expect(next.config.control).toBe('auto');
    expect(next.log.at(-1)?.message).toMatch(/^Auto: the app now sets/);
  });
});

describe('run control: why this speed', () => {
  it('names the tightest limit and what else is searching', () => {
    const run = mk({ concurrency: 4 });
    run.status = 'running';
    run.throttle = { limit: 2, at: NOW };
    run.flow = { limit: 3, since: NOW, movedAtStart: 0, rates: {} };
    const mix = searchMix([job({ id: 's1', type: 'scheduled', correlationId: 'Nightly' }), job({ id: 'd1', type: 'dashboard' })], ['chunker'], new Set(), NOW);
    const s = runSpeed(run, mix);
    expect(s.limit).toBe(2);
    expect(s.reasons.map((r) => r.what)).toEqual(['throttle', 'tuning']);
    expect(s.text).toMatch(/^Up to 2 of 4 at once: Cribl Search throttled/);
    expect(s.text).toMatch(/1 scheduled search and 1 dashboard search are searching too/);
  });

  it('says when it runs as set, with a hint when Cribl Search has room and nothing else searches', () => {
    const run = mk({ concurrency: 4, control: 'manual' });
    run.status = 'running';
    const s = runSpeed(run, searchMix([], ['chunker'], new Set(), NOW), { now: 10, running: 2, available: 8 });
    expect(s.text).toBe('Up to 4 at once, as set. Cribl Search has 8 free, so you could raise it.');
    run.status = 'paused';
    expect(runSpeed(run).text).toMatch(/^Paused/);
  });
});

describe('search kinds', () => {
  it('classifies the live shapes, including the short listing\'s appOwner', () => {
    const apps = new Set(['chunker']);
    const mine = new Set(['m1']);
    expect(kindOf(job({ id: 'm1', appOwner: { appId: 'chunker' } }), apps, mine)).toBe('this');
    expect(kindOf(job({ id: 'o1', appOwner: { appId: 'chunker', installationId: 'x' }, user: 'chunker' }), apps, mine)).toBe('chunker');
    expect(kindOf(job({ id: 'v1', appOwner: { appId: 'viz-lab' } }), apps, mine)).toBe('app');
    expect(kindOf(job({ id: 's1', type: 'scheduled' }), apps, mine)).toBe('scheduled');
    expect(kindOf(job({ id: 'd1', type: 'dashboard' }), apps, mine)).toBe('dashboard');
    expect(kindOf(job({ id: 'n1', type: 'notebook' }), apps, mine)).toBe('notebook');
    expect(kindOf(job({ id: 'a1', type: 'agentic' }), apps, mine)).toBe('agentic');
    expect(kindOf(job({ id: 'p1', type: 'standard', userDetails: { type: 'apiCredential' }, displayUsername: 'AbCdEfGh1234@clients' }), apps, mine)).toBe('api');
    expect(kindOf(job({ id: 'h1', type: 'standard', user: 'auth0|1', displayUsername: 'Ana' }), apps, mine)).toBe('adhoc');
    expect(toJobInfo({ id: 'x', appOwner: { appId: 'chunker' }, user: 'chunker' })).toMatchObject({ appId: 'chunker', appOwned: true });
  });

  it('counts running and queued per kind, skips finished and stale ones, and says who', () => {
    const jobs = [
      job({ id: 'm1', appOwner: { appId: 'chunker' } }),
      job({ id: 's1', type: 'scheduled', correlationId: 'Nightly report' }),
      job({ id: 's2', type: 'scheduled', status: 'queued', savedQueryName: 'Hourly' }),
      job({ id: 'p1', userDetails: { type: 'apiCredential' }, displayUsername: 'AbCdEfGh1234@clients' }),
      job({ id: 'h1', user: 'auth0|1', displayUsername: 'Ana', status: 'new', timeStarted: undefined }),
      job({ id: 'h2', user: 'auth0|2', status: 'completed' }),
      job({ id: 'h3', user: 'auth0|3', timeCreated: NOW - STALE_MS - 1 }),
    ];
    const m = searchMix(jobs, ['chunker'], new Set(['m1']), NOW);
    expect(m.others).toBe(4);
    expect(m.othersQueued).toBe(2);
    expect(m.kinds).toEqual([
      { kind: 'this', running: 1, queued: 0, who: [] },
      { kind: 'adhoc', running: 0, queued: 1, who: ['Ana'] },
      { kind: 'scheduled', running: 1, queued: 1, who: ['Nightly report', 'Hourly'] },
      { kind: 'api', running: 1, queued: 0, who: ['AbCdEfGh… (API client)'] },
    ]);
    expect(mixWords(m)).toBe('2 scheduled searches, 1 ad hoc search and 1 API or MCP search');
    expect(mixWords(searchMix([], ['chunker'], new Set(), NOW))).toBe('nothing else');
  });
});
