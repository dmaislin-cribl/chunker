// Stream Replay in New run (1.3.91): how the Collector cuts files into events. Pick the group's Event
// Breaker rulesets for a Collector the app saves, see which a saved Collector uses, get a suggestion
// for data like CloudTrail (one JSON object with a Records array per file), and check a sample before
// Start: a Preview run, which sends nothing, captured before any pipeline (shared/api.ts sampleCollect).
// Read-only toward Stream: the app never creates or changes a ruleset.
import { Alert, Button, Collapse, Link, Radio, RadioGroup, SelectField, Text, TextField, Toast, type Key } from '@capra/core';
import { useEffect, useMemo, useState } from 'react';
import { appRulesetId, ruleLimit, breakerAdvice, guessData, keepWholeText, RULESETS_PLACE, rulesetSpecProblem, rulesetSummary, sampleVerdict, sampleWindow, SAMPLE_WINDOWS, savedRulesets, splitPreview, type BreakerRuleset, type SampleVerdict, type SampleWindowKey } from '../../../shared/breakers';
import { SAMPLE_EVENTS, SAMPLE_SECONDS, type SampleLogLine } from '../../../shared/api';
import { collectErrorAdvice, savedS3 } from '../../../shared/collectSetup';
import { buildCollector, LAKE_RULESET, needsLakeRuleset } from '../../../shared/collect';
import type { SearchS3Source } from '../../../shared/collectSetup';
import type { AppRulesetSpec, CollectConfig, CollectSource } from '../../../shared/types';
import { api } from '../../lib/clients';
import { streamGroupUrl } from '../../lib/criblLinks';
import { writeClipboard } from '../../lib/clipboard';
import { errMsg } from '../../../shared/text';

const cache = new Map<string, Promise<BreakerRuleset[] | undefined>>();
function rulesetsOf(group: string, fresh = false): Promise<BreakerRuleset[] | undefined> {
  if (fresh) cache.delete(group);
  let p = cache.get(group);
  if (!p) {
    p = api.streamBreakers(group).catch(() => undefined);
    cache.set(group, p);
  }
  return p;
}

interface Props {
  value: CollectConfig;
  onSource: (s: CollectSource) => void;
  fromSearch?: SearchS3Source;
  /** The first chunk (seconds): the sample's default window. */
  window: { earliest: number; latest: number };
}

type Sample = { state: 'running' } | { state: 'done'; at: number; verdict: SampleVerdict; shown: string[]; split?: number } | { state: 'failed'; at: number; message: string };

export default function EventBreakers({ value, onSource, fromSearch, window: win }: Props) {
  const g = value.group;
  const s = value.source;
  const [rulesets, setRulesets] = useState<{ group: string; list?: BreakerRuleset[] }>();
  const [gen, setGen] = useState(0);
  const [savedJob, setSavedJob] = useState<{ id: string; job?: Record<string, unknown> }>();
  const [sample, setSample] = useState<Sample>();
  const [winKey, setWinKey] = useState<SampleWindowKey>('chunk');
  const [log, setLog] = useState<SampleLogLine[]>([]);
  const savedId = s.kind === 'saved' ? s.id : '';

  useEffect(() => {
    let live = true;
    void rulesetsOf(g, gen > 0).then((list) => live && setRulesets({ group: g, list }));
    return () => {
      live = false;
    };
  }, [g, gen]);
  useEffect(() => {
    let live = true;
    if (savedId) api.savedCollector(g, savedId).then((job) => live && setSavedJob({ id: savedId, job }), () => live && setSavedJob({ id: savedId }));
    return () => {
      live = false;
    };
  }, [g, savedId]);
  const sourceKey = JSON.stringify(s);
  useEffect(() => {
    setSample(undefined);
    setLog([]);
  }, [g, sourceKey]);

  const list = rulesets?.group === g ? rulesets.list : undefined;
  const loaded = rulesets?.group === g;
  const job = savedJob?.id === savedId ? savedJob.job : undefined;
  const selected = s.kind === 's3' ? (s.breakerRulesets ?? []) : s.kind === 'saved' ? savedRulesets(job) : [];
  const hints = s.kind === 's3'
    ? { bucket: s.bucket, path: s.path, name: s.fromDataset || undefined, types: s.fromDataset && fromSearch?.datasetId === s.fromDataset ? fromSearch.types : undefined }
    : s.kind === 'saved' ? { name: s.id, bucket: (job?.collector as any)?.conf?.bucket, path: (job?.collector as any)?.conf?.path } : {};
  const making = s.kind === 's3' ? s.newRuleset : undefined;
  const advice = useMemo(() => (loaded && s.kind !== 'lake' ? breakerAdvice({ group: g, selected, rulesets: list, saved: s.kind === 'saved', making: !!making, keepWhole: s.kind === 's3' && !!s.keepWhole, ...hints }) : []), [loaded, g, list, sourceKey, job]); // eslint-disable-line react-hooks/exhaustive-deps

  if (s.kind === 'lake') return null;
  if (s.kind === 'saved' && !s.id) return null;
  if (s.kind === 's3' && !s.bucket) return null;

  const setRules = (ids: string[]) => {
    if (s.kind !== 's3') return;
    // Stream tries the rulesets in order: keep the order they were picked in.
    const keep = (s.breakerRulesets ?? []).filter((r) => ids.includes(r));
    const add = ids.filter((r) => !keep.includes(r));
    const next = [...keep, ...add];
    onSource({ ...s, breakerRulesets: next.length ? next : undefined });
  };
  const setMaking = (spec: AppRulesetSpec | undefined) => {
    if (s.kind !== 's3') return;
    const { newRuleset: _n, ...rest } = s;
    onSource(spec ? { ...rest, newRuleset: spec } : rest);
  };
  // 1.3.94: arrays inside files (CloudTrail's Records) can be split at ingest or kept whole, to unroll in
  // Search with mv-expand and compare. Kept whole drops the app's ruleset and any picked JSON Array rule.
  const keepWhole = s.kind === 's3' && !!s.keepWhole;
  const guess = s.kind === 's3' ? guessData(hints) : undefined;
  const arrayField = making?.arrayField ?? (guess?.kind === 'cloudtrail' ? 'Records' : sample?.state === 'done' ? sample.verdict.array?.field : undefined);
  const showArrays = s.kind === 's3' && (!!arrayField || keepWhole);
  const setArrays = (whole: boolean) => {
    if (s.kind !== 's3') return;
    if (!whole) {
      const { keepWhole: _k, ...rest } = s;
      onSource(rest);
      return;
    }
    const { newRuleset: _n, ...rest } = s;
    const splits = (id: string) => !!list?.find((r) => r.id === id)?.rules.some((x) => x.type === 'json_array' && !x.disabled);
    const kept = (s.breakerRulesets ?? []).filter((id) => !splits(id));
    onSource({ ...rest, keepWhole: true, breakerRulesets: kept.length ? kept : undefined });
  };
  const makingProblem = making ? rulesetSpecProblem(making) : undefined;
  const items = (list ?? []).map((r) => ({ id: r.id, label: r.id, description: rulesetSummary(r) }));
  const missing = selected.filter((r) => list && !list.some((x) => x.id === r));
  // The ruleset the app would make isn't in Stream yet, so the sample runs without it and the app
  // works out what it would do to the events (splitPreview).
  const sampleJob = s.kind === 'saved' ? job : buildCollector(s.kind === 's3' ? { ...s, newRuleset: undefined } : s, 'Sample check (not saved)');
  const timeTokens = s.kind === 's3' ? /\$\{_time:/.test(s.path ?? '') : /\$\{_time:/.test(String((job?.collector as any)?.conf?.path ?? ''));
  const runSample = async () => {
    if (!sampleJob) return;
    const w = sampleWindow(winKey, win, Math.floor(Date.now() / 1000));
    setSample({ state: 'running' });
    setLog([]);
    const lines: SampleLogLine[] = [];
    const onLog = (l: SampleLogLine) => {
      lines.push(l);
      setLog([...lines]);
    };
    onLog({ ms: 0, step: 'window', text: `${w.label}: ${new Date(w.earliest * 1000).toISOString()} to ${new Date(w.latest * 1000).toISOString()} (earliest ${w.earliest}, latest ${w.latest}).`, level: 'info' });
    try {
      const r = await api.sampleCollect(g, sampleJob, w.earliest, w.latest, { saved: s.kind === 'saved', onLog });
      const s3 = savedS3(sampleJob);
      const verdict = sampleVerdict(r.events, { selected: selected.length || !job || !needsLakeRuleset(job) ? selected : [LAKE_RULESET], group: g, maxEvents: SAMPLE_EVENTS, keepWhole: s.kind === 's3' && !!s.keepWhole, job: r.job, errors: r.errors, advice: collectErrorAdvice(r.errors ?? r.job?.reason, { group: g, bucket: s3?.bucket, roleArn: s3?.roleArn }), windowLabel: w.label.toLowerCase(), limit: s.kind === 's3' ? ruleLimit(selected, list, !!making) : undefined });
      const split = making ? splitPreview(r.events, making) : undefined;
      setSample({ state: 'done', at: Date.now(), verdict, ...(split !== undefined ? { split } : {}), shown: r.events.slice(0, 3).map((e) => (typeof e._raw === 'string' ? e._raw : JSON.stringify(e)).slice(0, 400)) });
    } catch (e) {
      setSample({ state: 'failed', at: Date.now(), message: errMsg(e) });
    }
  };
  const logText = log.map((l) => `+${(l.ms / 1000).toFixed(1)}s  ${l.step.padEnd(8)}${l.level === 'info' ? '' : ` [${l.level}]`}  ${l.text}`).join('\n');

  return (
    <div className="panel stack-sm" aria-label="Event breaking">
      <Text variant="heading-sm">Event breaking</Text>
      <Text variant="body-sm-normal" color="subtle">
        {`How the Collector cuts each file into events. Without a ruleset, Stream cuts on new lines and splits anything over 51,200 bytes. Rulesets are made in ${RULESETS_PLACE} (Worker Group ${g}); the app picks them, or makes one JSON Array ruleset of its own.`}
      </Text>
      {showArrays && (
        <div className="stack-xs">
          <Text variant="body-sm-semibold">{`Records in an array${arrayField ? ` (${arrayField})` : ''}`}</Text>
          <RadioGroup name="breaker-arrays" aria-label="Records in an array" value={keepWhole ? 'whole' : 'split'} onChange={(e) => setArrays(e.target.value === 'whole')}>
            <Radio value="split">One event per record: split the array at ingest</Radio>
            <Radio value="whole">Keep each file whole: Cribl&apos;s default breaking, unroll in Search with mv-expand</Radio>
          </RadioGroup>
          {keepWhole && <Text variant="body-sm-normal" color="subtle">{keepWholeText(arrayField ?? 'Records')}</Text>}
        </div>
      )}
      {s.kind === 's3' && (
        <SelectField
          label="Event Breaker rulesets"
          selectionMode="multiple"
          canSearch
          showSelectAllButton={false}
          placeholder={loaded ? (list ? 'Stream\'s default (none picked)' : 'Couldn\'t list the rulesets') : 'Loading…'}
          items={items}
          value={selected.filter((r) => items.some((i) => i.id === r))}
          onChange={(keys: Set<Key>) => setRules([...keys].map(String))}
          helperText={loaded && !list ? `Could not list ${g}'s Event Breaker rulesets; the Collector uses Stream's default.` : selected.length > 1 ? `Stream tries them in this order: ${selected.join(', ')}. In each, the first rule whose condition matches the file wins.` : 'Stream tries each ruleset\'s rules in order; the first whose condition matches the file wins, else the default.'}
        />
      )}
      {s.kind === 's3' && making && (
        <div className="panel stack-sm" aria-label="Ruleset the app makes">
          <div className="row-between">
            <Text variant="body-sm-semibold">{`Ruleset the app makes: ${appRulesetId(making)}`}</Text>
            <Button size="sm" variant="tertiary" onClick={() => setMaking(undefined)}>Don&apos;t make it</Button>
          </div>
          <div className="row-end">
            <div className="grow"><TextField label="Array field" required value={making.arrayField} onChange={(v: string) => setMaking({ ...making, arrayField: v.trim() })} appearance={makingProblem && /array/.test(makingProblem) ? 'danger' : 'default'} helperText="Each item of this array becomes one event (CloudTrail: Records)." /></div>
            <div className="grow"><TextField label="Time field (optional)" value={making.timeField ?? ''} onChange={(v: string) => setMaking({ ...making, timeField: v.trim() || undefined })} appearance={makingProblem && /time/.test(makingProblem) ? 'danger' : 'default'} helperText="A field of each item that holds its time (CloudTrail: eventTime)." /></div>
          </div>
          {makingProblem && <Text variant="body-sm-normal" color="attention">{makingProblem}</Text>}
          <Text variant="body-sm-normal" color="subtle">{`One JSON Array rule that applies to every file this Collector reads. At Start the app saves it in ${g} with the Collector, then commits only those two files (breakers.yml and jobs.yml) and deploys ${g}. Anything else uncommitted in ${g} stays as it is. If someone else has uncommitted changes in those files, or commits not deployed yet, the run waits on hold instead of taking them along, and carries on by itself once they are committed or deployed.`}</Text>
        </div>
      )}
      {s.kind === 's3' && !making && !keepWhole && (
        <div><Button size="sm" variant="tertiary" onClick={() => setMaking({ arrayField: 'Records', timeField: 'eventTime' })}>Make a JSON Array ruleset…</Button></div>
      )}
      {s.kind === 'saved' && job && (
        <Text variant="body-sm-normal">{selected.length ? `Collector ${s.id} breaks events with ${selected.join(', ')}.` : `Collector ${s.id} uses Stream's default event breaking (no ruleset).`} The app doesn't change a saved Collector: change its Event Breakers in Stream.</Text>
      )}
      {missing.length > 0 && <Alert appearance="warning" layout="inline" title="Ruleset not in this group">{`${g} has no ruleset named ${missing.join(', ')}, so Stream skips it.`}</Alert>}
      {advice.map((a) => (
        <Alert key={a.text} appearance={a.level} layout="inline" title={a.add ? 'Suggested ruleset' : 'Event breaking'}>
          <div className="stack-xs">
            <span>{a.text}</span>
            {(a.add || a.make) && (
              <div className="row-tight">
                {a.make && a.preferMake && <Button size="sm" variant="secondary" onClick={() => setMaking(a.make)}>{`Make ${appRulesetId(a.make)}`}</Button>}
                {a.add && <Button size="sm" variant={a.preferMake ? 'tertiary' : 'secondary'} onClick={() => setRules([...selected, ...a.add!])}>{`Use ${a.add.join(', ')}`}</Button>}
                {a.make && !a.preferMake && <Button size="sm" variant={a.add ? 'tertiary' : 'secondary'} onClick={() => setMaking(a.make)}>{`Make ${appRulesetId(a.make)}`}</Button>}
              </div>
            )}
          </div>
        </Alert>
      ))}
      <div className="row-end">
        <div className="grow">
          <SelectField
            label="Sample window"
            items={SAMPLE_WINDOWS.map((o) => ({ id: o.key, label: o.label, description: o.description }))}
            value={winKey}
            onChange={(k: Key | null) => k && setWinKey(String(k) as SampleWindowKey)}
            helperText={winKey === 'all' && timeTokens ? 'All time: the path has time folders, so Stream lists them from the oldest. On a big bucket that takes a while; the sample still stops after 20 seconds.' : 'The time range the Preview reads. Widen it when the first chunk has no files.'}
          />
        </div>
        <div className="row-tight">
          <Button size="sm" variant="secondary" pending={sample?.state === 'running'} disabled={!sampleJob} onClick={() => void runSample()}>Check a sample</Button>
          <Button size="sm" variant="tertiary" onClick={() => setGen((n) => n + 1)}>Reload rulesets</Button>
          <Link href={streamGroupUrl(g)} isExternal>{`Open ${g} in Stream`}</Link>
        </div>
      </div>
      <Text variant="body-sm-normal" color="subtle">{`Check a sample runs the Collector in Preview over the sample window, as Stream's Run > Preview does: it sends nothing anywhere. The app starts a capture, resumes the job (Stream starts Preview jobs paused), keeps up to ${SAMPLE_EVENTS} events for at most ${SAMPLE_SECONDS} seconds, then stops the job.`}</Text>
      {sample?.state === 'failed' && <Alert appearance="danger" layout="inline" title="The sample check didn't run">{sample.message}</Alert>}
      {sample?.state === 'done' && (
        <Alert appearance={sample.verdict.level} layout="inline" title={sample.verdict.headline}>
          <div className="stack-xs">
            {sample.verdict.lines.map((l) => <span key={l}>{l}</span>)}
            {making && sample.split !== undefined && <span>{`The ruleset the app makes at Start isn't in Stream yet, so this sample ran without it. With it, these would be ${sample.split.toLocaleString('en-US')} events, one per item of ${making.arrayField}.`}</span>}
            {sample.shown.map((t, i) => <div key={i} className="mono" tabIndex={0} role="region" aria-label={`Sample event ${i + 1}`}>{t}{t.length >= 400 ? '…' : ''}</div>)}
          </div>
        </Alert>
      )}
      {log.length > 0 && (
        <Collapse
          title={`Debug log (${log.length} ${log.length === 1 ? 'step' : 'steps'})`}
          headingLevel={4}
          headerTrailingContentSlot={<Button size="sm" variant="tertiary" onClick={() => writeClipboard(logText).then(() => Toast.success('Copied the debug log.'), () => Toast.error('Could not copy.'))}>Copy</Button>}
        >
          <div className="stack-xs">
            <Text variant="body-sm-normal" color="subtle">Each call the sample check made and what Stream answered. Secrets and External IDs are hidden.</Text>
            <div className="mono sample-log" tabIndex={0} role="log" aria-label="Sample check debug log">
              {log.map((l, i) => (
                <div key={i} className={`sample-log-${l.level}`}>{`+${(l.ms / 1000).toFixed(1)}s  ${l.step}  ${l.text}`}</div>
              ))}
            </div>
          </div>
        </Collapse>
      )}
    </div>
  );
}
