// The run page's live "events so far" for running chunks (shared/liveCounts.ts).
import { useEffect, useState } from 'react';
import { LIVE_COUNT_MS, liveCountApplies, liveCountJobs } from '../../shared/liveCounts';
import type { Run } from '../../shared/types';
import { api } from './clients';

/** Job id → results so far. Empty when the run's jobs don't keep their events, or nothing runs. */
export function useLiveCounts(run: Run): Record<string, number> {
  const applies = liveCountApplies(run.config);
  const key = applies ? liveCountJobs(run.chunks).join(',') : '';
  const [counts, setCounts] = useState<Record<string, number>>({});
  useEffect(() => {
    if (!key) return;
    let live = true;
    const ids = key.split(',');
    const read = async () => {
      if (document.visibilityState === 'hidden') return;
      const got = await Promise.all(ids.map((id) => api.resultsPage(id, 0, 1).then((p) => [id, p.total] as const).catch(() => [id, undefined] as const)));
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
