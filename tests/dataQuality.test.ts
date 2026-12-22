// 1.3.134 Data quality: the duplicate check reads the destination over the run's range, a tagged
// export without its superseded attempts, and says what the numbers mean. The summarize was checked
// read-only on Cribl Search with print (3 events, 1 duplicated, 1 extra).
import { describe, expect, it } from 'vitest';
import { qualityPlan, qualityVerdict, readQuality } from '../shared/run/dataQuality';
import { createRun } from '../shared/run/runs';
import { config } from './helpers';

describe('data quality', () => {
  it('plans a read of the destination, tagged exports without superseded attempts', () => {
    const r = createRun(config({ delivery: 'export', export: { kind: 'lake', datasetId: 'copy1', tag: true } }), 'backend', 'run1', 0);
    const p = qualityPlan(r)!;
    expect(p.query).toContain('dataset="copy1" | where sc_run == "run1"');
    expect(p.tagged).toBe(true);
    expect(p.query).toContain('summarize n=count() by _raw | summarize events=sum(n), duplicated=countif(n > 1), extra=sum(n) - count()');
    expect(p.examples).toContain('where n > 1');
    expect(qualityPlan(createRun(config(), 'backend', 'x', 0))).toBeUndefined();
    const untagged = qualityPlan(createRun(config({ delivery: 'export', export: { kind: 'search', datasetId: 'lh', tag: false } }), 'backend', 'y', 0))!;
    expect(untagged.query.startsWith('dataset="lh" | summarize')).toBe(true);
  });

  it('reads the row and explains it', () => {
    const q = readQuality({ events: '3', duplicated: 1, extra: 1 })!;
    expect(q).toEqual({ events: 3, duplicated: 1, extra: 1 });
    const v = qualityVerdict(q, { tagged: true }, 3);
    expect(v.level).toBe('warn');
    expect(v.lines[0]).toContain('1 extra copy of 1 event');
    expect(v.lines[0]).toContain('Retried attempts are already left out');
    expect(qualityVerdict({ events: 10, duplicated: 0, extra: 0 }, { tagged: false }, 10)).toEqual({ level: 'pass', lines: ['10 events in the run\'s range, no duplicates.'] });
    expect(qualityVerdict({ events: 8, duplicated: 0, extra: 0 }, { tagged: false }, 10).lines[0]).toContain('Lake can take a few minutes');
  });
});

import { creditEstimate, fmtCredits } from '../shared/plan/cost';

describe('credit estimate', () => {
  it('uses only the rates set in Settings', () => {
    const p = { searchSeconds: 7200, bytes: 2e12 };
    expect(creditEstimate(p, {})).toBeUndefined();
    expect(creditEstimate(p, { creditsPerSearchHour: 3 })).toBe(6);
    expect(creditEstimate({ searchSeconds: undefined, bytes: undefined } as never, { creditsPerSearchHour: 3, creditsPerTB: 5 })).toBeUndefined();
    expect(creditEstimate(p, { creditsPerSearchHour: 3, creditsPerTB: 5 })).toBeGreaterThan(6);
    expect(fmtCredits(1234.6)).toBe('1,235');
    expect(fmtCredits(2)).toBe('2');
    expect(fmtCredits(2.25)).toBe('2.3');
    expect(fmtCredits(0.123)).toBe('0.12');
  });
});
