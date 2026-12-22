import { describe, expect, it } from 'vitest';
import { computeStatus, computeText } from '../shared/plan/compute.ts';

// Rows as `.show compute` returned them on a live workspace (2026-12-13), trimmed.
const running = { cloudProviderId: 'aws', region: 'us-east-2', instanceId: 'c53b0b47b03a', status: 'healthy', currentAllocations: [], sessionLifecycle: { instanceState: 'running' }, budgetSlotState: { type: 'scheduledStop', scheduledStop: { stopScheduledAtMs: Date.UTC(2026, 11, 13, 23, 56) } } };
const empty = { cloudProviderId: 'aws', region: 'us-west-2', budgetSlotState: { type: 'unassigned' }, systemStatus: { hasBudgetSlot: true, computeRegistered: false } };

describe('Search v2 compute status', () => {
  it('no running machine is asleep, and says the first search starts it', () => {
    const s = computeStatus([empty, { ...empty, region: 'us-east-2' }], 0);
    expect(s.running).toEqual([]);
    const t = computeText(s);
    expect(t.ready).toBe(false);
    expect(t.title).toBe('Search v2 compute is asleep');
    expect(t.text).toMatch(/about 15 seconds .* a few minutes/);
  });

  it('a running idle machine is ready, with when Cribl stops it', () => {
    const s = computeStatus([empty, running], 0);
    expect(s.running).toEqual([{ region: 'us-east-2', provider: 'aws', busy: false, stopAt: Date.UTC(2026, 11, 13, 23, 56) }]);
    const t = computeText(s);
    expect(t).toMatchObject({ ready: true, title: 'Search v2 compute is running in us-east-2' });
    expect(t.text).toMatch(/Cribl stops it at 23:56 UTC/);
  });

  it('a busy machine has no stop time', () => {
    const s = computeStatus([{ ...running, currentAllocations: [{ job: 'x' }] }], 0);
    expect(s.running[0]).toMatchObject({ busy: true });
    expect(s.running[0].stopAt).toBeUndefined();
    expect(computeText(s).text).not.toMatch(/stops it/);
  });
});
