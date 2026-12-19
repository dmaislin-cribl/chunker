// The run's Controls panel (1.3.98): room in Cribl Search and the other searches by kind, from one
// Search history read every REFRESH_MS while the panel is open (shared/searchKinds.ts, shared/searchCapacity.ts).
import { useEffect, useMemo, useState } from 'react';
import { readCapacity, RUNNING_CHECK_JOBS, type SearchCapacity } from '../../shared/searchCapacity';
import { searchMix, type SearchMix } from '../../shared/searchKinds';
import type { SearchJobInfo } from '../../shared/api';
import { api } from './clients';
import { appMemberIds } from './useSearchCapacity';

const REFRESH_MS = 30_000;

export interface RunRoom {
  /** null: couldn't be read. */
  cap?: SearchCapacity | null;
  mix?: SearchMix | null;
  /** When it was last read. */
  at?: number;
  refresh: () => void;
}

/** `mine`: this run's job ids, so its own searches are counted as "This run". */
export function useRunRoom(enabled: boolean, mine: string[]): RunRoom {
  const [state, setState] = useState<{ cap?: SearchCapacity | null; jobs?: SearchJobInfo[] | null; at?: number }>({});
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const read = async () => {
      // One listing serves both: the capacity's running count and the mix.
      const jobs = api.listJobs({ limit: RUNNING_CHECK_JOBS });
      const capApi = {
        listUsageGroups: () => api.listUsageGroups(),
        searchLimits: () => api.searchLimits(),
        leaderCpus: () => api.leaderCpus(),
        listJobs: () => jobs,
      };
      const [cap, list] = await Promise.all([
        readCapacity(capApi, appMemberIds()).catch(() => undefined),
        jobs.then((j) => j.items).catch(() => undefined),
      ]);
      if (live) setState({ cap: cap ?? null, jobs: list ?? null, at: Date.now() });
    };
    void read();
    const t = setInterval(() => void read(), REFRESH_MS);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [enabled, nonce]);
  // Classified at render, with the run's job ids as they are now: a search the run launched after the
  // read still counts as This run, not as another Chunker run.
  const key = mine.join(',');
  const mix = useMemo(
    () => (state.jobs === undefined ? undefined : state.jobs === null ? null : searchMix(state.jobs, appMemberIds(), new Set(key ? key.split(',') : []), state.at ?? Date.now())),
    [state.jobs, state.at, key],
  );
  return { cap: state.cap, mix, at: state.at, refresh: () => setNonce((n) => n + 1) };
}
