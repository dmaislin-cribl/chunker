import { describe, expect, it } from 'vitest';
import { defaultRunBase, defaultRunName, runNameBase, runNameStamp } from '../shared/runName.ts';

describe('default run name', () => {
  it('stamps YYYYMMDDHHmm in local time', () => {
    expect(runNameStamp(new Date(2026, 11, 10, 9, 5))).toBe('202612100905');
    expect(defaultRunName('Migrate_from_Splunk', new Date(2026, 11, 10, 15, 30))).toBe('Migrate_from_Splunk_202612101530');
  });
  it('names it after the goal and the datasets it reads, else the app', () => {
    expect(defaultRunBase('Backfill to Stream', ['firewall_logs'])).toBe('Backfill_to_Stream_firewall_logs');
    expect(defaultRunBase('Re-partition by hour', [])).toBe('Re_partition_by_hour');
    expect(defaultRunBase(undefined, ['web_logs'])).toBe('web_logs');
    expect(defaultRunBase(undefined, ['fw.logs'])).toBe('fw_logs');
    expect(defaultRunBase('Search a long range', ['a', 'b', 'c', 'd', 'e'])).toBe('Search_a_long_range_a_b_c_and_2_more');
    expect(defaultRunBase(undefined, [])).toBe('Search_Splitter');
    expect(runNameBase('  ??  ')).toBe('Search_Splitter');
    expect(runNameBase('a'.repeat(80))).toHaveLength(60);
  });
});
