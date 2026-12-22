// The run page's live "events so far" for running chunks (shared/run/liveCounts.ts).
// 1.3.123: Stream Replay chunks are Collector jobs: their files, tasks, events and bytes so far.
import { useEffect, useState } from 'react';
import { collectLive, LIVE_COUNT_MS, liveCountJobs, liveCountSource, type LiveCount } from '../../shared/run/liveCounts';
import type { Run } from '../../shared/types';
import { api } from './clients';
import { appInterval, appVisible } from './popout';

/** Job id → live numbers: results held, the job's eventsOut (exports and sends without tee), or a Collector job's stats. Empty when nothing runs. */
export function useLiveCounts(run: Run): Record<string, LiveCount> {
  const source = liveCountSource(run.config);
  const group = run.config.collect?.group ?? 'default';
  const jobs = source ? liveCountJobs(run.chunks) : [];
  const key = jobs.length ? `${source}|${group}|${jobs.join(',')}` : '';
  const [counts, setCounts] = useState<Record<string, LiveCount>>({});
  useEffect(() => {
    if (!key) return;
    let live = true;
    const [from, g, list] = key.split('|');
    const ids = list.split(',');
    const read1 = async (id: string): Promise<LiveCount | undefined> => {
      if (from === 'collect') return collectLive(await api.collectJob(g, id));
      const n = from === 'metrics' ? await api.jobEventsOut(id) : (await api.resultsPage(id, 0, 1)).total;
      return typeof n === 'number' && Number.isFinite(n) ? { events: n } : undefined;
    };
    const read = async () => {
      if (!appVisible()) return;
      const got = await Promise.all(ids.map((id) => read1(id).then((n) => [id, n] as const).catch(() => [id, undefined] as const)));
      if (!live) return;
      setCounts((was) => {
        const next: Record<string, LiveCount> = {};
        for (const [id, n] of got) {
          const v = n ?? was[id];
          if (v !== undefined) next[id] = v;
        }
        return next;
      });
    };
    void read();
    const stop = appInterval(() => void read(), LIVE_COUNT_MS);
    return () => {
      live = false;
      stop();
    };
  }, [key]);
  return counts;
}
