// Reset to defaults in Settings (1.3.86): each panel's own fields, or everything (factory defaults).
// Settings are shared by everyone using the app; UserPrefs are each user's own. Values the app read
// from Cribl (the Search history job limit and TTL) aren't choices, so a reset keeps them.
import type { UserPrefs } from '../store.js';
import { DEFAULT_SETTINGS, type Settings } from '../types.js';

export const SETTINGS_PANELS = {
  engine: ['backendPollSeconds', 'pollIntervalSeconds'],
  runDefaults: ['defaultConcurrency', 'maxConcurrency', 'retries', 'jobTimeoutMinutes', 'defaultRowLimit', 'defaultTimeZone', 'sendGroup'],
  exportPacing: ['exportWaitForEach', 'exportPauseSeconds', 'exportMaxEvents'],
  maxChunks: ['maxChunksMode', 'historyMarginPct', 'maxChunks'],
  lakeCache: ['lakeId', 'cacheRetentionDays', 'exportClause'],
  approval: ['approvalBytes', 'approvalSearchHours', 'creditsPerSearchHour', 'creditsPerTB'],
  sharing: ['runControl', 'sharingMode', 'sharingBusyAt', 'sharingQuietMinutes', 'sharingAskSeconds', 'sharingFairShare'],
  streamCleanup: ['objectCleanupMode', 'cleanupCollectors', 'cleanupRulesets', 'cleanupRoutes', 'cleanupUnusedDays', 'cleanupQuietStart', 'cleanupQuietEnd'],
  runArchive: ['archiveRuns', 'archiveKeep', 'archiveDays'],
  alertFlood: ['alertFloodLimit'],
} as const satisfies Record<string, ReadonlyArray<keyof Settings>>;

export type SettingsPanel = keyof typeof SETTINGS_PANELS;

/** Read from Cribl, not chosen: kept by every reset. */
const READ_FROM_CRIBL = ['criblHistoryMaxJobs', 'criblHistoryTtl'] as const;

/** These settings with the panel's fields back at their defaults. */
export function resetPanel(s: Settings, panel: SettingsPanel): Settings {
  const out = { ...s } as Record<string, unknown>;
  for (const k of SETTINGS_PANELS[panel]) out[k] = DEFAULT_SETTINGS[k];
  return out as unknown as Settings;
}

/** Whether the panel's fields already hold their defaults (a missing optional one counts as default). */
export function panelIsDefault(s: Settings, panel: SettingsPanel): boolean {
  return SETTINGS_PANELS[panel].every((k) => (s[k] ?? DEFAULT_SETTINGS[k]) === DEFAULT_SETTINGS[k]);
}

/** Factory defaults: every setting, including ones Settings doesn't show (engine, runs kept). */
export function factorySettings(s: Settings): Settings {
  const out: Settings = { ...DEFAULT_SETTINGS };
  for (const k of READ_FROM_CRIBL) if (s[k] !== undefined) (out as unknown as Record<string, unknown>)[k] = s[k];
  return out;
}

export function settingsAreFactory(s: Settings): boolean {
  return (Object.keys(DEFAULT_SETTINGS) as Array<keyof Settings>).every((k) => (s[k] ?? DEFAULT_SETTINGS[k]) === DEFAULT_SETTINGS[k]);
}

/**
 * The user's own choices back to the start: Easy mode, panels restored and at their default size,
 * Welcome at start. What they've seen or dismissed (Welcome seen, Ask Chunker's last visit, dismissed
 * run alerts) is history, not a choice, and stays.
 */
export function factoryPrefs(p: UserPrefs): UserPrefs {
  const out: UserPrefs = { ...p };
  delete out.mode;
  delete out.sectionModes;
  delete out.collapsed;
  delete out.sizes;
  delete out.welcomeAtStart;
  delete out.tourDismissed;
  return out;
}

export function prefsAreFactory(p: UserPrefs): boolean {
  return p.mode === undefined && !Object.keys(p.sectionModes ?? {}).length && !Object.keys(p.collapsed ?? {}).length && !Object.keys(p.sizes ?? {}).length && p.welcomeAtStart === undefined;
}
