// Which datasets the app lets the user delete, and how. Pure, so the rules are tested.

import type { LakeDataset, SearchDataset } from '../api.js';
import { CACHE_DATASET_PREFIX, type RunConfig, type RunStatus } from '../types.js';
import { LEGACY_APP_PREFIXES } from '../ids.js';
import { FORM_TYPES, LAKEHOUSE_DATASET_TYPES, VERSIONED_TYPES } from './datasetConfig.js';

/** Every Lake or Lakehouse dataset a run writes to (1.3.80): its export, its Lake cache and each destination's. */
export function datasetsWrittenBy(config: Pick<RunConfig, 'lake' | 'export'>): string[] {
  const ids = [config.export?.datasetId, config.lake?.datasetId, ...(config.lake?.destinations ?? []).map((d) => d.export?.datasetId)];
  return [...new Set(ids.filter((x): x is string => !!x))];
}

/** Run states in which a run may still write to (or read its cache from) its datasets: paused ones resume. */
export const WRITING_STATUSES: ReadonlySet<RunStatus> = new Set(['running', 'paused', 'waiting_to_send']);

export type DeleteVia = 'search' | 'lake';

export type Deletability =
  | { ok: true; via: DeleteVia; what: string; definitionOnly?: boolean }
  | { ok: false; reason: string; inUse?: { runId?: string; name: string } };

/** Built-in Lake datasets (default_logs, cribl_metrics, …) that Cribl manages. */
const BUILT_IN_LAKE = /^(default_|cribl_)/i;

/**
 * Lakehouse datasets are deleted through Search (data and configuration). Cribl Lake datasets are
 * deleted through Lake. Everything else is a federated definition over storage the app doesn't own,
 * so it is left to Cribl Search.
 */
export function deletability(
  ds: SearchDataset,
  ctx: { lakeDatasetIds?: ReadonlySet<string>; inUseBy?: string | { runId?: string; name: string } },
): Deletability {
  if (ctx.inUseBy) {
    const by = typeof ctx.inUseBy === 'string' ? { name: ctx.inUseBy } : ctx.inUseBy;
    return { ok: false, inUse: by, reason: `This dataset is in use: run "${by.name}" is sending to it. Stop the run (or let it finish) before deleting the dataset.` };
  }
  if (ds.view) return { ok: false, reason: 'A Dataset view. Change or delete it in Cribl Search, under Data › Dataset Views.' };
  if (ds.id.startsWith(CACHE_DATASET_PREFIX)) return { ok: false, reason: 'A cache dataset. Delete it from Cache datasets.' };
  if (ds.lakehouse) {
    if (ds.id === 'main') return { ok: false, reason: 'main is the Lakehouse fallback dataset. Cribl does not allow deleting it.' };
    if (ds.provider === 'metrics' || /^metrics(_|$)/.test(ds.id)) return { ok: false, reason: 'Cribl manages the metrics dataset of each engine.' };
    return { ok: true, via: 'search', what: `Lakehouse dataset${ds.engine ? ` on engine ${ds.engine}` : ''}` };
  }
  if (/cribl_lake/i.test(ds.type ?? '') || /cribl_lake/i.test(ds.provider ?? '')) {
    if (BUILT_IN_LAKE.test(ds.id)) return { ok: false, reason: 'A built-in Cribl Lake dataset.' };
    if (ctx.lakeDatasetIds && !ctx.lakeDatasetIds.has(ds.id)) return { ok: false, reason: 'Not found in the Lake set in Settings.' };
    return { ok: true, via: 'lake', what: 'Cribl Lake dataset' };
  }
  // 1.3.81: Generic HTTP API datasets the app made under its old name (Search Splitter, Migrate from Splunk).
  // Deleting one removes only its definition in Cribl Search; nothing in Splunk changes.
  if (ds.type === 'api_http' && LEGACY_APP_PREFIXES.some((p) => ds.id.startsWith(p))) {
    return { ok: true, via: 'search', what: 'Generic HTTP API dataset left by Search Splitter (the app\'s old name)', definitionOnly: true };
  }
  return { ok: false, reason: 'A federated dataset over storage the app does not manage. Remove it in Cribl Search.' };
}

/**
 * Why a new Lake dataset may not be called `id`, given the Lake's datasets (deleted ones included),
 * or undefined when the name is free. An exact match that is live is not a conflict: the run writes
 * into it. Refused: a name still being deleted (in any case), and a live name that differs only in
 * case, which Cribl accepts but leaves the two hard to tell apart and the new one hard to delete.
 */
export function lakeNameConflict(id: string, existing: readonly LakeDataset[]): string | undefined {
  const lower = id.toLowerCase();
  for (const d of existing) {
    if (d.id.toLowerCase() !== lower) continue;
    if (d.deletionStartedAt) {
      return `Lake dataset ${d.id} is still being deleted, so a new dataset called ${id} could clash with it. Wait for the deletion to finish, or choose another name.`;
    }
    if (d.id !== id) return `Lake dataset ${d.id} already exists and differs from ${id} only in letter case. Choose another name, or write into ${d.id}.`;
  }
  return undefined;
}

/**
 * 1.3.133: a new dataset's ID made from the run's name, so Easy never starts with an empty box:
 * lower case, letters, digits and underscores, starting with a letter, at most 48 characters.
 * "Firewall backfill (May)" → firewall_backfill_may.
 */
export function datasetIdFromName(name: string): string {
  // The run name's own timestamp is dropped: the dataset gets the app's _YYYYmmddHH suffix instead.
  const s = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/_\d{8,}$/, '').slice(0, 48).replace(/_+$/, '');
  if (!s) return '';
  return /^[a-z]/.test(s) ? s : `run_${s}`.slice(0, 48);
}

/** 1.3.153: how the app can change a dataset's settings (shared/sources/datasetConfig.ts). */
export type Editability =
  | { ok: true; mode: 'form' | 'json'; versioned: boolean; duplicable: boolean; note?: string }
  | { ok: false; reason: string };

/** Types Cribl manages itself (an Edge fleet's, the Leader's, Search's own metadata): never changed here. */
const CRIBL_MANAGED_TYPES: ReadonlySet<string> = new Set(['cribl_edge', 'cribl_leader', 'cribl_meta']);

/**
 * Whether the Settings tab can change a dataset, and how: the full form (storage, Lake, Lakehouse)
 * or the JSON editor (every other type). Views, Edge, Leader and metadata datasets are read-only;
 * Lakehouse datasets can't be duplicated (a copy would hold no data).
 */
export function editability(ds: Pick<SearchDataset, 'id' | 'type' | 'provider' | 'view' | 'lakehouse'>): Editability {
  const type = ds.type ?? '';
  if (ds.view) return { ok: false, reason: 'A Dataset view. Change it in Cribl Search, under Data › Dataset Views.' };
  if (CRIBL_MANAGED_TYPES.has(type) || CRIBL_MANAGED_TYPES.has(ds.provider ?? '')) return { ok: false, reason: 'Cribl manages this dataset; its settings can\'t be changed.' };
  if (ds.id.startsWith(CACHE_DATASET_PREFIX)) return { ok: false, reason: 'A cache dataset the app made for a run. It goes when the run is done.' };
  const lakehouse = ds.lakehouse || LAKEHOUSE_DATASET_TYPES.has(type);
  return {
    ok: true,
    mode: FORM_TYPES.has(type) ? 'form' : 'json',
    versioned: VERSIONED_TYPES.has(type),
    duplicable: !lakehouse,
    ...(type === 'cribl_lake' ? { note: 'Retention and format are Cribl Lake settings: change them in Cribl Lake.' } : {}),
  };
}
