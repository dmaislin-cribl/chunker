// Stream Replay in New run (1.3.91): how the Collector cuts files into events. Pick the group's Event
// Breaker rulesets for a Collector the app saves, see which a saved Collector uses, get a suggestion
// for data like CloudTrail (one JSON object with a Records array per file), and check a sample before
// Start: a Preview run, which sends nothing, captured before any pipeline (shared/api.ts sampleCollect).
// Read-only toward Stream, except Test with the new ruleset (1.3.115): on the user's confirmed press it
// saves the app's own ruleset, commits only breakers.yml and deploys, so the sample can use it.
import { Alert, Button, Checkbox, Collapse, Link, Modal, Radio, RadioGroup, SelectField, Text, TextField, Toast, type Key } from '@capra/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { appRulesetId, applyAuto, autoRuleset, copyRuleset, declineAuto, isShippedRuleset, ownRuleset, rulesetWhat, isRestarting, ruleLimit, breakerAdvice, guessData, keepWholeText, RULESETS_PLACE, rulesetSpecProblem, rulesetSummary, sampleVerdict, sampleWindow, SAMPLE_WINDOWS, savedRulesets, splitPreview, type BreakerRuleset, type SampleVerdict, type SampleWindowKey } from '../../../shared/stream/breakers';
import { SAMPLE_EVENTS, SAMPLE_SECONDS, type SampleLogLine } from '../../../shared/api';
import { holdSample, sampleKey } from '../../lib/lastSample';
import { collectErrorAdvice, savedS3 } from '../../../shared/stream/collectSetup';
import { buildCollector, LAKE_RULESET, needsLakeRuleset } from '../../../shared/stream/collect';
import type { SearchS3Source } from '../../../shared/stream/collectSetup';
import type { AppRulesetSpec, CollectConfig, CollectSource } from '../../../shared/types';
import { api, store } from '../../lib/clients';
import { currentUser } from '../../lib/env';
import { confirmDanger } from '../../lib/confirm';
import { describeSampleRuleset, saveSampleRuleset, waitGroupLive } from '../../../shared/stream/sampleRuleset';
import { cleanupGroup, type CleanupCtx } from '../../../shared/stream/streamObjects';
import { streamGroupUrl } from '../../lib/criblLinks';
import { writeClipboard } from '../../lib/clipboard';
import { errMsg } from '../../../shared/text';
import { useSectionMode } from '../../lib/mode';
import { EventList } from '../EventList';
import SectionHead, { FixInExpert, KeptFromExpert } from './SectionHead';
import { fmtNum } from '../../lib/format';
import { quiet } from '../../../shared/app/bestEffort';

const cache = new Map<string, Promise<BreakerRuleset[] | undefined>>();
function rulesetsOf(group: string, fresh = false): Promise<BreakerRuleset[] | undefined> {
  if (fresh) cache.delete(group);
  let p = cache.get(group);
  if (!p) {
    p = api.streamBreakers(group).catch(quiet('EventBreakers'));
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

/** 1.3.123: sample events listed under the check (up to this many), in Easy and Expert. */
const SHOWN_EVENTS = 50;
type Sample = { state: 'running' } | { state: 'done'; at: number; verdict: SampleVerdict; events: Record<string, unknown>[]; split?: number; withRuleset?: string } | { state: 'failed'; at: number; message: string };

export default function EventBreakers({ value, onSource, fromSearch, window: win }: Props) {
  const g = value.group;
  const s = value.source;
  const [rulesets, setRulesets] = useState<{ group: string; list?: BreakerRuleset[] }>();
  const [gen, setGen] = useState(0);
  const [savedJob, setSavedJob] = useState<{ id: string; job?: Record<string, unknown> }>();
  const [sample, setSample] = useState<Sample>();
  const [mode] = useSectionMode('breaking');
  const expert = mode === 'expert';
  const [winKey, setWinKey] = useState<SampleWindowKey>('chunk');
  const [log, setLog] = useState<SampleLogLine[]>([]);
  const [ignoreTime, setIgnoreTime] = useState(false);
  const [confirmTest, setConfirmTest] = useState(false);
  const [tested, setTested] = useState<{ group: string; id: string; commit?: string }>();
  const [removing, setRemoving] = useState(false);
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
  // The sample stays when only the app's ruleset changes (the app chooses it from the sample itself).
  const sampleKeyOf = JSON.stringify({ ...s, newRuleset: undefined, noAutoRuleset: undefined });
  useEffect(() => {
    setSample(undefined);
    setLog([]);
  }, [g, sampleKeyOf]);

  const list = rulesets?.group === g ? rulesets.list : undefined;
  const loaded = rulesets?.group === g;
  const job = savedJob?.id === savedId ? savedJob.job : undefined;
  const own = s.kind === 'saved' ? savedRulesets(job) : [];
  // 1.3.118: a saved Collector's run can use other rulesets than its own (its body only; Stream keeps the saved one).
  const forRun = s.kind === 'saved' && (!!s.breakerRulesets || !!s.newRuleset);
  const selected = s.kind === 's3' ? (s.breakerRulesets ?? []) : s.kind === 'saved' ? (s.breakerRulesets ?? (s.newRuleset ? [] : own)) : [];
  const hints = s.kind === 's3'
    ? { bucket: s.bucket, path: s.path, name: s.fromDataset || undefined, types: s.fromDataset && fromSearch?.datasetId === s.fromDataset ? fromSearch.types : undefined }
    : s.kind === 'saved' ? { name: s.id, bucket: job ? savedS3(job)?.bucket : undefined, path: job ? savedS3(job)?.path : undefined } : {};
  const making = ownRuleset(s);
  const keepWhole0 = s.kind === 's3' && !!s.keepWhole;
  const declined = s.kind !== 'lake' && (!!s.noAutoRuleset || !!s.autoPick);
  const ready = loaded && (s.kind === 's3' ? !!s.bucket : s.kind === 'saved' ? !!s.id && !!job : false);
  // 1.3.118: the app chooses its own ruleset when the data needs one, so nobody has to know Stream's
  // limits up front: from the names first (CloudTrail), then from a sample it checks by itself.
  useEffect(() => {
    if (!ready || making || declined || keepWhole0 || s.kind === 'lake') return;
    const choice = autoRuleset({ selected, rulesets: list, ...hints });
    if (choice) onSource(applyAuto(s, choice));
  }, [ready, sourceKey, list]); // eslint-disable-line react-hooks/exhaustive-deps
  const runRef = useRef<() => void>(undefined);
  const autoSampled = useRef(new Set<string>());
  useEffect(() => {
    if (!ready || making || declined || keepWhole0 || sample || autoSampled.current.has(`${g}|${sampleKeyOf}`)) return;
    const t = setTimeout(() => {
      autoSampled.current.add(`${g}|${sampleKeyOf}`);
      runRef.current?.();
    }, 2500);
    return () => clearTimeout(t);
  }, [ready, g, sampleKeyOf, !!making, declined, keepWhole0, !!sample]); // eslint-disable-line react-hooks/exhaustive-deps
  const advice = useMemo(() => (loaded && s.kind !== 'lake' ? breakerAdvice({ group: g, selected, rulesets: list, saved: s.kind === 'saved', making: !!making, keepWhole: s.kind === 's3' && !!s.keepWhole, ...hints }) : []), [loaded, g, list, sourceKey, job]); // eslint-disable-line react-hooks/exhaustive-deps

  if (s.kind === 'lake') return null;
  if (s.kind === 'saved' && !s.id) return null;
  if (s.kind === 's3' && !s.bucket) return null;

  const setRules = (ids: string[]) => {
    // Stream tries the rulesets in order: keep the order they were picked in.
    const keep = selected.filter((r) => ids.includes(r));
    const add = ids.filter((r) => !keep.includes(r));
    const next = [...keep, ...add];
    // A saved Collector's own rulesets, unchanged, are no override.
    if (s.kind === 'saved' && !s.newRuleset && next.join('|') === own.join('|')) {
      const { breakerRulesets: _b, ...rest } = s;
      onSource(rest);
      return;
    }
    onSource({ ...s, breakerRulesets: next.length || s.kind === 'saved' ? next : undefined });
  };
  /** A ruleset the user sets or edits is theirs (no `auto`); saying no to the app's own choice is remembered. */
  const setMaking = (spec: AppRulesetSpec | undefined) => {
    const { newRuleset: _n, ...rest } = s;
    if (!spec) {
      onSource(making?.auto ? declineAuto(s) : rest);
      return;
    }
    const { auto: _a, ...mine } = spec;
    onSource({ ...rest, newRuleset: mine });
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
  const withRules = (j: Record<string, unknown> | undefined, rules: string[]) => (j ? { ...j, input: { ...(j.input as Record<string, unknown> | undefined), breakerRulesets: rules } } : undefined);
  const sampleJob = s.kind === 'saved' ? (forRun ? withRules(job, selected) : job) : buildCollector(s.kind === 's3' ? { ...s, newRuleset: undefined } : s, 'Sample check (not saved)');
  const timeTokens = s.kind === 's3' ? /\$\{_time:/.test(s.path ?? '') : /\$\{_time:/.test(String((job?.collector as any)?.conf?.path ?? ''));
  const ctxFor = async (): Promise<CleanupCtx> => {
    const holder = `sample-${Date.now().toString(36)}`;
    return {
      kv: store.kv, by: (await currentUser()) ?? 'user', now: () => Date.now(),
      lock: async (n, ttl) => ((await store.acquireLease(n, holder, ttl)) ? () => store.releaseLease(n, holder) : undefined),
    };
  };
  /** withRuleset: the app's ruleset is in Stream now (Test with the new ruleset), so the sample uses it. */
  const runSample = async (opts: { withRuleset?: string; keepLog?: SampleLogLine[] } = {}) => {
    const withOwn = opts.withRuleset ? [opts.withRuleset, ...selected.filter((r) => r !== opts.withRuleset)] : selected;
    const job0 = opts.withRuleset && s.kind === 's3' ? buildCollector({ ...s, newRuleset: undefined, breakerRulesets: withOwn }, 'Sample check (not saved)')
      : opts.withRuleset && s.kind === 'saved' ? withRules(job, withOwn) : sampleJob;
    if (!job0) return;
    const nowSec = Math.floor(Date.now() / 1000);
    const w = sampleWindow(winKey, win, nowSec, ignoreTime);
    setSample({ state: 'running' });
    const lines: SampleLogLine[] = [...(opts.keepLog ?? [])];
    setLog([...lines]);
    const onLog = (l: SampleLogLine) => {
      lines.push(l);
      setLog([...lines]);
    };
    onLog({ ms: 0, step: 'window', text: `${w.label}: ${new Date(w.earliest * 1000).toISOString()} to ${new Date(w.latest * 1000).toISOString()} (earliest ${w.earliest}, latest ${w.latest}).`, level: 'info' });
    try {
      // Right after a deploy the Workers restart their processes, and a Preview then fails with
      // "down processes" (live on demo, 2026-12-20): try again a few times.
      let r = await api.sampleCollect(g, job0, w.earliest, w.latest, { saved: s.kind === 'saved', onLog });
      for (let i = 0; i < 3 && opts.withRuleset && !r.events.length && isRestarting(r.errors ?? r.job?.reason); i++) {
        onLog({ ms: 0, step: 'retry', text: 'A Worker is restarting after the deploy; trying again in 20 seconds.', level: 'warn' });
        await new Promise((res) => setTimeout(res, 20_000));
        r = await api.sampleCollect(g, job0, w.earliest, w.latest, { saved: false, onLog });
      }
      const s3 = savedS3(job0);
      const used = opts.withRuleset ? [opts.withRuleset, ...selected.filter((x) => x !== opts.withRuleset)] : selected;
      const vctx = {
        selected: used.length || !job || !needsLakeRuleset(job) ? used : [LAKE_RULESET], group: g, maxEvents: SAMPLE_EVENTS, keepWhole: s.kind === 's3' && !!s.keepWhole, job: r.job, errors: r.errors,
        advice: collectErrorAdvice(r.errors ?? r.job?.reason, { group: g, bucket: s3?.bucket, roleArn: s3?.roleArn }), windowLabel: w.label.toLowerCase(), limit: ruleLimit(selected, list, !!making),
        ...(ignoreTime ? { readSince: nowSec - 60 } : {}),
      };
      let verdict = sampleVerdict(r.events, { ...vctx, ...(making && !opts.withRuleset ? { making } : {}) });
      // 1.3.118: what the sample shows decides the app's ruleset when nothing has yet.
      const choice = !making && !opts.withRuleset && !declined ? autoRuleset({ selected, rulesets: list, verdict, keepWhole: keepWhole0, ...hints }) : undefined;
      const chosen = choice && 'make' in choice ? choice.make : undefined;
      if (chosen) verdict = sampleVerdict(r.events, { ...vctx, making: chosen });
      const mk = chosen ?? making;
      const split = mk && !opts.withRuleset ? splitPreview(r.events, mk) : undefined;
      if (choice) onSource(applyAuto(s, choice));
      if (r.events.length) holdSample(sampleKey(g, s), r.events);
      setSample({ state: 'done', at: Date.now(), verdict, ...(split !== undefined && r.events.length ? { split } : {}), ...(opts.withRuleset ? { withRuleset: opts.withRuleset } : {}), events: r.events.slice(0, SHOWN_EVENTS) });
    } catch (e) {
      setSample({ state: 'failed', at: Date.now(), message: errMsg(e) });
    }
  };
  runRef.current = () => void runSample();
  // 1.3.152: any throw (the user read, the lease) ends the check as failed instead of leaving it running.
  const testWithRuleset = async () => {
    try {
      await testWithRulesetSteps();
    } catch (e) {
      setSample({ state: 'failed', at: Date.now(), message: `Could not check with the ruleset: ${errMsg(e)}` });
    }
  };
  const testWithRulesetSteps = async () => {
    if (!making) return;
    setConfirmTest(false);
    setSample({ state: 'running' });
    const t0 = Date.now();
    const lines: SampleLogLine[] = [];
    const say = (step: string, text: string, level: SampleLogLine['level'] = 'info') => {
      lines.push({ ms: Date.now() - t0, step, text, level });
      setLog([...lines]);
    };
    say('ruleset', `Saving ${appRulesetId(making)} in ${g}, then committing only breakers.yml and deploying.`);
    const r = await saveSampleRuleset(api, g, making, await ctxFor());
    if (r.error || r.hold) {
      say('ruleset', r.error ?? r.hold!, r.error ? 'error' : 'warn');
      setSample({ state: 'failed', at: Date.now(), message: r.hold ? `Nothing was saved. ${r.hold}` : `Could not save the ruleset: ${r.error}` });
      return;
    }
    if (r.already) say('ruleset', `${g} already has ${r.id} as the app would make it: nothing to save or deploy.`);
    else {
      say('commit', `Committed ${r.commit ?? '(nothing)'} with ${(r.files ?? []).join(', ') || 'no files'}; left alone: ${(r.leftAlone ?? []).length} other uncommitted file${(r.leftAlone ?? []).length === 1 ? '' : 's'}.`);
      if (!r.commit || !r.deployed) {
        setSample({ state: 'failed', at: Date.now(), message: `The ruleset is saved but ${r.commit ? 'was not deployed' : 'nothing was committed'}, so the Workers don't have it yet. Commit and deploy ${g} in Stream, then check a sample again.` });
        return;
      }
      say('deploy', `Deployed ${r.commit} to ${g}; waiting for every Worker to run it.`);
      const up = await waitGroupLive(api, g, r.commit, { onWhy: (why) => say('workers', why) });
      say('workers', up.ok ? `Every Worker runs ${r.commit} (${up.seconds} s).` : `After ${up.seconds} s: ${up.why}. Checking the sample anyway.`, up.ok ? 'info' : 'warn');
    }
    setTested({ group: g, id: r.id, commit: r.commit });
    await runSample({ withRuleset: r.id, keepLog: lines });
  };
  const removeTested = async () => {
    if (!tested) return;
    setRemoving(true);
    try {
      const c = await cleanupGroup(api, tested.group, [{ kind: 'ruleset', id: tested.id }], new Map(), await ctxFor());
      if (c.error) Toast.error(`Could not remove ${tested.id}: ${c.error}`);
      else if (c.hold) Toast.warning(`Nothing was removed. ${c.hold}`);
      else if (!c.removed.length) Toast.info(`${tested.id} was not removed: ${(c.skipped[0]?.why ?? 'it is in use').replace(/\.+$/, '')}.`);
      else {
        Toast.success(c.deployed ? `Removed ${tested.id}, committed ${(c.files ?? []).join(', ')} and deployed ${tested.group}.` : `Removed ${tested.id}.`);
        setTested(undefined);
      }
    } catch (e) {
      Toast.error(`Could not remove ${tested.id}: ${errMsg(e)}`);
    } finally {
      setRemoving(false);
    }
  };
  const logText = log.map((l) => `+${(l.ms / 1000).toFixed(1)}s  ${l.step.padEnd(8)}${l.level === 'info' ? '' : ` [${l.level}]`}  ${l.text}`).join('\n');

  return (
    <div className="panel stack-sm" aria-label="Event breaking">
      <SectionHead id="breaking" help="How the Collector cuts each file into events. The app chooses its own ruleset when the data needs one (records in an array, events over 51,200 bytes) and says why, with Don't make it. Easy shows that, the recommended ruleset with Use and Check a sample over the first chunk; Expert adds the ruleset picker, Copy a ruleset with Stream's highest limit (with Every file per rule), Make a JSON Array ruleset, Make a ruleset for large events, Keep each file whole, the sample window, Ignore event time and the debug log.">Event breaking</SectionHead>
      <Text variant="body-sm-normal" color="subtle">
        {`How the Collector cuts each file into events. Without a ruleset, Stream cuts on new lines and splits anything over 51,200 bytes. Rulesets are made in ${RULESETS_PLACE} (Worker Group ${g}); the app picks the right one for the data (from the names, or a sample it checks by itself), and when that ruleset cuts events below Stream's highest limit it saves a copy with the limit raised, since Cribl's own can't be edited. No setting to know up front.`}
      </Text>
      {showArrays && expert && (
        <div className="stack-xs">
          <Text variant="body-sm-semibold">{`Records in an array${arrayField ? ` (${arrayField})` : ''}`}</Text>
          <RadioGroup name="breaker-arrays" aria-label="Records in an array" value={keepWhole ? 'whole' : 'split'} onChange={(e) => setArrays(e.target.value === 'whole')}>
            <Radio value="split">One event per record: split the array at ingest</Radio>
            <Radio value="whole">Keep each file whole: Cribl&apos;s default breaking, unroll in Search with mv-expand</Radio>
          </RadioGroup>
          {keepWhole && <Text variant="body-sm-normal" color="subtle">{keepWholeText(arrayField ?? 'Records')}</Text>}
        </div>
      )}
      {(s.kind === 's3' || (s.kind === 'saved' && !!job)) && expert && (
        <SelectField
          label={s.kind === 'saved' ? 'Event Breaker rulesets for this run' : 'Event Breaker rulesets'}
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
      {s.autoPick && !making?.auto && (
        <Alert appearance="info" layout="inline" title={`The app picked ${s.autoPick.id}`}>
          <div className="stack-xs">
            <span>{`It chose this because ${s.autoPick.why}. Nothing is saved or deployed for it.`}</span>
            <div className="row-tight"><Button size="sm" variant="tertiary" onClick={() => onSource(declineAuto(s))}>Don&apos;t use it</Button></div>
          </div>
        </Alert>
      )}
      {making?.auto && (
        <Alert appearance="info" layout="inline" title={`The app makes ${appRulesetId(making)} at Start`}>
          <div className="stack-xs">
            <span>{`It chose this because ${making.auto}.${making.copyOf ? '' : ` It makes ${rulesetWhat(making)}.`} At Start it saves it in ${g}, commits only breakers.yml${s.kind === 's3' ? ' (with jobs.yml for its Collector)' : ''} and deploys ${g}${s.kind === 'saved' ? `; only this run's copy of Collector ${s.id} names it, and the saved Collector is not changed` : ''}. Nothing else in ${g} changes.`}</span>
            <div className="row-tight">
              <Button size="sm" variant="tertiary" onClick={() => setMaking(undefined)}>Don&apos;t make it</Button>
            </div>
          </div>
        </Alert>
      )}
      {making && expert && (
        <div className="panel stack-sm" aria-label="Ruleset the app makes">
          <div className="row-between">
            <Text variant="body-sm-semibold">{`Ruleset the app makes: ${appRulesetId(making)}`}</Text>
            <Button size="sm" variant="tertiary" onClick={() => setMaking(undefined)}>Don&apos;t make it</Button>
          </div>
          {making.copyOf ? (
            <div className="stack-xs">
              <Text variant="body-sm-normal">{`A copy of ${making.copyOf.from} with every rule's Max event bytes at 134,217,728 (Stream's highest). Each rule keeps its type and settings; switch on Every file for a rule whose condition doesn't match these files.`}</Text>
              {making.copyOf.rules.map((r, i) => {
                const name = String(r.name ?? `rule ${i + 1}`);
                const open = !!making.copyOf!.opened?.includes(name);
                return (
                  <div key={name} className="row-between">
                    <Text variant="body-sm-normal">{`${name} (${String(r.type ?? 'rule')}${r.disabled === true ? ', off' : ''}): ${open ? 'every file' : `when ${String(r.condition ?? 'true')}`}; was ${fmtNum(typeof r.maxEventBytes === 'number' ? r.maxEventBytes : 51_200)} bytes`}</Text>
                    <Checkbox checked={open} onChange={(e) => { const c = making.copyOf!; const opened = e.target.checked ? [...(c.opened ?? []), name] : (c.opened ?? []).filter((x) => x !== name); setMaking({ ...making, copyOf: { ...c, opened: opened.length ? opened : undefined } }); }}>Every file</Checkbox>
                  </div>
                );
              })}
            </div>
          ) : making.lines ? <Text variant="body-sm-normal">{`One rule for every file: ${rulesetWhat(making)}, the highest Stream allows. For big single events (one JSON object per line) that Stream's default cuts at 51,200 bytes.`}</Text> : <div className="row-end">
            <div className="grow"><TextField label="Array field" required value={making.arrayField} onChange={(v: string) => setMaking({ ...making, arrayField: v.trim() })} appearance={makingProblem && /array/.test(makingProblem) ? 'danger' : 'default'} helperText="Each item of this array becomes one event (CloudTrail: Records)." /></div>
            <div className="grow"><TextField label="Time field (optional)" value={making.timeField ?? ''} onChange={(v: string) => setMaking({ ...making, timeField: v.trim() || undefined })} appearance={makingProblem && /time/.test(makingProblem) ? 'danger' : 'default'} helperText="A field of each item that holds its time (CloudTrail: eventTime)." /></div>
          </div>}
          {makingProblem && <Text variant="body-sm-normal" color="attention">{makingProblem}</Text>}
          <Text variant="body-sm-normal" color="subtle">{s.kind === 'saved' ? `${making.copyOf ? 'The copy' : `One ${making.lines ? '' : 'JSON Array '}rule that`} applies to every file this run reads. At Start the app saves it in ${g}, commits only breakers.yml and deploys ${g}; the run's copy of Collector ${s.id} names it, and the saved Collector is not changed. Anything else uncommitted in ${g} stays as it is. If someone else has uncommitted changes in breakers.yml, or commits not deployed yet, the run waits on hold instead of taking them along, and carries on by itself once they are committed or deployed.` : `${making.copyOf ? 'The copy' : `One ${making.lines ? '' : 'JSON Array '}rule that`} applies to every file this Collector reads. At Start the app saves it in ${g} with the Collector, then commits only those two files (breakers.yml and jobs.yml) and deploys ${g}. Anything else uncommitted in ${g} stays as it is. If someone else has uncommitted changes in those files, or commits not deployed yet, the run waits on hold instead of taking them along, and carries on by itself once they are committed or deployed.`}</Text>
        </div>
      )}
      {(s.kind === 's3' || (s.kind === 'saved' && !!job)) && !making && !keepWhole && expert && (
        <div className="row-tight">
          <Button size="sm" variant="tertiary" onClick={() => setMaking({ arrayField: 'Records', timeField: 'eventTime' })}>Make a JSON Array ruleset…</Button>
          <Button size="sm" variant="tertiary" onClick={() => setMaking({ arrayField: '', lines: true })}>Make a ruleset for large events</Button>
        </div>
      )}
      {(s.kind === 's3' || (s.kind === 'saved' && !!job)) && !making && !keepWhole && expert && !!list?.length && (
        <SelectField
          label="Copy a ruleset with Stream's highest limit"
          placeholder="Pick one of the group's rulesets"
          items={(list ?? []).filter((r) => !r.id.startsWith('chunker_')).map((r) => ({ id: r.id, label: r.id, description: `${isShippedRuleset(r) ? 'Cribl\'s own, read-only. ' : ''}${rulesetSummary(r)}` }))}
          value={null}
          onChange={(k: Key | null) => { const r = k ? list?.find((x) => x.id === String(k)) : undefined; if (r) setMaking(copyRuleset(r, { where: hints.bucket !== undefined || hints.path !== undefined ? `s3://${hints.bucket ?? ''}${hints.path ?? ''}` : undefined }).spec); }}
          helperText="The app saves a copy (chunker_<name>_large) with every rule's Max event bytes at 134,217,728, and never edits the original. Test with the new ruleset saves and deploys it so a sample can use it."
        />
      )}
      {s.kind === 'saved' && job && (expert || !making?.auto) && (
        <>
        <Text variant="body-sm-normal">{`${own.length ? `Collector ${s.id} breaks events with ${own.join(', ')}.` : `Collector ${s.id} uses Stream's default event breaking (no ruleset).`} ${forRun ? `This run uses ${[...(making ? [appRulesetId(making)] : []), ...selected].join(', ') || 'Stream\'s default'} instead, in its own copy of the Collector; the saved Collector is not changed.` : 'A run can use other rulesets (or one the app makes) in its own copy of the Collector; the saved Collector is never changed.'}`}</Text>
        {forRun && <div><Button size="sm" variant="tertiary" onClick={() => { const { breakerRulesets: _b, newRuleset: _n, ...rest } = s; onSource(making?.auto || s.autoPick ? declineAuto(rest) : rest); }}>{own.length ? 'Use the Collector\'s own rulesets' : 'Use Stream\'s default'}</Button></div>}
        </>
      )}
      {!expert && (
        <>
          <KeptFromExpert lines={[
            ...((s.kind === 's3' || forRun) && selected.length ? [`rulesets ${selected.join(', ')}${forRun ? ' for this run' : ''}`] : []),
            ...(keepWhole ? ['each file kept whole'] : []),
            ...(making && !making.auto ? [`the app makes ${appRulesetId(making)} at Start`] : []),
            ...(winKey !== 'chunk' ? [`sample window: ${SAMPLE_WINDOWS.find((w) => w.key === winKey)?.label ?? winKey}`] : []),
            ...(ignoreTime ? ['event time ignored in the sample'] : []),
          ]} />
          <FixInExpert id="breaking" problems={making && makingProblem ? [makingProblem] : []} />
        </>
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
        {expert && <div className="grow sample-window">
          <SelectField
            label="Sample window"
            items={SAMPLE_WINDOWS.map((o) => ({ id: o.key, label: o.label, description: o.description }))}
            value={winKey}
            onChange={(k: Key | null) => k && setWinKey(String(k) as SampleWindowKey)}
            helperText={ignoreTime ? `Reads the files in this window, and keeps events whatever their time (the window ends an hour from now)${timeTokens ? ', so Stream lists every time folder up to now' : ''}.` : winKey === 'all' && timeTokens ? 'All time: the path has time folders, so Stream lists them from the oldest. On a big bucket that takes a while; the sample still stops after 20 seconds.' : 'The time range the Preview reads. Widen it when the first chunk has no files.'}
          />
        </div>}
        <div className="row-tight">
          {expert ? <Button size="sm" variant="secondary" pending={sample?.state === 'running'} disabled={!sampleJob} onClick={() => void runSample()}>{sample ? 'Check again' : 'Check a sample'}</Button>
            : <Button size="sm" variant="secondary" pending={sample?.state === 'running'} disabled={!sampleJob} onClick={() => void runSample()}>{sample?.state === 'running' ? 'Reading sample events…' : 'Test events'}</Button>}
          {making && !makingProblem && expert && <Button size="sm" variant="tertiary" disabled={sample?.state === 'running'} onClick={() => setConfirmTest(true)}>Test with the new ruleset…</Button>}
          {expert && <Button size="sm" variant="tertiary" onClick={() => setGen((n) => n + 1)}>Reload rulesets</Button>}
          <Link href={streamGroupUrl(g)} isExternal>{`Open ${g} in Stream`}</Link>
        </div>
      </div>
      {expert && <Checkbox checked={ignoreTime} onChange={(e) => setIgnoreTime(e.target.checked)}>Ignore event time: keep events stamped with the time they were read, to see what the breakers make</Checkbox>}
      <Text variant="body-sm-normal" color="subtle">{`${expert ? '' : 'The app checks a sample by itself once the source is set, and Test events reads it again. '}Check a sample runs the Collector in Preview over the sample window, as Stream's Run > Preview does: it sends nothing anywhere. The app starts a capture, resumes the job (Stream starts Preview jobs paused), keeps up to ${SAMPLE_EVENTS} events for at most ${SAMPLE_SECONDS} seconds, then stops the job.`}</Text>
      {sample?.state === 'failed' && <Alert appearance="danger" layout="inline" title="The sample check didn't run">{sample.message}</Alert>}
      {sample?.state === 'done' && (
        <Alert appearance={sample.verdict.level} layout="inline" title={sample.verdict.headline}>
          <div className="stack-xs">
            {sample.verdict.lines.map((l) => <span key={l}>{l}</span>)}
            {sample.withRuleset && <span>{`This sample used ${sample.withRuleset}, saved and deployed in ${g} for it.`}</span>}
            {making && !sample.withRuleset && sample.split !== undefined && <span>{`The ruleset the app makes at Start isn't in Stream yet, so this sample ran without it. With it, these would be ${fmtNum(sample.split)} events, one per ${making.arrayField ? `item of ${making.arrayField}` : 'record'}.`}</span>}
          </div>
        </Alert>
      )}
      {sample?.state === 'done' && sample.events.length > 0 && (
        <div className="stack-xs">
          <Text variant="body-sm-semibold">{`Sample events (${sample.events.length < SHOWN_EVENTS ? sample.events.length : `first ${SHOWN_EVENTS}`}, as the Collector breaks them)`}</Text>
          <EventList rows={sample.events} label="Sample events" />
        </div>
      )}
      {tested && tested.group === g && sample?.state !== 'running' && (
        <Alert appearance="info" layout="inline" title={`${tested.id} is in ${g}`}>
          <div className="stack-xs">
            <span>{`Saved for the sample check${tested.commit ? ` (commit ${tested.commit.slice(0, 7)})` : ''}. Keep it and Start uses it as it is, with nothing more to save for it; or remove it, which commits only breakers.yml and deploys ${g} again.`}</span>
            <div><Button size="sm" variant="secondary" pending={removing} onClick={() => void confirmDanger({
              title: `Remove ${tested.id}?`,
              content: `The app removes Event Breaker ruleset ${tested.id} from Worker Group ${tested.group}, commits only breakers.yml and deploys ${tested.group}.`,
              confirmButtonText: 'Remove',
              onConfirm: removeTested,
            })}>{`Remove ${tested.id}`}</Button></div>
          </div>
        </Alert>
      )}
      {making && (
        <Modal
          isOpen={confirmTest}
          title="Test with the new ruleset"
          onIsOpenChange={(o) => !o && setConfirmTest(false)}
          onClose={() => setConfirmTest(false)}
          footer={
            <Modal.FooterActions>
              <Button variant="secondary" onClick={() => setConfirmTest(false)}>Cancel</Button>
              <Button variant="primary" onClick={() => void testWithRuleset()}>{`Save, deploy and check`}</Button>
            </Modal.FooterActions>
          }
        >
          <div className="stack-sm">
            <Text variant="body-md-normal">{`The Workers only run deployed rulesets, so ${appRulesetId(making)} has to be in ${g} before a sample can use it. This does:`}</Text>
            <ul className="tight-list">{describeSampleRuleset(g, making).map((l) => <li key={l}><Text variant="body-sm-normal">{l}</Text></li>)}</ul>
          </div>
        </Modal>
      )}
      {log.length > 0 && expert && (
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
