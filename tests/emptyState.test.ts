// 1.3.151: every empty state goes through src/components/Empty.tsx, so its illustration follows the theme.
import { describe, expect, it } from 'vitest';

describe('empty states', () => {
  it('only Empty.tsx uses Capra\'s EmptyState directly', () => {
    const sources = import.meta.glob('../src/**/*.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    const direct = Object.entries(sources).filter(([p, s]) => !p.endsWith('/components/Empty.tsx') && /<EmptyState\b/.test(s)).map(([p]) => p);
    expect(direct).toEqual([]);
  });
});
