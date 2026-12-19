// The run page's live "events so far" for running chunks (shared/liveCounts.ts).
import { useEffect, useState } from 'react';
import { LIVE_COUNT_MS, liveCountJobs, liveCountSource } from '../../shared/liveCounts';
import type { Run } from '../../shared/types';
import { api } from './clients';

/** Job id → events so far: results held, or for exports and sends without tee the job's eventsOut. Empty when nothing runs. */
export function useLiveCounts(run: Run): Record<string, number> {
  const source = liveCountSource(run.config);
  const jobs = source ? liveCountJobs(run.chunks) : [];
  const key = jobs.length ? `${source}:${jobs.join(',')}` : '';
  const [counts, setCounts] = useState<Record<string, number>>({});
  useEffect(() => {
    if (!key) return;
    let live = true;
    const [from, list] = key.split(':');
    const ids = list.split(',');
    const count = (id: string): Promise<number | undefined> => (from === 'metrics' ? api.jobEventsOut(id) : api.resultsPage(id, 0, 1).then((p) => p.total));
    const read = async () => {
      if (document.visibilityState === 'hidden') return;
      const got = await Promise.all(ids.map((id) => count(id).then((n) => [id, n] as const).catch(() => [id, undefined] as const)));
      if (!live) return;
      setCounts((was) => {
        const next: Record<string, number> = {};
        for (const [id, n] of got) {
          const v = typeof n === 'number' && Number.isFinite(n) ? n : was[id];
          if (v !== undefined) next[id] = v;
        }
        return next;
      });
    };
    void read();
    const t = setInterval(() => void read(), LIVE_COUNT_MS);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [key]);
  return counts;
}
