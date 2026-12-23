// 1.3.153 Dataset settings: Duplicate as… makes a new Search dataset over the same data (same provider
// and bucket), on Search v1 or v2, so the two can be searched and benchmarked side by side. Nothing is
// copied and nothing is read until the copy is searched. The copy's settings are the source's,
// converted (duplicateConfig / toVersion: v1 CloudTrail and Event Hubs get the app's large-record
// rulesets), in the same form as the Settings tab. Created only after the shared review.
import { Alert, Button, Modal, SelectField, Text, TextField, Toast, type Key } from '@capra/core';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  configProblems, copyIdFor, datasetIdProblem, duplicateConfig, editable, versionOf, VERSIONED_TYPES, typeOf,
  type Rec, type SearchVersion,
} from '../../../shared/sources/datasetConfig';
import { api } from '../../lib/clients';
import { invalidate } from '../../lib/criblData';
import { useSectionMode } from '../../lib/mode';
import { quiet } from '../../../shared/app/bestEffort';
import DatasetConfigForm from './DatasetConfigForm';
import ConfigReviewModal, { type ConfigReview } from './ConfigReviewModal';
import { rulesetWritesFor, useDatasetConfig, writeRulesets } from './useDatasetConfig';

export default function DuplicateDatasetModal({ id, existing, version: wanted, onClose }: { id: string; existing: string[]; version?: SearchVersion; onClose: () => void }) {
  const navigate = useNavigate();
  const [mode] = useSectionMode('datasetSettings');
  const data = useDatasetConfig(id);
  const raw = data.raw;
  const from = raw ? versionOf(raw) : undefined;
  const versioned = raw ? VERSIONED_TYPES.has(typeOf(raw)) : false;
  const [version, setVersion] = useState<SearchVersion | undefined>(wanted);
  // The other version by default: the copy is for testing the dataset on it.
  const target = versioned ? (version ?? (from === 'v2' ? 'v1' : 'v2')) : undefined;
  const [newId, setNewId] = useState('');
  const [idTouched, setIdTouched] = useState(false);
  const [cfg, setCfg] = useState<Rec>();
  const [review, setReview] = useState<ConfigReview>();

  const conv = useMemo(
    () => (raw ? duplicateConfig(raw, newId || id, target, undefined, { datatypes: data.datatypes, haveAws: data.rulesets.includes('AWS Datatypes') }) : undefined),
    // The id is set on the copy at review; the form doesn't depend on it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [raw, target, data.datatypes, data.rulesets],
  );
  useEffect(() => { if (conv?.config) setCfg(conv.config); }, [conv]);
  useEffect(() => { if (raw && !idTouched) setNewId(copyIdFor(id, target, existing)); }, [raw, target, id, existing, idTouched]);

  const idProblem = datasetIdProblem(newId, existing);
  const body = cfg ? { ...cfg, id: newId } : undefined;
  const problems = body ? configProblems(body) : [];

  const openReview = async () => {
    if (!raw || !body) return;
    const writes = await rulesetWritesFor(body).catch(quiet('duplicate', []));
    setReview({
      title: `Create ${newId}`,
      before: editable(raw), after: body, writes, inUse: [], checkAgainstBefore: false,
      intro: [
        `${newId} is a new dataset over the same data as ${id}: same provider (${String(raw.provider ?? '')}) and the same ${typeOf(raw) === 'azure_blob' ? 'container' : 'bucket'}.`,
        'No data is copied, and nothing is read until the copy is searched.',
        `${id} is not changed.`,
      ],
      notes: conv?.notes,
      confirmText: `Create ${newId}`,
      run: async () => {
        await writeRulesets(writes);
        const made = await api.createSearchDatasetRaw(body);
        if (!made) throw new Error(`${newId} already exists in Cribl Search. Pick another ID.`);
        invalidate('searchDatasets');
        Toast.success(`Created ${newId}. It is in every dataset picker, Benchmarks included.`);
        onClose();
        navigate(`/explore/${encodeURIComponent(newId)}/settings`);
      },
    });
  };

  if (review) return <ConfigReviewModal review={review} onClose={() => setReview(undefined)} />;

  const versions = [{ id: 'v1', label: 'Search v1' }, { id: 'v2', label: 'Search v2' }];
  return (
    <Modal isOpen size="lg" title={`Duplicate ${id}`} onClose={onClose} onIsOpenChange={(o) => !o && onClose()}
      footer={(
        <Modal.FooterActions>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!body || !!idProblem || problems.length > 0 || !!conv?.problem} onClick={() => void openReview()}>Review the copy</Button>
        </Modal.FooterActions>
      )}>
      <div className="stack-md" data-duplicate-dataset>
        <Text>{`A new dataset over the same data as ${id}, to search or benchmark it side by side. ${versioned ? 'Pick the Search version for the copy: its settings are converted for it.' : ''}`}</Text>
        {data.error && <Alert appearance="danger" title="Could not read the dataset">{data.error}</Alert>}
        {conv?.problem && <Alert appearance="danger" title="Can't be copied">{conv.problem}</Alert>}
        <div className="config-grid">
          <TextField label="New dataset ID" required value={newId} onChange={(v: string) => { setNewId(v); setIdTouched(true); }}
            helperText={idProblem ?? 'Letters, digits, - and _.'} {...(idProblem ? { appearance: 'danger' as const } : {})} />
          {versioned && (
            <SelectField label="Search version of the copy" items={versions} value={target ?? 'v1'}
              helperText={from ? `${id} is on Search ${from}.` : undefined}
              onChange={(k: Key | null) => k && setVersion(String(k) as SearchVersion)} />
          )}
        </div>
        {conv?.notes.map((n) => <Alert key={n} layout="inline" appearance="info">{n}</Alert>)}
        {cfg && (
          <DatasetConfigForm config={cfg} onChange={setCfg} mode={mode} problems={problems.filter((p) => p.key !== 'id')} datatypes={data.datatypes} rulesets={data.rulesets}
            hide={['id', 'searchVersion']} />
        )}
      </div>
    </Modal>
  );
}
