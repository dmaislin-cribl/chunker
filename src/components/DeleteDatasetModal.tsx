import { Alert, Link, Text, Toast } from '@capra/core';
import TypedDeleteModal from './TypedDeleteModal';
import { useCallback, useState } from 'react';
import type { SearchDataset } from '../../shared/api';
import { deletability, WRITING_STATUSES, type Deletability } from '../../shared/sources/datasets';
import { api, store } from '../lib/clients';
import { useAppState, useEvery } from '../lib/hooks';
import { quiet } from '../../shared/app/bestEffort';
import { reads } from '../lib/criblData';

/**
 * Works out which datasets can be deleted (Lake membership, runs writing to them) and owns the
 * type-the-name confirmation. Nothing is deleted until the user types the dataset ID and confirms.
 */
export function useDatasetDelete(onDeleted: (id: string) => void) {
  const { settings } = useAppState();
  const [lakeIds, setLakeIds] = useState<Set<string>>();
  const [inUse, setInUse] = useState<Map<string, { runId: string; name: string }>>(new Map());
  const [target, setTarget] = useState<{ ds: SearchDataset; d: Extract<Deletability, { ok: true }> }>();

  const reload = useCallback(async () => {
    const [lake, runs] = await Promise.all([
      reads.lakeDatasets(settings.lakeId).then((l) => new Set(l.map((d) => d.id))).catch(quiet('DeleteDatasetModal')),
      store.summaries().catch(quiet('DeleteDatasetModal', [])),
    ]);
    setLakeIds(lake);
    const m = new Map<string, { runId: string; name: string }>();
    // 1.3.80: a run that is going (paused ones resume) writes to every dataset it sends to; a Lake run
    // waiting to send still reads its cache. Summaries saved before 1.3.80 have only datasetId.
    for (const r of runs) {
      if (!WRITING_STATUSES.has(r.status)) continue;
      for (const id of r.writesTo ?? (r.datasetId ? [r.datasetId] : [])) if (!m.has(id)) m.set(id, { runId: r.id, name: r.name });
    }
    setInUse(m);
    return { inUse: m, lake };
  }, [settings.lakeId]);

  // A run can start sending to the dataset while the page is open.
  useEvery(reload, 30_000, true, true);

  const check = (ds: SearchDataset) => deletability(ds, { lakeDatasetIds: lakeIds, inUseBy: inUse.get(ds.id) });

  const ask = async (ds: SearchDataset) => {
    // Checked again now: a run may have started sending to it since the page loaded.
    // 1.3.152: with the Lake list just read too (the state one could be old, or not loaded yet).
    const fresh = await reload();
    const d = deletability(ds, { lakeDatasetIds: fresh.lake, inUseBy: fresh.inUse.get(ds.id) });
    if (d.ok) setTarget({ ds, d });
    else Toast.warning(d.reason);
  };

  const modal = target ? (
    <DeleteDatasetModal
      ds={target.ds}
      what={target.d.what}
      definitionOnly={target.d.definitionOnly}
      lakeId={target.d.via === 'lake' ? settings.lakeId : undefined}
      onClose={() => setTarget(undefined)}
      onDelete={async () => {
        if (target.d.via === 'lake') await api.deleteDataset(settings.lakeId, target.ds.id);
        else await api.deleteSearchDataset(target.ds.id);
        onDeleted(target.ds.id);
      }}
    />
  ) : null;

  return { check, ask, modal, reload };
}

function DeleteDatasetModal({ ds, what, lakeId, definitionOnly, onClose, onDelete }: { ds: SearchDataset; what: string; lakeId?: string; definitionOnly?: boolean; onClose: () => void; onDelete: () => Promise<void> }) {
  // Either the dataset's name or the word DELETE confirms; both are deliberate and name nothing else.
  return (
    <TypedDeleteModal title={`Delete dataset ${ds.id}?`} words={[ds.id, 'DELETE']} button="Delete dataset" errorTitle="Could not delete the dataset" onClose={onClose}
      onConfirm={async () => {
        await onDelete();
        Toast.success(lakeId ? `Deleted ${ds.id}. Cribl Lake removes its data in the background, so it can take a few minutes to disappear everywhere.` : `Deleted ${ds.id}.`);
      }}>
      <Text>
        {definitionOnly
          ? `${ds.id} is a ${what}. Deleting it removes only its definition in Cribl Search: it stores no events, and nothing in Splunk changes. Searches that name it stop working. The app uses chunker_splunk_ datasets now, so it doesn't need this one.`
          : `${ds.id} is a ${what}${lakeId ? ` in Lake "${lakeId}"` : ''}. Deleting it removes the dataset and every event stored in it. Searches, dashboards and Stream destinations that use it will stop working. This can't be undone.`}
      </Text>
      {lakeId && (
        <Text variant="body-sm-normal" color="subtle">
          {'Cribl Search\'s own Datasets page never deletes Lake datasets (it labels them "system"), because they belong to Cribl Lake. This deletes it in Cribl Lake, which also removes it from Search. Cribl refuses if a Stream destination still writes to it, and says which.'}
        </Text>
      )}
    </TypedDeleteModal>
  );
}

/** 1.3.80: the notice on a dataset a running run is sending to; Delete waits until the run is stopped. */
export function DatasetInUse({ d }: { d?: Deletability }) {
  if (!d || d.ok || !d.inUse) return null;
  return (
    <Alert appearance="warning" title="This dataset is in use">
      {`Run "${d.inUse.name}" is sending to it right now, so it can't be deleted. Stop the run (or let it finish) and Delete dataset comes back.`}
      {d.inUse.runId && <> <Link href={`/runs/${d.inUse.runId}`}>Open the run</Link></>}
    </Alert>
  );
}
