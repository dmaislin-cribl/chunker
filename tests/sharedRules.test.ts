// 1.3.134: direct tests for small shared rules that were only covered through other features:
// row limits and retry safety (shared/plan/limits.ts), the secrets scan (shared/app/secrets.ts), Usage Group
// audit and undo (shared/run/audit.ts), and commands for active and idle runs (shared/app/commands.ts).
import { describe, expect, it } from 'vitest';
import { keptResultsCapCount, retrySafe, rowLimitApplies, sourceCapped } from '../shared/plan/limits';
import { mask, scanConfig, scanText } from '../shared/app/secrets';
import { restorable, undoCheck, undoGroup, usageGroupChange } from '../shared/run/audit';
import type { UsageGroup } from '../shared/sources/usageGroups';
import { issueCommand, saveNewRun } from '../shared/app/commands';
import { CriblApi } from '../shared/api';
import { KvStore, RunStore, needsEngine } from '../shared/store';
import { FakeCribl } from './fakeCribl';
import { config } from './helpers';

describe('limits', () => {
  it('knows when the row limit can cut events', () => {
    expect(rowLimitApplies({ delivery: 'search' })).toBe(true);
    expect(rowLimitApplies({ delivery: 'direct' })).toBe(true);
    expect(rowLimitApplies({ delivery: 'lake' })).toBe(false);
    expect(rowLimitApplies({ delivery: 'export', export: { kind: 'lake', datasetId: 'd', tag: false, tee: true } })).toBe(false);
    expect(rowLimitApplies({ delivery: 'export', export: { kind: 'search', datasetId: 'd', tag: false, tee: true } })).toBe(true);
    expect(rowLimitApplies({ delivery: 'export', export: { kind: 'search', datasetId: 'd', tag: false } })).toBe(false);
    expect(keptResultsCapCount({ delivery: 'export', export: { kind: 'lake', datasetId: 'd', tag: false, tee: true } })).toBe(true);
  });
  it('flags a chunk that reached the source limit', () => {
    expect(sourceCapped({ sourceLimit: 3000 }, 3000)).toBe(true);
    expect(sourceCapped({ sourceLimit: 3000 }, 2999)).toBe(false);
    expect(sourceCapped({}, 10_000)).toBe(false);
    expect(sourceCapped({ sourceLimit: 3000 }, undefined)).toBe(false);
  });
  it('retries by itself only where a retry cannot duplicate events', () => {
    expect(retrySafe({ config: { delivery: 'search' } })).toBe(true);
    expect(retrySafe({ config: { delivery: 'lake' } })).toBe(true);
    expect(retrySafe({ config: { delivery: 'direct' } })).toBe(false);
    expect(retrySafe({ config: { delivery: 'export', export: { kind: 'lake', datasetId: 'd', tag: false } } })).toBe(false);
    expect(retrySafe({ config: { delivery: 'export', export: { kind: 'lake', datasetId: 'd', tag: true } } })).toBe(true);
  });
});

describe('secrets scan', () => {
  it('finds secrets and PII, masked, preferring the specific rule', () => {
    const f = scanText('key AKIAABCDEFGHIJKLMNOP and token=abcdef', 'x');
    expect(f.map((x) => x.kind)).toContain('AWS access key ID');
    expect(f.map((x) => x.kind)).not.toContain('Password or secret assignment');
    expect(f[0]!.sample).not.toContain('ABCDEFGHIJKLMNOP');
    expect(scanText('mail dana@example.com', 'x')[0]).toMatchObject({ kind: 'Email address', severity: 'pii' });
    expect(scanText('card 4111 1111 1111 1111', 'x').some((x) => x.kind === 'Payment card number')).toBe(true);
    expect(scanText('card 4111 1111 1111 1112', 'x').some((x) => x.kind === 'Payment card number')).toBe(false);
    expect(mask('abc')).toBe('a••');
  });
  it('checks extra fields, tags and URLs, but not expressions', () => {
    const found = scanConfig({
      extraFields: [{ name: 'api_token', value: '"abcd1234"' }, { name: 'user_token', value: 'tolower(user)' }],
      tags: { field: 't', templates: ['Bearer abcdefghijklmnopqrstuvwxyz'], values: [] },
      send: { url: 'https://u:p@example.com/x', group: 'default' } as never,
    });
    expect(found.map((f) => f.where)).toEqual(expect.arrayContaining(['Extra field "api_token"', 'Send URL']));
    expect(found.some((f) => f.where === 'Extra field "user_token"')).toBe(false);
    expect(found.some((f) => f.where.startsWith('Tag 1'))).toBe(true);
  });
});

describe('Usage Group audit', () => {
  const g = (n?: number): UsageGroup => ({ id: 'default', usersCount: 4, rules: n ? { maxResultsPerSearch: { limit: n } } : {} } as UsageGroup);
  it('records a change without read-only counts, and undoes only while nothing changed since', () => {
    const e = usageGroupChange(g(10_000), g(50_000), 'dana', 1000);
    expect(e.summary).toContain('from 10,000 to 50,000');
    expect('usersCount' in e.before).toBe(false);
    expect(undoCheck(e, g(50_000)).ok).toBe(true);
    expect(undoCheck(e, g(60_000)).ok).toBe(false);
    expect(undoCheck(e, undefined).reason).toContain('no longer exists');
    expect(undoCheck({ ...e, undoneAt: 2 }, g(50_000)).reason).toBe('Already undone.');
    expect(undoGroup(e, { ...g(50_000), rules: { maxResultsPerSearch: { limit: 50_000 }, other: 1 } } as never).rules).toEqual({ maxResultsPerSearch: { limit: 10_000 }, other: 1 });
    expect(undoGroup(usageGroupChange(g(), g(5), undefined, 1), g(5)).rules).toEqual({});
    expect(restorable(g(1))).not.toHaveProperty('usersCount');
  });
});

describe('commands', () => {
  const setup = () => {
    const c = new FakeCribl();
    const store = new RunStore(new KvStore(c.fetch, '/api/v1'));
    const woke: string[] = [];
    let t = 1_000_000;
    const deps = { api: new CriblApi(c.fetch, '/api/v1'), store, now: () => (t += 1000), user: 'dana', wake: (e: string) => woke.push(e) };
    return { store, deps, woke };
  };
  it('queues a command for an active run and wakes its engine', async () => {
    const { store, deps, woke } = setup();
    const run = await saveNewRun(deps, config(), 'backend', 'r1');
    expect(needsEngine(run)).toBe(true);
    expect(await issueCommand(deps, run, 'pause')).toBeUndefined();
    expect((await store.peekCommands('r1')).commands.map((x) => x.type)).toEqual(['pause']);
    expect(woke).toEqual(['backend', 'backend']);
  });
  it('applies a command to an idle run at once and drops what was queued for it', async () => {
    const { store, deps } = setup();
    const run = await saveNewRun(deps, config(), 'backend', 'r2');
    const done = { ...run, status: 'canceled' as const, chunks: run.chunks.map((c) => ({ ...c, status: 'canceled' as const })) };
    await store.saveRun(done);
    await store.queueCommand({ id: 'old', runId: 'r2', type: 'stop', at: 1 });
    const next = await issueCommand(deps, done, 'retry');
    expect(next?.status).not.toBe('canceled');
    expect((await store.peekCommands('r2')).commands).toEqual([]);
  });
});
