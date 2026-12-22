// Stream Replay → one Lakehouse or Cribl Lake dataset (1.3.116, shared/stream/landing.ts): pick or name the
// dataset, the datatype Search reads it with (detected), and see what the app does at Start and why.
import { useSectionMode } from '../../lib/mode';
import { Alert, Button, Checkbox, NumberField, Radio, RadioGroup, SelectField, Text, TextField, type Key } from '@capra/core';
import { useEffect, useMemo, useState } from 'react';

import type { LakehouseEngine, SearchDataset } from '../../../shared/api';
import { guessData } from '../../../shared/stream/breakers';
import { listedDataset, lakeOutputId } from '../../../shared/ids';
import { checkTimeRange, detectDatatype, landAdvice, lakeOutputFor, retentionText, RETENTION_CHOICES, type DatatypeInfo } from '../../../shared/stream/landing';
import type { CollectConfig, LandTarget, RunConfig } from '../../../shared/types';
import { errMsg } from '../../../shared/text';
import { datasetSuffix, withDatasetSuffix } from '../../../shared/run/runs';
import { api } from '../../lib/clients';
import { LakeVersionField } from './parts';
import { sampleKey, useLastSample } from '../../lib/lastSample';
import { reads } from '../../lib/criblData';

export interface LandOutputs {
  /** Lakehouse Destinations (type cribl_search_engine) in the group. */
  lakehouse: string[];
  /** Cribl Lake Destinations: where each writes. */
  lake: Array<{ id: string; dataset?: string; format?: string; dynamic?: boolean }>;
}

interface Props {
  kind: 'lakehouse' | 'lake';
  value: CollectConfig;
  onChange: (c: CollectConfig) => void;
  showErr: (bad: boolean) => boolean;
  outputs?: LandOutputs;
  lakeId: string;
  /** The run's time range, seconds. */
  range: { earliest: number; latest: number };
}

const AUTO = '__auto__';
let datatypesOnce: Promise<DatatypeInfo[]> | undefined;
const datatypes = () => (datatypesOnce ??= api.searchDatatypes().then((l) => l.map((d) => ({ id: String(d.id), lib: typeof d.lib === 'string' ? d.lib : undefined, description: typeof d.description === 'string' ? d.description : undefined }))).catch(() => { datatypesOnce = undefined; return []; }));

export default function LandTargetPanel({ kind, value, onChange, showErr, outputs, lakeId, range }: Props) {
  const land = value.land?.kind === kind ? value.land : undefined;
  const isNew = !!land?.create;
  const [types, setTypes] = useState<DatatypeInfo[]>();
  const [engines, setEngines] = useState<LakehouseEngine[] | string>();
  const [lhSets, setLhSets] = useState<SearchDataset[] | string>();
  const [lakeSets, setLakeSets] = useState<Array<{ id: string; retentionDays?: number }> | string>();
  const [conf, setConf] = useState<{ id: string; retention?: number; range?: { earliest?: string; latest?: string } }>();
  const [touched, setTouched] = useState(false);
  const [customKeep, setCustomKeep] = useState(false);
  // 1.3.117: Easy shows the dataset and the detected datatype; Expert adds retention, format, the datatype picker and the Destination.
  const [mode] = useSectionMode('collectTarget');
  const sample = useLastSample(sampleKey(value.group, value.source));

  useEffect(() => void datatypes().then(setTypes), []);
  useEffect(() => {
    if (kind !== 'lakehouse') return;
    reads.engines().then((l) => setEngines(l.filter((e) => !e.deleting)), (e: unknown) => setEngines(errMsg(e)));
    reads.searchDatasets().then((l) => setLhSets(l.filter((d) => d.lakehouse && listedDataset(d.id))), (e: unknown) => setLhSets(errMsg(e)));
  }, [kind]);
  useEffect(() => {
    if (kind !== 'lake') return;
    reads.lakeDatasets(lakeId).then((l) => setLakeSets(l.filter((d) => listedDataset(d.id) && !d.deletionStartedAt)), (e: unknown) => setLakeSets(errMsg(e)));
  }, [kind, lakeId]);
  // An existing dataset: its retention and (Lakehouse) expected time range, for the advice.
  const existing = land && !isNew ? land.dataset : '';
  useEffect(() => {
    if (!existing) return;
    let live = true;
    if (kind === 'lakehouse') {
      api.searchDatasetConfig(existing).then((d) => live && setConf({ id: existing, retention: typeof d?.retentionPeriod === 'number' ? d.retentionPeriod : undefined, range: d?.expectedRelativeTimeRange as { earliest?: string; latest?: string } | undefined }), () => undefined);
    } else if (Array.isArray(lakeSets)) setConf({ id: existing, retention: lakeSets.find((d) => d.id === existing)?.retentionDays });
    return () => {
      live = false;
    };
  }, [existing, kind, lakeSets]);

  // What the data is: the sample first, then names. Filled in until the user picks one.
  const src = value.source;
  const hints = useMemo(() => ({
    kind: guessData({ bucket: src.kind === 's3' ? src.bucket : undefined, path: src.kind === 's3' ? src.path : undefined, name: src.kind === 's3' ? src.fromDataset : src.kind === 'lake' ? src.dataset : src.id })?.kind,
    splits: src.kind !== 'lake' && (!!src.newRuleset || !!src.breakerRulesets?.some((r) => /aws|cloudtrail|records/i.test(r))),
    keepWhole: src.kind === 's3' && !!src.keepWhole,
    events: sample,
    format: kind === 'lake' ? land?.kind === 'lake' ? land.create?.format ?? 'json' : 'json' : undefined,
  }), [src, sample, kind, land]);
  const guess = useMemo(() => detectDatatype(hints, types), [hints, types]);
  const set = (next: LandTarget | undefined) => {
    if (!next) return onChange({ ...value, land: undefined });
    const output = next.kind === 'lake' ? lakeOutputFor(next.dataset, outputs?.lake) : (value.land?.kind === 'lakehouse' && value.output && outputs?.lakehouse.includes(value.output) ? value.output : outputs?.lakehouse[0] ?? '');
    onChange({ ...value, land: next, output, pipeline: value.pipeline });
  };
  // Start a landing of this kind the first time the panel shows.
  useEffect(() => {
    if (!land) set(kind === 'lake' ? { kind: 'lake', dataset: '', create: { retentionDays: 365, format: 'json', suffix: true } } : { kind: 'lakehouse', dataset: '' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind]);
  // Keep the Destination right when the group's list arrives.
  useEffect(() => {
    if (land && outputs) set(land);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outputs]);
  useEffect(() => {
    if (!land || touched || land.datatype === guess.datatype) return;
    set({ ...land, datatype: guess.datatype });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guess.datatype, touched, land?.dataset, land?.kind]);
  if (!land) return null;

  const nowSec = Math.floor(Date.now() / 1000);
  const tr = kind === 'lakehouse' && !isNew && conf?.id === land.dataset ? checkTimeRange(conf.range, range.earliest, nowSec) : undefined;
  const advice = landAdvice(land, { earliest: range.earliest, latest: range.latest, now: nowSec, retentionDays: conf?.id === land.dataset ? conf.retention : undefined, range: conf?.id === land.dataset ? conf.range : undefined, datatype: guess });
  const typeItems = [{ id: AUTO, label: kind === 'lake' ? 'Default for the format' : 'Auto (Lakehouse decides)' }, ...(types ?? []).map((t) => ({ id: t.id, label: t.id, description: [t.lib === 'cribl' ? 'Cribl' : 'custom', t.description].filter(Boolean).join(' · ') }))];
  const dsItems = kind === 'lakehouse'
    ? (Array.isArray(lhSets) ? lhSets : []).map((d) => ({ id: d.id, label: d.id, description: d.engine ? `engine ${d.engine}` : undefined }))
    : (Array.isArray(lakeSets) ? lakeSets : []).map((d) => ({ id: d.id, label: d.id, description: d.retentionDays ? `${d.retentionDays} days` : undefined }));
  const listErr = kind === 'lakehouse' ? (typeof lhSets === 'string' ? lhSets : undefined) : typeof lakeSets === 'string' ? lakeSets : undefined;
  const what = kind === 'lake' ? 'Cribl Lake dataset' : 'Lakehouse dataset';
  const pickMode = (m: string) => {
    if (m === 'new') set(land.kind === 'lake' ? { ...land, dataset: '', create: { retentionDays: 365, format: 'json', suffix: true } } : { ...land, dataset: '', widen: undefined, create: { retentionDays: 365, suffix: true } });
    else set({ ...land, dataset: '', create: undefined, ...(land.kind === 'lakehouse' ? { widen: undefined } : {}) } as LandTarget);
  };
  const expert = mode === 'expert';
  const engineItems = (Array.isArray(engines) ? engines : []).map((e) => ({ id: e.id, label: e.id, description: [e.tierSize, e.status].filter(Boolean).join(' · ') }));

  return (
    <div className="stack-md">
      <RadioGroup name={`land-${kind}`} aria-label={`Which ${what}`} layout="horizontal" value={isNew ? 'new' : 'existing'} onChange={(e) => pickMode(e.target.value)}>
        <Radio value="existing">{`An existing ${what}`}</Radio>
        <Radio value="new">{`A new ${what}`}</Radio>
      </RadioGroup>
      {isNew ? (
        <div className="stack-sm">
          <TextField label="Name" required value={land.create?.baseId ?? land.dataset} onChange={(v: string) => set({ ...land, dataset: v.trim(), create: { ...land.create!, baseId: undefined } } as LandTarget)} placeholder="cloudtrail_replay" appearance={showErr(!land.dataset) ? 'danger' : 'default'} helperText="Letters, digits and _." />
          {/* 1.3.123: like new export datasets, the name ends with the hour the run starts (UTC) unless unticked. */}
          <div className="stack-xs">
            <Checkbox checked={!!land.create?.suffix} onChange={(e) => set({ ...land, create: { ...land.create!, suffix: e.target.checked } } as LandTarget)}>
              Add the date and hour to the new dataset&apos;s name (_YYYYmmddHH, UTC)
            </Checkbox>
            <Text variant="body-sm-normal" color="subtle">
              {land.create?.suffix
                ? `${land.dataset ? `Created as ${(land.create.baseId ?? land.dataset)}${datasetSuffix(Date.now())} if the run starts now.` : 'For example cloudtrail_replay_2026122109.'} The hour is when the run starts, so each run lands in its own dataset.`
                : 'The dataset is created with exactly the name above.'}
            </Text>
          </div>
          {land.kind === 'lakehouse' && (
            <SelectField label="Lakehouse engine" required items={engineItems} value={land.engine ?? null} onChange={(k: Key | null) => k && set({ ...land, engine: String(k) })} placeholder={engines === undefined ? 'Loading…' : engineItems.length ? 'Choose an engine' : 'No engines'} appearance={showErr(!land.engine) || typeof engines === 'string' ? 'danger' : 'default'} helperText={typeof engines === 'string' ? `Could not list the engines (${engines}).` : 'The engine that stores and searches it. Make a new one on Datasets > New engine.'} />
          )}
          {/* 1.3.123: retention in Easy and Expert: a year (Cribl's default), 90 or 30 days, or any number of days. */}
          <RadioGroup name={`land-retention-${kind}`} aria-label="Retention" layout="horizontal" value={RETENTION_CHOICES.some((c) => c.days === land.create!.retentionDays) && !customKeep ? String(land.create!.retentionDays) : 'custom'}
            onChange={(e) => { const c = RETENTION_CHOICES.find((x) => x.key === e.target.value); setCustomKeep(!c); if (c) set({ ...land, create: { ...land.create!, retentionDays: c.days } } as LandTarget); }}>
            {RETENTION_CHOICES.map((c) => <Radio key={c.key} value={c.key}>{c.label}</Radio>)}
            <Radio value="custom">Other</Radio>
          </RadioGroup>
          {(customKeep || !RETENTION_CHOICES.some((c) => c.days === land.create!.retentionDays)) && (
            <NumberField label="Retention (days)" min={1} max={3650} value={land.create!.retentionDays} onChange={(n) => set({ ...land, create: { ...land.create!, retentionDays: Number.isFinite(n) ? Math.min(3650, Math.max(1, Math.round(n))) : 365 } } as LandTarget)} helperText="1 day to 10 years." />
          )}
          <Text variant="body-sm-normal" color="subtle">{`Kept ${retentionText(land.create!.retentionDays)} from the day each event lands, whatever its own time${land.kind === 'lake' ? `; ${land.create?.format === 'parquet' ? 'Parquet' : 'JSON'}` : ''}.`}</Text>
          {expert && land.kind === 'lake' && (
            <RadioGroup name="land-format" aria-label="Format" layout="horizontal" value={land.create?.format ?? 'json'} onChange={(e) => set({ ...land, create: { ...land.create!, format: e.target.value as 'json' | 'parquet' } })}>
              <Radio value="json">JSON</Radio>
              <Radio value="parquet">Parquet</Radio>
            </RadioGroup>
          )}
          {expert && land.kind === 'lake' && (
            <LakeVersionField value={land.create?.searchVersion ?? 'v2'} onChange={(v) => set({ ...land, create: { ...land.create!, searchVersion: v } })} />
          )}
        </div>
      ) : (
        <>
        <SelectField label={what} required items={dsItems} value={land.dataset || null} onChange={(k: Key | null) => k && set({ ...land, dataset: String(k), ...(land.kind === 'lakehouse' ? { engine: (Array.isArray(lhSets) ? lhSets : []).find((d) => d.id === String(k))?.engine, widen: undefined } : {}) } as LandTarget)} canSearch placeholder={(kind === 'lakehouse' ? lhSets : lakeSets) === undefined ? 'Loading…' : 'Choose a dataset'} appearance={showErr(!land.dataset) || listErr ? 'danger' : 'default'} helperText={listErr ? `Could not list the datasets (${listErr}).` : undefined} />
        {land.dataset && kind === 'lake' && conf?.id === land.dataset && conf.retention !== undefined && (
          <Text variant="body-sm-normal" color="subtle">{`${land.dataset} keeps ${retentionText(conf.retention)}, counted from the day each event lands. The app doesn't change datasets it didn't make: to keep these longer, change ${land.dataset}'s retention in Cribl Lake (Datasets), or land in a new dataset.`}</Text>
        )}
        </>
      )}

      {expert && kind === 'lakehouse' && (outputs?.lakehouse.length ?? 0) > 1 && (
        <SelectField label="Lakehouse Destination" items={outputs!.lakehouse.map((id) => ({ id, label: id }))} value={value.output || null} onChange={(k: Key | null) => k && onChange({ ...value, output: String(k) })} helperText="The group's Cribl Search Destinations; any of them reaches every engine (the dataset picks the engine)." />
      )}
      {kind === 'lakehouse' && outputs && !outputs.lakehouse.length && (
        <Alert appearance="danger" layout="inline" title={`${value.group} has no Lakehouse Destination`}>Add a Cribl Search Destination in Stream (it sends to your Lakehouse engines), then Reload.</Alert>
      )}

      {(land.kind === 'lakehouse' || isNew) && !expert && (
        <Text variant="body-sm-normal">{`Datatype: ${land.datatype ?? (kind === 'lake' ? 'the default for the format' : 'Auto (Lakehouse decides)')}${land.datatype && land.datatype === guess.datatype ? ' (detected)' : ''}. ${guess.why}`}</Text>
      )}
      {(land.kind === 'lakehouse' || isNew) && expert && (
        <SelectField
          label="Datatype"
          items={typeItems}
          value={land.datatype ?? AUTO}
          onChange={(k: Key | null) => {
            if (!k) return;
            setTouched(true);
            set({ ...land, datatype: String(k) === AUTO ? undefined : String(k) });
          }}
          canSearch
          helperText={`${guess.datatype ? `Detected: ${guess.datatype}. ` : ''}${guess.why}${touched ? '' : ' Change it if you know better.'}${!sample ? ' Check a sample in Sources for a surer answer.' : ''}`}
        />
      )}
      {land.kind === 'lake' && !isNew && <Text variant="body-sm-normal" color="subtle">Search reads an existing Lake dataset with the datatypes set on it in Cribl Lake; the app leaves them as they are.</Text>}

      {advice.map((a) => (
        <Alert key={a.title} appearance={a.level === 'warning' ? 'warning' : 'info'} layout="inline" title={a.title}>
          <div className="stack-sm">
            <span>{a.text}</span>
            {a.fix === 'widen' && tr?.widenTo && land.kind === 'lakehouse' && (
              <div className="row-end"><Button size="sm" variant="secondary" onClick={() => set({ ...land, widen: tr.widenTo })}>{`Widen ${land.dataset} to ${tr.widenTo} at Start`}</Button></div>
            )}
          </div>
        </Alert>
      ))}
      {land.kind === 'lakehouse' && land.widen && (
        <Alert appearance="info" layout="inline" title={`At Start: widen ${land.dataset} to ${land.widen}`}>
          <div className="stack-sm">
            <span>{`The app changes only ${land.dataset}'s expected earliest time (from ${conf?.range?.earliest ?? 'its current value'} to ${land.widen}), so the replay keeps its own times. Other settings stay as they are.`}</span>
            <div className="row-end"><Button size="sm" variant="tertiary" onClick={() => set({ ...land, widen: undefined })}>Don't widen it</Button></div>
          </div>
        </Alert>
      )}
      <Text variant="body-sm-normal" color="subtle">{startText(land, value)}</Text>
    </div>
  );
}

/** What Start does for this landing, in a sentence or two. */
export function startText(land0: LandTarget, value0: CollectConfig): string {
  // The names as Start makes them (with _YYYYmmddHH when the suffix is on).
  const value = withDatasetSuffix({ delivery: 'collect', collect: value0 } as RunConfig, Date.now()).collect ?? value0;
  const land = value.land ?? land0;
  if (land.kind === 'lakehouse') {
    return `At Start: ${land.widen ? `the app widens ${land.dataset}'s expected earliest time to ${land.widen} (nothing else on it changes), then ` : ''}${land.create ? `the app creates Lakehouse dataset ${land.dataset || '…'} on ${land.engine ?? 'the engine'}, expecting events as old as the replay, then ` : ''}each Collector run sends through ${value.output || 'the Lakehouse Destination'} with dataset="${land.dataset || '…'}"${land.datatype ? ` and datatype="${land.datatype}"` : ''} added to its events. Nothing in Stream is saved or committed for this, and the shared Dataset rules are left alone.`;
  }
  const out = value.output || lakeOutputId(land.dataset || 'dataset');
  const appOut = out.startsWith('chunker_lake_');
  return `At Start: ${land.create ? `the app creates Lake dataset ${land.dataset || '…'}${land.datatype ? ` (Search reads it as ${land.datatype})` : ''}, then ` : ''}${appOut ? `adds Lake Destination ${out} in ${value.group} if it isn't there and commits and deploys only that (with the Collector when the app saves one)` : `sends through ${out}, which already writes to it`}. Lake writes each file when it closes, about 5 minutes after its first event.`;
}
