// Stream Replay in New run: what a Collector needs before it can read, checked against Stream and the
// workspace, with the AWS policies to paste and a list-only Check access (shared/stream/collectSetup.ts).
// Read-only: nothing here saves, commits or deploys.
import { Button, Link, Pill, Text, TextField, Toast } from '@capra/core';
import { Copy, Reload } from '@capra/icons';
import { useEffect, useMemo, useRef, useState } from 'react';
import { isBreakersFile } from '../../../shared/stream/breakers';
import { buildCollector, isJobsFile } from '../../../shared/stream/collect';
import { collectorGuide, ROLE_ARN, savedS3, workerRoleArn, type AccessCheck, type CloudIdentity, type GroupCloud, type GuideState, type SavedS3, type SearchS3Source } from '../../../shared/stream/collectSetup';
import { readPreflight } from '../../../shared/stream/streamRouting';
import type { CollectConfig } from '../../../shared/types';
import { api, store } from '../../lib/clients';
import { streamGroupUrl } from '../../lib/criblLinks';
import { errMsg } from '../../../shared/text';
import { useSectionMode } from '../../lib/mode';
import SectionHead, { FixInExpert } from './SectionHead';
import { writeClipboard } from '../../lib/clipboard';
import { quiet } from '../../../shared/app/bestEffort';

const STATE: Record<GuideState, { text: string; appearance: 'success' | 'info' | 'warning' | 'danger' }> = {
  done: { text: 'Ready', appearance: 'success' },
  todo: { text: 'To do', appearance: 'warning' },
  blocked: { text: 'Blocked', appearance: 'danger' },
  info: { text: 'Note', appearance: 'info' },
  checking: { text: 'Checking…', appearance: 'info' },
};

/**
 * The Worker ARN the user confirmed, per group: an AWS principal name, not a secret. 1.3.134: kept in the
 * app's KV store (workerarn/<group>), shared by everyone, instead of the browser's storage.
 */
const ARN_KEY = (group: string) => `workerarn/${group.replace(/[^A-Za-z0-9_.-]/g, '_')}`;

let identity: Promise<CloudIdentity> | undefined;

interface Props {
  value: CollectConfig;
  collectors?: Array<{ id: string; type?: string }>;
  fromSearch?: SearchS3Source;
  /** The run's first chunk, in seconds: the window Check access lists. */
  window: { earliest: number; latest: number };
}

export default function CollectorGuide({ value, collectors, fromSearch, window: win }: Props) {
  const [mode] = useSectionMode('collectorGuide');
  const g = value.group;
  const s = value.source;
  const [cloud, setCloud] = useState<GroupCloud>();
  const [id, setId] = useState<CloudIdentity>();
  const [saved, setSaved] = useState<{ id: string; job?: Record<string, unknown>; s3?: SavedS3 }>();
  const [preflight, setPreflight] = useState<{ uncommittedJobs: string[]; undeployed: string[] }>();
  const [workerArn, setWorkerArn] = useState('');
  useEffect(() => {
    let live = true;
    setWorkerArn('');
    void store.kv.get<string>(ARN_KEY(g)).then((v) => { if (live && typeof v === 'string') setWorkerArn(v); }, () => undefined);
    return () => { live = false; };
  }, [g]);
  const [check, setCheck] = useState<AccessCheck>();
  const [gen, setGen] = useState(0);
  const appSaved = s.kind !== 'saved';
  const savedId = s.kind === 'saved' ? s.id : '';
  const makesRuleset = s.kind !== 'lake' && !!s.newRuleset;

  useEffect(() => {
    let live = true;
    setCloud(undefined);
    api.groupCloud(g).then((c) => live && setCloud(c), () => undefined);
    identity ??= api.cloudIdentity().catch(quiet('CollectorGuide', ({})));
    void identity.then((i) => live && setId(i));
    return () => {
      live = false;
    };
  }, [g, gen]);

  useEffect(() => {
    let live = true;
    setSaved(undefined);
    if (savedId) api.savedCollector(g, savedId).then((job) => live && setSaved({ id: savedId, job, s3: savedS3(job) }), () => live && setSaved({ id: savedId }));
    return () => {
      live = false;
    };
  }, [g, savedId, gen]);

  useEffect(() => {
    let live = true;
    setPreflight(undefined);
    if (appSaved || makesRuleset) readPreflight(api, g).then((p) => live && setPreflight({ uncommittedJobs: p.uncommitted.filter((f) => (appSaved && isJobsFile(f)) || (makesRuleset && isBreakersFile(f))).map((f) => f.slice(`groups/${g}/`.length)), undeployed: p.undeployed.map((f) => f.slice(`groups/${g}/`.length)) }), () => undefined);
    return () => {
      live = false;
    };
  }, [g, appSaved, gen, makesRuleset]);

  // A changed source or group makes an earlier check meaningless.
  const sourceKey = JSON.stringify(s);
  useEffect(() => setCheck(undefined), [g, sourceKey]);

  const arnBad = !!workerArn.trim() && !ROLE_ARN.test(workerArn.trim());
  const steps = useMemo(
    () => collectorGuide({ group: g, cloud, identity: id, workerArn: arnBad ? undefined : workerArn, source: s, collectors, saved: saved?.id === savedId ? saved.s3 : undefined, fromSearch: s.kind === 's3' && s.fromDataset ? fromSearch : undefined, preflight, check, autoCheck: true }),
    [g, cloud, id, workerArn, arnBad, s, collectors, saved, savedId, fromSearch, preflight, check],
  );
  const derived = id ? workerRoleArn(id, g) : undefined;
  const readsS3 = (s.kind === 's3' && !!s.bucket) || !!(saved?.id === savedId && saved.s3?.bucket);
  const showArn = readsS3 && cloud?.provider !== 'azure' && !cloud?.onPrem && !(saved?.s3 && /manual|secret/.test(saved.s3.method ?? ''));
  const job = s.kind === 'saved' ? (saved?.id === savedId ? saved.job : undefined) : (s.kind === 's3' ? !!s.bucket : !!s.dataset) ? buildCollector(s.kind === 's3' ? { ...s, newRuleset: undefined } : s, 'Check access (not saved)') : undefined;
  const blocked = steps.some((x) => x.id === 'group' && x.state === 'blocked');

  const setArn = (v: string) => {
    setWorkerArn(v);
    // Saved as typed (a later read wins); an empty box removes it.
    void (v.trim() ? store.kv.put(ARN_KEY(g), v.trim()) : store.kv.delete(ARN_KEY(g))).catch(quiet('CollectorGuide'));
  };
  const copy = (t: string) => writeClipboard(t).then(() => Toast.success('Copied.'), () => Toast.error('Could not copy.'));
  const runCheck = async () => {
    if (!job) return;
    setCheck({ state: 'running', at: Date.now() });
    setCheck(await api.checkCollectorAccess(g, job, win.earliest, win.latest, { saved: s.kind === 'saved' }).catch((e: unknown) => ({ state: 'failed' as const, at: Date.now(), message: errMsg(e) })));
  };

  // 1.3.119: Check access runs by itself once the source is set (and the saved Collector is read), and
  // again every minute while AWS refuses, so the steps turn Ready once the role is fixed. Expert keeps
  // a Check again button.
  const runRef = useRef(runCheck);
  runRef.current = runCheck;
  const canCheck = !!job && !blocked;
  useEffect(() => {
    if (!canCheck || check) return;
    const t = setTimeout(() => void runRef.current(), 1500);
    return () => clearTimeout(t);
  }, [canCheck, g, sourceKey, !!check]); // eslint-disable-line react-hooks/exhaustive-deps
  const failedAt = check?.state === 'failed' ? check.at : undefined;
  const retries = useRef(0);
  useEffect(() => {
    retries.current = 0;
  }, [g, sourceKey]);
  useEffect(() => {
    if (!failedAt || !canCheck || retries.current >= 15) return;
    const t = setTimeout(() => {
      retries.current += 1;
      void runRef.current();
    }, 60_000);
    return () => clearTimeout(t);
  }, [failedAt, canCheck]);

  if (!steps.length) return null;
  return (
    <div className="panel stack-sm" aria-label="Collector setup">
      <SectionHead id="collectorGuide" help="What the Collector needs before it can read, checked against Stream by itself: Check access lists the first chunk's files once the source is set, and again every minute while AWS refuses. Easy shows each check; Expert adds Check again, the Workers' ARN and the policies to copy." extra={mode === 'expert' ?
        <Button size="sm" variant="tertiary" leadingIcon={Reload} onClick={() => setGen((n) => n + 1)}>Check again</Button> : undefined} />
      <Text variant="body-sm-normal" color="subtle">What the Collector needs before it can read, checked against Stream now. Nothing here changes Stream or AWS.</Text>
      <ol className="guide-steps">
        {steps.map((st, i) => (
          <li key={`${st.id}-${i}`} className="stack-xs">
            <div className="row-tight">
              <Text variant="body-sm-semibold">{st.title}</Text>
              <Pill variant="muted" appearance={STATE[st.state].appearance} inline>{STATE[st.state].text}</Pill>
            </div>
            <Text variant="body-sm-normal">{st.text}</Text>
            {st.more?.map((m) => <Text key={m} variant="body-sm-normal" color="subtle">{m}</Text>)}
            {st.id === 'identity' && showArn && mode === 'expert' && (
              <TextField
                label="Worker ARN for this group"
                value={workerArn}
                onChange={setArn}
                placeholder={derived ?? 'arn:aws:iam::123456789012:role/main-default'}
                appearance={arnBad ? 'danger' : 'default'}
                helperText={arnBad ? 'That isn\'t an IAM role ARN (arn:aws:iam::<account>:role/<name>).' : 'Optional. Paste it from Cribl.Cloud, Access > Trust, when it differs from the one shown. Kept in the app for this group.'}
              />
            )}
            {st.code && (mode === 'expert' || st.state !== 'done') && (
              <div className="stack-xs">
                <div className="row-tight">
                  <Text variant="body-sm-normal" color="subtle">{st.code.label}</Text>
                  <Button size="sm" variant="tertiary" leadingIcon={Copy} onClick={() => void copy(st.code!.text)}>Copy</Button>
                </div>
                <div className="mono" tabIndex={0} role="region" aria-label={st.code.label}>{st.code.text}</div>
              </div>
            )}
            {st.id === 'check' && (
              <div className="row-tight">
                {mode === 'expert' && <Button size="sm" variant="secondary" pending={check?.state === 'running'} disabled={!job || blocked} onClick={() => void runCheck()}>{check ? 'Check again' : 'Check access'}</Button>}
                {check && check.state !== 'running' && <Text variant="body-sm-normal" color="subtle">{`Checked by itself at ${new Date(check.at).toLocaleTimeString()}.`}</Text>}
              </div>
            )}
            {st.id === 'collector' && st.state === 'blocked' && <Link href={streamGroupUrl(g)} isExternal>{`Open Worker Group ${g} in Stream`}</Link>}
          </li>
        ))}
      </ol>
      <FixInExpert id="collectorGuide" problems={arnBad ? ['The Worker ARN isn\'t an IAM role ARN.'] : []} />
    </div>
  );
}
