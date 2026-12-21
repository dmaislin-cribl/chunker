import { describe, expect, it } from 'vitest';
import { eventFields, eventTimeText, foldText, glyphOf, isBranch, oneLine, valueText } from '../src/lib/events.ts';

describe('event list (1.3.64)', () => {
  it('gives each value Search’s type glyph', () => {
    expect([1, 'a', true, { a: 1 }, [1], null].map(glyphOf)).toEqual(['#', 'α', 'b', '{}', '[]', '∅']);
  });

  it('orders fields like Search: _time, dataset, source, datatype, then by name, _raw last, internal hidden', () => {
    const row = { zeta: 1, _raw: 'x', awsRegion: 'us', source: 's3://b', __x: 1, dataset: 'd', _time: 1, datatype: 'json', Alpha: 2 };
    expect(eventFields(row)).toEqual(['_raw', '_time', 'dataset', 'source', 'datatype', 'Alpha', 'awsRegion', 'zeta']);
  });

  it('shows the time with milliseconds, from seconds or milliseconds', () => {
    expect(eventTimeText(1797514937, 'utc')).toBe('2026-12-17T13:42:17.000');
    expect(eventTimeText(1797514937.25, 'utc')).toBe('2026-12-17T13:42:17.250');
    expect(eventTimeText(1797514937250, 'utc')).toBe('2026-12-17T13:42:17.250');
    expect(eventTimeText('1797514937', 'utc')).toBe('2026-12-17T13:42:17.000');
    expect(eventTimeText(undefined, 'utc')).toBeUndefined();
    expect(eventTimeText('soon', 'utc')).toBeUndefined();
  });

  it('puts the event on one line in display order', () => {
    expect(oneLine({ b: 1, _time: 2, __h: 3 })).toBe('{"_time":2,"b":1}');
    expect(oneLine({ big: 'x'.repeat(5000) }).endsWith('…')).toBe(true);
  });

  it('folds objects and arrays', () => {
    expect(foldText({ a: 1, b: 2 })).toBe('2 items…');
    expect(foldText([1])).toBe('1 item…');
    expect(foldText({})).toBe('empty');
    expect(isBranch({})).toBe(false);
    expect(isBranch([0])).toBe(true);
    expect(valueText('a')).toBe('a');
    expect(valueText(null)).toBe('null');
  });
});

describe('1.3.123: _raw first, JSON _raw as a tree', () => {
  it('leads with _raw then _time, shows _raw on the line, and reads JSON _raw', async () => {
    const { leadKeys, oneLine: line, rawJson } = await import('../src/lib/events.ts');
    expect(leadKeys(['a', '_time', 'b', '_raw'])).toEqual(['_raw', '_time', 'a', 'b']);
    expect(line({ _time: 1, _raw: 'hello world', a: 2 })).toBe('hello world');
    expect(rawJson('{"eventTime":"x","n":[1]}')).toEqual({ eventTime: 'x', n: [1] });
    expect(rawJson('plain text')).toBeUndefined();
    expect(rawJson('{broken')).toBeUndefined();
    expect(rawJson(42)).toBeUndefined();
  });
});
