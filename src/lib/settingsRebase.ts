// 1.3.152: Settings arrive again while the page is open (the startup Search-limits read, a save from
// another tab). Each field the user hasn't touched takes the new value; fields they edited keep their edit.
import type { Settings } from '../../shared/types';

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Merges new `incoming` settings into the form: `base` is what the form last loaded, `edited` is the form.
 * Returns the merged form and the edited fields whose stored value changed meanwhile.
 */
export function rebaseSettings(base: Settings, edited: Settings, incoming: Settings): { next: Settings; conflicts: (keyof Settings)[] } {
  const next = { ...incoming } as Record<string, unknown>;
  const conflicts: (keyof Settings)[] = [];
  const keys = new Set([...Object.keys(base), ...Object.keys(edited), ...Object.keys(incoming)]);
  for (const k of keys) {
    const b = (base as unknown as Record<string, unknown>)[k];
    const e = (edited as unknown as Record<string, unknown>)[k];
    const i = (incoming as unknown as Record<string, unknown>)[k];
    if (same(e, b)) continue; // untouched: take the new value
    next[k] = e;
    if (!same(i, b) && !same(i, e)) conflicts.push(k as keyof Settings);
  }
  return { next: next as unknown as Settings, conflicts };
}
