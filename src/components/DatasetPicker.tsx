import { SelectField, type Key } from '@capra/core';
import { useMemo } from 'react';
import { shownInPreview } from '../lib/preview';
import { datasetPickerItems, pickerPlaceholder, type PickerDataset, type PickerOptions } from '../../shared/sources/datasetPicker';

/**
 * 1.3.136: every dataset pulldown in the app. Items come from shared/sources/datasetPicker.ts: pickers
 * that read (`use` 'read', the default) list Cribl Search datasets and Dataset views with their kind;
 * write targets and bucket pickers leave views out.
 */
interface Common extends PickerOptions {
  label: string;
  'aria-label'?: string;
  /** The list (undefined while loading). */
  datasets: readonly PickerDataset[] | undefined;
  /** Why the list couldn't be read. */
  error?: string;
  required?: boolean;
  disabled?: boolean;
  placeholder?: string;
  /** Placeholder when the list is empty. */
  empty?: string;
  helperText?: string;
  appearance?: 'default' | 'danger' | 'warning';
  /** A "None" choice first (single pickers only); its value is ''. */
  none?: string;
  /** List preview's made-up connection datasets (chunker_splunk_* and the like) too; read pickers hide them in preview. */
  appDatasets?: boolean;
}
type Props = Common & (
  | { multiple: true; value: string[]; onChange: (ids: string[]) => void }
  | { multiple?: false; value: string | undefined; onChange: (id: string) => void }
);

export default function DatasetPicker(p: Props) {
  const { datasets, use, lake, only, exclude, detail } = p;
  // The current value stays listed (typed into a query, or not in the list yet).
  const keepKey = p.multiple ? p.value.join('\n') : p.value ?? '';
  const items = useMemo(() => {
    const list = (use ?? 'read') === 'read' && !p.appDatasets && datasets ? datasets.filter((d) => shownInPreview(d.id)) : datasets;
    return datasetPickerItems(list, { use, lake, only, exclude, detail, keep: keepKey ? keepKey.split('\n') : undefined });
  }, [datasets, use, lake, only, exclude, detail, keepKey, p.appDatasets]);
  const placeholder = p.placeholder ?? pickerPlaceholder({ loaded: !!datasets, error: p.error, count: items.length, multiple: p.multiple, empty: p.empty });
  const helperText = p.error ? `Could not list datasets: ${p.error}` : p.helperText;
  const appearance = p.appearance ?? (p.error ? 'danger' : 'default');
  const shared = {
    label: p.label, canSearch: true, placeholder, appearance,
    ...(p['aria-label'] ? { 'aria-label': p['aria-label'] } : {}),
    ...(p.required ? { required: true } : {}),
    ...(p.disabled ? { disabled: true } : {}),
    ...(helperText !== undefined ? { helperText } : {}),
  };
  if (p.multiple) {
    const { value, onChange } = p;
    return (
      <SelectField {...shared} selectionMode="multiple" showSelectAllButton={false} items={items}
        value={value}
        onChange={(keys: Set<Key>) => onChange([...keys].map(String))} />
    );
  }
  const { value, onChange, none } = p;
  return (
    <SelectField {...shared} items={none !== undefined ? [{ id: '', label: none }, ...items] : items}
      value={value || (none !== undefined ? '' : null)}
      onChange={(k: Key | null) => { if (k !== null) onChange(String(k)); else if (none !== undefined) onChange(''); }} />
  );
}
