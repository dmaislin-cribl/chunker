// New run: what earlier runs wrote into the source dataset (shared/run/lineage.ts), read from the app's
// store once per dataset, so a Lake to Lakehouse run starts with the range the Lake copy covered.
import { useResource } from '../useResource';
import { lineageSuggestion, type LineageSuggestion } from '../../../shared/run/lineage';
import { store } from '../clients';

/** The suggestion for `datasetId` once read; undefined while reading, when there is none, or with no dataset. */
export function useLineage(datasetId: string | undefined): LineageSuggestion | undefined {
  const { data } = useResource(async () => (datasetId ? lineageSuggestion(datasetId, await store.lineage(datasetId)) : undefined), [datasetId], { on: !!datasetId, reset: true });
  return datasetId ? data : undefined;
}
