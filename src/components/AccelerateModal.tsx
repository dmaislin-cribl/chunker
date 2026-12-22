// 1.3.141 Accelerate these: changes a Lakehouse dataset's accelerated fields from the ranking, after one
// confirmation that lists exactly what changes on which dataset. A Modal (not Modal.confirm): the field
// list can be long and scrolls. Writes go through CriblApi.setAcceleratedFields, one dataset at a time.
import { Alert, Button, Checkbox, Modal, Pill, Text } from '@capra/core';
import { useMemo, useState } from 'react';
import type { SearchDataset } from '../../shared/api';
import { GRADE_TEXT, MAX_RECOMMENDED, accelChanges, describeAccelChange, recommended, storesHolding, worthRemoving, type AccelCandidate, type AccelChange, type AccelGrade } from '../../shared/sources/acceleration';
import { errMsg } from '../../shared/text';
import { api } from '../lib/clients';

const APPEARANCE: Record<AccelGrade, 'success' | 'info' | 'warning' | 'default' | 'danger'> = { best: 'success', good: 'info', fair: 'warning', poor: 'default', no: 'danger' };

export interface AccelerateAsk {
  /** The dataset or view scanned. */
  id: string;
  /** The Lakehouse datasets that change (the dataset itself, or a view's). */
  stores: string[];
  storedBy?: Record<string, string[]>;
  fields: AccelCandidate[];
}

export default function AccelerateModal({ ask, all, onClose, onDone }: { ask: AccelerateAsk; all: SearchDataset[]; onClose: () => void; onDone: (after: Record<string, string[]>) => void }) {
  const accelerated = useMemo(() => new Set(ask.stores.flatMap((s) => all.find((d) => d.id === s)?.acceleratedFields ?? [])), [ask, all]);
  const addable = ask.fields.filter((f) => f.grade !== 'no' && !accelerated.has(f.name));
  const [add, setAdd] = useState<string[]>(() => recommended(ask.fields).filter((f) => !accelerated.has(f.name)).map((f) => f.name));
  const [remove, setRemove] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [showAll, setShowAll] = useState(false);
  const little = new Set(worthRemoving(ask.fields).map((f) => f.name));
  const shown = showAll ? addable : addable.filter((f) => add.includes(f.name) || f.grade === 'best' || f.grade === 'good' || f.grade === 'fair');
  const changes = accelChanges(ask.stores, all, add, remove, ask.storedBy);
  const real = changes.filter((c): c is AccelChange => !('error' in c) && (c.added.length > 0 || c.removed.length > 0));
  const problems = changes.filter((c): c is { dataset: string; error: string } => 'error' in c);
  const toggle = (list: string[], set: (x: string[]) => void, n: string, on: boolean) => set(on ? [...new Set([...list, n])] : list.filter((x) => x !== n));

  const go = async () => {
    setBusy(true);
    setError(undefined);
    const done: Record<string, string[]> = {};
    try {
      for (const c of real) done[c.dataset] = await api.setAcceleratedFields(c.dataset, c.after);
      onDone(done);
    } catch (e) {
      setError(`${errMsg(e)}${Object.keys(done).length ? ` Already changed: ${Object.keys(done).join(', ')}.` : ''}`);
      if (Object.keys(done).length) onDone(done);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal isOpen size="lg" title={`Accelerate fields of ${ask.id}`} onClose={onClose} onIsOpenChange={(o) => !o && !busy && onClose()}
      footer={(
        <Modal.FooterActions>
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" onClick={() => void go()} pending={busy} disabled={!real.length || problems.length > 0}>
            {real.length > 1 ? `Change ${real.length} datasets` : real.length ? `Change ${real[0]!.dataset}` : 'Nothing to change'}
          </Button>
        </Modal.FooterActions>
      )}>
      <div className="stack-md" data-accelerate-apply>
        <Text>{`This changes the Lakehouse dataset settings in Cribl Search at once. Each accelerated field is a column Cribl fills as events are written: it costs ingest and storage, and speeds up searches that filter on it. Cribl recommends no more than ${MAX_RECOMMENDED}.`}</Text>
        <div className="stack-xs">
          <Text variant="body-md-semibold">Accelerate</Text>
          <div className="rows-window stack-xs" data-accelerate-add>
            {shown.length === 0 && <Text variant="body-sm-normal" color="subtle">Every field that can be accelerated already is.</Text>}
            {shown.map((f) => (
              <div key={f.name} className="row-tight">
                <Checkbox checked={add.includes(f.name)} onChange={(e) => toggle(add, setAdd, f.name, e.target.checked)}>{f.name}</Checkbox>
                <Pill variant="muted" appearance={APPEARANCE[f.grade]} inline>{`${GRADE_TEXT[f.grade]} ${f.score}`}</Pill>
                {ask.stores.length > 1 && <Text variant="body-sm-normal" color="subtle">{`on ${storesHolding(f.name, ask.stores, ask.storedBy).join(', ') || 'none of its datasets'}`}</Text>}
              </div>
            ))}
          </div>
          {addable.length > shown.length && <div><Button size="sm" variant="tertiary" onClick={() => setShowAll(true)}>{`Show the ${addable.length - shown.length} Poor ones too`}</Button></div>}
        </div>
        {accelerated.size > 0 && (
          <div className="stack-xs" data-accelerate-remove>
            <Text variant="body-md-semibold">Stop accelerating</Text>
            {[...accelerated].map((n) => (
              <div key={n} className="row-tight">
                <Checkbox checked={remove.includes(n)} onChange={(e) => toggle(remove, setRemove, n, e.target.checked)}>{n}</Checkbox>
                {little.has(n) && <Pill variant="muted" appearance="warning" inline>Earning little</Pill>}
              </div>
            ))}
          </div>
        )}
        {problems.map((p) => <Alert key={p.dataset} appearance="danger" layout="inline" title={`Cribl would refuse this on ${p.dataset}`}>{p.error}</Alert>)}
        {real.length > 0 && (
          <Alert appearance="warning" layout="inline" title="What changes">
            <div className="stack-xs" data-accelerate-plan>{real.flatMap((c) => describeAccelChange(c)).map((l) => <Text key={l} variant="body-sm-normal">{l}</Text>)}</div>
          </Alert>
        )}
        {error && <Alert appearance="danger" layout="inline" title="The change failed">{error}</Alert>}
      </div>
    </Modal>
  );
}
