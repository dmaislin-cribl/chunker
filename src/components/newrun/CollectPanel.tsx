// Stream Replay in New run: the Collector that reads the data (Sources) and where Stream sends it
// (Destinations). The engine checks the same things again at Start (shared/engine/collect.ts).
import { Alert, Button, Radio, RadioGroup, SelectField, Text, TextField, type Key } from '@capra/core';
import { Reload } from '@capra/icons';
import { useEffect, useState } from 'react';
import { CACHE_DATASET_PREFIX } from '../../../shared/ids';
import { collectorId } from '../../../shared/collect';
import { PASSTHRU, pickableOutputs } from '../../../shared/streamRouting';
import type { CollectConfig, CollectSource } from '../../../shared/types';
import { api } from '../../lib/clients';

/** Starts on Straight to a Destination, with none chosen yet (the replay is usually for one place). */
export const DEFAULT_COLLECT: CollectConfig = { group: 'default', source: { kind: 'saved', id: '' }, output: '' };

interface GroupInfo {
  collectors?: Array<{ id: string; type?: string; description?: string }>;
  outputs?: Array<{ id: string; type: string }>;
  pipelines?: string[];
  error?: string;
}

const cache = new Map<string, Promise<GroupInfo>>();
function loadGroup(group: string, fresh = false): Promise<GroupInfo> {
  if (fresh) cache.delete(group);
  let p = cache.get(group);
  if (!p) {
    p = Promise.all([api.savedCollectors(group), api.streamOutputs(group).catch(() => undefined), api.streamPipelines(group).catch(() => undefined)])
      .then(([collectors, outputs, pipelines]) => ({ collectors, outputs: outputs ? pickableOutputs(outputs) : undefined, pipelines }))
      .catch((e: unknown) => ({ error: e instanceof Error ? e.message : String(e) }));
    cache.set(group, p);
  }
  return p;
}

function useGroup(group: string): [GroupInfo | undefined, () => void] {
  const [info, setInfo] = useState<GroupInfo>();
  const [gen, setGen] = useState(0);
  useEffect(() => {
    let live = true;
    setInfo(undefined);
    void loadGroup(group, gen > 0).then((i) => live && setInfo(i));
    return () => {
      live = false;
    };
  }, [group, gen]);
  return [info, () => setGen((g) => g + 1)];
}

interface SourceProps {
  value: CollectConfig;
  onChange: (c: CollectConfig) => void;
  groupItems: Array<{ id: string; label: string }>;
  lakeId: string;
  showErr: (bad: boolean) => boolean;
}

/** Sources, for Stream Replay: the Worker Group and the Collector that reads the data. */
export function CollectSourcePanel({ value, onChange, groupItems, lakeId, showErr }: SourceProps) {
  const [info, reload] = useGroup(value.group);
  const [lake, setLake] = useState<Array<{ id: string; description?: string }>>();
  const [lakeError, setLakeError] = useState<string>();
  const s = value.source;
  useEffect(() => {
    if (s.kind !== 'lake' || lake) return;
    api.listDatasets(lakeId).then((ds) => setLake(ds.filter((d) => !d.id.startsWith(CACHE_DATASET_PREFIX) && !d.deletionStartedAt))).catch((e: unknown) => setLakeError(e instanceof Error ? e.message : String(e)));
  }, [s.kind, lake, lakeId]);
  const setSource = (source: CollectSource) => onChange({ ...value, source });
  const pick = (kind: CollectSource['kind']) => {
    if (kind === s.kind) return;
    setSource(kind === 'saved' ? { kind, id: '' } : kind === 'lake' ? { kind, dataset: '' } : { kind, bucket: '', path: '' });
  };
  const collectorItems = (info?.collectors ?? []).map((c) => ({ id: c.id, label: c.id, description: [c.type, c.description].filter(Boolean).join(' · ') || undefined }));
  const app = s.kind !== 'saved';
  const id = app ? collectorId(s) : undefined;
  const ready = s.kind === 'lake' ? !!s.dataset : s.kind === 's3' ? !!s.bucket.trim() : false;

  return (
    <div className="panel stack-md">
      <Text variant="body-md-normal">
        Stream Replay reads the data with a Collector in Cribl Stream, one chunk of time per Collector run, and sends it through the Worker Group. No search runs.
      </Text>
      <SelectField
        label="Worker Group that runs the Collector"
        items={groupItems}
        value={value.group}
        onChange={(k: Key | null) => k && String(k) !== value.group && onChange({ ...value, group: String(k), output: undefined, pipeline: undefined, source: s.kind === 'saved' ? { kind: 'saved', id: '' } : s })}
        canSearch
      />
      <RadioGroup name="collect-source" aria-label="Where the Collector reads" layout="horizontal" value={s.kind} onChange={(e) => pick(e.target.value as CollectSource['kind'])}>
        <Radio value="saved">A saved Collector</Radio>
        <Radio value="lake">A Cribl Lake dataset</Radio>
        <Radio value="s3">An S3 bucket</Radio>
      </RadioGroup>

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
          </div>
        </div>
      )}

      {s.kind === 'lake' && (
        <SelectField
          label="Cribl Lake dataset"
          required
          placeholder={lake ? 'Choose a dataset' : 'Loading…'}
          items={(lake ?? []).map((d) => ({ id: d.id, label: d.id, description: d.description }))}
          value={s.dataset || null}
          onChange={(k: Key | null) => k && setSource({ kind: 'lake', dataset: String(k) })}
          canSearch
          appearance={showErr(!s.dataset) || lakeError ? 'danger' : 'default'}
          helperText={lakeError ? `Could not list the Lake datasets (${lakeError}).` : 'The app saves a Cribl Lake Collector for this dataset. No credentials are needed.'}
        />
      )}

      {s.kind === 's3' && (
        <div className="stack-sm">
          <TextField label="Bucket" required value={s.bucket} onChange={(v: string) => setSource({ ...s, bucket: v.trim() })} placeholder="my-archive" appearance={showErr(!s.bucket.trim()) ? 'danger' : 'default'} />
          <TextField
            label="Path"
            value={s.path ?? ''}
            onChange={(v: string) => setSource({ ...s, path: v })}
            placeholder="/firewall/${_time:%Y}/${_time:%m}/${_time:%d}/"
            helperText="With time tokens like ${_time:%Y}/${_time:%m}/${_time:%d}, each chunk lists only its own folders, which makes long replays much faster."
          />
          <TextField label="Region" value={s.region ?? ''} onChange={(v: string) => setSource({ ...s, region: v.trim() || undefined })} placeholder="us-east-1" />
          <TextField
            label="Role to assume (optional)"
            value={s.assumeRoleArn ?? ''}
            onChange={(v: string) => setSource({ ...s, assumeRoleArn: v.trim() || undefined })}
            placeholder="arn:aws:iam::123456789012:role/stream-replay"
            helperText="The Collector signs in with the Workers' own IAM role, and assumes this role when you give one. The app never takes access keys: for keys, save the Collector in Stream and choose A saved Collector."
          />
        </div>
      )}

      {app && ready && (
        <Alert appearance="info" layout="inline" title="The app saves this Collector, then commits and deploys it">
          {`At Start the app saves Collector ${id} in Worker Group ${value.group} (or reuses it when an earlier run saved the same one), commits only that change and deploys ${value.group}. It stops instead if ${value.group} has someone else's changes that a deploy would also make live. The Collector stays for later runs.`}
        </Alert>
      )}
    </div>
  );
}

interface TargetProps {
  value: CollectConfig;
  onChange: (c: CollectConfig) => void;
  showErr: (bad: boolean) => boolean;
}

/** Destinations, for Stream Replay: the group's Routes decide, or straight to one Destination. */
export function CollectTargetPanel({ value, onChange, showErr }: TargetProps) {
  const [info, reload] = useGroup(value.group);
  const direct = value.output !== undefined;
  const outputItems = (info?.outputs ?? []).map((o) => ({ id: o.id, label: o.id, description: o.type === 'cribl_search_engine' ? 'cribl_search_engine (Lakehouse)' : o.type }));
  const pipeline = value.pipeline || PASSTHRU;
  const pipelineItems = [...new Set([PASSTHRU, ...(info?.pipelines ?? []), pipeline])].map((id) => ({ id, label: id, description: id === PASSTHRU ? 'Events unchanged (recommended)' : undefined }));
  return (
    <div className="stack-md">
      <RadioGroup name="collect-target" aria-label="Where Stream sends the events" layout="horizontal" value={direct ? 'output' : 'routes'} onChange={(e) => onChange(e.target.value === 'output' ? { ...value, output: value.output ?? '' } : { ...value, output: undefined, pipeline: undefined })}>
        <Radio value="output">Straight to a Destination</Radio>
        <Radio value="routes">{`Through ${value.group}'s Routes`}</Radio>
      </RadioGroup>
      {direct ? (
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
                helperText={info?.error ? `Could not list the Destinations in ${value.group} (${info.error}).` : 'Any Destination in the group: Cribl Lake, Lakehouse, a SIEM, S3 and so on. The Collector sends to it directly, so the group\'s Routes are left as they are.'}
              />
            </div>
            <Button size="sm" variant="tertiary" leadingIcon={Reload} onClick={reload}>Reload</Button>
          </div>
          <SelectField label="Pipeline" items={pipelineItems} value={pipeline} onChange={(k: Key | null) => k && onChange({ ...value, pipeline: String(k) === PASSTHRU ? undefined : String(k) })} canSearch />
        </div>
      ) : (
        <Text variant="body-sm-normal" color="subtle">
          {`The Collector sends its events into ${value.group}'s Routes, which decide where they go, the same as any other data in that group. Nothing is added to the Routing table.`}
        </Text>
      )}
    </div>
  );
}
