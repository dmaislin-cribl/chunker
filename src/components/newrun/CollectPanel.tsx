// Stream Replay in New run: the Collector that reads the data (Sources) and where Stream sends it
// (Destinations). The engine checks the same things again at Start (shared/engine/collect.ts).
import { useSectionMode } from '../../lib/mode';
import { Alert, Button, Radio, RadioGroup, SelectField, Text, TextField, type Key } from '@capra/core';
import { Plus, Reload } from '@capra/icons';
import { useEffect, useMemo, useRef, useState } from 'react';

import { listedDataset } from '../../../shared/ids';
import { collectorId } from '../../../shared/stream/collect';
import { appRulesetId } from '../../../shared/stream/breakers';
import { rulesetNote, s3SourceFrom, type SearchS3Source } from '../../../shared/stream/collectSetup';
import { PASSTHRU, pickableOutputs } from '../../../shared/stream/streamRouting';
import type { CollectConfig, CollectSource } from '../../../shared/types';
import { api } from '../../lib/clients';
import CollectorGuide from './CollectorGuide';
import EventBreakers from './EventBreakers';
import CreateCollectorModal from '../stream/CreateCollectorModal';
import TrialFields from './TrialFields';
import SectionHead from './SectionHead';
import LandTargetPanel, { type LandOutputs } from './LandTargetPanel';
import { errMsg } from '../../../shared/text';
import { quiet } from '../../../shared/app/bestEffort';
import { cached, reads } from '../../lib/criblData';
import { useResource } from '../../lib/useResource';
import DatasetPicker from '../DatasetPicker';

/** Starts on Straight to a Destination, with none chosen yet (the replay is usually for one place). */
export const DEFAULT_COLLECT: CollectConfig = { group: 'default', source: { kind: 'saved', id: '' }, output: '' };

interface GroupInfo {
  collectors?: Array<{ id: string; type?: string; description?: string }>;
  outputs?: Array<{ id: string; type: string }>;
  pipelines?: string[];
  /** 1.3.116: where landing can go (Lakehouse and Lake Destinations). */
  land?: LandOutputs;
  error?: string;
}

function landOutputs(raw: Array<Record<string, unknown>>): LandOutputs {
  return {
    lakehouse: raw.filter((o) => o.type === 'cribl_search_engine').map((o) => String(o.id)).sort(),
    lake: raw.filter((o) => o.type === 'cribl_lake').map((o) => ({ id: String(o.id), dataset: typeof o.destPath === 'string' ? o.destPath : undefined, format: typeof o.format === 'string' ? o.format : undefined, dynamic: o.dynamicDataset === true })),
  };
}

/** The group's Collectors, Destinations and Pipelines (1.3.146: shared for 30 s, read again on Reload or after an app write). */
function loadGroup(group: string, force: boolean): Promise<GroupInfo> {
  return cached(`collectGroup:${group}`, () => Promise.all([api.savedCollectors(group), reads.streamOutputs(group, force).catch(quiet('CollectPanel')), reads.streamPipelines(group, force).catch(quiet('CollectPanel'))])
    .then(([collectors, outputs, pipelines]): GroupInfo => ({ collectors, outputs: outputs ? pickableOutputs(outputs) : undefined, land: outputs ? landOutputs(outputs) : undefined, pipelines }))
    .catch((e: unknown): GroupInfo => ({ error: errMsg(e) })), force);
}

function useGroup(group: string): [GroupInfo | undefined, () => void] {
  const { data, refresh } = useResource((force) => loadGroup(group, force), [group], { reset: true });
  return [data, () => void refresh(true)];
}

interface SourceProps {
  value: CollectConfig;
  onChange: (c: CollectConfig) => void;
  groupItems: Array<{ id: string; label: string }>;
  lakeId: string;
  showErr: (bad: boolean) => boolean;
  /** The run's first chunk (seconds), which Check access lists. */
  firstChunk: { earliest: number; latest: number };
}

type SourceChoice = CollectSource['kind'] | 'search';

/** Sources, for Stream Replay: the Worker Group and the Collector that reads the data. */
export function CollectSourcePanel({ value, onChange, groupItems, lakeId, showErr, firstChunk }: SourceProps) {
  const [sourceMode] = useSectionMode('collectSource');
  const [info, reload] = useGroup(value.group);
  const [creating, setCreating] = useState(false);
  const [lake, setLake] = useState<Array<{ id: string; description?: string }>>();
  const [lakeError, setLakeError] = useState<string>();
  const s = value.source;
  const setSource = (source: CollectSource) => onChange({ ...value, source });
  // 1.3.152: answers that arrive after an await change the source as it is then (an edit typed while the
  // read ran is kept), through the latest value rather than the one from the render that started the read.
  const latest = useRef(value);
  latest.current = value;
  const updateSource = (change: (cur: CollectSource) => CollectSource) => {
    const cur = latest.current;
    const next = change(cur.source);
    if (next !== cur.source) onChange({ ...cur, source: next });
  };
  const pickGen = useRef(0);
  const [searchDs, setSearchDs] = useState<Array<Record<string, unknown>>>();
  const [searchDsError, setSearchDsError] = useState<string>();
  // Cribl Search's own S3 datasets (a Collector reads a bucket, so no Dataset views).
  const s3List = useMemo(() => searchDs?.map((d) => ({ id: String(d.id), ...(typeof d.description === 'string' ? { description: d.description } : {}), view: d.view === true })), [searchDs]);
  const [fromSearch, setFromSearch] = useState<SearchS3Source>();
  const [reading, setReading] = useState(false);
  const [groupRules, setGroupRules] = useState<{ group: string; ids?: string[] }>();
  const fromDataset = s.kind === 's3' ? s.fromDataset : undefined;
  const choice: SourceChoice = fromDataset !== undefined ? 'search' : s.kind;
  useEffect(() => {
    if (choice !== 'search' || searchDs) return;
    api.searchS3Datasets().then(setSearchDs).catch((e: unknown) => setSearchDsError(errMsg(e)));
  }, [choice, searchDs]);
  // Re-read the dataset's settings after a reload of the page (the run keeps only what was copied).
  useEffect(() => {
    if (!fromDataset || fromSearch?.datasetId === fromDataset || !searchDs) return;
    const ds = searchDs.find((d) => d.id === fromDataset);
    if (ds) api.searchS3Source(ds).then(setFromSearch, () => undefined);
  }, [fromDataset, fromSearch, searchDs]);
  const rulesFor = async (group: string): Promise<string[] | undefined> => {
    if (groupRules?.group === group) return groupRules.ids;
    const ids = await api.streamBreakerRulesets(group).catch(quiet('CollectPanel'));
    setGroupRules({ group, ids });
    return ids;
  };
  // A different group may have different Event Breaker rulesets: keep only the ones it has.
  useEffect(() => {
    if (s.kind !== 's3' || !fromSearch || fromSearch.datasetId !== fromDataset || !fromSearch.rulesets.length) return;
    let live = true;
    void rulesFor(value.group).then((ids) => {
      const want = ids ? fromSearch.rulesets.filter((r) => ids.includes(r)) : [];
      if (!live) return;
      updateSource((cur) => cur.kind !== 's3' || cur.fromDataset !== fromSearch.datasetId || JSON.stringify(want) === JSON.stringify(cur.breakerRulesets ?? [])
        ? cur
        : { ...cur, breakerRulesets: want.length ? want : undefined });
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value.group, fromSearch, fromDataset]);
  const chooseDataset = async (dsId: string) => {
    const ds = searchDs?.find((d) => d.id === dsId);
    if (!ds) return;
    // Only the newest pick's answer is used: a slower read for an earlier pick is dropped.
    const gen = ++pickGen.current;
    setReading(true);
    try {
      const src = await api.searchS3Source(ds);
      const ids = src.rulesets.length ? await rulesFor(latest.current.group) : undefined;
      if (gen !== pickGen.current) return;
      setFromSearch(src);
      updateSource(() => (src.locations[0] ? s3SourceFrom(src, src.locations[0], ids) : { kind: 's3', bucket: '', path: '', fromDataset: dsId }));
    } catch (e) {
      if (gen === pickGen.current) setSearchDsError(errMsg(e));
    } finally {
      if (gen === pickGen.current) setReading(false);
    }
  };
  // 1.3.127: New run's "Use Stream Replay" sets only the dataset: read its bucket once the list is in.
  const autoRead = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!fromDataset || s.kind !== 's3' || s.bucket || !searchDs || autoRead.current === fromDataset) return;
    autoRead.current = fromDataset;
    void chooseDataset(fromDataset);
  }, [fromDataset, searchDs]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (s.kind !== 'lake' || lake) return;
    reads.lakeDatasets(lakeId).then((ds) => setLake(ds.filter((d) => listedDataset(d.id) && !d.deletionStartedAt))).catch((e: unknown) => setLakeError(errMsg(e)));
  }, [s.kind, lake, lakeId]);
  const pick = (kind: SourceChoice) => {
    if (kind === choice) return;
    setSource(kind === 'saved' ? { kind, id: '' } : kind === 'lake' ? { kind, dataset: '' } : kind === 'search' ? { kind: 's3', bucket: '', path: '', fromDataset: '' } : { kind, bucket: '', path: '' });
  };
  const locIndex = s.kind === 's3' && fromSearch && fromSearch.datasetId === fromDataset ? fromSearch.locations.findIndex((l) => l.bucket === s.bucket && l.path === (s.path ?? '')) : -1;
  const collectorItems = (info?.collectors ?? []).map((c) => ({ id: c.id, label: c.id, description: [c.type, c.description].filter(Boolean).join(' · ') || undefined }));
  const app = s.kind !== 'saved';
  const id = app ? collectorId(s) : undefined;
  const ready = s.kind === 'lake' ? !!s.dataset : s.kind === 's3' ? !!s.bucket.trim() : false;

  return (
    <div className="panel stack-md">
      <SectionHead id="collectSource" help="Where the Collector reads: a saved Collector, a Cribl Lake dataset, an S3 bucket or a Cribl Search S3 dataset. Expert adds the region, the role to assume and its External ID (Easy shows them once they are set).">Where the Collector reads</SectionHead>
      <Text variant="body-md-normal">
        Stream Replay reads the data with a Collector in Cribl Stream, one chunk of time per Collector run, and sends it through the Worker Group. No search runs.
        You don&apos;t have to build the Collector: pick a Cribl Lake dataset, an S3 bucket or a Cribl Search dataset and the app creates the Stream Collector configuration from it. Or pick one you already saved in Stream.
      </Text>
      <SelectField
        label="Worker Group that runs the Collector"
        items={groupItems}
        value={value.group}
        onChange={(k: Key | null) => k && String(k) !== value.group && onChange({ ...value, group: String(k), output: undefined, pipeline: undefined, source: s.kind === 'saved' ? { kind: 'saved', id: '' } : s })}
        canSearch
      />
      <RadioGroup name="collect-source" aria-label="Where the Collector reads" layout="horizontal" value={choice} onChange={(e) => pick(e.target.value as SourceChoice)}>
        <Radio value="saved">A saved Collector</Radio>
        <Radio value="lake">A Cribl Lake dataset</Radio>
        <Radio value="s3">An S3 bucket</Radio>
        <Radio value="search">A Cribl Search dataset</Radio>
      </RadioGroup>
      {/* 1.3.135: say for every choice whether the app creates the Collector, before anything else is picked. */}
      <Alert appearance="info" layout="inline" data-collector-made-by
        title={choice === 'saved' ? 'Uses a Collector you already saved in Stream' : 'The app creates the Stream Collector for you'}>
        {choice === 'saved'
          ? 'The app changes nothing in the Collector: it keeps its own settings and sign-in, and the app only sets each run\'s time range.'
          : `${choice === 'lake'
              ? 'From the Cribl Lake dataset you pick, the app builds a Cribl Lake Collector configuration (no credentials needed).'
              : choice === 'search'
                ? 'From the Cribl Search dataset you pick, the app builds an S3 Collector configuration, copying the bucket, path, region and sign-in (role and External ID) from the dataset\'s provider.'
                : 'From the bucket and path you give, the app builds an S3 Collector configuration that signs in with the Workers\' own IAM role (and assumes your role, if you give one).'} Nothing to set up in Stream first: ${app && ready && id ? `at Start it saves Collector ${id} in ${value.group}` : `at Start it saves the Collector in ${value.group}`}, commits only its file and deploys, after you review the change.`}
      </Alert>

      {choice === 'search' && (
        <div className="stack-sm">
          <DatasetPicker
            label="Cribl Search S3 dataset"
            required
            use="bucket"
            datasets={s3List}
            error={searchDsError}
            empty="No S3 datasets in Cribl Search"
            value={fromDataset}
            onChange={(id) => id && void chooseDataset(id)}
            appearance={showErr(!fromDataset) || searchDsError ? 'danger' : 'default'}
            helperText={reading ? 'Reading the dataset and its provider…' : 'The app copies the bucket, path, region and the provider\'s role and External ID into an S3 Collector. Access keys are never copied. Everything stays editable below.'}
          />
          {fromSearch && fromSearch.datasetId === fromDataset && fromSearch.locations.length > 1 && (
            <SelectField
              label="Which location"
              items={fromSearch.locations.map((l, i) => ({ id: String(i), label: `s3://${l.bucket}${l.path}`, description: l.region }))}
              value={locIndex >= 0 ? String(locIndex) : null}
              onChange={(k: Key | null) => k && s.kind === 's3' && setSource(s3SourceFrom(fromSearch, fromSearch.locations[Number(k)], groupRules?.group === value.group ? groupRules.ids : undefined))}
              helperText="The dataset reads more than one place; a Collector reads one. Start a run per location to replay them all."
            />
          )}
          {fromSearch && fromSearch.datasetId === fromDataset && fromSearch.rulesets.length > 0 && groupRules?.group === value.group && (
            <Text variant="body-sm-normal" color="subtle">{rulesetNote(fromSearch, groupRules.ids, value.group)}</Text>
          )}
          {fromSearch && fromSearch.datasetId === fromDataset && fromSearch.notes.length > 0 && (
            <Alert appearance="warning" layout="inline" title="What doesn't carry over">
              {fromSearch.notes.join(' ')}
            </Alert>
          )}
        </div>
      )}

      {s.kind === 'saved' && (
        <div className="stack-sm">
          <div className="row-end">
            <div className="grow">
              <SelectField
                label="Collector"
                required
                placeholder={info ? (collectorItems.length ? 'Choose a Collector' : 'No saved Collectors') : 'Loading…'}
                items={collectorItems}
                value={s.id || null}
                onChange={(k: Key | null) => k && setSource({ kind: 'saved', id: String(k) })}
                canSearch
                appearance={showErr(!s.id) || info?.error ? 'danger' : 'default'}
                helperText={info?.error ? `Could not list the Collectors in ${value.group} (${info.error}).` : 'Any Collector saved in the group: S3, Cribl Lake, Azure Blob, Google Cloud Storage, REST… It keeps its own sign-in in Stream; the app only sets each run\'s time range.'}
              />
            </div>
            <Button size="sm" variant="tertiary" leadingIcon={Reload} onClick={reload}>Reload</Button>
            <Button size="sm" variant="secondary" leadingIcon={Plus} onClick={() => setCreating(true)}>Create Collector</Button>
          </div>
        </div>
      )}

      {s.kind === 'lake' && (
        <DatasetPicker
          label="Cribl Lake dataset"
          required
          use="bucket" lake
          datasets={lake}
          error={lakeError}
          value={s.dataset}
          onChange={(id) => id && setSource({ kind: 'lake', dataset: id })}
          appearance={showErr(!s.dataset) || lakeError ? 'danger' : 'default'}
          helperText="The app saves a Cribl Lake Collector for this dataset. No credentials are needed."
        />
      )}

      {s.kind === 's3' && (fromDataset === undefined || fromDataset) && (
        <div className="stack-sm">
          <TextField label="Bucket" required value={s.bucket} onChange={(v: string) => setSource({ ...s, bucket: v.trim() })} placeholder="my-archive" appearance={showErr(!s.bucket.trim()) ? 'danger' : 'default'} />
          <TextField
            label="Path"
            value={s.path ?? ''}
            onChange={(v: string) => setSource({ ...s, path: v })}
            placeholder="/firewall/${_time:%Y}/${_time:%m}/${_time:%d}/"
            helperText="With time tokens like ${_time:%Y}/${_time:%m}/${_time:%d}, each chunk lists only its own folders, which makes long replays much faster."
          />
          {(sourceMode === 'expert' || !!s.region) && <TextField label="Region" value={s.region ?? ''} onChange={(v: string) => setSource({ ...s, region: v.trim() || undefined })} placeholder="us-east-1" />}
          {(sourceMode === 'expert' || !!s.assumeRoleArn) && <TextField
            label="Role to assume (optional)"
            value={s.assumeRoleArn ?? ''}
            onChange={(v: string) => setSource({ ...s, assumeRoleArn: v.trim() || undefined })}
            placeholder="arn:aws:iam::123456789012:role/stream-replay"
            helperText="The Collector signs in with the Workers' own IAM role, and assumes this role when you give one. The app never takes access keys: for keys, save the Collector in Stream and choose A saved Collector."
          />}
          {sourceMode === 'easy' && !s.region && !s.assumeRoleArn && <Text variant="body-sm-normal" color="subtle">The Collector signs in with the Workers&apos; own IAM role. Expert sets a region or a role to assume.</Text>}
          {s.assumeRoleArn && (
            <TextField
              label="External ID (optional)"
              value={s.externalId ?? ''}
              onChange={(v: string) => setSource({ ...s, externalId: v.trim() || undefined })}
              helperText="When the role's trust policy requires sts:ExternalId, give the same value here."
            />
          )}
        </div>
      )}

      {app && ready && (
        <Alert appearance="info" layout="inline" title={`The app saves this Collector${s.kind === 's3' && s.newRuleset ? ' and its ruleset' : ''}, then commits and deploys only those`}>
          {`At Start the app saves Collector ${id}${s.kind === 's3' && s.newRuleset ? ` and Event Breaker ruleset ${appRulesetId(s.newRuleset)}` : ''} in Worker Group ${value.group} (or reuses what an earlier run saved the same way), commits only ${s.kind === 's3' && s.newRuleset ? 'their files (jobs.yml and breakers.yml)' : 'its file (jobs.yml)'} and deploys ${value.group}. Other uncommitted changes in ${value.group} are left as they are. Cribl commits whole files and deploys whole versions, so when someone else has uncommitted changes in those files, or commits not deployed yet, the run waits on hold instead of taking them along, and carries on by itself once they are committed or deployed. Picking other rulesets saves another Collector, so runs already using one are never changed. It stays for later runs.`}
        </Alert>
      )}

      {app && ready && (
        <div className="row-end">
          <Button size="sm" variant="tertiary" leadingIcon={Plus} onClick={() => setCreating(true)}>Save as a named Collector to reuse</Button>
        </div>
      )}
      <CreateCollectorModal
        isOpen={creating}
        onClose={() => setCreating(false)}
        group={value.group}
        lakeId={lakeId}
        initial={app ? s : undefined}
        onCreated={(cid) => {
          reload();
          setSource({ kind: 'saved', id: cid });
        }}
      />
      <EventBreakers value={value} onSource={setSource} fromSearch={fromSearch} window={firstChunk} />

      <CollectorGuide value={value} collectors={info?.collectors} fromSearch={fromSearch} window={firstChunk} />
    </div>
  );
}

interface TargetProps {
  value: CollectConfig;
  onChange: (c: CollectConfig) => void;
  showErr: (bad: boolean) => boolean;
  lakeId: string;
  /** The run's time range (seconds), for the landing checks. */
  range: { earliest: number; latest: number };
  /** The run's chunks, for Try a short window first. */
  chunk: { seconds: number; label: string };
}

type TargetChoice = 'lakehouse' | 'lake' | 'output' | 'routes';

/** Destinations, for Stream Replay: a Lakehouse or Lake dataset (1.3.116), one Destination, or the group's Routes. */
export function CollectTargetPanel({ value, onChange, showErr, lakeId, range, chunk }: TargetProps) {
  const [info, reload] = useGroup(value.group);
  const [mode] = useSectionMode('collectTarget');
  const choice: TargetChoice = value.land ? value.land.kind : value.output !== undefined ? 'output' : 'routes';
  const outputItems = (info?.outputs ?? []).map((o) => ({ id: o.id, label: o.id, description: o.type === 'cribl_search_engine' ? 'cribl_search_engine (Lakehouse)' : o.type }));
  const pipeline = value.pipeline || PASSTHRU;
  const pipelineItems = [...new Set([PASSTHRU, ...(info?.pipelines ?? []), pipeline])].map((id) => ({ id, label: id, description: id === PASSTHRU ? 'Events unchanged (recommended)' : undefined }));
  const pick = (c: TargetChoice) => {
    if (c === choice) return;
    if (c === 'routes') onChange({ ...value, land: undefined, output: undefined, pipeline: undefined });
    else if (c === 'output') onChange({ ...value, land: undefined, output: '' });
    // The landing panel fills in the dataset and its Destination.
    // Landing in a dataset tries a short window first unless the user turned it off (1.3.116).
    else onChange({ ...value, trial: value.trial ?? { seconds: 900 }, land: c === 'lake' ? { kind: 'lake', dataset: '', create: { retentionDays: 365, format: 'json', suffix: true } } : { kind: 'lakehouse', dataset: '' }, output: c === 'lakehouse' ? info?.land?.lakehouse[0] ?? '' : '' });
  };
  return (
    <div className="stack-md">
      <RadioGroup name="collect-target" aria-label="Where Stream sends the events" value={choice} onChange={(e) => pick(e.target.value as TargetChoice)}>
        <Radio value="lakehouse">Into a Lakehouse dataset</Radio>
        <Radio value="lake">Into a Cribl Lake dataset</Radio>
        <Radio value="output">Straight to another Destination</Radio>
        <Radio value="routes">{`Through ${value.group}'s Routes`}</Radio>
      </RadioGroup>
      {(choice === 'lakehouse' || choice === 'lake') && (
        <>
          <LandTargetPanel kind={choice} value={value} onChange={onChange} showErr={showErr} outputs={info?.land} lakeId={lakeId} range={range} />
          <div className="row-end"><Button size="sm" variant="tertiary" leadingIcon={Reload} onClick={reload}>Reload Destinations</Button></div>
        </>
      )}
      {choice === 'output' && (
        <div className="stack-sm">
          <div className="row-end">
            <div className="grow">
              <SelectField
                label="Destination"
                required
                placeholder={info ? 'Choose a Destination' : 'Loading…'}
                items={outputItems}
                value={value.output || null}
                onChange={(k: Key | null) => k && onChange({ ...value, output: String(k) })}
                canSearch
                appearance={showErr(!value.output) || info?.error ? 'danger' : 'default'}
                helperText={info?.error ? `Could not list the Destinations in ${value.group} (${info.error}).` : 'Any Destination in the group: a SIEM, S3, Cribl Lake, Lakehouse and so on. The Collector sends to it directly, so the group\'s Routes are left as they are. For a Lake or Lakehouse dataset, the choices above also set where the events land.'}
              />
            </div>
            <Button size="sm" variant="tertiary" leadingIcon={Reload} onClick={reload}>Reload</Button>
          </div>
          {mode === 'expert'
            ? <SelectField label="Pipeline" items={pipelineItems} value={pipeline} onChange={(k: Key | null) => k && onChange({ ...value, pipeline: String(k) === PASSTHRU ? undefined : String(k) })} canSearch />
            : <Text variant="body-sm-normal" color="subtle">{`Through Pipeline ${pipeline}${pipeline === PASSTHRU ? ' (events unchanged)' : ''}. Expert changes it.`}</Text>}
        </div>
      )}
      {choice === 'routes' && (
        <Text variant="body-sm-normal" color="subtle">
          {`The Collector sends its events into ${value.group}'s Routes, which decide where they go, the same as any other data in that group. Nothing is added to the Routing table. For a replay into one place, a choice above is usually better: Routes also send to anything else that matches.`}
        </Text>
      )}
      <TrialFields value={value} onChange={onChange} chunkSeconds={chunk.seconds} chunkLabel={chunk.label} easy={mode === 'easy'} />
    </div>
  );
}
