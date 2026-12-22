// 1.3.135: no "Nothing in the time range matches" for the range New run starts with while the first
// event is being found; afterwards a note saying where the data is.
import { describe, expect, it } from 'vitest';
import { queryTips, tipsForDefaultRange } from '../shared/plan/optimize.ts';

const empty = queryTips({ query: 'dataset="a"', delivery: 'search', estimate: { events: 0, coverage: 1 } as never });
const fmt = (t: number) => new Date(t * 1000).toISOString().slice(0, 16);

describe('tipsForDefaultRange', () => {
  it('starts from the warning', () => {
    expect(empty.find((t) => t.id === 'no-events')?.level).toBe('warning');
  });
  it('hides it while the first event is being found', () => {
    expect(tipsForDefaultRange(empty, { defaultRange: true, finding: true, fmt }).some((t) => t.id === 'no-events')).toBe(false);
  });
  it('says where the data is once found', () => {
    const t = tipsForDefaultRange(empty, { defaultRange: true, finding: false, extent: { first: 0, last: 3600 }, fmt }).find((x) => x.id === 'no-events')!;
    expect(t.level).toBe('info');
    expect(t.detail).toContain('1970-01-01T00:00 to 1970-01-01T01:00');
  });
  it('keeps the warning for a range the user picked, or a dataset with nothing in it', () => {
    expect(tipsForDefaultRange(empty, { defaultRange: false, finding: true, fmt })).toEqual(empty);
    expect(tipsForDefaultRange(empty, { defaultRange: true, finding: false, extent: { empty: true }, fmt })).toEqual(empty);
  });
});
