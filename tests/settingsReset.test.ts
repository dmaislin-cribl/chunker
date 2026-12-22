// 1.3.86: Reset to defaults per Settings panel, and Factory defaults.
import { describe, expect, it } from 'vitest';
import { factoryPrefs, factorySettings, panelIsDefault, prefsAreFactory, resetPanel, settingsAreFactory, SETTINGS_PANELS } from '../shared/app/settingsReset.ts';
import { DEFAULT_SETTINGS, type Settings } from '../shared/types.ts';

const custom: Settings = { ...DEFAULT_SETTINGS, retries: 7, maxConcurrency: 9, lakeId: 'other', approvalSearchHours: 2, engine: 'browser', keepRuns: 5, criblHistoryMaxJobs: 2000, criblHistoryTtl: '14d' };

describe('settings resets', () => {
  it('a panel resets only its own fields', () => {
    expect(panelIsDefault(custom, 'runDefaults')).toBe(false);
    const r = resetPanel(custom, 'runDefaults');
    expect(r).toMatchObject({ retries: 3, maxConcurrency: 3, lakeId: 'other', approvalSearchHours: 2 });
    expect(panelIsDefault(r, 'runDefaults')).toBe(true);
    expect(panelIsDefault(DEFAULT_SETTINGS, 'exportPacing')).toBe(true);
    expect(panelIsDefault({ ...DEFAULT_SETTINGS, exportPauseSeconds: undefined }, 'exportPacing')).toBe(true);
  });

  it('factory defaults reset everything, including hidden settings, but keep what was read from Cribl', () => {
    const f = factorySettings(custom);
    expect(f).toEqual({ ...DEFAULT_SETTINGS, criblHistoryMaxJobs: 2000, criblHistoryTtl: '14d' });
    expect(settingsAreFactory(f)).toBe(true);
    expect(settingsAreFactory(custom)).toBe(false);
  });

  it('every field Settings shows belongs to one panel', () => {
    const all = Object.values(SETTINGS_PANELS).flat();
    expect(new Set(all).size).toBe(all.length);
  });

  it('the user\'s own choices reset; what they saw or dismissed stays', () => {
    const p = factoryPrefs({ mode: 'expert', collapsed: { 'flow:newrun': true }, sizes: { x: 'large' }, welcomeAtStart: false, welcomeSeen: true, dismissedAlerts: ['r1'], billySeenAt: 5 });
    expect(p).toEqual({ welcomeSeen: true, dismissedAlerts: ['r1'], billySeenAt: 5 });
    expect(prefsAreFactory(p)).toBe(true);
    expect(prefsAreFactory({ mode: 'expert' })).toBe(false);
  });
});
