// Shared domain types: alert (1.3.109: split out of shared/types.ts, which re-exports every part).

/** What a run alerts on. failure: it failed or finished with errors. success: it finished with no
 * errors (for a Lake cache run, the cache was delivered). cache_ready: Lake cache runs only, every
 * chunk is in the cache and the totals were checked, before anything is delivered. progress: while
 * the run goes, a digest of the jobs finished since the last one, every `progressEveryJobs` jobs or
 * `progressEveryMinutes` minutes, whichever comes first (1.3.21). */
/** 1.3.134 `stuck`: on hold (a commit, a deploy, someone's Stream change, other people's searches) or no chunk finished for an hour (shared/alerts/stuck.ts). */
export type AlertEvent = 'failure' | 'success' | 'cache_ready' | 'progress' | 'stuck';

export interface RunAlert {
  /** What to alert on, any combination (shared/alerts/notify.ts alertEvents). Missing on runs before 1.3.12. */
  events?: AlertEvent[];
  /** Before 1.3.12: only on failure, or on every finish. Read only when `events` is missing. */
  on?: 'failure' | 'always';
  /** progress: send a digest once this many more jobs have finished (default PROGRESS_EVERY_JOBS). */
  progressEveryJobs?: number;
  /** progress: or once this many minutes have passed with at least one job finished (default PROGRESS_EVERY_MINUTES). */
  progressEveryMinutes?: number;
  /** Cribl notification targets (Webhook, Slack, PagerDuty, SNS, Email) to notify, through one
   * scheduled saved search per target (shared/alerts/notify.ts). Missing or empty = in-app only. */
  notify?: NotifyTarget[];
  /** At most `count` alerts in any `minutes` (shared/alerts/notify.ts alertLimit; default 20 an hour). The finish
   * alert still goes out over the limit unless `finishCounts` is set. */
  limit?: { count: number; minutes: number; finishCounts?: boolean };
  /** Older runs only: one alert event sent to Stream (`print ... | send`). New run no longer offers it. */
  send?: { group: string; url?: string };
}

/** One Cribl notification target a run's alert goes to. Email (smtp) targets need recipients. */
export interface NotifyTarget {
  id: string;
  type?: string;
  /** Email only: comma-separated recipients. */
  to?: string;
}

/** Recorded when a run needed approval before it could start (shared/plan/cost.ts). */
export interface RunApproval {
  by?: string;
  at: number;
  reasons: string[];
}

export interface EventTags {
  /** Field that holds the tags, e.g. `ss_tags`. */
  field: string;
  /** Tags as typed, with tokens such as `{YYmmddHH}`; resolved into `values` when the run is created. */
  templates: string[];
  /** Resolved tags the chunks write. */
  values: string[];
}
