// 1.3.134 run ownership (Option B): who started a run is recorded and shown; changing someone else's
// run asks with their name, nothing is refused.
import { describe, expect, it } from 'vitest';
import { isMine, othersRunNote, othersRunsNote, ownerKind, startedByText } from '../shared/run/ownership';
import { createRun } from '../shared/run/runs';
import { runFor } from '../shared/schedule/schedules';
import { summarize } from '../shared/store';
import { config } from './helpers';

describe('run ownership', () => {
  it('names who started a run, and says nothing for your own or unrecorded runs', () => {
    expect(startedByText('alex')).toBe('alex');
    expect(startedByText(undefined)).toBe('someone (not recorded)');
    expect(ownerKind('schedule "Nightly"')).toBe('schedule');
    expect(ownerKind('copy "fw"')).toBe('copy');
    expect(isMine('Alex', 'alex')).toBe(true);
    expect(isMine(undefined, 'alex')).toBe(false);
    expect(othersRunNote('alex', 'alex', 'Stopping it')).toBe('');
    expect(othersRunNote(undefined, 'alex', 'Stopping it')).toBe('');
    expect(othersRunNote('bo', 'alex', 'Stopping it')).toBe('bo started this run, not you. Stopping it changes their work: check with them first if you can.');
    expect(othersRunNote('schedule "Nightly"', 'alex', 'Stopping it')).toContain("doesn't change the schedule");
  });

  it('counts other people\'s runs in a bulk action', () => {
    expect(othersRunsNote(['alex', 'alex'], 'alex', 'Deleting them')).toBe('');
    expect(othersRunsNote(['alex', 'bo', 'bo', 'cy'], 'alex', 'Deleting them')).toBe('3 of these 4 runs were started by someone else: bo (2), cy (1). Deleting them changes their work.');
    expect(othersRunsNote(['bo'], 'alex', 'Deleting it')).toContain('bo started this run');
  });

  it('keeps createdBy on the summary and the schedule on its runs', () => {
    const r = createRun(config(), 'backend', 'r1', 0, 'alex');
    expect(summarize(r).createdBy).toBe('alex');
    const s = { id: 'abc', name: 'Nightly', mode: 'repeat', startAt: 0, periodSeconds: 3600, enabled: true, config: config(), runIds: [], createdAt: 0, updatedAt: 0 } as never;
    const run = runFor(s, 7200);
    expect(run.config.scheduleId).toBe('abc');
    expect(run.createdBy).toBe('schedule "Nightly"');
  });
});
