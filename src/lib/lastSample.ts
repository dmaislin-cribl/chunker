// 1.3.116: the latest Stream Replay sample check's events (Sources step), for the Destinations step's
// datatype detection. Memory only, for this page; never stored.
import { useSyncExternalStore } from 'react';

interface Held { key: string; events: Array<Record<string, unknown>> }
let held: Held | undefined;
const listeners = new Set<() => void>();

/** The key a sample belongs to: the group and the source it read. */
export const sampleKey = (group: string, source: unknown) => `${group}|${JSON.stringify(source)}`;

export function holdSample(key: string, events: Array<Record<string, unknown>>): void {
  held = { key, events: events.slice(0, 50) };
  for (const l of listeners) l();
}

/** The events of the latest sample for `key`, if that is what was sampled last. */
export function useLastSample(key: string): Array<Record<string, unknown>> | undefined {
  const h = useSyncExternalStore((cb) => {
    listeners.add(cb);
    return () => listeners.delete(cb);
  }, () => held);
  return h?.key === key ? h.events : undefined;
}
