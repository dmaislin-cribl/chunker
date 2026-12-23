import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { DEFAULT_SETTINGS, type EngineKind, type Run, type RunSummary, type Settings } from '../../shared/types';
import { probeBackend, type BackendState } from './backend';
import { browserEngine } from './browserEngine';
import { api, store } from './clients';
import { errMsg } from '../../shared/text';
import { useResource } from './useResource';
import { currentUser } from './env';
import { quiet } from '../../shared/app/bestEffort';

// ---- Settings + engine context -------------------------------------------------------------------

interface AppState {
  settings: Settings;
  settingsLoaded: boolean;
  settingsError?: string;
  saveSettings: (s: Settings) => Promise<void>;
  backend?: BackendState;
  recheckBackend: () => void;
  /** Engine a new run will use, given the setting and whether the backend is reachable. */
  defaultEngine: EngineKind;
}

const Ctx = createContext<AppState | null>(null);

export function AppStateProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [settingsLoaded, setLoaded] = useState(false);
  const [settingsError, setError] = useState<string>();
  const [backend, setBackend] = useState<BackendState>();

  useEffect(() => {
    store
      .settings()
      .then((s) => {
        setSettings(s);
        // Cribl Search's Search history job limit sets the most chunks a run may have (shared/run/chunkLimit.ts).
        // Keep the saved copy current so the server-side engine, schedules and Billy use the same number.
        void api.searchLimits().then((l) => {
          const jobs = typeof l?.searchHistoryMaxJobs === 'number' && l.searchHistoryMaxJobs > 0 ? l.searchHistoryMaxJobs : undefined;
          const ttl = typeof l?.searchHistoryTTL === 'string' ? l.searchHistoryTTL : undefined;
          if (!jobs || (jobs === s.criblHistoryMaxJobs && ttl === s.criblHistoryTtl)) return;
          const seen = { criblHistoryMaxJobs: jobs, ...(ttl ? { criblHistoryTtl: ttl } : {}) };
          setSettings((cur) => ({ ...cur, ...seen }));
          // Read again just before writing, so a save made meanwhile (Settings) isn't overwritten.
          return store.settings().then((cur) => store.saveSettings({ ...cur, ...seen }));
        }).catch(quiet('hooks'));
      })
      .catch((e) => setError(errMsg(e)))
      .finally(() => setLoaded(true));
    void probeBackend().then(setBackend);
  }, []);

  // The browser engine runs in every open tab; it only drives runs marked 'browser'.
  useEffect(() => {
    if (settingsLoaded) browserEngine.start(settings.pollIntervalSeconds);
  }, [settingsLoaded, settings.pollIntervalSeconds]);

  const saveSettings = useCallback(async (s: Settings) => {
    await store.saveSettings(s);
    setSettings(s);
  }, []);

  const recheckBackend = useCallback(() => {
    setBackend(undefined);
    void probeBackend(true).then(setBackend);
  }, []);

  const defaultEngine: EngineKind =
    settings.engine === 'browser' ? 'browser' : settings.engine === 'backend' ? 'backend' : backend?.available ? 'backend' : 'browser';

  return (
    <Ctx.Provider value={{ settings, settingsLoaded, settingsError, saveSettings, backend, recheckBackend, defaultEngine }}>
      {children}
    </Ctx.Provider>
  );
}

export function useAppState(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAppState outside AppStateProvider');
  return v;
}

// ---- Polling -------------------------------------------------------------------------------------

/** Calls `load` now and every `ms`, and whenever the browser engine finishes a pass (1.3.146: on useResource). */
export function usePolled<T>(load: () => Promise<T>, ms: number, key: unknown[] = []) {
  return useResource(() => load(), key, { every: ms, subscribe: (again) => browserEngine.subscribe(again) });
}

export const useRuns = (ms = 5000) => usePolled<RunSummary[]>(() => store.summaries(), ms);
export const useRun = (id: string) => usePolled<Run | undefined>(() => store.getRun(id), 2500, [id]);

export { useEvery, useNow } from './useEvery';

/** 1.3.134: the signed-in Cribl username (undefined until known, or outside Cribl), for "started by someone else" notes. */
export function useCurrentUser(): string | undefined {
  const [me, setMe] = useState<string>();
  useEffect(() => {
    let live = true;
    void currentUser().then((u) => { if (live) setMe(u); }, () => undefined);
    return () => { live = false; };
  }, []);
  return me;
}
