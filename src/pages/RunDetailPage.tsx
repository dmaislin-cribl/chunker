

import { runningJobIds } from '../../shared/run/runJobs';
import HeaderActions from '../components/HeaderActions';
import TrialCard from '../components/run/TrialCard';
import ScaleCard from '../components/run/ScaleCard';
import { confirmText } from '../../shared/alerts/alertConfirm';
import { maxChunksOf } from '../../shared/run/chunkLimit';
import { waitProgress } from '../../shared/run/progress';
import { waitingToStart } from '../../shared/plan/stagger';
import { announce, revealAtTop, revealIfHidden } from '../lib/stepFlow';
import { Alert, Link, Breadcrumb, Breadcrumbs, Button, IconButton, Menu, Modal, PageHeader, Spinner, TabNav, Text, Toast } from '@capra/core';
import { Copy, Download, Ellipsis, Pause, Play, Reload, Stream } from '@capra/icons';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { leafChunks } from '../../shared/run/chunking';

import ChunkMascot, { PageCrumbs } from '../components/ChunkMascot';

import RetryStoppedModal from '../components/RetryStoppedModal';
import { pickUpPoint, stopPickUp, stoppedChunks } from '../../shared/plan/pickUp';
import { describeDestination, runDestinations } from '../../shared/plan/deliver';
import { needsEngine } from '../../shared/store';
import type { CommandType, Run } from '../../shared/types';
import { failureGroups, runStats, type Segment } from '../../shared/run/stats';
import RunTimeline from '../components/RunTimeline';

import LiveFlow from '../components/flow/LiveFlow';
import LateDataCard from '../components/LateDataCard';
import { canDrive, NEWER_RUN_TEXT } from '../../shared/run/migrate';
import StreamRoutingCard from '../components/StreamRoutingCard';
import CleanupApprovalCard from '../components/run/CleanupApprovalCard';
import { cleanupAsks, cleanupTasks } from '../../shared/stream/cleanupPlan';
import RestoreCard from '../components/RestoreCard';
import RunProgressDialog from '../components/RunProgressDialog';
import { routedTargets as routedTargetsOf, streamLeftovers } from '../../shared/stream/streamRouting';
import { runAgainState } from '../lib/templates';

import RunResultsTab from '../components/RunResultsTab';
import ExportResultsModal from '../components/ExportResultsModal';
import { runExportCandidates, type ExportCandidate } from '../../shared/run/resultsExport';
import ValidationTab from '../components/ValidationTab';
// The Flow tab carries three.js, ECharts and React Flow: loaded only when it is opened.
const FlowTab = lazy(() => import('../components/run/FlowTab'));
import { EnginePill, RunStatusPill } from '../components/common';
import { deleteRun, driveAgain, forceStop, moveRun, runSaveError, sendCommand, streamLeftoverText } from '../lib/actions';
import type { SaveError } from '../../shared/app/driver';
import { TERMINAL as TERMINAL_RUN } from '../../shared/engine/chunks';
import { browserEngine } from '../lib/browserEngine';
import { fmtAgo, fmtDuration, fmtNum, fmtStamp, fmtTime } from '../lib/format';
import { useAppState, useCurrentUser, useRun } from '../lib/hooks';
import { store } from '../lib/clients';
import HelpTip from '../components/HelpTip';
import ResizeModal from '../components/ResizeModal';
import ParallelModal from '../components/ParallelModal';
import { loadText } from '../../shared/plan/searchLoad';
import type { SharingAnswer } from '../../shared/plan/sharing';
import SaveTemplateModal from '../components/SaveTemplateModal';
import ChunkQueriesDrawer from '../components/ChunkQueriesDrawer';
import DiagnoseModal, { DiagnosisView } from '../components/DiagnoseModal';
import RunOverview, { type NextAction, type OverviewTarget } from '../components/RunOverview';
import { slowestChunk, type Diagnosis } from '../../shared/app/flow';
import { runReport } from '../../shared/run/report';
import { confirmWarning, confirmDanger, type Owner } from '../lib/confirm';
import { rerunAdvice } from '../../shared/run/validate';
import ResendAlertModal from '../components/ResendAlertModal';
import AlertLimitModal from '../components/AlertLimitModal';
import { alertLimit, alertLimitText } from '../../shared/alerts/notify';
import { concurrencyMax } from '../../shared/plan/searchCapacity';
import { useSearchCapacity } from '../lib/useSearchCapacity';
import { useRunRoom } from '../lib/useRunRoom';
import { usePanelView } from '../lib/collapse';
import RunControlsDrawer from '../components/RunControlsDrawer';
import { Sliders } from '@capra/icons';
import { errMsg } from '../../shared/text';
import { ChunksTab } from '../components/run/ChunksTab';
import { ActivityTab } from '../components/run/ActivityTab';
import { saveFile } from '../lib/download';
import { quiet } from '../../shared/app/bestEffort';

/** The engine should save a heartbeat at least once a minute; warn well after that. */
const STALE_MS = 4 * 60_000;

export default function RunDetailPage() {
  const me = useCurrentUser();
  const { id = '' } = useParams();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { backend, settings } = useAppState();
  const { data: run, error, loading, refresh, setData } = useRun(id);
  const [busy, setBusy] = useState<string>();
  /** When Stop was asked on this page: if the run is still going a minute later, Force stop is offered. */
  const [stopAskedAt, setStopAskedAt] = useState<number>();
  const [segment, setSegment] = useState<Segment>();
  const [resizeOpen, setResizeOpen] = useState(false);
  const [retryStoppedOpen, setRetryStoppedOpen] = useState(false);
  const [suggestPacing, setSuggestPacing] = useState(false);
  /** The engine couldn't save this run (shared/app/driver.ts saveOrHalt). */
  const [saveErr, setSaveErr] = useState<SaveError>();
  useEffect(() => {
    let live = true;
    if (id) void runSaveError(id).then((e) => live && setSaveErr(e && Date.now() - e.at < 86_400_000 ? e : undefined));
    return () => {
      live = false;
    };
  }, [id, run?.updatedAt, stopAskedAt]);
  const [resendOpen, setResendOpen] = useState(false);
  const [limitOpen, setLimitOpen] = useState(false);
  const [parallelOpen, setParallelOpen] = useState(false);
  // Read only while a dialog that changes parallel searches is open.
  // The Controls panel (1.3.98) remembers whether it was left open, per user (KV prefs).
  const controls = usePanelView('run:controls', 'medium', true);
  const live = run?.status === 'running' || run?.status === 'paused';
  const controlsOpen = !controls.collapsed && !!live;
  const room = useRunRoom(controlsOpen, useMemo(() => (run?.chunks ?? []).flatMap((c) => (c.jobId ? [c.jobId] : [])), [run?.chunks]));
  const capacityRead = useSearchCapacity((parallelOpen || resizeOpen) && !controlsOpen);
  const capacity = controlsOpen ? room.cap : capacityRead;
  const [queriesOpen, setQueriesOpen] = useState(false);
  const [diagOpen, setDiagOpen] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  // Captured when the dialog opens, so the run's refreshes don't reset the picked searches.
  const [exportCandidates, setExportCandidates] = useState<ExportCandidate[]>();
  const openExport = () => run && setExportCandidates(runExportCandidates(run));
  const [diagnosis, setDiagnosis] = useState<Diagnosis>();
  useEffect(() => {
    let live = true;
    store.diagnosis(id).then((d) => live && setDiagnosis(d)).catch(quiet('RunDetailPage'));
    return () => {
      live = false;
    };
  }, [id]);

  // Page title shows live progress, so a background tab tells you how far along the run is.
  const pct = run ? Math.round(runStats(run, Date.now()).fraction * 100) : 0;
  useEffect(() => {
    if (!run) return;
    document.title = `${run.status === 'running' ? `${pct}% · ` : ''}${run.config.name} · Chunker`;
    return () => {
      document.title = 'Chunker';
    };
  }, [run, pct]);

  // Deliver automatically off: when the cache is complete, ask right away (once per page load) instead
  // of leaving a run that just waits.
  const [readyPrompt, setReadyPrompt] = useState(false);
  const prompted = useRef(new Set<string>());
  useEffect(() => {
    if (!run || run.status !== 'waiting_to_send' || run.cache?.sendRequested || run.config.lake?.autoSend || prompted.current.has(run.id)) return;
    prompted.current.add(run.id);
    setReadyPrompt(true);
  }, [run]);

  // Say so when the run finishes while you're watching.
  const lastStatus = useRef(run?.status);
  useEffect(() => {
    const prev = lastStatus.current;
    lastStatus.current = run?.status;
    if (!run || !prev || prev === run.status) return;
    if (run.status === 'completed') Toast.success(`"${run.config.name}" completed.`);
    else if (run.status === 'completed_with_errors') Toast.warning(`"${run.config.name}" finished and needs attention.`);
    else if (run.status === 'waiting_to_send') Toast.info(`"${run.config.name}" is ready to send.`);
    else if (run.status === 'failed') Toast.error(`"${run.config.name}" failed.`);
  }, [run]);

  // A run that no longer exists (deleted, or preview's Start over) sends you to Runs and replaces the
  // address, so the Cribl shell can't reopen the dead page. A load error stays, with a way back.
  useEffect(() => {
    if (loading || run || error) return;
    let live = true;
    // Ask once more, so one empty answer during a refresh never bounces you off a real run.
    store.getRun(id).then((again) => {
      if (!live || again) return;
      Toast.info('That run no longer exists, so you are back on Runs.');
      navigate('/', { replace: true });
    }).catch(quiet('RunDetailPage'));
    return () => { live = false; };
  }, [loading, run, error, id, navigate]);

  const tab = pathname.endsWith('/flow') ? 'flow' : pathname.endsWith('/validation') ? 'validation' : pathname.endsWith('/activity') ? 'activity' : pathname.endsWith('/results') ? 'results' : 'chunks';

  if (loading && !run) return <div className="content"><div className="span-12"><Spinner title="Loading run" /></div></div>;
  if (!run) {
    return (
      <>
        <PageHeader breadcrumbs={<PageCrumbs><Breadcrumbs><Breadcrumb href="/">Runs</Breadcrumb><Breadcrumb>Not found</Breadcrumb></Breadcrumbs></PageCrumbs>} />
        <div className="content"><div className="span-12"><Alert appearance="danger" title="Run not found" action={{ label: 'Back to Runs', onClick: () => navigate('/', { replace: true }) }}>{error ?? 'This run was deleted or never existed.'}</Alert></div></div>
      </>
    );
  }

  const act = async (label: string, fn: () => Promise<Run | undefined | void>, done?: string) => {
    setBusy(label);
    try {
      const next = await fn();
      if (next) setData(next);
      if (done) Toast.success(done);
      await refresh();
    } catch (e) {
      Toast.error(`${label} failed: ${errMsg(e)}`);
    } finally {
      setBusy(undefined);
    }
  };
  const command = (type: CommandType, label: string, done: string) => act(label, () => sendCommand(run, type), done);
  const confirmResend = () => setResendOpen(true);
  const downloadReport = () => {
    saveFile(`${run.config.name.replace(/[^\w.-]+/g, '_').slice(0, 80) || run.id}-report.md`, runReport(run), 'text/markdown');
  };

  const leaves = leafChunks(run.chunks);
  const stats = runStats(run, Date.now());
  const done = stats.completed;
  /** One click deeper from a Run status tile: a tab, or a card further down the page. */
  const openTarget = (t: OverviewTarget) => {
    // 1.3.115: lands below the pinned preview banner, like every other jump in the app.
    const scroll = (id: string) => setTimeout(() => revealAtTop(document.getElementById(id)), 50);
    if (t === 'stream' || t === 'flow') return scroll(`run-${t}`);
    if (t === 'cache') { if (tab !== 'chunks') navigate(`/runs/${run.id}`); return scroll('run-cache'); }
    navigate(`/runs/${run.id}${t === 'chunks' ? '' : `/${t}`}`);
    scroll('run-detail');
  };
  const failed = stats.failed;
  const unfinished = leaves.filter((c) => c.status !== 'completed').length;
  const active = needsEngine(run);
  // 1.3.99: failed chunks can be re-run while the run goes (before, only from Validation, chunk by chunk).
  // 1.3.101: skipped and stopped chunks too, so one button retries everything that didn't finish.
  const failedNow = leaves.filter((c) => c.status === 'failed' || c.status === 'canceled').map((c) => c.id);
  const anySkipped = leaves.some((c) => c.status === 'canceled');
  const rerunFailed = () => {
    const a = rerunAdvice(run, failedNow);
    if (!a.allowed) { confirmWarning({ title: a.title, content: a.text, confirmButtonText: 'Close', onConfirm: () => undefined }); return; }
    confirmWarning({
      title: a.title,
      content: a.text,
      confirmButtonText: a.duplicates ? 'Re-run and send duplicates' : a.ids.length === 1 ? 'Re-run chunk' : `Re-run ${a.ids.length} chunks`,
      onConfirm: () => act('Re-run failed', () => sendCommand(run, 'rerunChunks', { chunkIds: a.ids }), `Re-running ${a.ids.join(', ')}. ${a.ids.length === 1 ? 'It starts' : 'They start'} with the next chunks.`),
    });
  };
  // Stop asked here over a minute ago and the run still runs, or a stopped run still waits on cancels Cribl refused.
  const stuckStop = (active && !TERMINAL_RUN.has(run.status) && stopAskedAt !== undefined && Date.now() - stopAskedAt > 60_000)
    || (TERMINAL_RUN.has(run.status) && !!run.pendingCancels?.length && !!run.finishedAt && Date.now() - run.finishedAt > 60_000);
  const events = stats.events;
  const failures = failed ? failureGroups(run) : [];
  /** The Stream card goes above the tabs while you have to commit and deploy, below them otherwise. */
  const streamNeedsYou = !!run.streamSetup?.some((x) => (x.state === 'pending' && x.awaiting) || x.cleanupUncommitted || x.state === 'failed');
  const stale = active && !saveErr?.halted && Date.now() - (run.heartbeat?.at ?? run.updatedAt) > STALE_MS;
  /** Delete is the way out when the run looks active but its engine can't save it, or hasn't for 10 minutes. */
  const deleteAnyway = active && (!!saveErr?.halted || (!!saveErr && stuckStop) || Date.now() - (run.heartbeat?.at ?? run.updatedAt) > 10 * 60_000);
  const canSend = !!run.cache && (run.status === 'waiting_to_send' || (run.status === 'completed_with_errors' && run.cache.send === 'failed')) && !run.cache.sendRequested;
  const paused = run.status === 'paused';
  const brokenRoute = run.streamSetup?.find((x) => x.broken)?.broken;
  const inFlight = run.chunks.filter((c) => c.status === 'running' || c.status === 'launching').length;
  const pickUp = pickUpPoint(run);
  const stopped = stoppedChunks(run);
  const canRetry = !active && !paused && (unfinished > 0 || run.cache?.verify === 'failed');
  // 1.3.73: chunks whose last attempt failed and that are waiting to retry (or resuming an export).
  const retrying = leafChunks(run.chunks).filter((c) => c.status === 'pending' && (c.resume || /^Attempt \d+ failed/.test(c.error ?? ''))).length;
  const canPace = run.status === 'running' || paused;
  const adjustRemaining = () => {
    setSuggestPacing(true);
    setResizeOpen(true);
  };
  const waitingFor = run.after && run.status === 'running' && !run.chunks.some((c) => c.attempts > 0) ? run.after : undefined;
  const cacheLeft = !!run.cache && run.cache.create === 'completed' && run.cache.cleanup !== 'completed';

  // 1.3.134: say whose run it is before changing someone else's (shared/run/ownership.ts); nothing is refused.
  const own = (verb: string): Owner => ({ createdBy: run.createdBy, me, verb });
  const confirmStop = () =>
    confirmWarning({
      title: 'Stop this run?',
      owner: own('Stopping it'),
      content: `Running searches are canceled and waiting chunks are skipped. ${run.config.delivery === 'direct' ? 'Chunks that already sent events are not undone. ' : run.config.delivery === 'export' ? 'Events already written to the dataset stay there. ' : ''}You can retry the unfinished chunks later.`,
      confirmButtonText: 'Stop run',
      onConfirm: () => { setStopAskedAt(Date.now()); return command('stop', 'Stop', 'Stop requested.'); },
    });

  const confirmForceStop = () =>
    confirmDanger({
      title: TERMINAL_RUN.has(run.status) ? 'Stop waiting for these searches?' : 'Force stop this run?',
      owner: TERMINAL_RUN.has(run.status) ? undefined : own('Force stopping it'),
      content: TERMINAL_RUN.has(run.status)
        ? `The run has finished (${run.status}), but Cribl hasn't canceled ${run.pendingCancels?.length ?? 0} of its searches. The app cancels them from here, as the app itself when your browser isn't allowed, and stops waiting. The run's result doesn't change.`
        : `Use this only when Stop didn't work. The app cancels each search the run has running from here (${runningJobIds(run).length} now), as the app itself when your browser isn't allowed, then marks the run stopped without waiting for the engine. Finished chunks are kept; Retry unfinished can carry on later.`,
      confirmButtonText: 'Force stop',
      onConfirm: () => act('Force stop', async () => {
        const out = await forceStop(run);
        if (out.notStopped.length) Toast.error(`Stopped the run, but Cribl still reports ${out.notStopped.join(', ')} running. Cancel ${out.notStopped.length === 1 ? 'it' : 'them'} in Jobs and logs or in Cribl Search.`);
        return out.run;
      }, TERMINAL_RUN.has(run.status) ? 'No longer waiting for those searches.' : 'Run force stopped.'),
    });

  const confirmPause = () =>
    confirmWarning({
      title: 'Pause this run?',
      owner: own('Pausing it'),
      content: `No new chunks start. ${inFlight ? `The ${inFlight} running ${inFlight === 1 ? 'chunk finishes' : 'chunks finish'} normally, so nothing is cut off or written twice. ` : ''}Finished chunks are kept. Choose Resume to carry on from where it stopped.`,
      confirmButtonText: 'Pause',
      onConfirm: () => command('pause', 'Pause', 'Pausing: no new chunks will start.'),
    });

  const confirmRetry = () => (stopped.length && stopPickUp(run) === 'duplicates' ? setRetryStoppedOpen(true) : confirmRetryAll());
  const confirmRetryAll = () =>
    confirmWarning({
      title: `Retry ${unfinished || ''} unfinished ${unfinished === 1 ? 'chunk' : 'chunks'}?`.replace('  ', ' '),
      owner: own('Retrying it'),
      content:
        `${stopped.length && stopPickUp(run) === 'exact' ? `${stopped.length === 1 ? `${stopped[0].id}, which Stop cut off part-way, picks` : `The ${stopped.length} chunks Stop cut off part-way pick`} up exactly: Chunker counts what ${stopped.length === 1 ? 'it' : 'they'} wrote and writes only the rest. ` : ''}${run.config.delivery === 'direct'
          ? 'Chunks that failed part-way may have sent some events already, so retrying can deliver those events twice.'
          : 'Completed chunks are kept. In Lake mode only the newest attempt of each chunk is counted and sent.'}`,
      confirmButtonText: 'Retry',
      onConfirm: () => command('retry', 'Retry', 'Retrying unfinished chunks.'),
    });

  // While the run is going, only chunks that already failed are retried; running chunks are left alone.
  const confirmRetryFailed = () =>
    confirmWarning({
      owner: own('Retrying it'),
      title: `Retry ${failed} failed ${failed === 1 ? 'chunk' : 'chunks'} now?`,
      content: `They go back in the queue behind the waiting chunks. Running chunks are not touched. ${
        run.config.delivery === 'direct' || run.config.delivery === 'export'
          ? 'A chunk that failed part-way may have written some events already, so retrying can write those events twice.'
          : 'In Lake mode only the newest attempt of each chunk is counted and sent.'
      }`,
      confirmButtonText: 'Retry failed',
      onConfirm: () => command('retryFailed', 'Retry failed', 'Retrying failed chunks.'),
    });

  const multi = !!run.config.lake?.destinations?.length;
  const failedBatches = run.cache?.deliveries?.filter((b) => b.status === 'failed').length ?? 0;
  const sendLabel = multi ? (failedBatches ? `Deliver ${failedBatches} failed ${failedBatches === 1 ? 'batch' : 'batches'} again` : 'Deliver') : 'Send to Stream';
  /** What Deliver (or Send to Stream) will do, for its confirmation and the cache-ready pop-up. */
  const sendLines = (): string[] => {
    if (multi) {
      const dests = runDestinations(run.config);
      const lines = failedBatches
        ? [
            `Reruns only the ${fmtNum(failedBatches)} failed ${failedBatches === 1 ? 'batch' : 'batches'}; batches that finished are not delivered again.`,
            'A failed batch may already have delivered some of its events. Lake and Lakehouse destinations with tags can tell those apart (see the Destinations table); Stream destinations may receive them twice.',
          ]
        : [
            `The cache dataset "${run.config.lake?.datasetId}" holds ${fmtNum(run.cache?.verifyCount)} events from ${leaves.length} chunks.`,
            `It is delivered to ${dests.map(describeDestination).join(', ')}, in batches of chunks, ${run.config.concurrency} ${run.config.concurrency === 1 ? 'search' : 'searches'} at a time.`,
          ];
      lines.push(run.config.lake?.deleteAfterSend ? 'The cache is deleted once every destination has its data.' : 'The cache is kept until you delete it.');
      return lines;
    }
    const lines = [
      `The cache dataset "${run.config.lake?.datasetId}" holds ${fmtNum(run.cache?.verifyCount)} events from ${leaves.length} chunks.`,
      'One search will read it and send everything to Stream.',
      run.config.lake?.deleteAfterSend ? 'The dataset is deleted after the send succeeds.' : 'The dataset is kept until you delete it.',
    ];
    if (run.cache?.send === 'failed') lines.push('An earlier send failed part-way, so some events may already be at the destination and could arrive twice. Check the destination first.');
    return lines;
  };
  const startSend = () => command('send', 'Send', multi ? 'Delivery started.' : 'Send started.');
  const confirmSend = () => confirmWarning({ owner: own('Sending it'), title: `${sendLabel}?`, content: sendLines().join(' '), confirmButtonText: sendLabel, onConfirm: startSend });

  // The Run status card's top line: what is happening and what, if anything, you need to do.
  const destText = run.cache ? runDestinations(run.config).map(describeDestination).join(', ') : '';
  const held = (run.streamSetup ?? []).filter((x) => x.awaiting && x.state === 'pending');
  const cleanupGroups = [...new Set((run.streamSetup ?? []).filter((x) => x.cleanupUncommitted).map((x) => x.group))];
  const wait = waitProgress(run, Date.now());
  const next: NextAction = (() => {
    if (canSend && run.status === 'waiting_to_send') return {
      appearance: 'warning',
      text: `The cache is complete and checked: ${fmtNum(run.cache?.verifyCount)} events from ${fmtNum(leaves.length)} chunks. Nothing goes to ${destText || 'the destinations'} until you choose ${sendLabel}.`,
      action: { label: sendLabel, onClick: confirmSend, pending: busy === 'Send' },
    };
    if (canSend) return { appearance: 'danger', text: `Delivery failed part-way. Fix the cause, then choose ${sendLabel}.`, action: { label: sendLabel, onClick: confirmSend, pending: busy === 'Send' } };
    if (run.status === 'waiting_to_send' && run.cache?.sendRequested) return { appearance: 'info', text: `Delivering the cache to ${destText}.` };
    if (held.length && run.status === 'running') return { appearance: 'warning', text: `On hold: commit and deploy Worker Group ${[...new Set(held.map((x) => x.group))].join(', ')} in Stream. The run starts sending by itself once it is deployed.`, action: { label: 'Show the steps', onClick: () => openTarget('stream') } };
    if (paused) return { appearance: 'warning', text: `${run.pauseWhy === 'trial' ? 'Paused after the tried window: check it above.' : 'Paused.'} ${fmtNum(unfinished)} ${unfinished === 1 ? 'chunk is' : 'chunks are'} waiting.`, action: { label: run.pauseWhy === 'trial' ? 'Continue' : 'Resume', onClick: () => void command('resume', 'Resume', 'Resuming. The next chunks start within a minute.'), pending: busy === 'Resume' } };
    if (run.status === 'running') return {
      appearance: failed ? 'warning' : 'info',
      text: run.countCheck && run.countCheck.state !== 'completed' && run.countCheck.state !== 'failed'
        ? `Every chunk is in. Counting the source to compare with what was delivered${wait ? `: ${wait.text}` : ''}. This is slow but normal; nothing for you to do.`
        : run.cache && !run.config.export && run.cache.verify === 'running'
          ? `Every chunk is in the cache. Counting it until the totals settle${wait ? `: ${wait.text}` : ''}. Nothing for you to do.`
          : `Running: ${fmtNum(done)} of ${fmtNum(leaves.length)} chunks done${failed ? `, ${fmtNum(failed)} failed (retried automatically)` : ''}${stats.etaMs !== undefined ? `, ≈ ${fmtDuration(stats.etaMs)} left` : ''}.${leaves.some((c) => c.provisioning) ? ' Cribl Search is provisioning compute for some searches (Provisioning instances...): the first search on a dataset after a quiet spell waits a minute or two for it.' : ''} Nothing for you to do.${run.config.delivery === 'lake' ? (run.config.lake?.autoSend ? ' When the cache is complete it is delivered automatically.' : ` When the cache is complete, this line asks you to choose ${sendLabel}.`) : ''}`,
    };
    if (canRetry) return { appearance: 'danger', text: `${run.status === 'failed' ? 'Failed' : 'Finished with errors'}: ${fmtNum(unfinished)} ${unfinished === 1 ? 'chunk' : 'chunks'} not done.`, action: { label: 'Retry unfinished', onClick: confirmRetry, pending: busy === 'Retry' } };
    if (cleanupGroups.length) return { appearance: 'warning', text: `Finished. To make the Stream cleanup live, commit and deploy Worker Group ${cleanupGroups.join(', ')}.`, action: { label: 'Show the steps', onClick: () => openTarget('stream') } };
    if (run.status === 'completed') return { appearance: 'success', text: `Finished: ${fmtNum(events)} events${destText ? ` delivered to ${destText}` : ''} in ${fmtDuration(stats.elapsedMs)}.${wait ? ` ${wait.text}.` : ''}` };
    if (run.status === 'canceled') return { appearance: 'default', text: 'Stopped. Finished chunks are kept; Run again or Retry unfinished carries on.' };
    return { appearance: 'default', text: run.status.replaceAll('_', ' ') };
  })();

  const confirmDeleteCache = () =>
    confirmDanger({
      title: 'Delete the cache dataset?',
      content: `Lake dataset "${run.config.lake?.datasetId}" and the events in it are deleted. This can't be undone. Cribl can take 24 hours or more to finish removing it.`,
      confirmButtonText: 'Delete dataset',
      onConfirm: () => command('deleteCache', 'Delete cache', 'Cache dataset deleted.'),
    });

  const streamLeft = streamLeftovers(run);
  const confirmDeleteRun = () =>
    confirmDanger({
      title: 'Delete this run?',
      owner: own('Deleting it'),
      content: `"${run.config.name}" is removed from the app, and a copy is kept in the run archive (Runs, Archive) unless Settings turn it off. Nothing in Cribl Search, Lake or your destinations is deleted.${streamLeft.length ? ` ${streamLeftoverText(streamLeft)} ${deleteAnyway ? 'Deleting it leaves that in Stream: remove it afterwards on Cleanup, Stream.' : 'Delete waits until that is done, so nothing the run added stays in Stream.'}` : ''}${cacheLeft ? ' Its cache dataset is kept; delete it from Cache datasets.' : ''}${deleteAnyway ? ' It still looks active, but its engine hasn\'t been able to save it, so deleting it is what stops it: no engine drives it afterwards and it sends no more alerts. Searches it already started finish in Cribl Search; Stop them there if needed.' : ''}`,
      confirmButtonText: 'Delete run',
      onConfirm: async () => {
        try {
          const { left, archived } = await deleteRun(run, { force: deleteAnyway });
          const kept = archived ? ' A copy is in the run archive.' : '';
          if (left.length) Toast.warning(`Deleted.${kept} ${streamLeftoverText(left)} Remove it on the Stream map.`);
          else if (archived) Toast.success(`Deleted "${run.config.name}".${kept}`);
          navigate('/');
        } catch (e) {
          Toast.error(`Delete run failed: ${errMsg(e)}`);
        }
      },
    });

  // Runs execute on Cribl. Older runs still on the browser engine can be moved there; nothing moves the other way.
  const confirmMove = () =>
    confirmWarning({
      title: 'Run this on Cribl instead?',
      content: 'The server-side engine takes over. You can close the browser and the run keeps going. Its searches use the app’s permissions.',
      confirmButtonText: 'Move run',
      onConfirm: () => act('Move run', () => moveRun(run, 'backend'), 'Run moved.'),
    });

  const tabs = [
    { key: 'chunks', name: `Chunks (${leaves.length})`, href: `/runs/${run.id}` },
    { key: 'flow', name: 'Flow', href: `/runs/${run.id}/flow` },
    { key: 'results', name: 'Results', href: `/runs/${run.id}/results` },
    { key: 'validation', name: 'Validation', href: `/runs/${run.id}/validation` },
    { key: 'activity', name: 'Activity', href: `/runs/${run.id}/activity` },
  ];

  return (
    <>
      <PageHeader
        breadcrumbs={<PageCrumbs><Breadcrumbs><Breadcrumb href="/">Runs</Breadcrumb><Breadcrumb>{run.config.name}</Breadcrumb></Breadcrumbs></PageCrumbs>}
        actions={
          <HeaderActions>
            <HelpTip placement="bottom" label="this run" text="Stop cancels running searches. Retry unfinished runs failed or stopped chunks again and keeps finished ones. Run again copies the settings to a new run. The run keeps going on Cribl when you close the app." />
            <RunStatusPill status={run.status} />
            <EnginePill engine={run.engine} />
            {canSend && <Button variant="primary" leadingIcon={Stream} onClick={confirmSend} pending={busy === 'Send'}>{sendLabel}</Button>}
            <Button variant="secondary" onClick={() => navigate(`/runs/${run.id}/play`)}>{active || paused ? 'Play while it runs' : 'Play'}</Button>
            {(run.status === 'running' || paused) && <Button variant={controlsOpen ? 'primary' : 'secondary'} leadingIcon={Sliders} onClick={controls.toggle} aria-pressed={controlsOpen}>Controls</Button>}
            {run.status === 'running' && <Button variant="secondary" leadingIcon={Pause} onClick={confirmPause} pending={busy === 'Pause'}>Pause</Button>}
            {canPace && <Button variant="secondary" onClick={() => { setSuggestPacing(false); setResizeOpen(true); }}>Pacing</Button>}
            {paused && <Button variant="primary" leadingIcon={Play} onClick={() => command('resume', 'Resume', 'Resuming. The next chunks start within a minute.')} pending={busy === 'Resume'}>Resume</Button>}
            {(active || paused) && failedNow.length > 0 && <Button variant="secondary" leadingIcon={Reload} onClick={rerunFailed} pending={busy === 'Re-run failed'}>{`${anySkipped ? 'Re-run failed and skipped' : 'Re-run failed'} (${failedNow.length})`}</Button>}
            {(run.status === 'running' || paused) && <Button appearance="danger" onClick={confirmStop} pending={busy === 'Stop'}>Stop run</Button>}
            {canRetry && <Button leadingIcon={Reload} onClick={confirmRetry} pending={busy === 'Retry'}>Retry unfinished</Button>}
            {run.config.delivery === 'search' && run.chunks.some((c) => c.jobId) && <Button variant="secondary" leadingIcon={Download} onClick={openExport}>Export results</Button>}
            {!active && !paused && <Button variant={canRetry || canSend ? 'secondary' : 'primary'} leadingIcon={Copy} onClick={() => navigate('/runs/new', { state: runAgainState(run) })}>Run again</Button>}
            {/* 1.3.76: Capra sized the panel to the already-shortened labels (173 px, "Downlo…(Markdown)"); a minimum width fits every label. */}
            <Menu maxWidth={480} FORCE__className="run-more-menu" trigger={<IconButton icon={Ellipsis} aria-label="More actions" variant="tertiary" />}>
              <Menu.Item label="Download report (Markdown)" onPress={downloadReport} />
              <Menu.Item label="Show the query each chunk runs" onPress={() => setQueriesOpen(true)} />
              {run.config.delivery !== 'search' && run.chunks.some((c) => c.jobId) && <Menu.Item label="Export results from Search history" onPress={openExport} />}
              {slowestChunk(run) && <Menu.Item label="Diagnose slowness" onPress={() => setDiagOpen(true)} />}
              {(run.status === 'running' || paused) && <Menu.Item label="Change parallel searches at a time" onPress={() => setParallelOpen(true)} />}
              {(active || !!run.pendingCancels?.length) && <Menu.Item label="Force stop (when Stop doesn't work)" onPress={confirmForceStop} />}
              {active && <Menu.Item label="Copy settings to a new run" onPress={() => navigate('/runs/new', { state: runAgainState(run) })} />}
              {TERMINAL_RUN.has(run.status) && <Menu.Item label={run.config.alert?.notify?.length ? 'Send the alert again…' : 'Send an alert…'} onPress={confirmResend} />}
              {!!run.config.alert?.notify?.length && <Menu.Item label="Alert limit…" onPress={() => setLimitOpen(true)} />}
              <Menu.Item label="Save as template" onPress={() => setTemplateOpen(true)} />
              <Menu.Item label="Logs: searches, errors and alerts" onPress={() => navigate(`/logs?run=${encodeURIComponent(run.id)}`)} />
              {run.engine === 'browser' && backend?.available && (active ? true : run.status !== 'completed') && (
                <Menu.Item label="Run on Cribl (server-side)" onPress={confirmMove} />
              )}
              {cacheLeft && !active && <Menu.Item label="Delete cache dataset" variant="danger" onPress={confirmDeleteCache} />}
              <Menu.Item label="Delete run" variant="danger" disabled={active && !deleteAnyway} onPress={confirmDeleteRun} />
            </Menu>
          </HeaderActions>
        }
        navigation={<div data-tour="run-tabs"><TabNav aria-label="Run sections" activeKey={tab} items={tabs} /></div>}
      />
      {retryStoppedOpen && (
        <RetryStoppedModal run={run} unfinished={unfinished} onClose={() => setRetryStoppedOpen(false)}
          onRetry={(skip) => { setRetryStoppedOpen(false); void act('Retry', () => sendCommand(run, 'retry', { skipStopped: skip }), skip ? 'Retrying the other unfinished chunks; the stopped ones stay stopped.' : 'Retrying unfinished chunks.'); }} />
      )}
      {resendOpen && <ResendAlertModal run={run} onClose={() => setResendOpen(false)} onSent={() => void refresh()} />}
      {limitOpen && <AlertLimitModal run={run} onClose={() => setLimitOpen(false)} onSaved={() => void refresh()} />}
      <SaveTemplateModal isOpen={templateOpen} config={run.config} onClose={() => setTemplateOpen(false)} />
      {exportCandidates && <ExportResultsModal title={`Export results: ${run.config.name}`} fileBase={`${run.config.name}_${run.id}`} candidates={exportCandidates} timeZone={run.config.timeZone} fromRun={{ runId: run.id, runName: run.config.name }} onClose={() => setExportCandidates(undefined)} />}
      <ResizeModal
        run={run}
        isOpen={resizeOpen}
        onClose={() => setResizeOpen(false)}
        suggest={suggestPacing}
        maxChunks={maxChunksOf(settings)}
        maxConcurrency={concurrencyMax(settings.maxConcurrency, capacity ?? undefined)}
        onApply={(c) => act('Pacing', () => sendCommand(run, 'resize', c), c.chunkSeconds ? 'Chunk size changed for the chunks that had not started; the next ones to start use it.' : 'Changed. The next chunks to start use it.')}
      />
      <ParallelModal
        run={run}
        isOpen={parallelOpen}
        onClose={() => setParallelOpen(false)}
        maxConcurrency={concurrencyMax(settings.maxConcurrency, capacity ?? undefined)}
        capacity={capacity}
        onApply={(n) => act('Change parallel searches', () => sendCommand(run, 'resize', { concurrency: n }), `Set to ${n} at a time. Running searches carry on; the change applies to the next ones to start, within a minute.`)}
      />
      <RunControlsDrawer
        run={run}
        isOpen={controlsOpen}
        onClose={controls.toggle}
        room={room}
        busy={busy}
        maxConcurrency={concurrencyMax(settings.maxConcurrency, capacity ?? undefined)}
        onPause={confirmPause}
        onResume={() => command('resume', 'Resume', 'Resuming. The next chunks start within a minute.')}
        onStop={confirmStop}
        onConcurrency={(n) => act('Change parallel searches', () => sendCommand(run, 'resize', { concurrency: n }), `Set to ${n} at a time. Running searches carry on; the change applies to the next ones to start, within a minute.`)}
        onControl={(m) => act('Run control', () => sendCommand(run, 'resize', { control: m }), m === 'auto' ? 'Auto: the app tunes the speed from the next pass.' : 'Manual: your numbers stand; the app only suggests.')}
        onPacing={() => { setSuggestPacing(false); setResizeOpen(true); }}
      />
      <DiagnoseModal run={run} isOpen={diagOpen} onClose={() => setDiagOpen(false)} onDone={setDiagnosis} />
      <ChunkQueriesDrawer isOpen={queriesOpen} onClose={() => setQueriesOpen(false)} config={run.config} runId={run.id} chunks={leaves} tz={run.config.timeZone} />
      <Modal
        isOpen={readyPrompt && canSend && run.status === 'waiting_to_send'}
        title={`The cache is complete: ${multi ? 'deliver it' : 'send it to Stream'} now?`}
        onIsOpenChange={(o) => !o && setReadyPrompt(false)}
        onClose={() => setReadyPrompt(false)}
        footer={
          <Modal.FooterActions>
            <Button variant="secondary" onClick={() => setReadyPrompt(false)}>Not yet</Button>
            <Button variant="primary" leadingIcon={Stream} pending={busy === 'Send'} onClick={() => { setReadyPrompt(false); void startSend(); }}>{sendLabel}</Button>
          </Modal.FooterActions>
        }
      >
        <div className="stack-sm">
          <Alert appearance="info" layout="inline" title="Waiting for you">
            {`Deliver automatically was off for "${run.config.name}", so nothing has been ${multi ? 'delivered' : 'sent'}. Every chunk is in the cache and the totals were checked.`}
          </Alert>
          {sendLines().map((l) => <Text key={l} variant="body-sm-normal">{l}</Text>)}
          <Text variant="body-sm-normal" color="subtle">{`Not yet keeps the run waiting. Choose ${sendLabel} at the top of the run whenever you are ready.`}</Text>
        </div>
      </Modal>
      <div className="content">
        {!canDrive(run) && (
          <div className="span-12">
            <Alert appearance="warning" title="Written by a newer version of the app">{NEWER_RUN_TEXT}</Alert>
          </div>
        )}
        {run.status === 'running' && waitingToStart(run, Date.now()) && (
          <div className="span-12">
            <Alert appearance="info" title={`Starts ${fmtTime(Math.floor(run.startAt! / 1000), run.config.timeZone).slice(0, 16)}`}>
              {`This run has a staggered or delayed start, so no search runs before then. Stop cancels it.`}
            </Alert>
          </div>
        )}
        {waitingFor && (
          <div className="span-12">
            <Alert appearance="info" title={`Part ${run.part?.n ?? ''} of ${run.part?.of ?? ''}: waiting for the previous part`.replace('Part  of : ', '')} action={{ label: 'Open previous part', onClick: () => navigate(`/runs/${waitingFor}`) }}>
              This run starts when the part before it finishes, so the parts run one after another.
            </Alert>
          </div>
        )}
        {run.alerted?.confirm && !run.alerted.error && (run.alerted.confirm.state === 'missing') && (
          <div className="span-12">
            <Alert appearance="warning" layout="inline" title="Cribl didn't send every alert notification">
              {confirmText(run.alerted.confirm)}
            </Alert>
          </div>
        )}
        {run.alerted && (run.alerted.sent || run.alerted.error) && (
          <div className="span-12">
            <Alert appearance={run.alerted.error ? 'warning' : 'info'} layout="inline">
              {run.alerted.error ? `The finish alert could not be sent: ${run.alerted.error}` : `Finish alert sent ${fmtAgo(run.alerted.at)}.`}
            </Alert>
          </div>
        )}
        {run.config.delivery === 'collect' && (run.scale || run.config.collect?.scale || run.status === 'running') && (
          <div className="span-12">
            <ScaleCard run={run}
              onSkip={() => command('scaleSkip', 'Start now', 'Starting without waiting for the new Workers.')}
              onRestore={() => command('scaleRestore', 'Put size back', 'Putting the original size back.')} />
          </div>
        )}
        {run.trial && run.trial.state !== 'done' && (
          <div className="span-12">
            <TrialCard run={run} onStop={confirmStop}
              onContinue={() => command('resume', 'Continue', 'Continuing. The rest of the run starts within a minute.')}
              onCheck={() => command('trialCheck', 'Check again', 'Checking the tried window again.')} />
          </div>
        )}
        {paused && run.pauseWhy !== 'trial' && (
          <div className="span-12">
            <Alert appearance="warning" title={inFlight ? 'Pausing' : 'Paused'} action={{ label: 'Resume', onClick: () => command('resume', 'Resume', 'Resuming. The next chunks start within a minute.') }}>
              <div className="chunk-alert-row">
              <ChunkMascot pose={inFlight ? 'hello' : 'sleep'} size={56} still={!!inFlight} label={inFlight ? 'Chunk is getting ready to sleep' : 'Chunk is asleep until you resume the run'} />
              <div>
              {inFlight
                ? `No new chunks start. ${inFlight} running ${inFlight === 1 ? 'chunk is' : 'chunks are'} finishing.`
                : `Paused${run.pausedAt ? ` since ${fmtStamp(run.pausedAt)}` : ''}. ${unfinished} ${unfinished === 1 ? 'chunk is' : 'chunks are'} waiting. ${pickUp.next ? `Resume picks up at ${pickUp.next.id} (${fmtTime(pickUp.next.earliest, run.config.timeZone)} → ${fmtTime(pickUp.next.latest, run.config.timeZone)}). The ${fmtNum(pickUp.done)} finished ${pickUp.done === 1 ? 'chunk' : 'chunks'}${pickUp.events ? ` (${fmtNum(pickUp.events)} events)` : ''} ${pickUp.done === 1 ? 'is' : 'are'} kept and nothing runs twice: Pause let every running search finish, so no chunk was cut off.` : 'Resume carries on where it stopped.'}`}
              {brokenRoute && ` Paused because ${brokenRoute}. Resume checks Stream and sets the Route up again, then waits for you to commit and deploy.`}
              </div>
              </div>
            </Alert>
          </div>
        )}
        {run.sharing && run.status === 'running' && (run.sharing.state !== 'normal' || run.sharing.ask || run.sharing.advice || run.sharing.share !== undefined) && (() => {
          // Search sharing (1.3.90, shared/plan/sharing.ts).
          const sh = run.sharing;
          const pend = sh.ask ?? sh.advice;
          const say = (a: SharingAnswer, done: string) => act('Search sharing', () => sendCommand(run, 'sharing', { sharing: a }), done);
          const title = sh.state === 'paused' ? 'Paused for other searches' : sh.state === 'lowered' ? `Slowed for other searches: ${sh.limit ?? 1} at a time` : sh.ask ? 'Asking to make room for other searches' : sh.advice ? 'Other searches could use room' : `Sharing with ${sh.peers} other ${sh.peers === 1 ? 'run' : 'runs'} of this app`;
          return (
            <div className="span-12">
              <Alert appearance={sh.state === 'normal' ? 'info' : 'warning'} title={title}>
                <div className="stack-sm">
                  <Text variant="body-sm-normal">
                    {sh.state !== 'normal' && `${sh.why ?? ''} Not your Pause: the run is still running, and nothing is lost or searched twice. It goes back to full speed after the other searches have been quiet for a few minutes. `}
                    {pend && `${sh.ask ? 'Asks' : 'Suggests'}: ${pend.why}${sh.ask ? ` It applies by itself at ${fmtStamp(sh.ask.deadline)} unless you choose Not now.` : ' Nothing changes unless you choose it.'} `}
                    {sh.share !== undefined && sh.peers ? `${sh.peers} other ${sh.peers === 1 ? 'run' : 'runs'} of this app ${sh.peers === 1 ? 'is' : 'are'} searching too, so this run starts at most ${sh.share} at once: an equal part of what Cribl allows the app. ` : ''}
                    {sh.others && `Search history last read ${fmtStamp(sh.others.at)}: ${fmtNum(sh.others.outside)} other ${sh.others.outside === 1 ? 'search' : 'searches'} from outside this app${sh.others.queued ? `, ${fmtNum(sh.others.queued)} queued` : ''}.`}
                    {sh.declinedUntil && sh.declinedUntil > Date.now() ? ` Held at its own speed until ${fmtStamp(sh.declinedUntil)}.` : ''}
                  </Text>
                  <div className="row-tight">
                    {pend && <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => void say('apply', 'Done: the run makes room from its next chunk.')}>{sh.ask ? 'Apply now' : pend.state === 'paused' ? 'Pause for them' : `Slow to ${pend.limit ?? 1} at a time`}</Button>}
                    {pend && <Button size="sm" variant="tertiary" disabled={!!busy} onClick={() => void say('decline', 'The run keeps its speed for an hour.')}>Not now</Button>}
                    {sh.state !== 'normal' && <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => void say('full', 'Back to full speed for an hour.')}>Keep full speed</Button>}
                    <Link href="/settings#sharing">Search sharing settings</Link>
                  </div>
                </div>
              </Alert>
            </div>
          );
        })()}
        {run.load?.noticedAt && (run.status === 'running' || paused) && (
          <div className="span-12">
            <Alert appearance="warning" title={`${run.load.queued} ${run.load.queued === 1 ? 'search is' : 'searches are'} waiting in the Cribl Search queue`} action={{ label: 'Change parallel searches', onClick: () => setParallelOpen(true) }}>
              {`${loadText(run.load, run.config.concurrency)}${run.status === 'running' ? ' Pause is at the top of the page.' : ''} Seen since ${fmtStamp(run.load.since)}${run.load.checkedAt ? `; Search history last read ${fmtStamp(run.load.checkedAt)}` : ''}.`}
            </Alert>
          </div>
        )}
        {run.status === 'canceled' && run.stoppedOutside && (
          <div className="span-12">
            <Alert appearance="info" title={`Stopped because its ${run.stoppedOutside.what} was canceled in ${run.config.delivery === 'collect' ? 'Cribl Stream' : 'Cribl Search'}`}>
              {`${run.stoppedOutside.what[0].toUpperCase()}${run.stoppedOutside.what.slice(1)} ${run.stoppedOutside.jobId} was canceled ${fmtAgo(run.stoppedOutside.at)}${run.stoppedOutside.reason ? ` (${run.stoppedOutside.reason.replace(/\.$/, '')})` : ''}, outside the app's Stop. The app stopped the rest of the run the same way Stop does: its other searches were canceled and nothing failed or alerted as a failure. Use Retry to run what didn't finish.`}
            </Alert>
          </div>
        )}
        {(run.alertsHeld?.count ?? 0) > 0 && (
          <div className="span-12">
            <Alert
              appearance="warning"
              title={`The alert limit held back ${run.alertsHeld!.count} ${run.alertsHeld!.count === 1 ? 'alert' : 'alerts'}`}
              action={run.config.alert?.notify?.length ? { label: 'Change the limit', onClick: () => setLimitOpen(true) } : undefined}
            >
              {`This run's limit is ${alertLimitText(alertLimit(run.config.alert))}. The last one was held back ${fmtAgo(run.alertsHeld!.last)}. Activity lists each, and the next alert that goes out says how many were held back.`}
            </Alert>
          </div>
        )}
        {saveErr && active && (
          <div className="span-12">
            <Alert appearance="danger" title={saveErr.halted ? 'The engine stopped driving this run: it can\'t save it' : 'The engine is having trouble saving this run'}
              action={saveErr.halted ? { label: 'Drive it again', onClick: () => void driveAgain(run).then(() => { setSaveErr(undefined); Toast.success('Saved. The engine picks the run up within a minute; a Stop you asked for applies then.'); }, (e) => Toast.error(`Still can't save it: ${errMsg(e)}`)) } : undefined}>
              {`Since ${fmtAgo(saveErr.first)}, saving this run to the app store has failed${saveErr.count > 1 ? ` ${saveErr.count} times` : ''}: ${saveErr.message}. ${saveErr.halted ? 'So nothing more is searched or sent for it; what is shown here is its last saved state. Drive it again saves it and hands it back to the engine (runs too big for one app-store value are compressed since 1.3.82; nothing started while it couldn\'t be saved), or Delete the run (More > Delete run) to remove it.' : saveErr.slimmed ? 'It was saved with a shortened log instead.' : 'Each alert is sent at most once even so. If it keeps failing, the engine stops driving the run, and Delete run removes it.'}`}
            </Alert>
          </div>
        )}
        {stale && (
          <div className="span-12">
            <Alert
              appearance="warning"
              title="The engine hasn't checked in recently"
              action={run.engine === 'browser' && backend?.available ? { label: 'Run on Cribl', onClick: confirmMove } : undefined}
            >
              {run.engine === 'backend'
                ? `Last activity ${fmtAgo(run.heartbeat?.at ?? run.updatedAt)}. The server-side engine normally advances runs every minute. Check that backend functions are enabled and the app's schedule is running; the run picks up where it left off when the engine is back.`
                : `Last activity ${fmtAgo(run.heartbeat?.at ?? run.updatedAt)}. ${browserEngine.driving.has(run.id) ? 'This tab is driving it now.' : 'This tab will pick it up within a few seconds.'}`}
            </Alert>
          </div>
        )}
        {run.engine === 'browser' && active && !stale && (
          <div className="span-12">
            <Alert appearance="info" layout="inline">
              This run started before runs moved to Cribl, so it still executes in the browser and only advances while a tab has the app open. Choose Run on Cribl in the menu to move it.
            </Alert>
          </div>
        )}
        {run.handedOff && run.engine === 'browser' && active && (
          <div className="span-12">
            <Alert appearance="warning" title="Moved to the browser for your permissions">
              {`The server-side engine acts only with the app's own grants, and Cribl refused a call: ${run.handedOff.reason} This older run continues in the browser while a tab has the app open. The app no longer moves runs to the browser; an admin approves the app's policies instead (they include the Search export and send permissions), then choose Run on Cribl.`}
            </Alert>
          </div>
        )}
        {run.cache?.error && <div className="span-12"><Alert appearance="danger" title="Lake cache">{run.cache.error}</Alert></div>}

        {diagnosis && (
          <div className="span-12">
            <DiagnosisView
              d={diagnosis}
              onTryStream={run.config.delivery === 'export' || run.config.delivery === 'lake'
                ? () => navigate('/runs/new', { state: { from: { ...runAgainState(run).from, delivery: 'direct', send: { group: settings.sendGroup, tee: false }, export: undefined, lake: undefined } } })
                : undefined}
            />
          </div>
        )}

        {failures.length > 0 && (
          <div className="span-12">
            <Alert
              appearance="danger"
              title={`${fmtNum(failed)} ${failed === 1 ? 'chunk' : 'chunks'} failed`}
              action={canRetry ? { label: 'Retry unfinished', onClick: confirmRetry } : active ? { label: 'Retry failed now', onClick: confirmRetryFailed } : undefined}
            >
              <div className="chunk-alert-row">
              <ChunkMascot pose="failed" size={56} label="Chunk looks sheepish: some chunks failed" />
              <ul className="tight-list">
                {failures.slice(0, 4).map((g) => (
                  <li key={g.reason}>{`${g.reason} (${g.chunks.length === 1 ? g.chunks[0] : `${fmtNum(g.chunks.length)} chunks`})`}</li>
                ))}
                {failures.length > 4 && <li>{`And ${failures.length - 4} other causes. See the Chunks table.`}</li>}
              </ul>
              </div>
              {canPace && <div className="row-tight"><Button size="sm" variant="secondary" onClick={adjustRemaining}>Adjust remaining chunks</Button></div>}
            </Alert>
          </div>
        )}
        {!failures.length && canPace && retrying > 0 && (
          <div className="span-12">
            <Alert
              appearance="warning"
              title={`${fmtNum(retrying)} ${retrying === 1 ? 'chunk is' : 'chunks are'} retrying after a failed attempt`}
              action={{ label: 'Adjust remaining chunks', onClick: adjustRemaining }}
            >
              {run.config.export?.keyField && run.config.export.tag
                ? `Each resumes: Chunker counts what the failed attempt wrote, and the next attempt writes only the missing events (matched by ${run.config.export.keyField}). If searches keep failing, make the chunks that haven't started smaller, or wait for each chunk with a pause after it.`
                : 'If searches keep failing, make the chunks that haven\'t started smaller, or wait for each chunk with a pause after it.'}
            </Alert>
          </div>
        )}

        <div className="span-12">
          {stuckStop && (
            <Alert appearance="warning" title="This run hasn't stopped">
              <div className="stack-sm">
                <Text variant="body-sm-normal">{run.pendingCancels?.length && TERMINAL_RUN.has(run.status)
                  ? `The run is stopped, but Cribl Search hasn't canceled ${run.pendingCancels.length === 1 ? 'one of its searches' : `${run.pendingCancels.length} of its searches`} yet (${run.pendingCancels.join(', ')}). The engine keeps trying for 15 minutes. Force stop cancels ${run.pendingCancels.length === 1 ? 'it' : 'them'} from here now.`
                  : 'Stop was asked over a minute ago and the run is still going: the engine may not be applying it. Force stop cancels each of its searches from here and marks the run stopped.'}</Text>
                <div className="row-tight"><Button appearance="danger" onClick={confirmForceStop} pending={busy === 'Force stop'}>Force stop</Button></div>
              </div>
            </Alert>
          )}
          <div data-tour="run-status"><RunOverview run={run} next={next} onOpen={openTarget} /></div>
        </div>
        <RunProgressDialog run={run} />
        {run.config.splunk?.restore && (
          <div className="span-12" id="run-restore">
            <RestoreCard run={run} busy={busy} onCommand={(type, label, done) => void command(type, label, done)} />
          </div>
        )}
        {cleanupAsks(run) && cleanupTasks(run).length > 0 && <div className="span-12" id="run-cleanup">
          <CleanupApprovalCard run={run} terminal={TERMINAL_RUN.has(run.status)} owner={own('Deciding its cleanup')} busy={busy === 'Stream cleanup'}
            onDecide={(approve, ids) => void act('Stream cleanup', () => sendCommand(run, approve ? 'approveCleanup' : 'keepCleanup', { taskIds: ids }), approve ? 'Approved. The app does it within a minute.' : 'Kept as it is: nothing changes in Stream for it.')} />
        </div>}
        {streamNeedsYou && (run.streamSetup?.length || routedTargetsOf(run.config).length) ? (
          <div className="span-12" id="run-stream">
            <StreamRoutingCard run={run} busy={busy === 'Clean up the Stream Route'} onCleanup={(mode) => act('Clean up the Stream Route', () => sendCommand(run, 'cleanupStream', mode ? { cleanupMode: mode } : {}), 'Cleanup requested. The engine does it within a minute.')} onCheckCleanup={() => act('Check the Stream cleanup', () => sendCommand(run, 'checkCleanup'), 'The app checks Stream within a minute.')} />
          </div>
        ) : null}
        <div className="span-12 panel" id="run-detail">
          <RunTimeline run={run} selected={segment} onSelect={(sg) => { setSegment(sg); if (sg && tab !== 'chunks') navigate(`/runs/${run.id}`); if (sg) setTimeout(() => revealIfHidden(document.getElementById('run-detail')), 60); }} />
        </div>

        {tab === 'chunks' && <ChunksTab run={run} segment={segment} onClearSegment={() => setSegment(undefined)} />}
        {tab === 'validation' && <ValidationTab run={run} />}
        {tab === 'activity' && <ActivityTab run={run} />}
        {tab === 'results' && <RunResultsTab run={run} />}
        {tab === 'flow' && <Suspense fallback={<div className="span-12"><Spinner /></div>}><FlowTab run={run} /></Suspense>}

        {/* Below the tabs: what doesn't need you now, then the diagram (the tiles above sum it up). */}
        {run.lateCheck && <div className="span-12"><LateDataCard run={run} /></div>}
        {!streamNeedsYou && (run.streamSetup?.length || routedTargetsOf(run.config).length) ? (
          <div className="span-12" id="run-stream">
            <StreamRoutingCard run={run} busy={busy === 'Clean up the Stream Route'} onCleanup={(mode) => act('Clean up the Stream Route', () => sendCommand(run, 'cleanupStream', mode ? { cleanupMode: mode } : {}), 'Cleanup requested. The engine does it within a minute.')} onCheckCleanup={() => act('Check the Stream cleanup', () => sendCommand(run, 'checkCleanup'), 'The app checks Stream within a minute.')} />
          </div>
        ) : null}
        <div className="span-12" id="run-flow" data-tour="run-flow">
          <LiveFlow run={run} onOpen={(step) => {
            // The diagram sits at the bottom: open the step's tab and bring it into view (it used to change off screen).
            const to = step === 'check' ? 'validation' : step === 'notify' || step === 'data' || step === 'plan' ? 'activity' : step === 'deliver' && run.config.delivery === 'search' ? 'results' : 'chunks';
            navigate(`/runs/${run.id}${to === 'chunks' ? '' : `/${to}`}`);
            // Twice: a longer tab (Chunks) may still be rendering at the first pass, capping the scroll.
            for (const ms of [60, 400]) setTimeout(() => revealAtTop(document.getElementById('run-detail')), ms);
            setTimeout(() => { announce(`Showing ${to === 'chunks' ? 'Chunks' : to.charAt(0).toUpperCase() + to.slice(1)}.`); }, 60);
          }} />
        </div>
      </div>
    </>
  );
}
