// The most chunks a run may have (1.3.67). Every chunk is a Cribl Search job, and Cribl Search keeps
// only the newest `searchHistoryMaxJobs` jobs (Settings > Search > Limits > Search history job limit,
// 1,000 by default; "Maximum number of historical search job records retained"). A run with more
// chunks than that pushes its own first jobs, and everyone else's, out of Search history: their results
// and Search's job list are gone. So by default a run stays a margin (10%) under Cribl's limit, which
// the app reads from GET /m/default_search/system/search-limits. Settings can change the margin or set
// a fixed number instead. Pure, for tests (tests/chunkLimit.test.ts).

import type { Settings } from '../types.js';
import { numText } from '../text.js';

/** The most chunks any run may have, whatever Cribl allows: one run's document holds every chunk. */
export const MAX_CHUNKS_CAP = 5000;
/** Margin under Cribl's Search history job limit, in percent, unless Settings says otherwise. */
export const DEFAULT_HISTORY_MARGIN = 10;

export type ChunkLimitMode = 'history' | 'fixed';

export interface ChunkLimit {
  max: number;
  /** Where it comes from, in words. */
  why: string;
  /** Cribl's Search history job limit, when known. */
  historyJobs?: number;
}

const fmt = (n: number) => numText(n);

/** The chunk limit in effect for these settings. */
export function chunkLimit(s: Pick<Settings, 'maxChunks' | 'maxChunksMode' | 'historyMarginPct' | 'criblHistoryMaxJobs'>): ChunkLimit {
  const jobs = s.criblHistoryMaxJobs && s.criblHistoryMaxJobs > 0 ? Math.floor(s.criblHistoryMaxJobs) : undefined;
  const margin = Math.min(90, Math.max(0, s.historyMarginPct ?? DEFAULT_HISTORY_MARGIN));
  if ((s.maxChunksMode ?? 'history') === 'history' && jobs) {
    const raw = Math.max(1, Math.floor((jobs * (100 - margin)) / 100));
    const max = Math.min(MAX_CHUNKS_CAP, raw);
    const capped = raw > MAX_CHUNKS_CAP ? `, and never more than ${fmt(MAX_CHUNKS_CAP)}` : '';
    return { max, historyJobs: jobs, why: `${margin}% under Cribl Search's Search history job limit of ${fmt(jobs)}${capped}, so a run doesn't push its own or anyone else's jobs out of Search history` };
  }
  const fixed = Math.min(MAX_CHUNKS_CAP, Math.max(1, Math.floor(s.maxChunks)));
  const over = jobs && fixed > jobs ? `; that is more than Cribl Search's Search history job limit of ${fmt(jobs)}, so a run that long pushes its first jobs out of Search history` : '';
  return { max: fixed, ...(jobs ? { historyJobs: jobs } : {}), why: (s.maxChunksMode ?? 'history') === 'history' ? `Settings' maximum: Cribl Search's Search history job limit couldn't be read` : `the fixed maximum in Settings${over}` };
}

/** The limit's number: what every check of a run's chunk count uses. */
export const maxChunksOf = (s: Parameters<typeof chunkLimit>[0]) => chunkLimit(s).max;

/** "900 allowed per run (10% under …)": for messages about a run with too many chunks. */
export const chunkLimitText = (s: Parameters<typeof chunkLimit>[0]) => {
  const l = chunkLimit(s);
  return `${fmt(l.max)} allowed per run (${l.why})`;
};

/** Matches the too-many-chunks error, which splitting into several runs answers (New run, Billy). */
export const TOO_MANY_CHUNKS = /chunks, more than the [\d,]+ allowed per run/;
