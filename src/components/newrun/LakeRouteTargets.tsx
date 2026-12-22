import { Alert, Button, Checkbox, IconButton, NumberField, Text, TextField } from '@capra/core';
import { Plus, Trash } from '@capra/icons';
import { useEffect, useMemo, useState } from 'react';

import { DATASET_ID, lakeOutputId, MAX_ROUTED_OUTPUTS } from '../../../shared/plan/query';
import { type LakeFormat, type LakeOutputPlan, type StreamRouting } from '../../../shared/types';
import { listedDataset } from '../../../shared/ids';
import LakeLayoutFields from './LakeLayoutFields';
import { usePendingEntry } from './pending';
import { api } from '../../lib/clients';
import { errMsg } from '../../../shared/text';
import DatasetPicker from '../DatasetPicker';
import type { PickerDataset } from '../../../shared/sources/datasetPicker';

let lakeList: Promise<string[] | string> | undefined;

/** Datasets in Lake `default`, read once per page load (or an error message). */
function loadLake(): Promise<string[] | string> {
  lakeList ??= api
    .listDatasets('default')
    .then((ds) => ds.filter((d) => !d.deletionStartedAt && listedDataset(d.id)).map((d) => d.id).sort())
    .catch((e: unknown) => (errMsg(e)));
  return lakeList;
}

/**
 * Route mode: send the events into Cribl Lake datasets through Stream. The user only picks or names
 * the dataset; the app adds the Stream side itself (a Cribl Lake Destination
 * chunker_lake_<dataset>, and the dataset when it is new) and routes to it with the other
 * Destinations. Lakehouse datasets are reached through an existing Cribl Lakehouse
 * (cribl_search_engine) Destination, picked in the list above.
 */
export default function LakeRouteTargets({ group, routing, onChange, inStream }: { group: string; routing: StreamRouting; onChange: (r: StreamRouting) => void; inStream?: string[] }) {
  const [lake, setLake] = useState<string[] | string>();
  const [pick, setPick] = useState<string | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [name, setName] = useState('');
  const [days, setDays] = useState(30);
  const [format, setFormat] = useState<LakeFormat>('json');
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    let live = true;
    void loadLake().then((l) => live && setLake(l));
    return () => {
      live = false;
    };
  }, []);

  const plans = routing.lakeOutputs ?? [];
  const full = routing.outputs.length >= MAX_ROUTED_OUTPUTS;
  const id = isNew ? name.trim() : (pick ?? '');
  const taken = plans.some((p) => p.datasetId === id) || routing.outputs.includes(lakeOutputId(id));
  const badName = isNew && !!name.trim() && !DATASET_ID.test(name.trim());
  const exists = isNew && Array.isArray(lake) && lake.includes(name.trim());
  const canAdd = !!id && !taken && !badName && !full && (!isNew || (days >= 1 && days <= 3650));
  const unadded = (!plans.length || adding) && canAdd ? `Stream delivery (${group || 'default'}): Lake dataset ${id} is filled in but not added. Choose Add Lake dataset, or clear it.` : undefined;
  usePendingEntry(`lake-route:${group}`, unadded);
  const showForm = !plans.length || adding;

  const add = () => {
    const plan: LakeOutputPlan = isNew && !exists ? { datasetId: id, create: { retentionDays: days, format } } : { datasetId: id };
    onChange({ ...routing, lakeOutputs: [...plans, plan], outputs: [...routing.outputs, lakeOutputId(id)] });
    setPick(null);
    setName('');
    setAdding(false);
  };
  const remove = (p: LakeOutputPlan) => {
    const rest = plans.filter((x) => x !== p);
    onChange({ ...routing, lakeOutputs: rest.length ? rest : undefined, outputs: routing.outputs.filter((o) => o !== lakeOutputId(p.datasetId)) });
  };
  const lakeItems = useMemo(() => (Array.isArray(lake) ? lake.map((id) => ({ id })) : undefined), [lake]);
  const usedDetail = (d: PickerDataset) => (inStream?.includes(lakeOutputId(d.id)) ? 'Used by an earlier run: its Stream side is already set up' : undefined);
  const streamNote = (d: string) =>
    inStream?.includes(lakeOutputId(d))
      ? `Stream side already set up by an earlier run (Lake Destination ${lakeOutputId(d)}): reused, nothing to add.`
      : `Stream side handled for you: the app adds Lake Destination ${lakeOutputId(d)} when the run starts and keeps it for later runs.`;

  return (
    <div className="panel stack-sm">
      <Text variant="body-md-semibold">Cribl Lake datasets (optional)</Text>
      <Text variant="body-sm-normal" color="subtle">
        {`Write the events into a Lake dataset through ${group || 'default'}. Pick an existing dataset or name a new one, then choose Add Lake dataset. That is all: there is nothing to create in Stream, the app adds what it needs. For a Lakehouse dataset, pick the group's Cribl Lakehouse Destination above instead (type cribl_search_engine).`}
      </Text>
      {plans.length > 0 && (
        <div className="stack-sm" aria-label="Lake datasets this run writes to">
          <Text variant="body-sm-semibold">This run writes to</Text>
          {plans.map((p) => (
            <div key={p.datasetId} className="lake-plan">
              <div className="stack-xs">
                <Text variant="body-sm-semibold">{p.datasetId}</Text>
                <Text variant="body-sm-normal">{p.create ? `New dataset, ${p.create.format === 'parquet' ? 'Parquet' : 'JSON'}, ${p.create.retentionDays} days retention (created when the run starts)` : 'Existing dataset: it keeps its own format'}</Text>
                <Text variant="body-xs-normal" color="subtle">{streamNote(p.datasetId)}</Text>
              </div>
              <IconButton icon={Trash} aria-label={`Stop writing to ${p.datasetId}`} size="sm" variant="tertiary" onClick={() => remove(p)} />
            </div>
          ))}
        </div>
      )}
      {showForm ? (
        <>
          <Checkbox checked={isNew} onChange={(e) => setIsNew(e.target.checked)}>Create a new Lake dataset</Checkbox>
          <div className="field-pair">
            {isNew ? (
              <>
                <TextField
                  label="New dataset ID"
                  value={name}
                  placeholder="firewall_replay"
                  appearance={badName || taken ? 'danger' : exists ? 'warning' : 'default'}
                  helperText={badName ? 'Use letters, digits, _ and -, starting with a letter or digit.' : taken ? 'Already on the list.' : exists ? 'That dataset already exists; the run writes into it.' : canAdd ? 'Not added yet: choose Add Lake dataset.' : 'Created in Lake default when the run starts.'}
                  onChange={(v) => setName(v)}
                />
                <NumberField label="Retention (days)" min={1} max={3650} value={days} onChange={(n) => setDays(Number.isFinite(n) ? Math.round(n) : 30)} />
              </>
            ) : (
              <DatasetPicker
                label="Lake dataset (Lake default)"
                use="write" lake
                datasets={lakeItems}
                exclude={plans.map((p) => p.datasetId)}
                detail={usedDetail}
                value={pick ?? undefined}
                empty="No datasets found"
                {...(typeof lake === 'string' ? { placeholder: 'Could not list datasets' } : {})}
                appearance={typeof lake === 'string' ? 'warning' : taken ? 'danger' : 'default'}
                {...(typeof lake === 'string' ? { helperText: `Could not list Lake datasets (${lake}). Use Create a new Lake dataset to type a name.` } : taken ? { helperText: 'Already on the list.' } : canAdd ? { helperText: 'Not added yet: choose Add Lake dataset.' } : {})}
                onChange={(id) => setPick(id || null)}
              />
            )}
          </div>
          {unadded && <Alert appearance="warning" layout="inline">{`${id} is not added yet. Choose Add Lake dataset to send the events there.`}</Alert>}
          {isNew && !exists && <LakeLayoutFields format={format} setFormat={setFormat} name={`lake-route-format-${group}`} />}
          <div className="row-tight">
            <Button size="sm" variant="primary" leadingIcon={Plus} disabled={!canAdd} onClick={add}>Add Lake dataset</Button>
            {(adding || unadded) && <Button size="sm" variant="tertiary" onClick={() => { setAdding(false); setPick(null); setName(''); }}>{adding ? 'Cancel' : 'Clear'}</Button>}
            {full && <Text variant="body-sm-normal" color="subtle">{`At most ${MAX_ROUTED_OUTPUTS} Destinations in all.`}</Text>}
          </div>
        </>
      ) : (
        <div className="row-tight">
          <Button size="sm" variant="secondary" leadingIcon={Plus} disabled={full} onClick={() => setAdding(true)}>Add another Lake dataset</Button>
          {full && <Text variant="body-sm-normal" color="subtle">{`At most ${MAX_ROUTED_OUTPUTS} Destinations in all.`}</Text>}
        </div>
      )}
    </div>
  );
}
