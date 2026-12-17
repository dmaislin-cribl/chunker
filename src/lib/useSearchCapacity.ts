// How many searches Cribl Search lets the app run at once, and how many are free (shared/searchCapacity.ts).
// Read when a page opens and again every REFRESH_MS while it stays open; null when it can't be read.
import { useEffect, useState } from 'react';
import { readCapacity, type SearchCapacity } from '../../shared/searchCapacity';
import { api } from './clients';

const REFRESH_MS = 30_000;
/** The ids the app's searches run as. */
export const appMemberIds = (): string[] => [window.CRIBL_APP_ID ?? 'chunker'];

/** `nonce`: read again whenever it changes (New run bumps it when its own sizing searches finish). */
export function useSearchCapacity(enabled = true, nonce = 0): SearchCapacity | null | undefined {
  const [cap, setCap] = useState<SearchCapacity | null>();
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const read = () => readCapacity(api, appMemberIds()).then((c) => { if (live) setCap(c ?? null); }, () => { if (live) setCap(null); });
    void read();
    const t = setInterval(read, REFRESH_MS);
    return () => { live = false; clearInterval(t); };
  }, [enabled, nonce]);
  return cap;
}
