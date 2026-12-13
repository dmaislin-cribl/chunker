// Search v2 compute status for the page (shared/compute.ts): one `.show compute` at a time, reused
// for a minute, so picking datasets or opening the Fields drawer doesn't run it again and again.
import { useEffect, useState } from 'react';
import { computeStatus, SHOW_COMPUTE, type ComputeStatus } from '../../shared/compute';
import { api } from './clients';

const FRESH_MS = 60_000;
let last: ComputeStatus | undefined;
let inFlight: Promise<ComputeStatus | undefined> | undefined;

/** Reads it now, or returns the last read if it is under a minute old. Undefined when Cribl refuses. */
export function readCompute(force = false): Promise<ComputeStatus | undefined> {
  if (!force && last && Date.now() - last.checkedAt < FRESH_MS) return Promise.resolve(last);
  inFlight ??= (async () => {
    try {
      const now = Math.floor(Date.now() / 1000);
      const res = await api.runAndWait(SHOW_COMPUTE, now - 3600, now, 500, 30_000, 500);
      last = computeStatus(res.rows, Date.now());
      return last;
    } catch {
      return undefined; // not allowed, or no v2 in this workspace: show nothing
    } finally {
      inFlight = undefined;
    }
  })();
  return inFlight;
}

/** The compute status while `on` (a v2 dataset is chosen); checked again every minute. */
export function useComputeStatus(on: boolean): ComputeStatus | undefined {
  const [s, setS] = useState<ComputeStatus | undefined>(on ? last : undefined);
  useEffect(() => {
    if (!on) return;
    let live = true;
    const tick = () => void readCompute().then((x) => live && setS(x));
    tick();
    const t = setInterval(tick, FRESH_MS);
    return () => { live = false; clearInterval(t); };
  }, [on]);
  return on ? s : undefined;
}
