// Each event's own time (1.3.65): reading any timestamp, suggesting the field, explaining the check.
import { describe, expect, it } from 'vitest';
import { gapText, parseTimeText, parseTimeValue, suggestEventTime, suggestionText } from '../shared/sources/eventTime.ts';
import { explainEventTimeCheck } from '../shared/sources/partitions.ts';

const T = 1797514646; // 2026-12-17T13:37:26Z, the value Cribl's todatetime gave for each of these live
const NOW = Date.UTC(2026, 11, 17, 15);

describe('reading a time written any way', () => {
  it('reads the formats Cribl reads, to the same second', () => {
    for (const s of ['2026-12-17T13:37:26Z', '2026-12-17T08:37:26-05:00', '2026-12-17 13:37:26', 'Thu, 17 Dec 2026 13:37:26 GMT', '17/Dec/2026:13:37:26 +0000', '12/17/2026 13:37:26', '12/17/2026 1:37:26 PM', 'Dec 17 13:37:26']) {
      expect(parseTimeText(s, 0, NOW)?.seconds, s).toBe(T);
    }
    expect(parseTimeText('2026-12-17T13:37:26.123Z')?.seconds).toBeCloseTo(T + 0.123);
  });
  it('says what is missing: zone, year, or the time of day', () => {
    expect(parseTimeText('2026-12-17 13:37:26')).toMatchObject({ zoneless: true });
    expect(parseTimeText('2026-12-17T13:37:26Z')?.zoneless).toBeUndefined();
    expect(parseTimeText('Dec 17 13:37:26', 0, NOW)).toMatchObject({ yearless: true });
    expect(parseTimeText('2026-12-17')).toMatchObject({ dateOnly: true, seconds: 1797465600 });
  });
  it('applies the zone to zoneless text only', () => {
    expect(parseTimeText('2026-12-17 08:37:26', -300)?.seconds).toBe(T);
    expect(parseTimeText('2026-12-17T13:37:26Z', -300)?.seconds).toBe(T);
  });
  it('reads epoch numbers in any unit, and refuses what is not a time', () => {
    expect(parseTimeValue(T)).toMatchObject({ kind: 'epoch', unit: 's' });
    expect(parseTimeValue(String(T * 1000))).toMatchObject({ kind: 'epoch', unit: 'ms', seconds: T });
    for (const v of ['soon', 443, '13:37', { a: 1 }, '2026-13-40 99:00:00', '1800-01-01T00:00:00Z']) expect(parseTimeValue(v)).toBeUndefined();
  });
});

describe('suggesting the most accurate time', () => {
  // CloudTrail after mv-expand Records: _time is the file's, eventTime each record's (as live).
  const fileTime = T + 291;
  const rows = Array.from({ length: 40 }, (_, i) => ({
    _time: i < 20 ? fileTime : fileTime + 300,
    eventTime: new Date((T - 600 + i * 60) * 1000).toISOString().replace('.000Z', 'Z'),
    userIdentity: { type: 'AssumedRole' },
    eventName: 'ListInstanceAssociations',
    requestDate: '2026-12-17',
  }));

  it('picks eventTime: more precise than _time, and moves some events to another hour', () => {
    const s = suggestEventTime(rows, NOW)!;
    expect(s).toMatchObject({ field: 'eventTime', parsed: 40, distinct: 40, distinctTime: 2, kind: 'text', zoneless: false });
    expect(s.movesHour).toBeGreaterThan(0);
    expect(suggestionText(s)).toMatch(/^eventTime looks like each event's own time \(2026-12-17T13:27:26Z\): it has 40 different times where _time has 2/);
    expect(suggestionText(s)).toMatch(/filed under another hour/);
  });
  it('suggests nothing when _time already is each event\'s time, and never a date alone', () => {
    const same = rows.map((r) => ({ ...r, _time: Date.parse(r.eventTime) / 1000 }));
    expect(suggestEventTime(same, NOW)).toBeUndefined();
    expect(suggestEventTime(rows.map(({ eventTime: _e, ...r }) => r), NOW)).toBeUndefined();
  });
  it('notes times without a zone or a year', () => {
    const local = rows.map((r) => ({ ...r, eventTime: r.eventTime.replace('T', ' ').replace('Z', '') }));
    expect(suggestionText(suggestEventTime(local, NOW)!)).toMatch(/no zone, so they are read as UTC/);
  });
  it('words gaps', () => {
    expect(gapText(291)).toBe('4 minutes 51 seconds');
    expect(gapText(7200)).toBe('2 hours');
    expect(gapText(1)).toBe('1 second');
  });
});

describe('explaining the check', () => {
  const day = 1797465600;
  const et = { field: 'eventTime', unit: 'auto' as const };
  const row = { events: 2000, with_field: 2000, parsed: 2000, hours: 24, orig_hours: 24, moved: 303, ahead: 285, behind: -319, first: day, last: day + 86_000, sample: '2026-12-17T13:37:26Z' };
  it('says how many change hour and how far the field is from _time', () => {
    expect(explainEventTimeCheck(row, et, day, day + 86_400)).toMatchObject({ level: 'success', text: expect.stringMatching(/303 of 2,000 move to another hour \(eventTime is up to 5 minutes 19 seconds from the source's _time\)/) });
  });
  it('names the window it checked and catches a wrong unit over all time', () => {
    expect(explainEventTimeCheck(undefined, et, 0, day, 'all time').text).toMatch(/^No events in all time/);
    expect(explainEventTimeCheck({ ...row, first: 1_797_292, last: 1_797_305 }, et, 0, day + 86_400, 'all time')).toMatchObject({ level: 'danger', text: expect.stringMatching(/outside all time\. Check the unit/) });
    expect(explainEventTimeCheck(row, et, 0, day + 86_400, 'all time').level).toBe('success');
  });
  it('does not call one hour suspicious when the run is one hour long', () => {
    expect(explainEventTimeCheck({ ...row, hours: 1, orig_hours: 1, last: day + 3599 }, et, day, day + 3600).level).toBe('success');
    expect(explainEventTimeCheck({ ...row, hours: 1, orig_hours: 1, last: day + 3599 }, et, day, day + 86_400).level).toBe('warning');
  });
  it('warns about values that are not times, zoneless and yearless text', () => {
    expect(explainEventTimeCheck({ ...row, parsed: 0, sample: 'soon' }, et, day, day + 86_400)).toMatchObject({ level: 'danger', text: expect.stringMatching(/None of the 2,000 values of eventTime reads as a time \(for example soon\)/) });
    expect(explainEventTimeCheck({ ...row, parsed: 1500 }, et, day, day + 86_400)).toMatchObject({ level: 'warning', text: expect.stringMatching(/500 values of eventTime don't read as a time/) });
    expect(explainEventTimeCheck({ ...row, sample: '2026-12-17 13:37:26' }, et, day, day + 86_400).text).toMatch(/no zone .* read as UTC; choose a zone/);
    expect(explainEventTimeCheck({ ...row, sample: '2026-12-17 13:37:26' }, { ...et, zoneMinutes: -300 }, day, day + 86_400).text).toMatch(/read as UTC−05:00\./);
    expect(explainEventTimeCheck({ ...row, sample: 'Dec 17 13:37:26' }, et, day, day + 86_400)).toMatchObject({ level: 'warning', text: expect.stringMatching(/no year/) });
  });
});
