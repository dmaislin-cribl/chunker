// Shared domain types: settings (1.3.109: split out of shared/types.ts, which re-exports every part).
import type { SharingMode } from '../plan/sharing.js';
import type { TimeZoneMode } from './basics.js';

export interface Settings {
  engine: 'auto' | 'backend' | 'browser';
  defaultConcurrency: number;
  maxConcurrency: number;
  retries: number;
  /** Seconds between status checks in the browser engine. */
  pollIntervalSeconds: number;
  /** Seconds between engine passes inside one backend tick (keeps API calls under the per-app budget). */
  backendPollSeconds: number;
  jobTimeoutMinutes: number;
  defaultRowLimit: number;
  defaultTimeZone: TimeZoneMode;
  lakeId: string;
  cacheRetentionDays: number;
  exportClause: string;
  sendGroup: string;
  /** Fixed maximum chunks per run, used when `maxChunksMode` is 'fixed' or Cribl's limit can't be read. */
  maxChunks: number;
  /** 1.3.67 (shared/run/chunkLimit.ts): 'history' (default) keeps runs `historyMarginPct` under Cribl Search's Search history job limit. */
  maxChunksMode?: 'history' | 'fixed';
  /** Margin under Cribl's Search history job limit, in percent (default 10). */
  historyMarginPct?: number;
  /** Cribl Search's Search history job limit and TTL, as last read from search-limits (the app keeps them current). */
  criblHistoryMaxJobs?: number;
  criblHistoryTtl?: string;
  keepRuns: number;
  /** Ask for approval before starting a run estimated to read more than this many bytes. 0 = never. */
  approvalBytes: number;
  /** ... or to search for longer than this many hours in total. 0 = never. */
  approvalSearchHours: number;
  /** 1.3.134: your own contract's rates, to show estimated credits in New run (0 or missing = off). The app knows no price. */
  creditsPerSearchHour?: number;
  creditsPerTB?: number;
  /** 1.3.134 alert flood guard (shared/alerts/flood.ts): at most this many alert notifications and System Messages from the app in any hour, all runs together. */
  alertFloodLimit?: number;
  /** 1.3.73, exports to Lake and Lakehouse: one chunk at a time, this many seconds after each finishes
   * (exportWaitForEach), and chunks sized for at most exportMaxEvents events. */
  exportWaitForEach?: boolean;
  exportPauseSeconds?: number;
  exportMaxEvents?: number;
  /** 1.3.98: new runs start in Auto (the app sets parallel searches and pacing) or Manual (shared/run/runControl.ts). */
  runControl?: 'auto' | 'manual';
  /** Search sharing (1.3.90, shared/plan/sharing.ts). */
  sharingMode?: SharingMode;
  sharingBusyAt?: number;
  sharingQuietMinutes?: number;
  sharingAskSeconds?: number;
  sharingFairShare?: boolean;
  /** Stream cleanup (1.3.93, shared/stream/streamObjects.ts): when cleanup rules act (press, auto, quiet hours UTC), and the rule per type. */
  objectCleanupMode?: 'press' | 'auto' | 'quiet';
  cleanupCollectors?: 'keep' | 'after_run' | 'unused';
  cleanupRulesets?: 'keep' | 'after_run' | 'unused';
  cleanupRoutes?: 'keep' | 'after_run' | 'unused';
  cleanupUnusedDays?: number;
  cleanupQuietStart?: number;
  cleanupQuietEnd?: number;
  /** Run archive (1.3.111, shared/run/archive.ts): keep a copy of each deleted run, the newest archiveKeep for archiveDays. */
  archiveRuns?: boolean;
  archiveKeep?: number;
  archiveDays?: number;
}

export const DEFAULT_SETTINGS: Settings = {
  engine: 'auto',
  // 1.3.74: gentle defaults (at most 3, 3 retries); 1.3.123: 2 at a time (was 1). Runs are also always held to what
  // Cribl Search allows (shared/plan/searchCapacity.ts, shared/engine/searchCap.ts).
  defaultConcurrency: 2,
  maxConcurrency: 3,
  retries: 3,
  pollIntervalSeconds: 3,
  backendPollSeconds: 10,
  jobTimeoutMinutes: 60,
  defaultRowLimit: 50_000,
  defaultTimeZone: 'local',
  lakeId: 'default',
  cacheRetentionDays: 7,
  exportClause: 'export to lake {dataset}',
  sendGroup: 'default',
  maxChunks: 1000,
  maxChunksMode: 'history',
  historyMarginPct: 10,
  keepRuns: 100,
  approvalBytes: 1e12,
  approvalSearchHours: 24,
  exportWaitForEach: true,
  exportPauseSeconds: 10, // 60 until 1.3.80
  exportMaxEvents: 500_000,
  runControl: 'auto',
  // Search sharing: the same as DEFAULT_SHARING in shared/plan/sharing.ts (tests/sharing.test.ts checks).
  sharingMode: 'ask',
  sharingBusyAt: 1,
  sharingQuietMinutes: 5,
  sharingAskSeconds: 30,
  sharingFairShare: true,
  // Stream cleanup: the same as DEFAULT_CLEANUP in shared/stream/streamObjects.ts (tests/streamObjects.test.ts checks).
  objectCleanupMode: 'quiet',
  cleanupCollectors: 'unused',
  cleanupRulesets: 'keep',
  cleanupRoutes: 'keep',
  cleanupUnusedDays: 7,
  cleanupQuietStart: 22,
  cleanupQuietEnd: 6,
  // Run archive: the same as archiveSettings({}) in shared/run/archive.ts (tests/archive.test.ts checks).
  archiveRuns: true,
  archiveKeep: 500,
  archiveDays: 90,
  alertFloodLimit: 60,
};
