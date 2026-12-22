// The stages a run really goes through, in order, and what to tell the person who started it: what it
// is doing now, what it does next, whether it needs them, and what it already handled by itself.
// The flow diagram draws its six main boxes (shared/app/flowModel.ts); this adds every stage those boxes
// fold in or leave out (DDAA restore, approval, the Stream Route, the hold before Deliver, the Lake
// arrival check, the late recount, cleanup) and drops the ones the run doesn't use, so the stage
// track under the diagram matches the run exactly. Pure; tested in tests/runStages.test.ts.

import { collectDestination } from '../stream/landing.js';
import { appRulesetId } from '../stream/breakers.js';
import { collectorId } from '../stream/collect.js';
import { arrivalApplies, arrivalState } from './arrival.js';
import { leafChunks } from './chunking.js';
import type { FlowStep, FlowStepId, FlowStepState } from '../app/flowModel.js';
import { confirmSummary } from '../alerts/alertConfirm.js';
import { plannedSetups, routedTargets } from '../stream/streamRouting.js';
import type { Run } from '../types.js';
import { plural, numText } from '../text.js';

export type StageId = 'restore' | 'approval' | 'collector' | 'route' | 'search' | 'check' | 'hold' | 'deliver' | 'arrival' | 'late' | 'notify' | 'cleanup';

export interface RunStage {
  id: StageId;
  title: string;
  state: FlowStepState;
  /** What is happening, or what happened. */
  detail: string;
  /** What it will do, for NEXT ("then it …"). */
  plan: string;
  /** The diagram box (and run page tab) this stage belongs to. */
  step: FlowStepId;
  /** A person has to act before the run goes past this stage. */
  needsPerson?: boolean;
}

const hhmm = (ms: number) => new Date(ms).toISOString().slice(11, 16) + ' UTC';
const TERMINAL = new Set<Run['status']>(['completed', 'completed_with_errors', 'failed', 'canceled']);

/** Every stage of the run, in order, with only the ones it uses. `steps` are the diagram's six boxes. */
export function runStages(run: Run, steps: Record<FlowStepId, FlowStep>, validates = true): RunStage[] {
  const cfg = run.config;
  const out: RunStage[] = [];
  const ended = TERMINAL.has(run.status);
  const halted = run.status === 'failed' || run.status === 'canceled';
  const started = !!run.startedAt || run.chunks.some((c) => c.status !== 'pending');
  const lake = cfg.delivery === 'lake';

  // ---- before any chunk
  if (cfg.splunk?.restore) {
    const r = run.restore;
    const n = cfg.splunk.restore.indexes.length;
    out.push({
      id: 'restore', title: 'Restore from DDAA', step: 'data',
      state: r?.state === 'ready' ? 'done' : r?.state === 'failed' ? 'error' : r ? 'waiting' : started ? 'done' : halted ? 'skipped' : 'idle',
      detail: r?.state === 'ready'
        ? `Splunk restored the data${r.readyBy === 'user' ? ' (you chose Start copying now)' : r.readyBy === 'status' ? ' (Splunk reported it done)' : ' (the count stopped growing)'}`
        : r?.state === 'failed' ? `Restore failed: ${r.error ?? 'see Activity'}`
          : r ? `Waiting for Splunk to restore ${n ? plural(n, 'index', 'indexes') : 'the data'} from DDAA, checked ${plural(r.checks, 'time')}${r.nextAt ? `; next check ${hhmm(r.nextAt)}` : ''}`
            : 'Asks Splunk to restore the archived data from DDAA, then waits for it',
      plan: 'restores the archived data from DDAA and waits until Splunk has it',
    });
  }
  if (run.approval) {
    out.push({
      id: 'approval', title: 'Approval', step: 'plan', state: 'done',
      detail: `Approved${run.approval.by ? ` by ${run.approval.by}` : ''} at ${hhmm(run.approval.at)}: ${run.approval.reasons.join('; ')}`,
      plan: 'was approved',
    });
  }
  const planned = plannedSetups(run.id, cfg);
  if (planned.length || run.streamSetup?.length) {
    const setups = run.streamSetup ?? [];
    const broken = setups.find((s) => s.broken);
    const awaiting = setups.find((s) => s.awaiting);
    const failed = setups.find((s) => s.state === 'failed');
    const ready = setups.length > 0 && setups.every((s) => s.state === 'ready');
    const watched = setups.map((s) => s.watchAt).filter((x): x is number => !!x);
    const n = setups.length || planned.length;
    const what = n === 1 ? 'the Route' : `${n} Routes`;
    out.push({
      id: 'route', title: 'Stream Route', step: 'deliver',
      needsPerson: !!awaiting,
      state: broken ? 'error' : failed ? 'error' : awaiting ? 'waiting' : ready ? 'done' : started && !setups.length ? 'done' : halted ? 'skipped' : started ? 'active' : 'idle',
      detail: broken ? `${broken.broken} The run paused; nothing was lost. Resume sets it up again.`
        : failed ? `Could not set up ${what}: ${failed.error ?? 'see Activity'}`
          : awaiting ? `${what} ${n === 1 ? 'is' : 'are'} written; waiting for you to ${awaiting.awaiting === 'deploy' ? 'deploy' : 'commit and deploy'} in Stream (or Commit and deploy on this page)`
            : ready ? `${what} in place${watched.length && !ended ? `; checked every 5 minutes, next at ${hhmm(Math.min(...watched))}` : ''}`
              : `Adds ${what} in Stream for this run, then commits and deploys`,
      plan: `adds ${what} in Stream for this run`,
    });
  }

  // ---- Stream Replay: the Collector, saved, committed and deployed (when the app saves it) before any chunk runs
  if (cfg.delivery === 'collect') {
    const c = run.collect;
    const id = c?.jobId ?? (cfg.collect ? collectorId(cfg.collect.source) : 'the Collector');
    const g = cfg.collect?.group ?? 'default';
    const app = cfg.collect?.source.kind !== 'saved';
    const src = cfg.collect?.source;
    const rs = src && src.kind !== 'lake' && src.newRuleset ? appRulesetId(src.newRuleset) : undefined;
    out.push({
      id: 'collector', title: 'Collector', step: 'data',
      state: c?.state === 'failed' ? 'error' : c?.state === 'ready' ? 'done' : halted ? 'skipped' : c?.hold ? 'waiting' : started ? 'active' : 'idle',
      detail: c?.state === 'failed' ? `Could not set up Collector ${id}: ${c.error ?? 'see Activity'}`
        : c?.hold && c.state === 'pending' ? `On hold: ${c.hold}`
        : c?.state === 'ready' ? `Collector ${id} ready in ${g}${c.commit ? ` (deployed ${c.commit.slice(0, 7)})` : ''}`
          : c?.deployedAt ? `Deployed ${g}; waiting for its Workers to run the new version`
            : app ? `Saves Collector ${id}${rs ? ` and Event Breaker ruleset ${rs}` : ''} in ${g}, commits only ${rs ? 'those' : 'it'} and deploys ${g}` : rs ? `Saves Event Breaker ruleset ${rs} in ${g} for this run (Collector ${id} is not changed), commits only breakers.yml and deploys ${g}` : `Checks Collector ${id} in ${g}`,
      plan: app ? `saves Collector ${id}${rs ? ` and Event Breaker ruleset ${rs}` : ''} in ${g}, then commits and deploys only ${rs ? 'those' : 'it'}` : rs ? `saves Event Breaker ruleset ${rs} in ${g}, commits and deploys only breakers.yml, and runs Collector ${id} with it (the saved Collector is not changed)` : `uses Collector ${id} in ${g}`,
    });
  }

  // ---- the searches
  // Without a validation, each chunk's own count (row limit, drops) is part of the search stage.
  const searchWarns = !validates && steps.check.state === 'warning';
  const collecting = cfg.delivery === 'collect';
  out.push({ id: 'search', title: collecting ? 'Run the Collectors' : 'Search the chunks', step: 'run', state: searchWarns && steps.run.state === 'done' ? 'warning' : steps.run.state, detail: searchWarns ? `${steps.run.detail}; ${steps.check.detail}` : steps.run.detail, plan: collecting ? 'runs the Collector in Stream, chunk by chunk, sending as each finishes' : 'runs the searches, chunk by chunk' });
  if (validates) out.push({ id: 'check', title: lake ? 'Fill and check the cache' : 'Validate', step: 'check', state: steps.check.state, detail: steps.check.detail, plan: lake ? 'checks the Lake cache holds every event' : 'checks every chunk\'s count' });

  // ---- delivery
  if (lake && !cfg.lake?.autoSend) {
    const send = run.cache?.send;
    out.push({
      id: 'hold', title: 'Wait for Deliver', step: 'deliver', needsPerson: true,
      state: run.status === 'waiting_to_send' && !run.cache?.sendRequested ? 'waiting' : send && send !== 'pending' ? 'done' : run.cache?.sendRequested ? 'done' : halted ? 'skipped' : 'idle',
      detail: run.status === 'waiting_to_send' && !run.cache?.sendRequested ? 'The cache is checked. Nothing is sent until you choose Deliver.' : send && send !== 'pending' ? 'You chose Deliver' : 'Holds the checked cache until you choose Deliver',
      plan: 'holds the checked cache and waits for you to choose Deliver',
    });
  }
  if (cfg.delivery !== 'search') {
    out.push({ id: 'deliver', title: 'Deliver', step: 'deliver', state: steps.deliver.state, detail: steps.deliver.detail, plan: lake ? 'delivers the cache to its destinations' : cfg.delivery === 'direct' ? 'sends each chunk to Stream as it finishes' : collecting ? `sends each chunk on from Stream ${collectDestination(cfg.collect) ? `to ${collectDestination(cfg.collect)}` : 'by its Routes'} as its Collector run reads it` : 'writes each chunk to the dataset as it finishes' });
  }

  // ---- after delivery
  if (arrivalApplies(cfg) || run.arrivalCheck) {
    const a = run.arrivalCheck;
    const res = arrivalState(a);
    out.push({
      id: 'arrival', title: 'Lake arrival check', step: 'check',
      state: !a ? (halted ? 'skipped' : 'idle') : a.state === 'completed' ? (res === 'fail' ? 'error' : res === 'warn' ? 'warning' : 'done') : a.state === 'running' ? 'active' : a.state === 'failed' ? 'error' : a.state === 'skipped' ? 'skipped' : 'waiting',
      detail: !a ? 'Counts the events in Lake once Stream has written its files'
        : a.state === 'completed' ? (res === 'pass' ? 'Lake holds every event that was sent' : res === 'fail' ? 'Lake holds fewer events than were sent: see Validation' : (a.note ?? 'Counted; see Validation'))
          : a.state === 'running' ? 'Counting the events in Lake until the totals settle'
            : a.state === 'pending' ? `Waits for Stream to close its files, then counts at ${hhmm(a.dueAt)}` : (a.note ?? 'Not counted'),
      plan: 'waits for Stream to write its Lake files, then counts what arrived',
    });
  }
  if ((cfg.lateRecountMinutes ?? 0) > 0) {
    const l = run.lateCheck;
    const grew = l?.grew?.length ?? 0;
    out.push({
      id: 'late', title: 'Late recount', step: 'check',
      state: !l ? (halted ? 'skipped' : 'idle') : l.state === 'completed' ? (grew ? 'warning' : 'done') : l.state === 'running' ? 'active' : l.state === 'failed' ? 'error' : l.state === 'skipped' ? 'skipped' : 'waiting',
      detail: !l ? `Counts every chunk again ${cfg.lateRecountMinutes} minutes after the run ends`
        : l.state === 'completed' ? (grew ? `${plural(grew, 'window')} gained ${numText(l.lateEvents ?? 0)} late events` : 'No window gained events')
          : l.state === 'running' ? `Recounting: ${numText(l.checked ?? 0)} chunks so far` : l.state === 'pending' ? `Recounts at ${hhmm(l.dueAt)}` : 'Not recounted',
      plan: `counts every chunk again ${cfg.lateRecountMinutes} minutes later, for data that arrived late`,
    });
  }
  if (cfg.alert) {
    out.push({ id: 'notify', title: 'Notify', step: 'notify', state: steps.notify.state, detail: steps.notify.detail, plan: 'sends the alert' });
  }
  const routeCleanup = (run.streamSetup ?? []).filter((s) => s.written && !s.shared);
  const plannedCleanup = routedTargets(cfg).some(({ send }) => send.routing?.mode === 'route' && !send.routing.reuse && send.routing.cleanup !== 'keep');
  const cacheCleanup = lake && cfg.lake?.deleteAfterSend;
  if (routeCleanup.length || plannedCleanup || cacheCleanup) {
    const states = [...routeCleanup.map((s) => s.cleanup), ...(cacheCleanup && run.cache ? [run.cache.cleanup] : [])];
    const uncommitted = routeCleanup.some((s) => s.cleanupUncommitted && !s.cleanupLiveAt);
    const what = [routeCleanup.length || plannedCleanup ? 'the run\'s Route' : '', cacheCleanup ? 'the temporary cache' : ''].filter(Boolean).join(' and ');
    out.push({
      id: 'cleanup', title: 'Clean up', step: 'deliver', needsPerson: uncommitted,
      state: uncommitted ? 'waiting' : states.includes('failed') ? 'warning' : states.includes('running') ? 'active' : states.length && states.every((s) => s === 'completed' || s === 'skipped') ? 'done' : 'idle',
      detail: uncommitted ? 'Cleanup changed Stream: commit and deploy there (or Commit and deploy on this page) to finish it'
        : states.includes('failed') ? `Could not clean up ${what}: Clean up now tries again` : states.length && states.every((s) => s === 'completed' || s === 'skipped') ? `Removed ${what}` : `Removes ${what} when the run ends`,
      plan: `removes ${what}`,
    });
  }
  return out;
}

export interface RunStatusLine {
  /** What the run is doing right now. */
  now: string;
  /** What it does next, and whether that needs anyone. */
  next?: string;
  /** Someone has to act: what and why. */
  needsYou?: { title: string; text: string; tone: 'warning' | 'danger' };
  /** Nothing is wrong and nothing needs anyone. */
  healthy: boolean;
}

/** NOW, NEXT and NEEDS YOU for the run page. `etaMs` from shared/run/stats.ts runStats, when known. */
export function runStatusLine(run: Run, stages: RunStage[], now: number, etaMs?: number): RunStatusLine {
  const leaves = leafChunks(run.chunks);
  const failed = leaves.filter((c) => c.status === 'failed').length;
  const ended = TERMINAL.has(run.status);
  const by = (id: StageId) => stages.find((s) => s.id === id);
  const targets = (run.config.alert?.notify ?? []).map((t) => t.id);

  // ---- needs you, most urgent first
  let needsYou: RunStatusLine['needsYou'];
  const route = by('route');
  if (run.handedOff && !ended && run.engine === 'browser') needsYou = { tone: 'warning', title: 'Keep this browser tab open', text: `The server-side engine couldn't run this (${run.handedOff.reason}), so this browser runs it. Closing the tab pauses the work until it is open again.` };
  else if (route?.state === 'error') needsYou = { tone: 'danger', title: 'Stream needs fixing', text: route.detail };
  else if (route?.state === 'waiting') needsYou = { tone: 'warning', title: 'Commit and deploy in Stream', text: route.detail };
  else if (by('hold')?.state === 'waiting') needsYou = { tone: 'warning', title: 'Choose Deliver', text: `The cache is filled and checked. Nothing is sent until you choose Deliver.` };
  else if (by('restore')?.state === 'error') needsYou = { tone: 'danger', title: 'The DDAA restore failed', text: by('restore')!.detail };
  else if (run.status === 'paused') needsYou = { tone: 'warning', title: 'Paused', text: 'No new chunks start until you choose Resume. Nothing is lost.' };
  else if (run.status === 'failed') needsYou = { tone: 'danger', title: 'The run stopped', text: `${run.log.filter((l) => l.level === 'error').at(-1)?.message ?? 'See Activity for why.'} Retry carries on from where it stopped.` };
  else if (by('cleanup')?.state === 'waiting') needsYou = { tone: 'warning', title: 'Finish the cleanup in Stream', text: by('cleanup')!.detail };
  else if (run.status === 'completed_with_errors' && failed) needsYou = { tone: 'warning', title: `${plural(failed, 'chunk')} failed`, text: 'Everything else finished. Validation lists them; Rerun runs just those again.' };
  else if (run.alerted?.confirm && confirmSummary(run.alerted.confirm).state === 'problem') needsYou = { tone: 'warning', title: 'The alert didn\'t reach everyone', text: `${confirmSummary(run.alerted.confirm).text}. Send alert can send it again, to the same or other targets.` };
  else if (by('arrival')?.state === 'error') needsYou = { tone: 'danger', title: 'Lake is missing events', text: by('arrival')!.detail };
  else if (by('check')?.state === 'warning') needsYou = { tone: 'warning', title: 'Check the counts', text: by('check')!.detail };
  else if (!by('check') && by('search')?.state === 'warning') needsYou = { tone: 'warning', title: 'Check the counts', text: by('search')!.detail };
  else if (by('late')?.state === 'warning') needsYou = { tone: 'warning', title: 'Late data arrived', text: `${by('late')!.detail}. A new run over those windows picks them up.` };

  // ---- now
  const current = stages.find((s) => s.state === 'active' || s.state === 'waiting');
  let nowText: string;
  if (run.startAt && run.startAt > now && !run.startedAt) nowText = `Starts at ${hhmm(run.startAt)}.`;
  else if (current) nowText = `${current.title}: ${current.detail}.`;
  else if (ended) nowText = run.status === 'completed' ? `Finished${run.finishedAt ? ` at ${hhmm(run.finishedAt)}` : ''}. ${stages.some((s) => s.state === 'warning' || s.state === 'error') ? 'Every stage ran, with something to check.' : 'Every stage is done.'}` : run.status === 'canceled' ? 'Stopped.' : run.status === 'failed' ? 'Stopped with an error.' : `Finished${run.finishedAt ? ` at ${hhmm(run.finishedAt)}` : ''}, with errors.`;
  else nowText = 'Getting ready.';
  nowText = nowText.replace(/\.\.$/, '.');
  const running = run.status === 'running';
  if (running && !needsYou) nowText += failed ? ` ${plural(failed, 'chunk')} failed so far; the rest carry on.` : ' Healthy: no chunk has failed.';
  if (running && etaMs !== undefined && current?.id === 'search') nowText += ` About ${fmtLeft(etaMs)} left.`;

  // ---- next
  let next: string | undefined;
  const idx = current ? stages.indexOf(current) : -1;
  const later = stages.slice(idx + 1).filter((s) => s.state === 'idle' || s.state === 'waiting');
  if (!ended || later.length) {
    if (later.length) {
      const first = later[0];
      const person = later.find((s) => s.needsPerson);
      next = `Then it ${first.plan}${later.length > 1 ? `, and ${later.length === 2 ? `then ${later[1].plan}` : `${plural(later.length - 1, 'more stage')} after that`}` : ''}.`;
      next += person
        ? person === first ? ' That is where it needs you.' : ` It needs you once more, when it ${person.plan}.`
        : ' Nothing needs you before it finishes.';
    } else if (!ended) next = 'Then it finishes.';
    if (targets.length && !run.alerted && !ended) next = `${next ?? ''} When it finishes, it tells ${targets.join(', ')}.`.trim();
  }
  return { now: nowText, next, needsYou, healthy: !needsYou && !failed && run.status !== 'failed' };
}

function fmtLeft(ms: number): string {
  const m = Math.max(1, Math.round(ms / 60_000));
  if (m < 90) return `${m} ${m === 1 ? 'minute' : 'minutes'}`;
  const h = ms / 3_600_000;
  return h < 48 ? `${h < 10 ? h.toFixed(1).replace(/\.0$/, '') : Math.round(h)} hours` : `${Math.round(h / 24)} days`;
}

export interface HandledItem {
  kind: 'retry' | 'split' | 'stall' | 'throttle' | 'stream' | 'queue' | 'tune' | 'route' | 'counts' | 'restore' | 'alert' | 'arrival';
  text: string;
}

/** What the run sorted out by itself, so nobody had to watch it: retries, splits, slow-downs, checks. */
export function handledForYou(run: Run): HandledItem[] {
  const out: HandledItem[] = [];
  const leaves = leafChunks(run.chunks);
  const retried = leaves.filter((c) => (c.tries ?? c.attempts) > 1);
  if (retried.length) {
    const ok = retried.filter((c) => c.status === 'completed').length;
    const still = retried.filter((c) => c.status === 'running' || c.status === 'launching' || c.status === 'pending').length;
    out.push({ kind: 'retry', text: `${plural(retried.length, 'chunk')} failed and ${retried.length === 1 ? 'was' : 'were'} retried: ${numText(ok)} finished${still ? `, ${numText(still)} still going` : ''}.` });
  }
  const split = run.chunks.filter((c) => c.status === 'split').length;
  if (split) out.push({ kind: 'split', text: `${plural(split, 'chunk')} reached a limit and ${split === 1 ? 'was' : 'were'} split in half, then run again.` });
  const stalls = run.chunks.reduce((n, c) => n + (c.stalls ?? 0), 0);
  if (stalls) out.push({ kind: 'stall', text: `${plural(stalls, 'search', 'searches')} stopped making progress and ${stalls === 1 ? 'was' : 'were'} restarted.` });
  if (run.throttle) out.push({ kind: 'throttle', text: `Cribl was busy, so it lowered to ${run.throttle.limit} searches at a time; it raises it again as launches succeed.` });
  if (run.stream?.limit !== undefined) out.push({ kind: 'stream', text: `Stream was backing up (${run.stream.reason ?? 'a Destination'}), so it lowered to ${run.stream.limit} searches at a time to keep live data flowing; it raises it again as Stream catches up.` });
  if (run.load && run.status === 'running') out.push({ kind: 'queue', text: 'Some searches are waiting in Cribl\'s search queue; they start as soon as Cribl has room.' });
  if (run.flow && Object.keys(run.flow.rates).length > 1) out.push({ kind: 'tune', text: `Tried ${Object.keys(run.flow.rates).length} speeds and settled on ${run.flow.limit} searches at a time, the fastest.` });
  const watched = (run.streamSetup ?? []).filter((s) => s.state === 'ready' && s.watchAt && !s.broken);
  if (watched.length && run.status === 'running') out.push({ kind: 'route', text: `Checks every 5 minutes that ${watched.length === 1 ? 'its Route is' : 'its Routes are'} still in Stream; ${watched.length === 1 ? 'it is' : 'they are'}. If one goes, the run pauses and alerts.` });
  if (run.restore?.state === 'ready' && run.restore.readyBy !== 'user') out.push({ kind: 'restore', text: `Saw the DDAA restore finish and started copying${run.restore.readyAt ? ` at ${new Date(run.restore.readyAt).toISOString().slice(11, 16)} UTC` : ''}.` });
  if (run.countCheck?.state === 'completed' && !run.countCheck.mismatched?.length && !run.countCheck.missing) out.push({ kind: 'counts', text: 'Counted the source again for every chunk: everything matches.' });
  if (run.cache?.verify === 'completed') out.push({ kind: 'counts', text: 'Counted the Lake cache until its total settled: it holds every event.' });
  if (run.arrivalCheck?.state === 'completed' && arrivalState(run.arrivalCheck) === 'pass') out.push({ kind: 'arrival', text: 'Counted the events in Lake after Stream wrote its files: all there.' });
  if (run.alerted?.confirm?.state === 'sent') out.push({ kind: 'alert', text: 'Read Cribl\'s log to confirm the alert was sent.' });
  return out;
}
