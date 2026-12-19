import { useLiveCounts } from '../lib/useLiveCounts';
import { liveCountSource } from '../../shared/liveCounts';
import { defaultChunkFilters, passesChunkFilters, toggleChunkFilter, type ChunkFilterId } from '../lib/chunkFilters';
import { confirmText } from '../../shared/alertConfirm';
import { maxChunksOf } from '../../shared/chunkLimit';
import { waitProgress } from '../../shared/progress';
import { waitingToStart } from '../../shared/stagger';
import {
  Alert,
  Link,
  BooleanPillter,
  Breadcrumb,
  Breadcrumbs,
  Button,
  Card,
  EMPTY_CELL_PLACEHOLDER,
  FilterToolbar,
  IconButton,
  Menu,
  Modal,
  PageHeader,
  Spinner,
  TabNav,
  Table,
  Text,
  Toast,
  defineColumns,
} from '@capra/core';
import { Copy, Download, Ellipsis, Pause, Play, Reload, Stream } from '@capra/icons';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { inTableOrder, leafChunks } from '../../shared/chunking';
import { partLabel } from '../../shared/resume';
import ChunkMascot, { poseOf, PageCrumbs } from '../components/ChunkMascot';
import { ChunkAsleep, ChunkStopwatch } from '../components/ChunkCountdown';
import RetryStoppedModal from '../components/RetryStoppedModal';
import { nextStartAt, pickUpPoint, stopPickUp, stoppedChunks, waitingChunks } from '../../shared/pickUp';
import { deliveryProgress, describeDestination, destinationCleanQuery, runDestinations } from '../../shared/deliver';
import { needsEngine } from '../../shared/store';
import type { Chunk, ChunkStatus, CommandType, Run } from '../../shared/types';
import { failureGroups, runStats, type Segment } from '../../shared/stats';
import RunTimeline from '../components/RunTimeline';
import RunQuery from '../components/RunQuery';
import { collectText } from '../../shared/collect';
import LiveFlow from '../components/flow/LiveFlow';
import LateDataCard from '../components/LateDataCard';
import { canDrive, NEWER_RUN_TEXT } from '../../shared/migrate';
import StreamRoutingCard from '../components/StreamRoutingCard';
import RestoreCard from '../components/RestoreCard';
import RunProgressDialog from '../components/RunProgressDialog';
import { routedTargets as routedTargetsOf, streamLeftovers } from '../../shared/streamRouting';
import { runAgainState } from '../lib/templates';
import { JobLink } from '../components/JobViewer';
import RunResultsTab from '../components/RunResultsTab';
import ExportResultsModal from '../components/ExportResultsModal';
import { runExportCandidates, type ExportCandidate } from '../../shared/resultsExport';
import ValidationTab from '../components/ValidationTab';
import { ChunkStatusPill, EnginePill, RunStatusPill, StepPill } from '../components/common';
import { deleteRun, driveAgain, forceStop, moveRun, runJobIds, runSaveError, sendCommand, streamLeftoverText } from '../lib/actions';
import type { SaveError } from '../../shared/driver';
import { TERMINAL as TERMINAL_RUN } from '../../shared/engine/chunks';
import { browserEngine } from '../lib/browserEngine';
import { fmtAgo, fmtDuration, fmtNum, fmtStamp, fmtTime, tzLabel } from '../lib/format';
import { useAppState, useRun } from '../lib/hooks';
import { store } from '../lib/clients';
import HelpTip, { HelpHeading } from '../components/HelpTip';
import ResizeModal from '../components/ResizeModal';
import ParallelModal from '../components/ParallelModal';
import { loadText } from '../../shared/searchLoad';
import type { SharingAnswer } from '../../shared/sharing';
import SaveTemplateModal from '../components/SaveTemplateModal';
import ChunkQueriesDrawer from '../components/ChunkQueriesDrawer';
import DiagnoseModal, { DiagnosisView } from '../components/DiagnoseModal';
import RunOverview, { type NextAction, type OverviewTarget } from '../components/RunOverview';
import { slowestChunk, type Diagnosis } from '../../shared/flow';
import { runReport } from '../../shared/report';
import { confirmWarning, confirmDanger } from '../lib/confirm';
import { rerunAdvice } from '../../shared/validate';
import ResendAlertModal from '../components/ResendAlertModal';
import AlertLimitModal from '../components/AlertLimitModal';
import { alertLimit, alertLimitText } from '../../shared/notify';
import { concurrencyMax } from '../../shared/searchCapacity';
import { useSearchCapacity } from '../lib/useSearchCapacity';
import { useRunRoom } from '../lib/useRunRoom';
import { usePanelView } from '../lib/collapse';
import RunControlsDrawer from '../components/RunControlsDrawer';
import { Sliders } from '@capra/icons';

/** The engine should save a heartbeat at least once a minute; warn well after that. */
const STALE_MS = 4 * 60_000;

type ChunkRow = {
  id: string;
  window: string;
  status: ChunkStatus;
  throttled: boolean;
  provisioning: boolean;
  attempts: number;
  events: string;
  sent: string;
  duration: string;
  detail: string;
  jobId: string;
  truncated: boolean;
  minimum: boolean;
  /** Verify counts: the source count, and whether it matches what was delivered. */
  source: string;
  sourceMismatch: boolean;
  /** 1.3.80: the next chunk to start, while its pause runs (Chunk's stopwatch) or the run is paused (asleep). */
  nextAt?: number;
  pausedHere?: boolean;
  finishing?: number;
};

type DestRow = {
  id: string;
  destination: string;
  batches: string;
  events: string;
  dropped: string;
  state: 'pending' | 'running' | 'completed' | 'failed';
  detail: string;
};

const destColumns = defineColumns<DestRow>([
  { id: 'destination', label: 'Destination', allowsHiding: false },
  { id: 'state', label: 'Status', render: (v) => <StepPill status={v as DestRow['state']} /> },
  { id: 'batches', label: 'Batches delivered' },
  { id: 'events', label: 'Events' },
  { id: 'dropped', label: 'Dropped' },
  { id: 'detail', label: 'Detail', render: (v) => (v ? <Text variant="body-sm-normal">{String(v)}</Text> : EMPTY_CELL_PLACEHOLDER) },
]);

function destRows(run: Run): DestRow[] {
  const dests = run.config.lake?.destinations ?? [];
  return deliveryProgress(dests, run.cache?.deliveries).map((p) => ({
    id: p.dest.id,
    destination: describeDestination(p.dest),
    batches: p.total ? `${fmtNum(p.completed)} of ${fmtNum(p.total)}` : 'Not started',
    events: p.total ? fmtNum(p.events) : EMPTY_CELL_PLACEHOLDER,
    dropped: p.total ? fmtNum(p.dropped) : EMPTY_CELL_PLACEHOLDER,
    state: !p.total ? 'pending' : p.failed ? 'failed' : p.running || p.completed < p.total ? (run.cache?.send === 'running' ? 'running' : 'pending') : 'completed',
    detail: [
      p.dest.export?.create
        ? `Created by the run if missing (${p.dest.export.create.retentionDays} days${p.dest.kind === 'search' ? `, engine ${p.dest.export.create.engineId}${p.dest.export.create.newEngine ? ', new' : ''}` : ''})`
        : '',
      run.cache?.destEngines?.[p.dest.id]?.status && run.cache.destEngines[p.dest.id].status !== 'ready' && !run.cache.destReady?.includes(p.dest.id)
        ? `Engine ${run.cache.destEngines[p.dest.id].status}; delivery waits until it is Ready`
        : '',
      p.errors[0] ?? '',
      p.partial ? `${p.partial} earlier ${p.partial === 1 ? 'attempt' : 'attempts'} failed part-way${p.dest.export?.tag ? `; read the run's events without them: ${destinationCleanQuery(p.dest, run.id, p.partialTags) ?? ''}` : '; Stream may have received some events twice'}` : '',
    ].filter(Boolean).join(' · '),
  }));
}

const chunkColumns = defineColumns<ChunkRow>([
  { id: 'id', label: 'Chunk', allowsHiding: false },
  { id: 'window', label: 'Window' },
  { id: 'status', label: 'Status', render: (v, r) => r.pausedHere ? <ChunkAsleep finishing={r.finishing} /> : r.nextAt ? <StatusClock at={r.nextAt} status={v as ChunkStatus} /> : <span className="chunk-inline"><ChunkMascot pose={poseOf(String(v))} size={22} still={v !== 'running' && v !== 'launching'} /><ChunkStatusPill status={v as ChunkStatus} throttled={r.throttled} provisioning={r.provisioning} /></span> },
  { id: 'attempts', label: 'Attempts' },
  { id: 'events', label: 'Events', render: (v, r) => (r.truncated ? <span className="warning-text">{String(v)} (limit)</span> : r.minimum ? `≥ ${String(v)}` : String(v)) },
  { id: 'sent', label: 'Sent / dropped' },
  { id: 'source', label: 'Source', render: (v, r) => (r.sourceMismatch ? <span className="warning-text">{`${String(v)} (differs)`}</span> : String(v)) },
  { id: 'duration', label: 'Duration' },
  { id: 'jobId', label: 'Search job', render: (v) => (v ? <JobLink jobId={String(v)} /> : EMPTY_CELL_PLACEHOLDER) },
  { id: 'detail', label: 'Detail', render: (v) => (v ? <Text variant="body-sm-normal">{String(v)}</Text> : EMPTY_CELL_PLACEHOLDER) },
]);

/** Stream Replay: each chunk is a Collector job in Stream, which the Search job viewer can't open. */
const collectColumns = chunkColumns.map((c) => (c.id === 'jobId' ? { ...c, label: 'Collector job', render: (v: unknown) => (v ? <code>{String(v)}</code> : EMPTY_CELL_PLACEHOLDER) } : c)) as typeof chunkColumns;

export default function RunDetailPage() {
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
  /** The engine couldn't save this run (shared/driver.ts saveOrHalt). */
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
    store.diagnosis(id).then((d) => live && setDiagnosis(d)).catch(() => undefined);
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
    }).catch(() => undefined);
    return () => { live = false; };
  }, [loading, run, error, id, navigate]);

  const tab = pathname.endsWith('/validation') ? 'validation' : pathname.endsWith('/activity') ? 'activity' : pathname.endsWith('/results') ? 'results' : 'chunks';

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
      Toast.error(`${label} failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(undefined);
    }
  };
  const command = (type: CommandType, label: string, done: string) => act(label, () => sendCommand(run, type), done);
  const confirmResend = () => setResendOpen(true);
  const downloadReport = () => {
    const blob = new Blob([runReport(run)], { type: 'text/markdown' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${run.config.name.replace(/[^\w.-]+/g, '_').slice(0, 80) || run.id}-report.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };

  const leaves = leafChunks(run.chunks);
  const stats = runStats(run, Date.now());
  const done = stats.completed;
  /** One click deeper from a Run status tile: a tab, or a card further down the page. */
  const openTarget = (t: OverviewTarget) => {
    const scroll = (id: string) => setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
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

  const confirmStop = () =>
    confirmWarning({
      title: 'Stop this run?',
      content: `Running searches are canceled and waiting chunks are skipped. ${run.config.delivery === 'direct' ? 'Chunks that already sent events are not undone. ' : run.config.delivery === 'export' ? 'Events already written to the dataset stay there. ' : ''}You can retry the unfinished chunks later.`,
      confirmButtonText: 'Stop run',
      onConfirm: () => { setStopAskedAt(Date.now()); return command('stop', 'Stop', 'Stop requested.'); },
    });

  const confirmForceStop = () =>
    confirmDanger({
      title: TERMINAL_RUN.has(run.status) ? 'Stop waiting for these searches?' : 'Force stop this run?',
      content: TERMINAL_RUN.has(run.status)
        ? `The run has finished (${run.status}), but Cribl hasn't canceled ${run.pendingCancels?.length ?? 0} of its searches. The app cancels them from here, as the app itself when your browser isn't allowed, and stops waiting. The run's result doesn't change.`
        : `Use this only when Stop didn't work. The app cancels each search the run has running from here (${runJobIds(run).length} now), as the app itself when your browser isn't allowed, then marks the run stopped without waiting for the engine. Finished chunks are kept; Retry unfinished can carry on later.`,
      confirmButtonText: 'Force stop',
      onConfirm: () => act('Force stop', async () => {
        const out = await forceStop(run);
        if (out.notStopped.length) Toast.error(`Stopped the run, but Cribl still reports ${out.notStopped.join(', ')} running. Cancel ${out.notStopped.length === 1 ? 'it' : 'them'} in Jobs and logs or in Cribl Search.`);
        return out.run;
      }, TERMINAL_RUN.has(run.status) ? 'No longer waiting for those searches.' : 'Run force stopped.'),
    });

  const confirmPause = () =>
    Modal.confirm({
      title: 'Pause this run?',
      content: `No new chunks start. ${inFlight ? `The ${inFlight} running ${inFlight === 1 ? 'chunk finishes' : 'chunks finish'} normally, so nothing is cut off or written twice. ` : ''}Finished chunks are kept. Choose Resume to carry on from where it stopped.`,
      confirmButtonText: 'Pause',
      onConfirm: () => command('pause', 'Pause', 'Pausing: no new chunks will start.'),
    });

  const confirmRetry = () => (stopped.length && stopPickUp(run) === 'duplicates' ? setRetryStoppedOpen(true) : confirmRetryAll());
  const confirmRetryAll = () =>
    Modal.confirm({
      title: `Retry ${unfinished || ''} unfinished ${unfinished === 1 ? 'chunk' : 'chunks'}?`.replace('  ', ' '),
      content:
        `${stopped.length && stopPickUp(run) === 'exact' ? `${stopped.length === 1 ? `${stopped[0].id}, which Stop cut off part-way, picks` : `The ${stopped.length} chunks Stop cut off part-way pick`} up exactly: Chunker counts what ${stopped.length === 1 ? 'it' : 'they'} wrote and writes only the rest. ` : ''}${run.config.delivery === 'direct'
          ? 'Chunks that failed part-way may have sent some events already, so retrying can deliver those events twice.'
          : 'Completed chunks are kept. In Lake mode only the newest attempt of each chunk is counted and sent.'}`,
      confirmButtonText: 'Retry',
      onConfirm: () => command('retry', 'Retry', 'Retrying unfinished chunks.'),
    });

  // While the run is going, only chunks that already failed are retried; running chunks are left alone.
  const confirmRetryFailed = () =>
    Modal.confirm({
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
  const confirmSend = () => Modal.confirm({ title: `${sendLabel}?`, content: sendLines().join(' '), confirmButtonText: sendLabel, onConfirm: startSend });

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
    if (paused) return { appearance: 'warning', text: `Paused. ${fmtNum(unfinished)} ${unfinished === 1 ? 'chunk is' : 'chunks are'} waiting.`, action: { label: 'Resume', onClick: () => void command('resume', 'Resume', 'Resuming. The next chunks start within a minute.'), pending: busy === 'Resume' } };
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
      content: `"${run.config.name}" is removed from the app. Nothing in Cribl Search, Lake or your destinations is deleted.${streamLeft.length ? ` ${streamLeftoverText(streamLeft)} ${deleteAnyway ? 'Deleting it leaves that in Stream: remove it afterwards on Cleanup, Stream.' : 'Delete waits until that is done, so nothing the run added stays in Stream.'}` : ''}${cacheLeft ? ' Its cache dataset is kept; delete it from Cache datasets.' : ''}${deleteAnyway ? ' It still looks active, but its engine hasn\'t been able to save it, so deleting it is what stops it: no engine drives it afterwards and it sends no more alerts. Searches it already started finish in Cribl Search; Stop them there if needed.' : ''}`,
      confirmButtonText: 'Delete run',
      onConfirm: async () => {
        try {
          const left = await deleteRun(run, { force: deleteAnyway });
          if (left.length) Toast.warning(`Deleted. ${streamLeftoverText(left)} Remove it on Cleanup, Stream.`);
          navigate('/');
        } catch (e) {
          Toast.error(`Delete run failed: ${e instanceof Error ? e.message : String(e)}`);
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
    { key: 'results', name: 'Results', href: `/runs/${run.id}/results` },
    { key: 'validation', name: 'Validation', href: `/runs/${run.id}/validation` },
    { key: 'activity', name: 'Activity', href: `/runs/${run.id}/activity` },
  ];

  return (
    <>
      <PageHeader
        breadcrumbs={<PageCrumbs><Breadcrumbs><Breadcrumb href="/">Runs</Breadcrumb><Breadcrumb>{run.config.name}</Breadcrumb></Breadcrumbs></PageCrumbs>}
        actions={
          <div className="row">
            <HelpTip placement="bottom" label="this run" text="Stop cancels running searches. Retry unfinished runs failed or stopped chunks again and keeps finished ones. Run again copies the settings to a new run. The run keeps going on Cribl when you close the app." />
            <RunStatusPill status={run.status} />
            <EnginePill engine={run.engine} />
            {canSend && <Button variant="primary" leadingIcon={Stream} onClick={confirmSend} pending={busy === 'Send'}>{sendLabel}</Button>}
            {(run.status === 'running' || paused) && <Button variant={controlsOpen ? 'primary' : 'secondary'} leadingIcon={Sliders} onClick={controls.toggle} aria-pressed={controlsOpen}>Controls</Button>}
            {run.status === 'running' && <Button variant="secondary" leadingIcon={Pause} onClick={confirmPause} pending={busy === 'Pause'}>Pause</Button>}
            {(run.status === 'running' || paused) && <Button variant="secondary" onClick={() => setParallelOpen(true)}>{`Parallel searches: ${run.config.concurrency}`}</Button>}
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
          </div>
        }
        navigation={<TabNav aria-label="Run sections" activeKey={tab} items={tabs} />}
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
        {paused && (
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
          // Search sharing (1.3.90, shared/sharing.ts).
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
              action={saveErr.halted ? { label: 'Drive it again', onClick: () => void driveAgain(run).then(() => { setSaveErr(undefined); Toast.success('Saved. The engine picks the run up within a minute; a Stop you asked for applies then.'); }, (e) => Toast.error(`Still can't save it: ${e instanceof Error ? e.message : String(e)}`)) } : undefined}>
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
          <RunOverview run={run} next={next} onOpen={openTarget} />
        </div>
        <RunProgressDialog run={run} />
        {run.config.splunk?.restore && (
          <div className="span-12" id="run-restore">
            <RestoreCard run={run} busy={busy} onCommand={(type, label, done) => void command(type, label, done)} />
          </div>
        )}
        {streamNeedsYou && (run.streamSetup?.length || routedTargetsOf(run.config).length) ? (
          <div className="span-12" id="run-stream">
            <StreamRoutingCard run={run} busy={busy === 'Clean up the Stream Route'} onCleanup={(mode) => act('Clean up the Stream Route', () => sendCommand(run, 'cleanupStream', mode ? { cleanupMode: mode } : {}), 'Cleanup requested. The engine does it within a minute.')} onCheckCleanup={() => act('Check the Stream cleanup', () => sendCommand(run, 'checkCleanup'), 'The app checks Stream within a minute.')} />
          </div>
        ) : null}
        <div className="span-12 panel" id="run-detail">
          <RunTimeline run={run} selected={segment} onSelect={(sg) => { setSegment(sg); if (sg && tab !== 'chunks') navigate(`/runs/${run.id}`); }} />
        </div>

        {tab === 'chunks' && <ChunksTab run={run} segment={segment} onClearSegment={() => setSegment(undefined)} />}
        {tab === 'validation' && <ValidationTab run={run} />}
        {tab === 'activity' && <ActivityTab run={run} />}
        {tab === 'results' && <RunResultsTab run={run} />}

        {/* Below the tabs: what doesn't need you now, then the diagram (the tiles above sum it up). */}
        {run.lateCheck && <div className="span-12"><LateDataCard run={run} /></div>}
        {!streamNeedsYou && (run.streamSetup?.length || routedTargetsOf(run.config).length) ? (
          <div className="span-12" id="run-stream">
            <StreamRoutingCard run={run} busy={busy === 'Clean up the Stream Route'} onCleanup={(mode) => act('Clean up the Stream Route', () => sendCommand(run, 'cleanupStream', mode ? { cleanupMode: mode } : {}), 'Cleanup requested. The engine does it within a minute.')} onCheckCleanup={() => act('Check the Stream cleanup', () => sendCommand(run, 'checkCleanup'), 'The app checks Stream within a minute.')} />
          </div>
        ) : null}
        <div className="span-12" id="run-flow">
          <LiveFlow run={run} onOpen={(step) => navigate(`/runs/${run.id}${step === 'check' ? '/validation' : step === 'notify' || step === 'data' || step === 'plan' ? '/activity' : step === 'deliver' && run.config.delivery === 'search' ? '/results' : ''}`)} />
        </div>
      </div>
    </>
  );
}

/** The stopwatch while the pause runs, then the plain Waiting cell (the engine starts it next). */
function StatusClock({ at, status }: { at: number; status: ChunkStatus }) {
  const [, setDone] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setDone(true), Math.max(0, at - Date.now()) + 50);
    return () => window.clearTimeout(t);
  }, [at]);
  if (at <= Date.now()) return <span className="chunk-inline"><ChunkMascot pose={poseOf(status)} size={22} still /><ChunkStatusPill status={status} /></span>;
  return <ChunkStopwatch at={at} />;
}

function rowsFor(run: Run, live: Record<string, number> = {}): ChunkRow[] {
  const tz = run.config.timeZone;
  const now = Date.now();
  const next = waitingChunks(run)[0];
  const nextAt = nextStartAt(run, now);
  const finishing = run.chunks.filter((c) => c.status === 'running' || c.status === 'launching').length;
  const approxLive = liveCountSource(run.config) === 'metrics';
  return inTableOrder(leafChunks(run.chunks), run.config.order)
    .map((c: Chunk) => ({
      id: c.id,
      window: `${fmtTime(c.earliest, tz)} → ${fmtTime(c.latest, tz)}${partLabel(c) ? ` · ${partLabel(c)}` : ''}`,
      status: c.status,
      throttled: c.jobStatus === 'throttled',
      provisioning: !!c.provisioning,
      attempts: Math.max(c.tries ?? 0, c.attempts), // every launch, including before a Retry
      // 1.3.102: a running chunk shows the events its job holds so far (useLiveCounts). 1.3.105: for
      // exports without tee that is the job's eventsOut, read before any coordinator step, so "about".
      events: c.eventCount === undefined && c.status === 'running' && c.jobId && live[c.jobId] !== undefined ? `${approxLive ? 'about ' : ''}${fmtNum(live[c.jobId])} so far` : fmtNum(c.eventCount),
      sent: c.sentCount === undefined && c.droppedCount === undefined ? EMPTY_CELL_PLACEHOLDER : `${fmtNum(c.sentCount)} / ${fmtNum(c.droppedCount ?? 0)}`,
      duration: c.criblMs !== undefined && c.completedAt ? fmtDuration(c.criblMs) : c.startedAt ? fmtDuration((c.completedAt ?? Date.now()) - c.startedAt) : EMPTY_CELL_PLACEHOLDER,
      detail: c.resume
        ? `Counting what the failed attempt wrote${c.resume.count !== undefined ? ` (${fmtNum(c.resume.count)} so far, checking it has settled)` : ''}; the next attempt writes only the rest.`
        : c.stoppedMidway !== undefined && c.status === 'canceled'
          ? `Stop cut this chunk off part-way (${fmtStamp(c.stoppedMidway)}).${c.skipTags?.length ? ' Retry counts what it wrote and writes only the rest.' : ''}`
          : c.noDataBefore !== undefined
            ? `Not searched: no data before ${fmtStamp(c.noDataBefore * 1000)}.`
            : c.error ?? (c.part ? `Resumed from ${c.partOf ?? c.splitFrom}: writes only the events of ${partLabel(c)} that are missing` : c.splitFrom ? `Split from ${c.splitFrom}` : ''),
      jobId: c.jobId ?? c.lastJobId ?? '',
      truncated: !!c.maybeTruncated,
      minimum: !!c.countIsMinimum,
      source: c.check?.source !== undefined ? fmtNum(c.check.source) : c.check?.jobId ? 'Counting…' : c.check?.error ? 'Count failed' : EMPTY_CELL_PLACEHOLDER,
      sourceMismatch: !!run.countCheck?.mismatched?.includes(c.id),
      ...(next && c.id === next.id ? { nextAt, pausedHere: run.status === 'paused', finishing } : {}),
    }));
}

type ChunkFilter = ChunkFilterId;

const FILTERS: { id: ChunkFilter; label: string; test: (r: ChunkRow) => boolean }[] = [
  { id: 'all', label: 'All chunks', test: () => true },
  { id: 'active', label: 'Running', test: (r) => r.status === 'running' || r.status === 'launching' },
  { id: 'failed', label: 'Failed', test: (r) => r.status === 'failed' || r.status === 'canceled' },
  { id: 'waiting', label: 'Waiting', test: (r) => r.status === 'pending' },
  { id: 'done', label: 'Done', test: (r) => r.status === 'completed' },
  { id: 'limit', label: 'Hit the row limit', test: (r) => r.truncated },
  { id: 'retried', label: 'Retried', test: (r) => r.attempts > 1 },
  { id: 'mismatch', label: 'Differs from source', test: (r) => r.sourceMismatch },
];

function ChunksTab({ run, segment, onClearSegment }: { run: Run; segment?: Segment; onClearSegment: () => void }) {
  const inFlight = run.chunks.filter((c) => c.status === 'running' || c.status === 'launching').length;
  const liveCounts = useLiveCounts(run);
  const all = useMemo(() => rowsFor(run, liveCounts), [run, liveCounts]);
  // 1.3.102: several filters at once (chunks matching any of them); empty = all chunks.
  // 1.3.103: until you press a pill, Running and Waiting while the run goes, all chunks once it ended.
  const [chosen, setChosen] = useState<Set<ChunkFilter>>();
  const filters = useMemo(() => chosen ?? defaultChunkFilters(run.status), [chosen, run.status]);
  const setFilters = (f: (on: Set<ChunkFilter>) => Set<ChunkFilter>) => setChosen(f(filters));
  const setFilter = (f: ChunkFilter) => setChosen(f === 'all' ? new Set() : new Set([f]));
  const [text, setText] = useState('');
  const counts = useMemo(() => Object.fromEntries(FILTERS.map((f) => [f.id, all.filter(f.test).length])) as Record<ChunkFilter, number>, [all]);
  const rows = useMemo(() => {
    const t = text.trim().toLowerCase();
    const inSeg = segment ? new Set(segment.ids) : undefined;
    const tests = Object.fromEntries(FILTERS.map((f) => [f.id, f.test])) as Record<ChunkFilter, (r: ChunkRow) => boolean>;
    return all.filter((r) => passesChunkFilters(r, filters, tests) && (!inSeg || inSeg.has(r.id)) && (!t || `${r.id} ${r.window} ${r.detail} ${r.jobId}`.toLowerCase().includes(t)));
  }, [all, filters, text, segment]);
  const c = run.cache;
  // Every chunk done and nothing flagged: the table folds to one line (Show chunks opens it).
  const allDone = all.length > 0 && counts.done === all.length && !counts.limit && !counts.mismatch;
  // While the run goes (1.3.66), the table folds too, to a line of counts that keeps up with it.
  const live = run.status === 'running' || run.status === 'paused';
  // 1.3.79: every run's table folds (Hide chunks); a finished run with problems opens with the table shown.
  const foldable = all.length > 0;
  const [showChunks, setShowChunks] = useState(() => !(allDone || live));
  const folded = foldable && !showChunks && !segment && !text.trim() && !chosen?.size;
  const openWith = (f: ChunkFilter) => { setFilter(f); setShowChunks(true); };
  // 1.3.82: stop one running chunk or skip waiting ones; the rest of the run carries on.
  const canSkip = run.status === 'running' || run.status === 'paused';
  const open = (r: ChunkRow) => r.status === 'pending' || r.status === 'running' || r.status === 'launching';
  const shownOpen = rows.filter(open);
  const skip = (ids: string[], what: string) => confirmWarning({
    title: what,
    content: `${ids.length === 1 ? `Chunk ${ids[0]}` : `${fmtNum(ids.length)} chunks`}: a waiting chunk is skipped (never searched), and a running one has its search canceled part-way. The rest of the run carries on. Validation shows them as not completed, and Retry unfinished runs them later.`,
    confirmButtonText: ids.length === 1 ? 'Stop or skip it' : `Stop or skip ${fmtNum(ids.length)}`,
    onConfirm: async () => {
      try {
        await sendCommand(run, 'skipChunks', { chunkIds: ids });
        Toast.success(`${ids.length === 1 ? 'Chunk' : `${fmtNum(ids.length)} chunks`} will be stopped or skipped on the engine's next step.`);
      } catch (e) {
        Toast.error(e instanceof Error ? e.message : String(e));
      }
    },
  });
  const foldNextAt = all.find((r) => r.nextAt)?.nextAt;
  const foldLine = allDone
    ? `${fmtNum(counts.done)} of ${fmtNum(all.length)} ${all.length === 1 ? 'chunk' : 'chunks'} done${counts.retried ? `, ${fmtNum(counts.retried)} retried` : ''}`
    : `${fmtNum(all.length)} ${all.length === 1 ? 'chunk' : 'chunks'}: ${[
      `${fmtNum(counts.done)} done`,
      counts.active ? `${fmtNum(counts.active)} running` : '',
      counts.waiting ? `${fmtNum(counts.waiting)} waiting` : '',
      counts.failed ? `${fmtNum(counts.failed)} failed or stopped` : '',
      counts.retried ? `${fmtNum(counts.retried)} retried` : '',
    ].filter(Boolean).join(', ')}`;
  return (
    <>
      {c && (
        <div className="span-12" id="run-cache">
          <Card>
            <Card.Header>
              <Card.Title>{run.config.export ? `Export to ${run.config.export.kind === 'lake' ? 'Lake' : 'Search'} dataset` : 'Lake cache'}</Card.Title>
              <Card.Description>
                {run.config.export
                  ? `${run.config.export.datasetId}${run.config.export.kind === 'lake' ? ` · Lake ${run.config.export.lakeId ?? 'default'}` : ` · Lakehouse${run.config.export.create?.engineId ? ` engine ${run.config.export.create.engineId}` : ''}`}`
                  : `${run.config.lake?.datasetId} · Lake ${run.config.lake?.lakeId}`}
              </Card.Description>
            </Card.Header>
            <Card.Content>
              <div className="stack-md">
                <div className="row">
                  <Text variant="body-sm-semibold">Create</Text><StepPill status={c.create} />
                  <Text variant="body-sm-semibold">Count</Text><StepPill status={c.verify} />
                  {!run.config.export && (
                    <>
                      <Text variant="body-sm-semibold">{run.config.lake?.destinations?.length ? 'Deliver' : 'Send'}</Text><StepPill status={c.send} />
                      <Text variant="body-sm-semibold">Delete</Text><StepPill status={c.cleanup} />
                    </>
                  )}
                </div>
                {run.config.export?.create?.engineId && c.create === 'pending' && c.engineStatus && c.engineStatus !== 'ready' && (
                  <Alert appearance="info" layout="inline">
                    {`Waiting for lakehouse engine ${run.config.export.create.engineId} to be Ready (now ${c.engineStatus}). Chunks start once the engine and the dataset exist. The run gives up after an hour.`}
                  </Alert>
                )}
                {c.verify === 'running' && (
                  <Text variant="body-sm-normal" color="subtle">
                    Counting {run.config.export ? 'the dataset' : 'the cache'} until two counts 30 seconds apart match ({fmtNum(c.verifyCount)} so far). New Lake data takes a little while to become searchable.
                  </Text>
                )}
                {c.note && <Text variant="body-sm-normal">{c.note}</Text>}
                {run.status === 'waiting_to_send' && !c.sendRequested && (
                  <Alert appearance="info" layout="inline">{run.config.lake?.destinations?.length ? 'Nothing has been delivered. Choose Deliver when you\'re ready.' : 'Nothing has been sent. Choose Send to Stream when you\'re ready.'}</Alert>
                )}
                {!!run.config.lake?.destinations?.length && (
                  <div className="stack-sm">
                    <HelpHeading help="Each destination is fed from the cache in batches of chunks. Counts come from each batch's search statistics: events sent to Stream, or written to the dataset.">Destinations</HelpHeading>
                    <div className="table-scroll"><Table aria-label="Destinations" columns={destColumns} items={destRows(run)} density="compact" visibleColumns={['destination', 'state', 'batches', 'events', 'dropped', 'detail']} /></div>
                  </div>
                )}
              </div>
            </Card.Content>
          </Card>
        </div>
      )}
      {folded ? (
        <div className="span-12 panel row-between">
          <span className="row-tight">
            {foldNextAt ? <ChunkStopwatch at={foldNextAt} text="line" /> : run.status === 'paused' ? <ChunkAsleep text={false} finishing={inFlight} /> : null}
            <Text variant="body-sm-semibold">{foldLine}</Text>
          </span>
          <div className="row-tight">
            {!allDone && counts.active > 0 && <Button size="sm" variant="tertiary" onClick={() => openWith('active')}>{`Show running (${fmtNum(counts.active)})`}</Button>}
            {!allDone && counts.failed > 0 && <Button size="sm" variant="tertiary" onClick={() => openWith('failed')}>{`Show failed (${fmtNum(counts.failed)})`}</Button>}
            <Button size="sm" variant="secondary" onClick={() => setShowChunks(true)}>Show chunks</Button>
          </div>
        </div>
      ) : (
      <div className="span-12 stack-sm">
        {foldable && (
          <div className="row-end">
            {canSkip && shownOpen.length > 0 && (
              <Button size="sm" variant="tertiary" onClick={() => skip(shownOpen.map((r) => r.id), `Stop or skip the ${fmtNum(shownOpen.length)} unfinished ${shownOpen.length === 1 ? 'chunk' : 'chunks'} shown?`)}>
                {`Stop or skip shown (${fmtNum(shownOpen.length)})`}
              </Button>
            )}
            <Button size="sm" variant="tertiary" onClick={() => { setShowChunks(false); setChosen(undefined); setText(''); onClearSegment(); }}>Hide chunks</Button>
          </div>
        )}
        <FilterToolbar
          selectedKeys={new Set()}
          filterInputProps={{ label: 'Filter chunks', placeholder: 'Filter chunks', value: text, onChange: setText }}
          renderActions={() => (
            <div className="row-tight">
              {FILTERS.filter((f) => f.id === 'all' || counts[f.id] > 0 || filters.has(f.id)).map((f) => (
                <BooleanPillter key={f.id} label={`${f.label} (${fmtNum(counts[f.id])})`} checked={f.id === 'all' ? filters.size === 0 : filters.has(f.id)} onPress={() => setFilters((on) => toggleChunkFilter(on, f.id))} />
              ))}
              {segment && <BooleanPillter label={`Time segment (${segment.chunks})`} checked onPress={onClearSegment} />}
            </div>
          )}
        />
        <div className="table-scroll rows-window" tabIndex={0} aria-label="Chunks, scrollable">
          <Table aria-label="Chunks" columns={run.config.delivery === 'collect' ? collectColumns : chunkColumns} items={rows} density="compact"
            renderActionColumn={canSkip ? (r) => (open(r)
              ? <Button size="sm" variant="tertiary" aria-label={`${r.status === 'pending' ? 'Skip' : 'Stop'} chunk ${r.id}`} onClick={() => skip([r.id], `${r.status === 'pending' ? 'Skip' : 'Stop'} chunk ${r.id}?`)}>{r.status === 'pending' ? 'Skip' : 'Stop'}</Button>
              : <span />) : undefined}
            visibleColumns={['id', 'window', 'status', 'attempts', 'events', 'sent', ...(run.config.verifyCounts ? ['source' as const] : []), 'duration', 'jobId', 'detail']} />
        </div>
        {!rows.length && <Text color="subtle">No chunks match these filters.</Text>}
      </div>
      )}
      <div className="span-12 panel stack-sm">
        {run.config.delivery === 'collect' ? (
          <>
            <HelpHeading help="Stream Replay runs no search: each chunk is one run of this Collector in Cribl Stream over the chunk's own time window.">Collector</HelpHeading>
            <div className="mono">{collectText(run.config.collect)}</div>
          </>
        ) : (
          <>
            <HelpHeading help="The query as the run sent it to each chunk, with the delivery stage the app added.">Query</HelpHeading>
            <RunQuery config={run.config} />
          </>
        )}
        <Text variant="body-sm-normal" color="subtle">
          {run.config.chunkLabel} chunks · {run.flow ? `${Math.min(run.flow.limit, run.throttle?.limit ?? Infinity)} of up to ${run.config.concurrency} at a time (tuned to throughput)` : run.throttle ? `${run.throttle.limit} of ${run.config.concurrency} at a time (Cribl is throttling)` : `${run.config.concurrency} at a time`}{inFlight > run.config.concurrency ? ` (${inFlight} running now; no new ${run.config.delivery === 'collect' ? 'Collector run' : 'search'} starts until fewer than ${run.config.concurrency} are)` : ''} · {run.config.order === 'newest' ? 'newest first' : 'oldest first'} · {tzLabel(run.config.timeZone)}{run.config.delivery === 'collect' ? '' : ` · row limit ${fmtNum(run.config.rowLimit)}`}
          {run.config.autoSplit ? ' · auto-split on' : ''} · {run.config.retries} retries · created by {run.createdBy ?? 'unknown'}
        </Text>
      </div>
    </>
  );
}

function ActivityTab({ run }: { run: Run }) {
  const lines = [...run.log].reverse();
  return (
    <div className="span-12 panel stack-sm">
      <div className="row-between">
        <HelpHeading help="The run's log: launches, retries, splits, commands and errors.">Activity</HelpHeading>
        <Text variant="body-sm-normal" color="subtle">Newest first · last {run.log.length} entries</Text>
      </div>
      {lines.map((l, i) => (
        <div key={i} className="log-line">
          <Text variant="body-sm-normal" color="subtle">{fmtStamp(l.at)}:{String(new Date(l.at).getSeconds()).padStart(2, '0')}</Text>
          <Text variant="body-sm-semibold" color={l.level === 'error' ? 'attention' : l.level === 'warn' ? 'warning' : 'subtle'}>{l.level}</Text>
          <Text variant="body-sm-normal">{l.chunkId ? `[${l.chunkId}] ` : ''}{l.message}</Text>
        </div>
      ))}
      {!lines.length && <Text color="subtle">No activity yet.</Text>}
      <div><Button size="sm" leadingIcon={Play} variant="tertiary" onClick={() => browserEngine.wake()}>Refresh</Button></div>
    </div>
  );
}
