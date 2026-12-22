// Create Collector (1.3.113): saves a kept chunker_<name> Collector in a Worker Group, outside any run,
// from a Cribl Search S3 provider (its region and role, a bucket typed or taken from one of its
// datasets), an S3 bucket, or a Cribl Lake dataset. Commits and deploys only its own files on the press;
// the dialog lists exactly what that does first. Never access keys.
import { Alert, Button, Modal, Radio, RadioGroup, SelectField, Text, TextField, Toast, type Key } from '@capra/core';
import { showInModal } from '../../lib/stepFlow';
import { useEffect, useMemo, useState } from 'react';
import { listedDataset } from '../../../shared/ids';
import { createCollector, createProblems, describeCreate, namedCollectorId, providerAuthText, sourceFromProvider, type CreateCollectorSpec, type CreateResult, type S3Provider } from '../../../shared/stream/collectorCreate';
import type { SearchS3Source } from '../../../shared/stream/collectSetup';
import type { CollectSource } from '../../../shared/types';
import { errMsg } from '../../../shared/text';
import { api, store } from '../../lib/clients';
import { currentUser } from '../../lib/env';
import { quiet } from '../../../shared/app/bestEffort';
import { reads } from '../../lib/criblData';

type From = 'provider' | 's3' | 'lake';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  /** The group to create it in; with `groups`, the user can pick another. */
  group: string;
  groups?: Array<{ id: string; label: string }>;
  lakeId?: string;
  /** Settings to start from (New run's current S3 or Lake source). */
  initial?: Exclude<CollectSource, { kind: 'saved' }>;
  onCreated?: (id: string, group: string) => void;
}

export default function CreateCollectorModal({ isOpen, onClose, group: group0, groups, lakeId = 'default', initial, onCreated }: Props) {
  const [group, setGroup] = useState(group0);
  const [from, setFrom] = useState<From>('provider');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [providers, setProviders] = useState<S3Provider[]>();
  const [provErr, setProvErr] = useState<string>();
  const [providerId, setProviderId] = useState<string>();
  const [dataset, setDataset] = useState<string>();
  const [dsSource, setDsSource] = useState<SearchS3Source>();
  const [s3, setS3] = useState<Extract<CollectSource, { kind: 's3' }>>({ kind: 's3', bucket: '' });
  const [lake, setLake] = useState<Array<{ id: string; description?: string }>>();
  const [lakeDs, setLakeDs] = useState('');
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<CreateResult>();

  useEffect(() => {
    if (!isOpen) return;
    setGroup(group0);
    setTried(false);
    setResult(undefined);
    if (initial?.kind === 'lake') {
      setFrom('lake');
      setLakeDs(initial.dataset);
    } else if (initial?.kind === 's3') {
      setFrom('s3');
      setS3(initial);
    }
    if (!providers) api.searchS3Providers().then(setProviders, (e: unknown) => setProvErr(errMsg(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || from !== 'lake' || lake) return;
    reads.lakeDatasets(lakeId).then((ds) => setLake(ds.filter((d) => listedDataset(d.id) && !d.deletionStartedAt)), () => setLake([]));
  }, [isOpen, from, lake, lakeId]);

  const provider = providers?.find((p) => p.id === providerId);
  const auth = provider ? providerAuthText(provider.auth) : undefined;

  // A dataset of the provider gives the bucket, path and region; the provider gives the role.
  const pickDataset = async (id: string) => {
    setDataset(id);
    const raw = (await api.searchS3Datasets().catch(quiet('CreateCollectorModal', []))).find((d) => d.id === id);
    if (!raw || !provider) return;
    const src = await api.searchS3Source(raw).catch(quiet('CreateCollectorModal'));
    setDsSource(src);
    const loc = src?.locations[0];
    if (loc) setS3(sourceFromProvider(provider, loc.bucket, loc.path, loc.region));
    if (!name) setName(id);
  };
  const pickProvider = (id: string) => {
    setProviderId(id);
    setDataset(undefined);
    setDsSource(undefined);
    const p = providers?.find((x) => x.id === id);
    if (p) setS3(sourceFromProvider(p, s3.bucket, s3.path, s3.region));
  };

  const source: Exclude<CollectSource, { kind: 'saved' }> = from === 'lake' ? { kind: 'lake', dataset: lakeDs } : s3;
  const spec: CreateCollectorSpec = { group, name, description, source, from: from === 'provider' && provider ? `Cribl Search provider ${provider.id}${dataset ? ` (dataset ${dataset})` : ''}` : from === 'lake' ? `Cribl Lake dataset ${lakeDs}` : undefined };
  const problems = useMemo(() => [...createProblems(spec), ...(from === 'provider' && !provider ? ['Choose a Cribl Search S3 provider.'] : []), ...(auth && !auth.usable ? [auth.text] : [])], [spec, from, provider, auth]); // eslint-disable-line react-hooks/exhaustive-deps
  const id = namedCollectorId(name);

  async function create() {
    setTried(true);
    if (problems.length) { showInModal('[data-step-problems]', `${problems.length} ${problems.length === 1 ? 'thing' : 'things'} to fix.`); return; }
    setSaving(true);
    try {
      const holder = `create-${Date.now().toString(36)}`;
      const r = await createCollector(api, spec, {
        kv: store.kv, by: (await currentUser()) ?? 'user', now: () => Date.now(),
        lock: async (n, ttl) => ((await store.acquireLease(n, holder, ttl)) ? () => store.releaseLease(n, holder) : undefined),
      });
      setResult(r);
      if (r.error) Toast.error(`Could not create the Collector: ${r.error}`);
      else if (!r.hold) {
        Toast.success(r.deployed ? `Collector ${r.id} is saved, committed and deployed in ${group}.` : `Collector ${r.id} is saved in ${group}${r.commit ? ' and committed' : ''}.`);
        onCreated?.(r.id, group);
        onClose();
      }
    } catch (e) {
      Toast.error(`Could not create the Collector: ${errMsg(e)}`);
    } finally {
      setSaving(false);
    }
  }

  const s3Fields = (
    <div className="stack-sm">
      <TextField label="Bucket" required value={s3.bucket} onChange={(v: string) => setS3({ ...s3, bucket: v.trim() })} placeholder="my-archive" appearance={tried && !s3.bucket.trim() ? 'danger' : 'default'} />
      <TextField label="Path" value={s3.path ?? ''} onChange={(v: string) => setS3({ ...s3, path: v || undefined })} placeholder="/firewall/${_time:%Y}/${_time:%m}/${_time:%d}/" helperText="With time tokens like ${_time:%Y}/${_time:%m}/${_time:%d}, each run lists only its own folders." />
      <TextField label="Region" value={s3.region ?? ''} onChange={(v: string) => setS3({ ...s3, region: v.trim() || undefined })} placeholder="us-east-1" />
      {from === 's3' && (
        <>
          <TextField label="Role to assume (optional)" value={s3.assumeRoleArn ?? ''} onChange={(v: string) => setS3({ ...s3, assumeRoleArn: v.trim() || undefined })} placeholder="arn:aws:iam::123456789012:role/stream-replay" helperText="The Collector signs in with the Workers' own IAM role, and assumes this one when given. Never access keys." />
          {s3.assumeRoleArn && <TextField label="External ID (optional)" value={s3.externalId ?? ''} onChange={(v: string) => setS3({ ...s3, externalId: v.trim() || undefined })} />}
        </>
      )}
    </div>
  );

  return (
    <Modal
      isOpen={isOpen}
      size="lg"
      title="Create Collector"
      onIsOpenChange={(o) => !o && onClose()}
      onClose={onClose}
      footer={
        <Modal.FooterActions>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="primary" pending={saving} onClick={() => void create()}>{id ? `Create ${id}` : 'Create Collector'}</Button>
        </Modal.FooterActions>
      }
    >
      <div className="stack-md">
        <Text variant="body-md-normal">
          Saves a Collector in Cribl Stream that any run can use later (choose it under A saved Collector). Chunker names it chunker_ and your name, and keeps it: no cleanup rule removes it.
        </Text>
        <div className="field-pair">
          {groups ? (
            <SelectField label="Worker Group" required items={groups} value={group} onChange={(k: Key | null) => k && setGroup(String(k))} canSearch />
          ) : (
            <TextField label="Worker Group" value={group} readOnly />
          )}
          <TextField
            label="Name"
            required
            value={name}
            onChange={setName}
            placeholder="cloudtrail_prod"
            appearance={tried && !id ? 'danger' : 'default'}
            helperText={id ? `Saved as ${id}.` : 'Letters, digits, _ or -. Chunker adds chunker_.'}
          />
        </div>
        <RadioGroup name="create-from" aria-label="Start from" layout="horizontal" value={from} onChange={(e) => setFrom(e.target.value as From)}>
          <Radio value="provider">A Cribl Search S3 provider</Radio>
          <Radio value="s3">An S3 bucket</Radio>
          <Radio value="lake">A Cribl Lake dataset</Radio>
        </RadioGroup>

        {from === 'provider' && (
          <div className="stack-sm">
            <SelectField
              label="Cribl Search S3 provider"
              required
              placeholder={providers ? (providers.length ? 'Choose a provider' : 'No S3 providers in Cribl Search') : 'Loading…'}
              items={(providers ?? []).map((p) => ({ id: p.id, label: p.id, description: [p.region, providerAuthText(p.auth).usable ? (p.auth.kind === 'role' ? 'assumes a role' : 'Workers\' role') : 'access keys: can\'t be copied', p.datasets.length ? `${p.datasets.length} dataset${p.datasets.length === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ') }))}
              value={providerId ?? null}
              onChange={(k: Key | null) => k && pickProvider(String(k))}
              canSearch
              appearance={(tried && !provider) || provErr ? 'danger' : 'default'}
              helperText={provErr ? `Could not read Cribl Search's providers (${provErr}).` : 'Chunker copies only its region and how it signs in (its role and External ID). Access keys are never read or copied.'}
            />
            {auth && (
              <Alert appearance={auth.usable ? 'info' : 'warning'} layout="inline" title={auth.usable ? 'How the Collector signs in' : 'This provider can\'t be copied'}>
                <Text variant="body-sm-normal">{auth.text}</Text>
              </Alert>
            )}
            {provider && auth?.usable && (
              <>
                <SelectField
                  label="Bucket and path from one of its datasets (optional)"
                  placeholder={provider.datasets.length ? 'Choose a dataset, or type the bucket below' : 'No datasets use it: type the bucket below'}
                  items={provider.datasets.map((d) => ({ id: d, label: d }))}
                  value={dataset ?? null}
                  onChange={(k: Key | null) => k && void pickDataset(String(k))}
                  canSearch
                  disabled={!provider.datasets.length}
                />
                {dsSource && dsSource.notes.length > 0 && <Text variant="body-sm-normal" color="subtle">{dsSource.notes.join(' ')}</Text>}
                {s3Fields}
              </>
            )}
          </div>
        )}
        {from === 's3' && s3Fields}
        {from === 'lake' && (
          <SelectField
            label="Cribl Lake dataset"
            required
            placeholder={lake ? 'Choose a dataset' : 'Loading…'}
            items={(lake ?? []).map((d) => ({ id: d.id, label: d.id, description: d.description }))}
            value={lakeDs || null}
            onChange={(k: Key | null) => { if (!k) return; setLakeDs(String(k)); if (!name) setName(String(k)); }}
            canSearch
            appearance={tried && !lakeDs ? 'danger' : 'default'}
            helperText="A Cribl Lake Collector needs no credentials."
          />
        )}
        <TextField label="Description (optional)" value={description} onChange={setDescription} placeholder={spec.from ? `Made in Chunker from ${spec.from}.` : 'Made in Chunker.'} />

        {result?.hold && (
          <Alert appearance="warning" layout="inline" title="Nothing was saved">
            <Text variant="body-sm-normal">{result.hold}</Text>
          </Alert>
        )}
        {tried && problems.length > 0 && (
          <div data-step-problems><Alert appearance="danger" layout="inline" title="Before it can be created">
            <ul className="tight-list">{problems.map((p) => <li key={p}><Text variant="body-sm-normal">{p}</Text></li>)}</ul>
          </Alert></div>
        )}
        {!problems.length && (
          <Alert appearance="info" layout="inline" title="Create does this">
            <ul className="tight-list">{describeCreate(spec).map((l) => <li key={l}><Text variant="body-sm-normal">{l}</Text></li>)}</ul>
          </Alert>
        )}
      </div>
    </Modal>
  );
}
