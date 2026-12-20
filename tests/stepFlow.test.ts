// 1.3.115: the one step-flow pattern (New run, modals, Tour): where a step lands, what is said, what resets.
import { describe, expect, it } from 'vitest';
import { firstProblem, pageKey, pinnedOffset, scrollTopFor, stepAnnouncement, stepPosition } from '../src/lib/stepFlow.ts';

const box = (top: number, height: number) => ({ getBoundingClientRect: () => ({ top, bottom: top + height, height }) });

describe('stepFlow', () => {
  it('says where you are, with what is left to fix', () => {
    expect(stepAnnouncement(1, 3, 'Processing')).toBe('Step 2 of 3: Processing.');
    expect(stepAnnouncement(0, 3, 'Sources', 1)).toBe('Step 1 of 3: Sources. 1 thing to fix on this step.');
    expect(stepAnnouncement(2, 3, 'Destinations', 2)).toMatch(/2 things to fix/);
    expect(stepPosition(1, 3, 'Processing')).toBe('Step 2 of 3 · Processing');
    expect(stepPosition(1, 3, 'Processing', 1)).toBe('Step 2 of 3 · Processing · 1 to fix');
  });

  it('puts the step header just below the pinned header, up or down, never above the page', () => {
    expect(scrollTopFor(400, 1000, 120)).toBe(1272); // below the window: scroll down
    expect(scrollTopFor(-600, 1000, 120)).toBe(272); // above: scroll up
    expect(scrollTopFor(-5000, 1000, 120)).toBe(0);
    expect(scrollTopFor(400, 1000, 120, 16)).toBe(1264);
  });

  it('counts stacked sticky headers that start in the top third only', () => {
    const doc = { defaultView: { innerHeight: 900 }, querySelectorAll: () => [box(0, 60), box(60, 112), box(700, 50), box(0, 0)] } as unknown as Document;
    expect(pinnedOffset(doc)).toBe(172);
  });

  it('the first problem is an invalid field, else the step\'s list', () => {
    const field = { id: 'f' }, list = { id: 'l' };
    const c = (f?: object, l?: object) => ({ querySelector: (s: string) => (s.includes('aria-invalid') ? f : l) ?? null }) as unknown as Element;
    expect(firstProblem(c(field, list))).toBe(field);
    expect(firstProblem(c(undefined, list))).toBe(list);
    expect(firstProblem(c())).toBeUndefined();
    expect(firstProblem(null)).toBeUndefined();
  });

  it('a page is its first two path segments: tabs keep the scroll, new pages start at the top', () => {
    expect(pageKey('/runs/abc/flow')).toBe(pageKey('/runs/abc'));
    expect(pageKey('/runs/abc')).not.toBe(pageKey('/runs/def'));
    expect(pageKey('/runs/new')).toBe('runs/new');
    expect(pageKey('/')).toBe('');
  });
});
