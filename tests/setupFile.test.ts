// 1.3.134 Setup file: export carries what to run and when, without runs, marks or Cribl's own values;
// import adds only, with new ids, schedules and copies turned off, and flags possible secrets.
import { describe, expect, it } from 'vitest';
import { describeImport, exportSetup, parseSetupFile } from '../shared/app/setupFile';
import { templateFromConfig } from '../shared/schedule/templates';
import { DEFAULT_SETTINGS } from '../shared/types';
import type { Schedule } from '../shared/schedule/schedules';
import { config } from './helpers';

const sched = (over: Partial<Schedule> = {}): Schedule => ({
  id: 's1', name: 'nightly', enabled: true, mode: 'repeat', config: config(), startAt: 100, every: { amount: 1, unit: 'days' },
  nextAt: 999, lastAt: 50, lastRunId: 'r9', lastError: 'x', runIds: ['r9', 'r8'], createdAt: 1, updatedAt: 2, ...over,
});

describe('setup file', () => {
  it('exports without runs, marks or values Cribl reports', () => {
    const f = exportSetup({
      settings: { ...DEFAULT_SETTINGS, criblHistoryMaxJobs: 1000, retries: 4 },
      templates: [templateFromConfig(config(), { name: 't', now: 5 })],
      schedules: [sched({ copy: { windowSeconds: 3600, settleSeconds: 600, catchUpWindows: 6, behindAlertWindows: 24, start: 'first', startedFrom: 10, copiedUntil: 9000, backfill: false, runId: 'r1', history: [{ start: 1 } as never] } })],
      library: [{ id: 'l1', title: 'Mine', query: '{{dataset}} | limit 1', createdAt: 1, updatedAt: 1 }],
    }, 0);
    expect(f.settings?.retries).toBe(4);
    expect(f.settings).not.toHaveProperty('criblHistoryMaxJobs');
    const s = f.schedules[0]!;
    expect(s.runIds).toEqual([]);
    expect(s).not.toHaveProperty('nextAt');
    expect(s).not.toHaveProperty('lastError');
    expect(s.copy?.history).toEqual([]);
    expect(s.copy?.copiedUntil).toBe(10);
    expect(s.copy).not.toHaveProperty('runId');
  });

  it('imports as new, turned off, and never reuses a library id', () => {
    const file = JSON.stringify(exportSetup({ settings: DEFAULT_SETTINGS, templates: [templateFromConfig(config(), { name: 't', now: 5 })], schedules: [sched()], library: [{ id: 'l1', title: 'Mine', query: '{{dataset}} | limit 1', createdAt: 1, updatedAt: 1 }] }, 0));
    const x = parseSetupFile(file, 1_000_000, { libraryIds: ['l1'] });
    expect(x.problems).toEqual([]);
    expect(x.schedules[0]!.enabled).toBe(false);
    expect(x.schedules[0]!.id).not.toBe('s1');
    expect(x.library[0]!.id).toBe('l1_2');
    expect(x.templates).toHaveLength(1);
    expect(describeImport(x, false).join(' ')).toContain('Settings in the file are left out');
    expect(describeImport(x, true).join(' ')).toContain('Settings replaced');
  });

  it('refuses other files and flags secrets', () => {
    expect(parseSetupFile('nope', 0).problems[0]).toContain('not JSON');
    expect(parseSetupFile('{"kind":"chunker-templates"}', 0).problems[0]).toContain('Templates page');
    expect(parseSetupFile('{"kind":"chunker-setup","v":9}', 0).problems[0]).toContain('newer version');
    const bad = JSON.stringify({ kind: 'chunker-setup', v: 1, schedules: [{ name: 'x' }, sched({ config: config({ extraFields: [{ name: 'note', value: '"AKIAABCDEFGHIJKLMNOP"' }] }) })], library: [{ id: '', title: '', query: '' }] });
    const x = parseSetupFile(bad, 0);
    expect(x.schedules).toHaveLength(1);
    expect(x.problems.some((p) => p.startsWith('Schedule 1'))).toBe(true);
    expect(x.problems.some((p) => p.startsWith('Library search 1'))).toBe(true);
    expect(x.findings.some((f) => f.kind === 'AWS access key ID')).toBe(true);
  });
});
