// 1.3.146: one way for a component to load something and keep it current. `usePolled` (src/lib/hooks.tsx)
// and `useCribl` (src/lib/criblData.ts) are built on it; new code uses it instead of an effect with its
// own `live` flag. No API imports, so it stays testable in Node.
import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { appInterval, appVisible } from './popout';

export interface ResourceOptions {
  /** Load only while true (default true). Off: nothing loads and `loading` is false. */
  on?: boolean;
  /** Load again every this many ms, on the app's clock (paused while neither the app nor a pop-out shows). */
  every?: number;
  /** Clear the data when the key changes, instead of showing the last key's until the new one arrives. */
  reset?: boolean;
  /** Something else that says "load again" (e.g. the browser engine finishing a pass); returns its unsubscribe. */
  subscribe?: (again: () => void) => () => void;
}

export interface Resource<T> {
  data?: T;
  error?: string;
  /** True from the first load of a key until it answers (not during the background re-loads). */
  loading: boolean;
  /** Load again now; `force` tells the loader to skip its cache. */
  refresh: (force?: boolean) => Promise<void>;
  setData: Dispatch<SetStateAction<T | undefined>>;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Loads `load(force)` now, whenever `key` changes (compared as JSON), every `every` ms and whenever
 * `subscribe` says so. Only the newest load writes: a slow answer for an earlier key can't overwrite a
 * newer one, and nothing writes after unmount. A failed re-load keeps the last data and sets `error`.
 */
export function useResource<T>(load: (force: boolean) => Promise<T>, key: readonly unknown[], opts: ResourceOptions = {}): Resource<T> {
  const { on = true, every, reset = false, subscribe } = opts;
  const [state, setState] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: on });
  const loadRef = useRef(load);
  loadRef.current = load;
  const subRef = useRef(subscribe);
  subRef.current = subscribe;
  const seq = useRef({ n: 0 }); // one object for the component's life, so the cleanup bumps the same counter
  const k = JSON.stringify(key);

  const refresh = useCallback(async (force = false) => {
    const my = ++seq.current.n;
    try {
      const data = await loadRef.current(force);
      if (my === seq.current.n) setState({ data, loading: false });
    } catch (e) {
      if (my === seq.current.n) setState((s) => ({ data: s.data, error: message(e), loading: false }));
    }
  }, []);

  useEffect(() => {
    const counter = seq.current;
    if (!on) {
      counter.n++;
      setState((s) => ({ data: reset ? undefined : s.data, loading: false }));
      return;
    }
    setState((s) => ({ data: reset ? undefined : s.data, error: s.error, loading: true }));
    void refresh();
    const stop = every ? appInterval(() => { if (appVisible()) void refresh(); }, every) : undefined;
    const unsub = subRef.current?.(() => void refresh());
    return () => {
      stop?.();
      unsub?.();
      counter.n++; // any load still in flight is stale now
    };
  }, [k, on, every, reset, refresh]);

  const setData = useCallback<Dispatch<SetStateAction<T | undefined>>>((v) => {
    setState((s) => ({ ...s, data: typeof v === 'function' ? (v as (p: T | undefined) => T | undefined)(s.data) : v }));
  }, []);

  return { ...state, refresh, setData };
}
