// 1.3.103: events longer than the dataset's datatype allows (shared/sources/eventSize.ts), from the shapes Cribl
// returned live (demo, 2026-12-19): CloudTrail_V2 is a v2 S3 dataset whose paths use the custom datatype
// CloudTrail_NDJSON; Cribl's own datatypes carry no maxEventBytes (v2 default 65,536).
import { describe, expect, it } from 'vitest';
import { MAX_EVENT_BYTES, V1_DEFAULT_EVENT_BYTES, V2_DEFAULT_EVENT_BYTES, copyId, eventLimits, proposedLimit, readSizeCheck, sampleSizes, sizeAdvice, sizeCheckQuery } from '../shared/sources/eventSize.ts';

const dataset = { id: 'CloudTrail_V2', type: 's3', searchVersion: 'v2', breakerRulesets: ['Cribl Search'], paths: [{ filters: [{ filter: '**', dataTypeId: 'CloudTrail_NDJSON' }], bucket: 'b/AWSLogs/' }] };
const custom = (bytes?: number) => ({ id: 'CloudTrail_NDJSON', lib: 'custom', dataFormat: 'ndjson', ...(bytes ? { maxEventBytes: bytes } : {}) });
const builtIn = { id: 'cloudtrail_event', lib: 'cribl', dataFormat: 'ndjson' };
const raw = (n: number) => ({ _raw: 'x'.repeat(n) });

describe('event size against the datatype', () => {
  it('reads the v2 datatype the dataset paths use, and the v1 ruleset otherwise', () => {
    expect(eventLimits(dataset, [custom(65_536)], [])).toEqual([{ kind: 'datatype', id: 'CloudTrail_NDJSON', lib: 'custom', bytes: 65_536, set: true }]);
    expect(eventLimits({ ...dataset, paths: [{ filters: [{ dataTypeId: 'cloudtrail_event' }] }] }, [builtIn], [])[0]).toMatchObject({ lib: 'cribl', bytes: V2_DEFAULT_EVENT_BYTES, set: false });
    const v1 = { id: 'old', breakerRulesets: ['Cribl Search'] };
    expect(eventLimits(v1, [], [{ id: 'Cribl Search', lib: 'cribl', rules: [{ maxEventBytes: 1_024_000 }] }])[0]).toMatchObject({ kind: 'ruleset', bytes: 1_024_000 });
    expect(eventLimits(v1, [], [{ id: 'Cribl Search', rules: [] }])[0].bytes).toBe(V1_DEFAULT_EVENT_BYTES);
  });

  it('pieces cut at the limit read as broken, and the fix raises your datatype to the most Cribl allows', () => {
    const s = sampleSizes([raw(65_536), raw(65_536), raw(1_200), { __isBroken: true, _raw: 'x'.repeat(10) }], 65_536);
    expect(s).toEqual({ checked: 4, broken: 3, largest: 65_536 });
    const a = sizeAdvice('CloudTrail_V2', eventLimits(dataset, [custom(65_536)], []), s);
    expect(a.state).toBe('broken');
    expect(a.title).toBe("Events are split: longer than CloudTrail_V2's datatype CloudTrail_NDJSON allows");
    expect(a.text).toMatch(/3 of the 4 test events are pieces of longer ones/);
    expect(a.fix).toMatchObject({ to: MAX_EVENT_BYTES, source: { id: 'CloudTrail_NDJSON' } });
    expect(a.fix?.copy).toBeUndefined();
  });

  it('one of Cribl\'s datatypes is copied, not changed; a v1 ruleset gets directions only', () => {
    const lim = eventLimits({ ...dataset, paths: [{ filters: [{ dataTypeId: 'cloudtrail_event' }] }] }, [builtIn], []);
    const a = sizeAdvice('CloudTrail_V2', lim, sampleSizes([raw(65_536)], 65_536));
    expect(a.fix?.copy).toBe('chunker_cloudtrail_event_large');
    expect(a.text).toMatch(/makes a copy, chunker_cloudtrail_event_large/);
    const r = sizeAdvice('old', [{ kind: 'ruleset', id: 'Cribl Search', lib: 'cribl', bytes: 51_200, set: false }], sampleSizes([raw(51_200)], 51_200));
    expect(r.fix).toBeUndefined();
    expect(r.text).toMatch(/Raise Max Event Bytes on the ruleset's rules/);
    expect(copyId('a b')).toBe('chunker_a_b_large');
  });

  it('warns near the limit, is quiet with room (the live 128 MB datatype and a 7.5 MB file)', () => {
    const near = sizeAdvice('CloudTrail_V2', eventLimits(dataset, [custom(65_536)], []), sampleSizes([raw(40_000)], 65_536));
    expect(near.state).toBe('near');
    expect(near.fix?.to).toBe(1_048_576);
    const ok = sizeAdvice('CloudTrail_V2', eventLimits(dataset, [custom(MAX_EVENT_BYTES)], []), { checked: 9_198, broken: 0, largest: 7_517_583 });
    expect(ok.state).toBe('ok');
    expect(ok.text).toBe('The longest test event is 7.2 MB; the datatype CloudTrail_NDJSON allows 128 MB (134,217,728 bytes).');
    expect(proposedLimit({ checked: 1, broken: 0, largest: 7_517_583 })).toBe(33_554_432);
  });

  it('checks every event in a window with one summarize, read back from its row', () => {
    expect(sizeCheckQuery('CloudTrail_V2', 65_536)).toBe('dataset="CloudTrail_V2" | extend n=strlen(_raw) | summarize events=count(), largest=max(n), broken=countif(n == 65536 or __isBroken == true)');
    expect(readSizeCheck({ events: 9198, largest: 7517583, broken: 0 })).toEqual({ checked: 9198, largest: 7517583, broken: 0 });
    expect(readSizeCheck({})).toBeUndefined();
  });
  it('whole events longer than the limit still need it raised (1.3.106: real runs failed until it was)', () => {
    const lake = { id: 'L1', type: 'cribl_lake', searchVersion: 'v2', paths: [{ filters: [{ dataTypeId: 'generic_ndjson' }] }] };
    const a = sizeAdvice('L1', eventLimits(lake, [{ id: 'generic_ndjson', lib: 'cribl' }], []), { checked: 3_378, broken: 0, largest: 6_311_605 });
    expect(a.state).toBe('over');
    expect(a.fix).toEqual({ source: expect.objectContaining({ id: 'generic_ndjson' }), to: 33_554_432, copy: 'chunker_generic_ndjson_large' });
    expect(a.text).toMatch(/^The longest test event is 6\.0 MB, but the datatype generic_ndjson allows 64 KB .*can still cut events at the limit.*makes a copy, chunker_generic_ndjson_large, allowing 32 MB/);
  });
  it('a sample event cut at the 2 MB results cap reads as at least 2 MB (live)', () => {
    const s = sampleSizes([{ _raw: 'x'.repeat(2_097_152) }, raw(900)], 134_217_728);
    expect(s).toEqual({ checked: 2, broken: 0, largest: 2_097_152, capped: true });
    expect(proposedLimit(s)).toBe(MAX_EVENT_BYTES);
    const a = sizeAdvice('CloudTrail_V2', eventLimits(dataset, [custom(MAX_EVENT_BYTES)], []), s);
    expect(a.text).toMatch(/^The longest test event is at least 2 MB \(search results hold at most 2 MB of an event; Check every event measures the whole\); the datatype/);
  });
});
