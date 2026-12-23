// 1.3.134: the Cribl lists many components read (datasets, Lake datasets, Lakehouse engines, Worker
// Groups, Usage Groups), read once and shared. A read within CACHE_MS of the last one gets the same answer
// (or the same request still in flight); a failed read is never kept; `force` reads again (after
// creating or deleting something, or a Reload button). `useCribl` and the named hooks give a component
// {data, error, loading, reload}; code that keeps its own state calls `reads.*` instead of `api.*`.
import { useResource } from './useResource';
import type { LakeDataset, LakehouseEngine, SearchDataset, WorkerGroup } from '../../shared/api';
import type { UsageGroup } from '../../shared/sources/usageGroups';
import { api, onCriblWrite } from './clients';

export const CACHE_MS = 30_000;
const cache = new Map<string, { at: number; p: Promise<unknown> }>();

/** Shares one read per `key` for CACHE_MS (1.3.146: exported for loaders that combine several reads). */
export function cached<T>(key: string, read: () => Promise<T>, force = false, now = Date.now()): Promise<T> {
  const hit = cache.get(key);
  if (hit && !force && now - hit.at < CACHE_MS) return hit.p as Promise<T>;
  const p = read();
  const entry = { at: now, p };
  cache.set(key, entry);
  p.catch(() => { if (cache.get(key) === entry) cache.delete(key); });
  return p;
}

/** Forget cached lists (all, or those whose key starts with `prefix`), e.g. after creating a dataset. */
export function invalidate(prefix = ''): void {
  for (const k of [...cache.keys()]) if (k.startsWith(prefix)) cache.delete(k);
}

// Anything the app creates, changes or deletes in Cribl may change these lists.
onCriblWrite.add(() => invalidate());

export const reads = {
  searchDatasets: (force = false) => cached<SearchDataset[]>('searchDatasets', () => api.searchDatasets(), force),
  lakeDatasets: (lakeId: string, force = false) => cached<LakeDataset[]>(`lakeDatasets:${lakeId}`, () => api.listDatasets(lakeId), force),
  engines: (force = false) => cached<LakehouseEngine[]>('engines', () => api.listEngines(), force),
  workerGroups: (force = false) => cached<WorkerGroup[]>('workerGroups', () => api.workerGroups(), force),
  usageGroups: (force = false) => cached<UsageGroup[]>('usageGroups', () => api.listUsageGroups(), force),
  /** 1.3.146: a Worker Group's Destinations (raw) and Pipeline ids, shared by Stream Replay and Route to Destinations. */
  streamOutputs: (group: string, force = false) => cached(`streamOutputs:${group}`, () => api.streamOutputs(group), force),
  streamPipelines: (group: string, force = false) => cached(`streamPipelines:${group}`, () => api.streamPipelines(group), force),
};

export interface CriblData<T> {
  data?: T;
  error?: string;
  loading: boolean;
  /** Read again, past the cache. */
  reload: () => void;
}

/** One read for a component, while `on`; again when `deps` change. A newer read wins over an older one (1.3.146: on useResource). */
export function useCribl<T>(read: (force: boolean) => Promise<T>, deps: unknown[], on = true): CriblData<T> {
  const r = useResource(read, deps, { on });
  return { data: r.data, error: r.error, loading: r.loading, reload: () => void r.refresh(true) };
}

export const useSearchDatasets = (on = true) => useCribl((f) => reads.searchDatasets(f), [], on);
export const useLakeDatasets = (lakeId: string, on = true) => useCribl((f) => reads.lakeDatasets(lakeId, f), [lakeId], on);
export const useEngines = (on = true) => useCribl((f) => reads.engines(f), [], on);
export const useWorkerGroups = (on = true) => useCribl((f) => reads.workerGroups(f), [], on);
