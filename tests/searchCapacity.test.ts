// Search capacity (1.3.57): Usage Groups, dynamic concurrency and the Leader's CPUs decide how many
// searches the app may run at once. Shapes from a live Cribl.Cloud org (2026-12-15).
import { describe, expect, it } from 'vitest';
import { CriblApi } from '../shared/api';
import { capacityText, concurrencyMax, cpusOf, FALLBACK_MAX, overCapacityText, readCapacity, resolveCapacity, resolveLimit } from '../shared/plan/searchCapacity';
import { validateConfig } from '../shared/run/runs';
import { DEFAULT_SETTINGS } from '../shared/types';
import { FakeCribl } from './fakeCribl';
import { config } from './helpers';

// Live: GET /m/default_search/system/search-limits (items[0]) and the Usage Groups.
const LIVE_LIMITS = { maxConcurrentSearches: '50%', dynamicMaxConcurrentSearches: { enabled: true, min: '2', max: '800%', initial: '100%', targetCpuHeadroom: 0.2, dynamicCap: 4 } };
const LIVE_GROUPS = [
  { id: 'system', rules: {} },
  { id: 'default', rules: {} },
  { id: 'default_api_credentials', rules: { maxConcurrentSearches: { limit: '25%' } } },
];

describe('resolveLimit', () => {
  it('reads counts and percentages, rounding up', () => {
    expect(resolveLimit(6, 32)).toBe(6);
    expect(resolveLimit('6', 32)).toBe(6);
    expect(resolveLimit('800%', 32)).toBe(256);
    expect(resolveLimit('25%', 4)).toBe(1);
    expect(resolveLimit('25%', 10)).toBe(3);
    expect(resolveLimit('50%', undefined)).toBeUndefined();
    expect(resolveLimit(undefined, 32)).toBeUndefined();
  });
  it('counts CPUs in /system/info', () => {
    expect(cpusOf({ items: [{ cpus: [{}, {}, {}, {}] }] })).toBe(4);
    expect(cpusOf({})).toBeUndefined();
  });
});

describe('resolveCapacity', () => {
  it('a 32-CPU Leader with dynamic concurrency at 800% can grow to 256', () => {
    const cap = resolveCapacity({ groups: [{ id: 'system', rules: {} }], memberIds: ['chunker'], cpus: 32, limits: { dynamicMaxConcurrentSearches: { enabled: true, max: '800%', dynamicCap: 200 } } })!;
    expect(cap).toMatchObject({ now: 200, ceiling: 256, dynamic: true, cpus: 32 });
    expect(concurrencyMax(1000, cap)).toBe(256);
    expect(concurrencyMax(DEFAULT_SETTINGS.maxConcurrency, cap)).toBe(3); // 1.3.74 default maximum
  });

  it('the live org: dynamic cap 4 now, up to 800% of 4 CPUs = 32', () => {
    const cap = resolveCapacity({ groups: LIVE_GROUPS, memberIds: ['chunker'], limits: LIVE_LIMITS, cpus: 4, running: 1 })!;
    expect(cap).toMatchObject({ now: 4, ceiling: 32, dynamic: true, running: 1, available: 3 });
    expect(capacityText(cap)).toBe('Cribl Search allows 4 searches at a time now (set by dynamic concurrency on a 4-CPU Leader), and it can grow to 32 as load allows; 1 is running, so 3 are free.');
  });

  it('a percentage on a group is a share of the system cap (dynamic) and rounds up', () => {
    const groups = [{ id: 'system', rules: {} }, { id: 'team', rules: { maxConcurrentSearches: { limit: '25%' } }, users: { chunker: {} } }];
    const cap = resolveCapacity({ groups, memberIds: ['chunker'], limits: { dynamicMaxConcurrentSearches: { enabled: true, max: '800%', dynamicCap: 10 } }, cpus: 32 })!;
    expect(cap.now).toBe(3); // 25% of 10
    expect(cap.ceiling).toBe(64); // 25% of 256
    expect(cap.setBy).toMatch(/team: Overall limit 25% = 3/);
  });

  it('per-user percentages are shares of the group Overall count when it has one', () => {
    const groups = [{ id: 'system', rules: {} }, { id: 'team', rules: { maxConcurrentSearches: { limit: 40 }, maxConcurrentAdhocSearchesPerUser: { limit: '50%' } }, users: { chunker: {} } }];
    const cap = resolveCapacity({ groups, memberIds: ['chunker'], limits: { dynamicMaxConcurrentSearches: { enabled: true, max: '800%', dynamicCap: 100 } }, cpus: 32 })!;
    expect(cap.now).toBe(20);
    expect(cap.ceiling).toBe(20);
  });

  it('dynamic off: percentages are shares of the Leader CPUs, and nothing grows', () => {
    const cap = resolveCapacity({ groups: [{ id: 'system', rules: {} }], memberIds: [], limits: { maxConcurrentSearches: '50%', dynamicMaxConcurrentSearches: { enabled: false, max: '800%' } }, cpus: 32 })!;
    expect(cap).toMatchObject({ now: 16, ceiling: 16, dynamic: false });
    const tiny = resolveCapacity({ groups: [{ id: 'system', rules: { maxConcurrentAdhocSearchesPerUser: { limit: '1%' } } }], memberIds: [], limits: { maxConcurrentSearches: 8 }, cpus: 4 })!;
    expect(tiny.now).toBe(1); // at least 1
  });

  it('a plain number on the Usage Group still works without the search limits', () => {
    const groups = [{ id: 'system', rules: { maxConcurrentSearches: { limit: 12 } } }, { id: 'default', rules: { maxConcurrentAdhocSearchesPerUser: { limit: 6 } } }];
    expect(resolveCapacity({ groups, memberIds: [] })?.now).toBe(6);
    expect(resolveCapacity({ groups: [], memberIds: [] })).toBeUndefined();
  });

  it('warns when a run asks for more than is free', () => {
    const cap = resolveCapacity({ groups: LIVE_GROUPS, memberIds: [], limits: LIVE_LIMITS, cpus: 4, running: 3 })!;
    expect(overCapacityText(1, cap)).toBeUndefined();
    expect(overCapacityText(8, cap)).toMatch(/more than the 1 free now.*dynamic cap grows/);
  });

  it('without anything read, the old maximum of 20 applies; Settings can lower it', () => {
    expect(concurrencyMax(1000)).toBe(FALLBACK_MAX);
    expect(concurrencyMax(8, { ceiling: 256 })).toBe(8);
  });
});

describe('readCapacity against the fake Leader', () => {
  it('reads the limits, CPUs, groups and running searches', async () => {
    const cribl = new FakeCribl();
    cribl.searchLimits = LIVE_LIMITS;
    cribl.leaderCpus = 4;
    cribl.usageGroups = LIVE_GROUPS;
    cribl.otherJobs = [{ id: 'o1', status: 'running', query: 'x', user: 'pat' }, { id: 'o2', status: 'completed', query: 'y', user: 'pat' }];
    const api = new CriblApi((u, i) => cribl.fetch(u, i), '/api/v1');
    const cap = await readCapacity(api, ['chunker']);
    expect(cap).toMatchObject({ now: 4, ceiling: 32, cpus: 4, running: 1, available: 3 });
  });
  it('is undefined when nothing can be read', async () => {
    const api = new CriblApi((u, i) => new FakeCribl().fetch(u, i), '/api/v1');
    expect(await readCapacity(api, [])).toBeUndefined();
  });
});

describe('the limit of 20 is gone', () => {
  it('lets a run use up to Settings maximum (3 by default since 1.3.74, up to 1,000)', () => {
    const wide = { ...DEFAULT_SETTINGS, maxConcurrency: 1000 };
    expect(validateConfig(config({ concurrency: 256 }), wide).join(' ')).not.toMatch(/parallel searches/);
    expect(validateConfig(config({ concurrency: 1001 }), wide).join(' ')).toMatch(/between 1 and 1,000/);
    expect(validateConfig(config({ concurrency: 4 }), DEFAULT_SETTINGS).join(' ')).toMatch(/between 1 and 3/);
  });
});
