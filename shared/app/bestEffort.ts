// 1.3.134: best-effort calls, counted. The app has many reads and writes whose failure must not stop
// anything (a summary refresh, a lineage record, a best-effort cleanup). They used to be swallowed with
// `.catch(() => undefined)`; `quiet(label, fallback)` returns the same fallback and also counts the
// failure here, so Health can show what keeps failing quietly. A 404 (the thing isn't there, which is
// often the point) and an abort are expected and not counted. Pure: no imports, no I/O.

export interface QuietFailure {
  /** Where: the file (and sometimes the call) that let it go. */
  label: string;
  count: number;
  firstAt: number;
  lastAt: number;
  /** The last error, shortened. */
  last: string;
}

/** How many labels are kept (the oldest drop first), so a long-lived page can't grow without end. */
export const QUIET_MAX_LABELS = 100;
const MESSAGE_CHARS = 300;
const failures = new Map<string, QuietFailure>();

function expected(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false;
  const x = e as { status?: unknown; name?: unknown };
  return x.status === 404 || x.name === 'AbortError';
}

function text(e: unknown): string {
  const m = e instanceof Error ? e.message : typeof e === 'string' ? e : (() => { try { return JSON.stringify(e); } catch { return String(e); } })();
  return (m ?? String(e)).slice(0, MESSAGE_CHARS);
}

/** Counts one failure under `label` (nothing for a 404 or an abort). */
export function noteQuiet(label: string, e: unknown, now = Date.now()): void {
  if (expected(e)) return;
  const f = failures.get(label);
  if (f) {
    f.count += 1;
    f.lastAt = now;
    f.last = text(e);
    failures.delete(label); // keep the map in last-failed order
    failures.set(label, f);
    return;
  }
  failures.set(label, { label, count: 1, firstAt: now, lastAt: now, last: text(e) });
  while (failures.size > QUIET_MAX_LABELS) failures.delete(failures.keys().next().value!);
}

/** A catch callback: counts the failure, then returns `fallback`. `p.catch(quiet('store'))`, `p.catch(quiet('runs', []))`. */
export function quiet(label: string): (e: unknown) => undefined;
export function quiet<T>(label: string, fallback: T): (e: unknown) => T;
export function quiet<T>(label: string, fallback?: T): (e: unknown) => T | undefined {
  return (e: unknown) => {
    noteQuiet(label, e);
    return fallback;
  };
}

/** `await bestEffort('lineage', saveLineage(...))`: the value, or undefined (counted) when it fails. */
export function bestEffort<T>(label: string, p: Promise<T>): Promise<T | undefined> {
  return p.catch(quiet(label));
}

/** What failed quietly in this page or process, most recent first. */
export function quietFailures(): QuietFailure[] {
  return [...failures.values()].reverse().map((f) => ({ ...f }));
}

export function resetQuietFailures(): void {
  failures.clear();
}
