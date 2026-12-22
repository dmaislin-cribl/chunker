import { describe, expect, it } from 'vitest';
import { validateConfig, validateSetup } from '../shared/run/runs.ts';
import { DEFAULT_SETTINGS } from '../shared/types.ts';
import { config } from './helpers.ts';

describe('Still needed: each problem names the New run step it is fixed on', () => {
  it('tags problems with Sources, Processing or Destinations', () => {
    const c = config({
      name: '',
      latest: 0,
      concurrency: 0,
      delivery: 'direct',
      send: undefined,
      alert: { on: 'always', notify: [{ id: 'mail', type: 'smtp' }] },
      tags: { field: 'ss_tags', templates: ['{bad'], values: [] },
    });
    const by = (step: number) => validateSetup(c, DEFAULT_SETTINGS).filter((i) => i.step === step).map((i) => i.message).join(' | ');
    expect(by(0)).toMatch(/Give the run a name/);
    expect(by(1)).toMatch(/end time must be after the start time/);
    expect(by(1)).toMatch(/parallel searches at a time/);
    // Event tags and partition time are set in Processing now.
    expect(validateSetup(c, DEFAULT_SETTINGS).find((i) => /tag/i.test(i.message))?.step ?? 1).toBe(1);
    expect(by(2)).toMatch(/Choose where to send the events/);
    expect(by(2)).toMatch(/Alert: Email target "mail" needs at least one recipient/);
    expect(by(3)).toBe('');
    expect(validateConfig(c, DEFAULT_SETTINGS)).toEqual(validateSetup(c, DEFAULT_SETTINGS).map((i) => i.message));
  });
});
