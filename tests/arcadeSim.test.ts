// 1.3.129: the pretend run behind the Arcade menu item and a run's Simulated data feed.
import { describe, expect, it } from 'vitest';
import { arcadeChunks, arcadeStatus, chunkChanges } from '../shared/arcade/arcade.ts';
import { MAX_SIM_CHUNKS, newSim, simCommand, simLive, simSnapshot, stepSim } from '../shared/arcade/arcadeSim.ts';
import { leafChunks } from '../shared/run/chunking.ts';

const NOW = Date.UTC(2026, 11, 21, 12);

function play(seed: number, ms = 30 * 60_000) {
  const s = newSim(NOW, { seed });
  const seen = new Set<string>();
  let prev = arcadeChunks(s.run);
  let waits = 0;
  let storms = 0;
  for (let t = 0; t < ms && (s.run.status === 'running' || s.run.status === 'paused'); t += 500) {
    stepSim(s, 500);
    const next = arcadeChunks(s.run);
    for (const c of chunkChanges(prev, next, s.run.config)) seen.add(c.kind);
    prev = next;
    const st = arcadeStatus(s.run, s.t);
    if (st.wait) waits++;
    if (st.storm) storms++;
  }
  return { s, seen, waits, storms };
}

describe('the pretend run', () => {
  it('plays like a real run: starts, finishes, retries, halves, throttles, settles, then ends', () => {
    const { s, seen, waits, storms } = play(7);
    expect(['completed', 'completed_with_errors']).toContain(s.run.status);
    expect(seen.has('start') && seen.has('done') && seen.has('retry')).toBe(true);
    expect(s.run.chunks.some((c) => c.status === 'split')).toBe(true);
    expect(storms).toBeGreaterThan(0);
    expect(waits).toBeGreaterThan(0); // the first seconds and Lake settling
    expect(leafChunks(s.run.chunks).filter((c) => c.status === 'completed').every((c) => (c.eventCount ?? 0) > 0)).toBe(true);
    // Made up, with no job ids: nothing on any page reads Cribl for it.
    expect(s.run.chunks.every((c) => !c.jobId)).toBe(true);
    expect(s.run.config.name).toMatch(/^Pretend run/);
  });

  it('is the same run for the same seed', () => {
    const a = play(11, 120_000).s.run.chunks.map((c) => [c.id, c.status]);
    const b = play(11, 120_000).s.run.chunks.map((c) => [c.id, c.status]);
    expect(a).toEqual(b);
  });

  it('pauses (running chunks finish, none start), resumes, stops, and re-runs what failed', () => {
    const s = newSim(NOW, { seed: 3 });
    stepSim(s, 20_000);
    expect(s.run.chunks.some((c) => c.status === 'running')).toBe(true);
    expect(Object.keys(simLive(s)).length).toBeGreaterThan(0);
    simCommand(s, 'pause');
    stepSim(s, 60_000);
    expect(s.run.status).toBe('paused');
    expect(s.run.chunks.some((c) => c.status === 'running')).toBe(false);
    simCommand(s, 'resume');
    stepSim(s, 10_000);
    expect(s.run.chunks.some((c) => c.status === 'running')).toBe(true);
    simCommand(s, 'stop');
    expect(s.run.status).toBe('canceled');
    const before = s.t;
    stepSim(s, 10_000);
    expect(s.t).toBe(before); // a stopped run holds still
    simCommand(s, 'rerunFailed');
    expect(s.run.status).toBe('running');
    expect(leafChunks(s.run.chunks).some((c) => c.status === 'canceled')).toBe(false);
    // The snapshot is a copy: changing it never changes the pretend run.
    const snap = simSnapshot(s);
    snap.chunks[0]!.status = 'failed';
    expect(s.run.chunks[0]!.status).not.toBe('failed');
  });

  it("copies a real run's shape for Simulated data, with at most 200 chunks", () => {
    const like = { name: 'CloudTrail to Lake', earliest: Date.UTC(2026, 5, 1) / 1000, latest: Date.UTC(2026, 11, 1) / 1000, chunkSeconds: 3600, concurrency: 6, timeZone: 'local' as const };
    const s = newSim(NOW, { seed: 1, like });
    expect(s.run.config).toMatchObject({ name: 'Pretend: CloudTrail to Lake', earliest: like.earliest, latest: like.latest, concurrency: 6, timeZone: 'local' });
    expect(s.run.chunks.length).toBeLessThanOrEqual(MAX_SIM_CHUNKS);
    const small = newSim(NOW, { seed: 1, like: { ...like, latest: like.earliest + 10 * 3600 } });
    expect(small.run.chunks).toHaveLength(10);
    stepSim(small, 30_000);
    expect(small.run.chunks.filter((c) => c.status === 'running').length).toBeLessThanOrEqual(6);
  });
});
