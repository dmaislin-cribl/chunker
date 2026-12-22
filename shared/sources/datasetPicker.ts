/**
 * 1.3.136: the items every dataset pulldown shows, in one place (src/components/DatasetPicker.tsx renders
 * them). Pickers that read data list Cribl Search datasets and Dataset views alike; pickers that write
 * (export, landing, Lakehouse targets) or need a bucket leave views out, since a view can't be written
 * to and has no bucket of its own.
 */
import { listedDataset } from '../ids.js';
import { datasetSource } from './datasetKinds.js';

/** A dataset as any list gives it: Cribl Search's (with type, view…) or Cribl Lake's (id, description). */
export interface PickerDataset {
  id: string;
  type?: string;
  provider?: string;
  description?: string;
  lakehouse?: boolean;
  /** Lakehouse datasets: the engine that hosts it. */
  engine?: string;
  /** Cribl Lake datasets: days kept. */
  retentionDays?: number;
  view?: boolean;
  query?: string;
  deletionStartedAt?: number;
}

/** What the picked dataset is for. `read`: datasets and Dataset views. `write`, `bucket`: no views. */
export type DatasetUse = 'read' | 'write' | 'bucket';

export interface PickerItem { id: string; label: string; description?: string }

export interface PickerOptions {
  use?: DatasetUse;
  /** The list is Cribl Lake's: no kind to name. */
  lake?: boolean;
  /** Keep only these (a kind, an engine…). */
  only?: (d: PickerDataset) => boolean;
  /** Ids already used elsewhere. */
  exclude?: Iterable<string>;
  /** The current value, listed even when the list doesn't hold it (typed, or not loaded yet). */
  keep?: string | string[];
  /** The text after the kind (default: the dataset's description). */
  detail?: (d: PickerDataset) => string | undefined;
}

/** Views take this much of their query when they have no description. */
export const VIEW_QUERY_CHARS = 80;

/** Whether a picker for this use lists Dataset views. */
export const listsViews = (use: DatasetUse = 'read'): boolean => use === 'read';

export function pickerDescription(d: PickerDataset, o: Pick<PickerOptions, 'lake' | 'detail'> = {}): string | undefined {
  const own = o.detail ? o.detail(d) : d.description;
  if (o.lake) return own || undefined;
  const q = d.view && !own && d.query ? (d.query.length > VIEW_QUERY_CHARS ? `${d.query.slice(0, VIEW_QUERY_CHARS - 1)}…` : d.query) : undefined;
  return [datasetSource({ ...d, lakehouse: !!d.lakehouse }), own ?? q].filter(Boolean).join(' · ') || undefined;
}

export function datasetPickerItems(list: readonly PickerDataset[] | undefined, o: PickerOptions = {}): PickerItem[] {
  const skip = new Set(o.exclude ?? []);
  const views = listsViews(o.use);
  const items = (list ?? [])
    .filter((d) => listedDataset(d.id) && !d.deletionStartedAt && !skip.has(d.id) && (views || !d.view) && (!o.only || o.only(d)))
    .map((d) => ({ id: d.id, label: d.id, description: pickerDescription(d, o) }));
  const keep = (Array.isArray(o.keep) ? o.keep : o.keep ? [o.keep] : []).filter((id) => id && !items.some((i) => i.id === id));
  return [...keep.map((id) => ({ id, label: id })), ...items];
}

/** The placeholder every dataset pulldown shows. */
export function pickerPlaceholder(s: { loaded: boolean; error?: string; count: number; multiple?: boolean; empty?: string }): string {
  if (s.error) return 'Could not list datasets';
  if (!s.loaded) return 'Loading datasets…';
  if (!s.count) return s.empty ?? 'No datasets';
  return s.multiple ? 'Choose one or more datasets' : 'Choose a dataset';
}
