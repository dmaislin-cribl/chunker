// New run's How it runs: the app's runs and what else Cribl Search is running.
import { useEffect, useState } from 'react';
import type { RunSummary } from '../../../shared/types';
import { LOAD_CHECK_JOBS, otherSearches } from '../../../shared/plan/searchLoad';
import { REFRESH_SECONDS } from '../../components/newrun/StartOptions';
import { api, store } from '../clients';
import { appInterval, appVisible } from '../popout';
import { quiet } from '../../../shared/app/bestEffort';

export interface RunningSummaries {
  summaries: RunSummary[] | undefined;
  summariesAt: number | undefined;
  summariesBusy: boolean;
  outside: number | undefined;
  refreshSummaries: () => void;
}

/** `watching`: How it runs is on screen, so the runs are read again every REFRESH_SECONDS. */
export function useRunningSummaries(watching: boolean): RunningSummaries {
  const [summaries, setSummaries] = useState<RunSummary[]>();
  // Running runs, for How it runs: read again every REFRESH_SECONDS while that step shows, and on Refresh.
  const [summariesAt, setSummariesAt] = useState<number>();
  const [summariesBusy, setSummariesBusy] = useState(false);
  // And what else Cribl Search is running (Search history, newest LOAD_CHECK_JOBS): searches not this
  // app's, less those of this app's runs that run in the browser (they are the user's own searches).
  const [outside, setOutside] = useState<number>();
  const refreshSummaries = () => {
    setSummariesBusy(true);
    Promise.all([store.summaries(), api.listJobs({ limit: LOAD_CHECK_JOBS }).catch(quiet('useRunningSummaries'))])
      .then(([s, jobs]) => {
        setSummaries(s);
        setSummariesAt(Date.now());
        if (jobs) {
          const inBrowser = s.filter((x) => x.status === 'running' && x.engine === 'browser').reduce((n, x) => n + (x.running ?? 0), 0);
          setOutside(Math.max(0, otherSearches(jobs.items, new Set()).outside - inBrowser));
        }
      })
      .catch(() => setSummaries((s) => s ?? []))
      .finally(() => setSummariesBusy(false));
  };
  useEffect(() => {
    if (!watching) return;
    return appInterval(() => { if (appVisible()) refreshSummaries(); }, REFRESH_SECONDS * 1000);
  }, [watching]); // eslint-disable-line react-hooks/exhaustive-deps
  return { summaries, summariesAt, summariesBusy, outside, refreshSummaries };
}
