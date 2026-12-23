// 1.3.152: settings that arrive while Settings is open keep the user's edits.
import { describe, expect, it } from 'vitest';
import { rebaseSettings } from '../src/lib/settingsRebase.ts';
import { DEFAULT_SETTINGS } from '../shared/types.ts';

describe('rebaseSettings', () => {
  const base = { ...DEFAULT_SETTINGS, maxConcurrency: 10, defaultConcurrency: 2, retries: 2 };
  it('untouched fields take the new values; edited ones keep the edit', () => {
    const edited = { ...base, defaultConcurrency: 5 };
    const incoming = { ...base, retries: 4 };
    expect(rebaseSettings(base, edited, incoming)).toEqual({ next: { ...base, defaultConcurrency: 5, retries: 4 }, conflicts: [] });
  });
  it('names an edited field that also changed elsewhere', () => {
    const edited = { ...base, defaultConcurrency: 5 };
    const incoming = { ...base, defaultConcurrency: 3 };
    expect(rebaseSettings(base, edited, incoming)).toEqual({ next: edited, conflicts: ['defaultConcurrency'] });
  });
  it('the user\'s own save is no conflict', () => {
    const edited = { ...base, defaultConcurrency: 5 };
    expect(rebaseSettings(base, edited, edited)).toEqual({ next: edited, conflicts: [] });
  });
});
