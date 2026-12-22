import { describe, expect, it } from 'vitest';
import { TEST_OVER_ITEMS, testWindow } from '../shared/plan/testWindow';

describe('testWindow', () => {
  const first = { earliest: 100, latest: 160 };
  it('defaults to the first chunk and needs one', () => {
    expect(testWindow('first', first, 1000)).toEqual(first);
    expect(testWindow('first', undefined, 1000)).toHaveProperty('error');
  });
  it('gives recent spans ending now', () => {
    expect(testWindow('1h', first, 10_000)).toEqual({ earliest: 6400, latest: 10_000 });
    expect(testWindow('24h', first, 100_000)).toEqual({ earliest: 13_600, latest: 100_000 });
  });
  it("uses the run's time range and checks it", () => {
    expect(testWindow('range', first, 0, { earliest: 5, latest: 9 })).toEqual({ earliest: 5, latest: 9 });
    expect(testWindow('range', first, 0, { earliest: 9, latest: 5 })).toHaveProperty('error');
    expect(testWindow('range', first, 0, {})).toHaveProperty('error');
  });
  it('lists all time first, then the run range (1.3.61)', () => {
    expect(TEST_OVER_ITEMS.slice(0, 2).map((i) => i.id)).toEqual(['all', 'range']);
  });
});

import { isNowText, parseEnd } from '../src/lib/format';

describe('End field', () => {
  it('takes now in any case, at the current minute', () => {
    expect(isNowText('now')).toBe(true);
    expect(isNowText(' Now ')).toBe(true);
    expect(isNowText('NOW')).toBe(true);
    expect(isNowText('nowish')).toBe(false);
    expect(parseEnd('Now', 'utc', 1_000_059)).toBe(1_000_020);
  });
  it('takes a date and time with T or a space', () => {
    expect(parseEnd('2026-12-10 11:00', 'utc', 0)).toBe(Date.UTC(2026, 11, 10, 11, 0) / 1000);
    expect(parseEnd('2026-12-10T11:00', 'utc', 0)).toBe(Date.UTC(2026, 11, 10, 11, 0) / 1000);
    expect(parseEnd('yesterday', 'utc', 0)).toBeUndefined();
  });
});

import { allTimeAllowed, allTimeQuery, effectiveTestOver, eventSpan, rangeForSpan, testOverItems } from '../shared/plan/testWindow.ts';

describe('All time Test query (1.3.61)', () => {
  it('is all time, 0 to now', () => {
    expect(testWindow('all', undefined, 5000)).toEqual({ earliest: 0, latest: 5000 });
  });
  it('is only for Cribl datasets without time tokens', () => {
    expect(allTimeAllowed({})).toBe(true);
    expect(allTimeAllowed({ builtBy: 'Splunk' })).toBe(false);
    expect(allTimeAllowed({ httpSource: true })).toBe(false);
    expect(allTimeAllowed({ timeTokens: true })).toBe(false);
    expect(effectiveTestOver('all', false)).toBe('range');
    expect(effectiveTestOver('all', true)).toBe('all');
    expect(effectiveTestOver('1h', false)).toBe('1h');
    expect(testOverItems(false).some((i) => i.id === 'all')).toBe(false);
    expect(testOverItems(true)[0].id).toBe('all');
  });
  it('limits to the default 20 without sorting (1.3.80)', () => {
    expect(allTimeQuery('dataset="x" | ', (q) => q.replace(/\s*\|\s*$/, ''))).toBe('dataset="x" | limit 20');
  });
  it('finds the span of the events and a whole-hour range around it', () => {
    const span = eventSpan([{ _time: 7300 }, { _time: '3700' }, { _time: 'x' }, {}]);
    expect(span).toEqual({ earliest: 3700, latest: 7300 });
    expect(eventSpan([{}])).toBeUndefined();
    expect(rangeForSpan(span!, (s) => Math.floor(s / 3600) * 3600)).toEqual({ earliest: 3600, latest: 10_800 });
  });
});
