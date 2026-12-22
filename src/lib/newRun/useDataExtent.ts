// New run: the data's first event, for All time (1.3.83, shared/sources/dataExtent.ts).
import { useEffect, useRef, useState } from 'react';
import type { SearchDataset } from '../../../shared/api';
import { findExtent, type DataExtent } from '../../../shared/sources/dataExtent';
import { errMsg } from '../../../shared/text';
import { api } from '../clients';

export interface ExtentState {
  key: string;
  x?: DataExtent;
  running?: boolean;
  error?: string;
  since?: number;
  stopped?: boolean;
}

export interface DataExtentFind {
  /** The find for `extentKey` (another key's find is not shown). */
  extentNow: ExtentState | undefined;
  /** The first-event find; `current` is false when it was stopped or replaced, so nothing is applied. */
  runFind: (key: string, allowSearch: boolean) => Promise<{ x?: DataExtent; current: boolean }>;
  /** Ends a running find at once; true when one was running (the caller drops All time then). */
  stopFind: () => boolean;
}

/**
 * `extentKey`: the query's datasets when All time is open to them (undefined otherwise); a new key
 * starts a find that reads no data. `extentSets`: those datasets.
 */
export function useDataExtent(extentKey: string | undefined, extentSets: SearchDataset[], finder?: (signal: AbortSignal) => Promise<DataExtent | undefined>): DataExtentFind {
  const [extent, setExtent] = useState<ExtentState>();
  const extentNow = extentKey && extent?.key === extentKey ? extent : undefined;
  const findGen = useRef(0);
  const findCtl = useRef<AbortController | undefined>(undefined);
  /** The first-event find; `current` is false when it was stopped or replaced, so nothing is applied. */
  const runFind = async (key: string, allowSearch: boolean): Promise<{ x?: DataExtent; current: boolean }> => {
    const my = ++findGen.current;
    findCtl.current?.abort();
    const ctl = new AbortController();
    findCtl.current = ctl;
    setExtent({ key, running: true, since: Date.now() });
    try {
      // 1.3.120: Stream Replay from a Collector whose path holds the date finds it by listing (shared/stream/collectExtent.ts).
      const x = finder ? await finder(ctl.signal) : await findExtent(api, extentSets, { allowSearch, timeoutMs: 300_000, signal: ctl.signal });
      if (my !== findGen.current) return { current: false };
      setExtent({ key, x });
      return { x, current: true };
    } catch (e) {
      if (my !== findGen.current || ctl.signal.aborted) return { current: false };
      setExtent({ key, error: errMsg(e) });
      return { current: false };
    }
  };
  // 1.3.96: Stop, or picking any other range while it runs, ends the find at once (its search is
  // cancelled in Cribl); the page drops All time, so the range picked stays.
  const stopFind = () => {
    if (!extent?.running) return false;
    findGen.current++;
    findCtl.current?.abort();
    setExtent({ key: extent.key, stopped: true });
    return true;
  };
  useEffect(() => () => findCtl.current?.abort(), []);
  useEffect(() => {
    if (extentKey) void runFind(extentKey, false);
  }, [extentKey]); // eslint-disable-line react-hooks/exhaustive-deps
  return { extentNow, runFind, stopFind };
}
