import { afterEach, describe, expect, it } from 'vitest';
import { bestEffort, noteQuiet, QUIET_MAX_LABELS, quiet, quietFailures, resetQuietFailures } from '../shared/app/bestEffort';

afterEach(resetQuietFailures);

describe('bestEffort', () => {
  it('returns the fallback and counts the failure', async () => {
    expect(await Promise.reject(new Error('boom')).catch(quiet('store', [] as string[]))).toEqual([]);
    expect(await Promise.reject(new Error('again')).catch(quiet('store'))).toBeUndefined();
    const [f] = quietFailures();
    expect(f).toMatchObject({ label: 'store', count: 2, last: 'again' });
  });

  it('does not count 404s or aborts', async () => {
    await Promise.reject(Object.assign(new Error('nope'), { status: 404 })).catch(quiet('kv'));
    await Promise.reject(Object.assign(new Error('stop'), { name: 'AbortError' })).catch(quiet('kv'));
    expect(quietFailures()).toEqual([]);
  });

  it('passes values through and lists the latest first', async () => {
    expect(await bestEffort('a', Promise.resolve(3))).toBe(3);
    noteQuiet('a', new Error('1'), 1);
    noteQuiet('b', 'text', 2);
    noteQuiet('a', { status: 500 }, 3);
    expect(quietFailures().map((f) => [f.label, f.count, f.last])).toEqual([['a', 2, '{"status":500}'], ['b', 1, 'text']]);
  });

  it('keeps a bounded number of labels', () => {
    for (let i = 0; i < QUIET_MAX_LABELS + 5; i++) noteQuiet(`l${i}`, new Error('x'));
    expect(quietFailures()).toHaveLength(QUIET_MAX_LABELS);
    expect(quietFailures().at(-1)!.label).toBe('l5');
  });
});
