import { describe, expect, it } from 'vitest';
import { REPLAY_SHARE, SCALE_UP_SECONDS, replaySizing, replaySizingText, scaleHoursFor } from '../shared/stream/groupScale';
import { durationText } from '../shared/text';

const GB = 1e9;
const dur = (ms: number) => durationText(ms);

describe('replaySizing', () => {
  it('keeps the current size when it meets the finish time', () => {
    const r = replaySizing(10 * GB, 3600, 1024); // 12 MB/s × 0.8 = 9.6 MB/s → ~17 min
    expect(r.currentMeets).toBe(true);
    expect(r.recommended).toBe(1024);
    expect(replaySizingText('default', r, '1 hour', dur)).toContain('No change needed');
  });

  it('recommends the smallest bigger size that meets it, the scale-up included', () => {
    const bytes = 200 * GB;
    const r = replaySizing(bytes, 3600, 1024);
    expect(r.currentMeets).toBe(false);
    const rec = r.sizes.find((s) => s.rate === r.recommended)!;
    expect(rec.seconds).toBeCloseTo(bytes / (rec.mbps * 1e6 * REPLAY_SHARE) + SCALE_UP_SECONDS, 0);
    expect(rec.meets).toBe(true);
    // Every smaller pickable size misses.
    for (const s of r.sizes.filter((x) => x.pickable && x.rate < rec.rate)) expect(s.meets).toBe(false);
    expect(replaySizingText('default', r, '1 hour', dur)).toContain(`${rec.mbps} MB/s`);
  });

  it('never offers a smaller size, and takes the live load off', () => {
    const r = replaySizing(GB, 86_400, 4096, 20e6);
    expect(r.sizes.filter((s) => s.rate < 4096).every((s) => !s.pickable)).toBe(true);
    const cur = r.sizes.find((s) => s.current)!;
    expect(cur.bps).toBeCloseTo(48e6 * REPLAY_SHARE - 20e6, 0);
  });

  it('a group sized in its own hosts can only keep its size; none meets says what to do', () => {
    const r = replaySizing(100_000 * GB, 3600, 1024, 0, false);
    expect(r.sizes.filter((s) => s.pickable).map((s) => s.rate)).toEqual([1024]);
    expect(r.recommended).toBeUndefined();
    expect(replaySizingText('g', r, '1 hour', dur)).toContain('longer finish time');
  });

  it('keeps a bigger size long enough', () => {
    expect(scaleHoursFor(1800)).toBe(2);
    expect(scaleHoursFor(40 * 3600)).toBe(48);
  });
});
