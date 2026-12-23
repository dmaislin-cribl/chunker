// 1.3.153 Dataset settings: the Settings tab of a dataset (/explore/:id/settings). Edits the dataset the
// way Core Search does (the form from shared/sources/datasetConfig.ts fieldModel; the JSON editor in
// Expert, and for types with no form), and saves only through the review (ConfigReviewModal), which
// re-reads the dataset and refuses when it changed in Cribl meanwhile. Each save keeps the settings it
// replaced (RunStore.keepDatasetConfig, inside beforeWrite: the exact record saved over) for Put back.
// Easy | Expert is the datasetSettings section's switch; switching v1/v2 in place is Expert only.
import { Alert, Button, Pill, Tag, Text, TextArea, Toast, ToggleButtonGroup } from '@capra/core';
import { Copy } from '@capra/icons';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { SearchDataset } from '../../../shared/api';
import {
  configHash, configProblems, editable, forSave, parseConfigJson, stableJson, toVersion, typeOf, versionOf,
  type DatasetConfigVersion, type Rec, type SearchVersion,
} from '../../../shared/sources/datasetConfig';
import { editability } from '../../../shared/sources/datasets';
import { searchRulesetAdvice } from '../../../shared/sources/searchRulesets';
import { quiet } from '../../../shared/app/bestEffort';
import { api, store } from '../../lib/clients';
import { currentUser } from '../../lib/env';
import { useSectionMode } from '../../lib/mode';
import { invalidate } from '../../lib/criblData';
import DatasetConfigForm from '../../components/dataset/DatasetConfigForm';
import ConfigReviewModal, { type ConfigReview } from '../../components/dataset/ConfigReviewModal';
import ConfigHistoryCard, { type KeptVersion } from '../../components/dataset/ConfigHistoryCard';
import { datasetUsers, rulesetWritesFor, useDatasetConfig, writeRulesets } from '../../components/dataset/useDatasetConfig';
import { ModeSwitch } from '../../components/newrun/SectionHead';
import PageIntro from '../../components/PageIntro';

export default function SettingsTab({ ds, onDuplicate }: { ds: SearchDataset; onDuplicate: (version?: SearchVersion) => void }) {
  const id = ds.id;
  const can = editability(ds);
  const [mode] = useSectionMode('datasetSettings');
  const data = useDatasetConfig(id);
  const raw = data.raw;
  const [edit, setEdit] = useState<Rec>();
  const [hash, setHash] = useState('');
  const [editor, setEditor] = useState<'form' | 'json'>('form');
  const [jsonText, setJsonText] = useState('');
  const [jsonProblem, setJsonProblem] = useState<string>();
  const [switched, setSwitched] = useState<{ to: SearchVersion; notes: string[]; lost: string[] }>();
  const [review, setReview] = useState<ConfigReview>();
  const [history, setHistory] = useState<KeptVersion[]>();

  const reset = useCallback((r: Rec | undefined) => {
    if (!r) return;
    const e = editable(r);
    setEdit(e);
    setHash(configHash(r));
    setJsonText(JSON.stringify(e, null, 2));
    setJsonProblem(undefined);
    setSwitched(undefined);
  }, []);
  useEffect(() => reset(raw), [raw, reset]);

  const loadHistory = useCallback(() => { void store.datasetConfigHistory(id).then(setHistory, () => setHistory([])); }, [id]);
  useEffect(loadHistory, [loadHistory]);

  const jsonOnly = can.ok && can.mode === 'json';
  const view: 'form' | 'json' = jsonOnly ? 'json' : mode === 'expert' ? editor : 'form';
  const original = useMemo(() => (raw ? editable(raw) : undefined), [raw]);
  const changed = !!edit && !!original && stableJson(edit) !== stableJson(original);
  const problems = useMemo(() => (edit ? configProblems(edit, raw) : []), [edit, raw]);
  const version = edit ? versionOf(edit) : undefined;

  const advice = useMemo(() => {
    if (!edit || version === 'v2' || typeOf(edit) === 'cribl_search' || !data.rulesetItems.length) return undefined;
    const current = Array.isArray(edit.breakerRulesets) ? edit.breakerRulesets.map(String) : undefined;
    const bucket = typeof edit.bucket === 'string' ? edit.bucket : typeof edit.containerName === 'string' ? edit.containerName : '';
    return searchRulesetAdvice(current, data.rulesetItems, { id, paths: [bucket], rulesets: current });
  }, [edit, version, data.rulesetItems, id]);

  const setFromForm = (next: Rec) => {
    setEdit(next);
    setJsonText(JSON.stringify(next, null, 2));
    setJsonProblem(undefined);
  };
  const setFromJson = (text: string) => {
    setJsonText(text);
    const p = parseConfigJson(text);
    setJsonProblem(p.problem);
    if (p.config) setEdit(p.config);
  };

  const switchVersion = (to: SearchVersion) => {
    if (!edit) return;
    const conv = toVersion(edit, to, { datatypes: data.datatypes, haveAws: data.rulesets.includes('AWS Datatypes') });
    if (!conv.config) { Toast.warning(conv.problem ?? 'The version can\'t be switched.'); return; }
    setFromForm(conv.config);
    setSwitched({ to, notes: conv.notes, lost: conv.lost });
  };

  const openSave = async (after: Rec, via: DatasetConfigVersion['via'], title: string, confirmText: string) => {
    if (!raw) return;
    const [writes, inUse] = await Promise.all([rulesetWritesFor(after).catch(quiet('settings', [])), datasetUsers(id)]);
    const expected = hash;
    setReview({
      title, before: editable(raw), after, writes, inUse, confirmText,
      notes: via === 'version' && switched ? [`Core Search never switches an existing dataset between v1 and v2. The app does it here: ${[...switched.notes].join(' ')}`] : switched?.notes,
      run: async () => {
        await writeRulesets(writes);
        const by = await currentUser().catch(() => undefined);
        await api.updateSearchDataset(id, after, expected, async (fresh) => {
          await store.keepDatasetConfig(id, fresh, forSave(fresh, after), { ...(by ? { by } : {}), via });
        });
        invalidate('searchDatasets');
        Toast.success(`Saved the settings of ${id}. The earlier ones are kept for Put back.`);
        const r = await data.reload();
        reset(r);
        loadHistory();
      },
    });
  };

  const save = () => {
    if (!edit) return;
    const via: DatasetConfigVersion['via'] = switched ? 'version' : 'save';
    void openSave(edit, via, `Change ${id}`, `Save ${id}`);
  };
  const putBack = (v: KeptVersion) => {
    if (!v.record) return;
    void openSave(v.record, 'putBack', `Put back the settings of ${id}`, 'Put back');
  };

  if (!can.ok) {
    return (
      <div className="span-12 stack-md" data-dataset-settings>
        <Alert appearance="info" title="These settings can't be changed here">{can.reason}</Alert>
      </div>
    );
  }

  return (
    <>
      <PageIntro id="datasetSettings" />
      <div className="span-12 stack-md" data-dataset-settings>
        <div className="row-between">
          <div className="row-tight">
            {version && <Tag>{version === 'v2' ? 'Search v2' : 'Search v1'}</Tag>}
            {can.note && <Text variant="body-sm-normal" color="subtle">{can.note}</Text>}
          </div>
          <div className="row-tight">
            {mode === 'expert' && !jsonOnly && (
              <ToggleButtonGroup aria-label="Edit as" size="sm" disallowEmptySelection selectedKeys={new Set([editor])}
                onSelectionChange={(k) => setEditor(([...k][0] as 'form' | 'json') ?? editor)}
                items={[{ key: 'form', text: 'Form' }, { key: 'json', text: 'JSON' }]} />
            )}
            <ModeSwitch id="datasetSettings" label="Dataset settings: Easy or Expert" />
          </div>
        </div>
        {data.error && <Alert appearance="danger" title="Could not read the dataset">{data.error}</Alert>}
        {switched && (
          <Alert appearance="warning" title={`Switched to Search ${switched.to} here, not saved yet`}>
            {`Core Search never switches an existing dataset; the app can. ${switched.to === 'v1' ? 'v1 has no per-path datatypes: it breaks events with Event Breaker rulesets. ' : ''}${switched.notes.join(' ')} The settings it replaces are kept for Put back. To compare both versions instead, Duplicate as… makes a copy.`}
          </Alert>
        )}
        {advice && (
          <div data-ruleset-advice>
            <Alert appearance="warning" title="Large records may be cut">
              <div className="stack-sm">
                <span>{advice.text}</span>
                <div><Button size="sm" variant="secondary" onClick={() => edit && setFromForm({ ...edit, breakerRulesets: advice.use })}>Use the large-record copy</Button></div>
              </div>
            </Alert>
          </div>
        )}
        {!edit ? <Text color="subtle">{data.loading ? 'Reading the dataset…' : ''}</Text> : view === 'json' ? (
          <section className="panel stack-md" aria-label="Settings as JSON" data-config-json>
            <Text variant="body-sm-normal" color="subtle">
              {jsonOnly
                ? 'This kind of dataset has no form here: edit its settings as JSON. Cribl\'s computed fields are left out, and the review lists every change before anything is saved.'
                : 'Every setting as JSON, without the fields Cribl computes. A field you remove here is removed from the dataset.'}
            </Text>
            <TextArea label="Settings (JSON)" autoSize={{ minRows: 12, maxRows: 40 }} value={jsonText} onChange={setFromJson}
              {...(jsonProblem ? { helperText: jsonProblem, appearance: 'danger' as const } : {})} />
          </section>
        ) : (
          <DatasetConfigForm config={edit} onChange={setFromForm} mode={mode} problems={problems} datatypes={data.datatypes} rulesets={data.rulesets}
            onVersion={can.versioned ? switchVersion : undefined}
            versionAction={can.versioned && can.duplicable ? (
              <Button variant="secondary" leadingIcon={Copy} onClick={() => onDuplicate(version === 'v2' ? 'v1' : 'v2')}>
                {`Duplicate as ${version === 'v2' ? 'v1' : 'v2'} to test it`}
              </Button>
            ) : undefined} />
        )}
        {problems.length > 0 && changed && (
          <Alert appearance="danger" title="Fix these before saving">
            <ul className="plain-list">{problems.map((p) => <li key={`${p.key}:${p.text}`}>{p.text}</li>)}</ul>
          </Alert>
        )}
        <div className="row-end" data-config-actions>
          {changed && <Pill variant="muted" appearance="info" inline>Not saved</Pill>}
          <Button variant="secondary" disabled={!changed} onClick={() => reset(raw)}>Cancel</Button>
          <Button variant="primary" disabled={!changed || !!jsonProblem || problems.length > 0} onClick={save}>Review changes</Button>
        </div>
        <ConfigHistoryCard list={history} onPutBack={putBack} disabled={!raw} />
      </div>
      {review && (
        <ConfigReviewModal review={review} onClose={() => setReview(undefined)}
          onReload={() => { void data.reload().then(reset); }} />
      )}
    </>
  );
}

