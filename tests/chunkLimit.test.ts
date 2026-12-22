// The most chunks a run may have (1.3.67): a margin under Cribl Search's Search history job limit.
import { describe, expect, it } from 'vitest';
import { chunkLimit, chunkLimitText, maxChunksOf } from '../shared/run/chunkLimit.ts';
import { DEFAULT_SETTINGS } from '../shared/types.ts';
import { validateConfig } from '../shared/run/runs.ts';
import { suggestChunking } from '../shared/plan/suggest.ts';

const s = { ...DEFAULT_SETTINGS, criblHistoryMaxJobs: 1000 };

describe('chunk limit', () => {
  it('stays 10% under Cribl Search\'s Search history job limit by default', () => {
    expect(maxChunksOf(s)).toBe(900);
    expect(chunkLimit(s).why).toMatch(/10% under Cribl Search's Search history job limit of 1,000.*Search history/);
    expect(chunkLimitText(s)).toMatch(/^900 allowed per run \(10% under/);
  });
  it('follows the margin and a raised Cribl limit, never above the cap', () => {
    expect(maxChunksOf({ ...s, historyMarginPct: 25 })).toBe(750);
    expect(maxChunksOf({ ...s, historyMarginPct: 0 })).toBe(1000);
    expect(maxChunksOf({ ...s, criblHistoryMaxJobs: 4000 })).toBe(3600);
    expect(maxChunksOf({ ...s, criblHistoryMaxJobs: 100_000 })).toBe(5000);
    expect(chunkLimit({ ...s, criblHistoryMaxJobs: 100_000 }).why).toMatch(/never more than 5,000/);
  });
  it('uses the fixed number when chosen, or when Cribl\'s limit is unknown, and warns past Cribl\'s', () => {
    expect(maxChunksOf({ ...s, maxChunksMode: 'fixed', maxChunks: 2000 })).toBe(2000);
    expect(chunkLimit({ ...s, maxChunksMode: 'fixed', maxChunks: 2000 }).why).toMatch(/more than Cribl Search's Search history job limit of 1,000/);
    expect(maxChunksOf({ ...DEFAULT_SETTINGS })).toBe(1000);
    expect(chunkLimit({ ...DEFAULT_SETTINGS }).why).toMatch(/couldn't be read/);
  });
  it('New run and Billy refuse a run over it and say why', () => {
    const errs = validateConfig({ ...validBase(), earliest: 0, latest: 1000 * 3600, chunkSeconds: 3600 } as never, s);
    expect(errs.join(' ')).toMatch(/1,000 chunks, more than the 900 allowed per run \(10% under/);
    const rec = suggestChunking({ earliest: 0, latest: 2 * 365 * 86_400, rowLimit: 50_000, maxChunks: 900, maxChunksWhy: chunkLimit(s).why, maxConcurrency: 4 } as never);
    expect(rec!.chunks).toBeLessThanOrEqual(900);
  });
});

function validBase(): Record<string, unknown> {
  return { name: 'x', query: 'dataset="d"', delivery: 'search', concurrency: 1, extraFields: [], retries: 0, rowLimit: 50_000, timeZone: 'utc', order: 'oldest', chunkLabel: '1h', autoSplit: false, verifyCounts: false };
}
