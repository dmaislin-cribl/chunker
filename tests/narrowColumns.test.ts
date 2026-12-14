import { describe, expect, it } from 'vitest';
import { optionColumnsFor } from '../src/components/newrun/parts.tsx';

describe('chunk size options on a narrow panel', () => {
  it('shows every column when wide or not yet measured', () => {
    expect(optionColumnsFor(undefined)).toHaveLength(7);
    expect(optionColumnsFor(1400)).toHaveLength(7);
  });
  it('drops the estimates first and always keeps size, outcome and what to expect', () => {
    expect(optionColumnsFor(1000)).not.toContain('chunkSearchSeconds');
    expect(optionColumnsFor(900)).toEqual(['label', 'chunks', 'totalSeconds', 'verdict', 'note']);
    expect(optionColumnsFor(600)).toEqual(['label', 'chunks', 'verdict', 'note']);
  });
});
