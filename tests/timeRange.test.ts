import { describe, expect, it } from 'vitest';
import { isRelative, parseTimeExpr, rangeFromClipboard, rangeText, rangeToClipboard, resolveRelative } from '../src/lib/timeRange.ts';

// 2026-12-16 10:37:20 UTC (a Wednesday)
const NOW = Date.UTC(2026, 11, 16, 10, 37, 20) / 1000;
const utc = (y: number, mo: number, d: number, h = 0, mi = 0, s = 0) => Date.UTC(y, mo - 1, d, h, mi, s) / 1000;

describe('resolveRelative (Cribl Search syntax)', () => {
  it('reads offsets and snaps', () => {
    expect(resolveRelative('now', NOW, 'utc')).toBe(NOW);
    expect(resolveRelative('-1h', NOW, 'utc')).toBe(NOW - 3600);
    expect(resolveRelative('-90m', NOW, 'utc')).toBe(NOW - 5400);
    expect(resolveRelative('-7d@d', NOW, 'utc')).toBe(utc(2026, 12, 9));
    expect(resolveRelative('@h', NOW, 'utc')).toBe(utc(2026, 12, 16, 10));
    expect(resolveRelative('@w', NOW, 'utc')).toBe(utc(2026, 12, 13));
    expect(resolveRelative('-1mon@mon', NOW, 'utc')).toBe(utc(2026, 11, 1));
    expect(resolveRelative('-1y@y', NOW, 'utc')).toBe(utc(2025, 1, 1));
    expect(resolveRelative('@q', NOW, 'utc')).toBe(utc(2026, 10, 1));
    expect(resolveRelative('+2d', NOW, 'utc')).toBe(NOW + 2 * 86_400);
  });
  it('rejects anything else', () => {
    expect(resolveRelative('-1x', NOW, 'utc')).toBeUndefined();
    expect(resolveRelative('2026-12-01 00:00', NOW, 'utc')).toBeUndefined();
    expect(isRelative('-7d@d')).toBe(true);
    expect(isRelative('2026-12-01')).toBe(false);
  });
  it('parseTimeExpr takes dates and epoch seconds too', () => {
    expect(parseTimeExpr('2026-12-01 00:00', NOW, 'utc')).toBe(utc(2026, 12, 1));
    expect(parseTimeExpr('2026-12-01 00:00:30', NOW, 'utc')).toBe(utc(2026, 12, 1, 0, 0, 30));
    expect(parseTimeExpr('1764547200', NOW, 'utc')).toBe(1764547200);
    expect(parseTimeExpr(1764547200, NOW, 'utc')).toBe(1764547200);
  });
});

describe('Copy and Paste date range (Search format)', () => {
  it('copies {value:{earliest,latest},timezone} with epoch seconds', () => {
    expect(JSON.parse(rangeToClipboard(100, 200, 'utc'))).toEqual({ value: { earliest: 100, latest: 200 }, timezone: 'UTC' });
    expect(JSON.parse(rangeToClipboard(100, 'now', 'utc')).value.latest).toBe('now');
  });
  it('pastes what Cribl Search copies', () => {
    const r = rangeFromClipboard('{"value":{"earliest":1761955200,"latest":1767225599},"timezone":"UTC"}', NOW, 'local');
    expect(r).toEqual({ earliest: 1761955200, latest: 1767225599, endsNow: false, tz: 'utc' });
    const rel = rangeFromClipboard('{"value":{"earliest":"-1h","latest":"now"}}', NOW, 'utc');
    expect(rel).toEqual({ earliest: NOW - 3600, latest: Math.floor(NOW / 60) * 60, endsNow: true });
    expect(rangeFromClipboard('{"value":{"earliest":"-1d@d"}}', NOW, 'utc').endsNow).toBe(true);
    expect(rangeFromClipboard('{"value":{"earliest":1,"latest":2},"timezone":"America/New_York"}', NOW, 'utc').tz).toBe('local');
  });
  it('gives Search’s errors for anything else', () => {
    expect(() => rangeFromClipboard('hello', NOW, 'utc')).toThrow('Clipboard does not contain a date range');
    expect(() => rangeFromClipboard('{"foo":1}', NOW, 'utc')).toThrow('Clipboard does not contain a date range');
    expect(() => rangeFromClipboard('{"value":{"earliest":"soon"}}', NOW, 'utc')).toThrow('Invalid date range format');
    expect(() => rangeFromClipboard('{"value":{"earliest":0,"latest":"now"}}', NOW, 'utc')).toThrow('All time');
  });
  it('shows one range line', () => {
    expect(rangeText(utc(2025, 11, 1), utc(2026, 12, 16, 5), false, 'utc')).toBe('2025-11-01 00:00:00 - 2026-12-16 05:00:00');
    expect(rangeText(utc(2025, 11, 1), 0, true, 'utc')).toBe('2025-11-01 00:00:00 - now');
  });
});

import { withDay } from '../src/lib/timeRange.ts';

describe('withDay (calendar on Earliest/Latest, 1.3.62)', () => {
  it('keeps the field’s time of day', () => {
    expect(withDay('2026-11-03', utc(2026, 12, 16, 8, 30, 15), 'utc')).toBe('2026-11-03 08:30:15');
  });
  it('starts the day when the field has no time', () => {
    expect(withDay('2026-11-03', undefined, 'utc')).toBe('2026-11-03 00:00:00');
  });
});
