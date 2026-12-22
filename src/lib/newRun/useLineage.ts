// New run: what earlier runs wrote into the source dataset (shared/run/lineage.ts), read from the app's
// store once per dataset, so a Lake to Lakehouse run starts with the range the Lake copy covered.
import { useEffect, useState } from 'react';
import { lineageSuggestion, type LineageSuggestion } from '../../../shared/run/lineage';
import { store } from '../clients';

/** The suggestion for `datasetId` once read; undefined while reading, when there is none, or with no dataset. */
export function useLineage(datasetId: string | undefined): LineageSuggestion | undefined {
  const [got, setGot] = useState<{ id: string; s?: LineageSuggestion }>();
  useEffect(() => {
    if (!datasetId) return;
    let live = true;
    store.lineage(datasetId).then((entries) => live && setGot({ id: datasetId, s: lineageSuggestion(datasetId, entries) }), () => undefined);
    return () => { live = false; };
  }, [datasetId]);
  return datasetId && got?.id === datasetId ? got.s : undefined;
}
