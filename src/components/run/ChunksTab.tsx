// The run page's Chunks tab (1.3.108: moved out of src/pages/RunDetailPage.tsx, unchanged).
import { useLiveCounts } from '../../lib/useLiveCounts';
import CollectJobViewer, { CollectJobLink } from './CollectJobViewer';
import { collectLiveShort, liveCountSource, type LiveCount } from '../../../shared/run/liveCounts';
import { chunkPercent, percentText, typicalChunkMs } from '../../../shared/run/chunkProgress';
import { defaultChunkFilters, passesChunkFilters, toggleChunkFilter, type ChunkFilterId } from '../../lib/chunkFilters';
import { Alert, BooleanPillter, Button, Card, EMPTY_CELL_PLACEHOLDER, FilterToolbar, Table, Text, Toast, defineColumns } from '@capra/core';
import { useEffect, useMemo, useState } from 'react';
import { inTableOrder, leafChunks } from '../../../shared/run/chunking';
import { partLabel } from '../../../shared/run/resume';
import ChunkMascot, { poseOf } from '../ChunkMascot';
import { ChunkAsleep, ChunkStopwatch } from '../ChunkCountdown';
import { nextStartAt, waitingChunks } from '../../../shared/plan/pickUp';
import type { Chunk, ChunkStatus, Run } from '../../../shared/types';
import { type Segment } from '../../../shared/run/stats';
import RunQuery from '../RunQuery';
import { collectText } from '../../../shared/stream/collect';
import { JobLink } from '../JobViewer';
import { ChunkStatusPill, StepPill } from '../common';
import { sendCommand } from '../../lib/actions';
import { fmtDuration, fmtNum, fmtStamp, fmtTime, tzLabel } from '../../lib/format';
import { HelpHeading } from '../HelpTip';
import { confirmWarning } from '../../lib/confirm';
import { errMsg } from '../../../shared/text';
import { deliveryProgress, describeDestination, destinationCleanQuery } from '../../../shared/plan/deliver';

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

export type ChunkRow = {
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
  /** 1.3.108: the usual search time of chunks like this one, for the job dialog's about N%. */
  typicalMs?: number;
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

const chunkColumns = defineColumns<ChunkRow>([
  { id: 'id', label: 'Chunk', allowsHiding: false },
  { id: 'window', label: 'Window' },
  { id: 'status', label: 'Status', render: (v, r) => r.pausedHere ? <ChunkAsleep finishing={r.finishing} /> : r.nextAt ? <StatusClock at={r.nextAt} status={v as ChunkStatus} /> : <span className="chunk-inline"><ChunkMascot pose={poseOf(String(v))} size={22} still={v !== 'running' && v !== 'launching'} /><ChunkStatusPill status={v as ChunkStatus} throttled={r.throttled} provisioning={r.provisioning} /></span> },
  { id: 'attempts', label: 'Attempts' },
  { id: 'events', label: 'Events', render: (v, r) => (r.truncated ? <span className="warning-text">{String(v)} (limit)</span> : r.minimum ? `≥ ${String(v)}` : String(v)) },
  { id: 'sent', label: 'Sent / dropped' },
  { id: 'source', label: 'Source', render: (v, r) => (r.sourceMismatch ? <span className="warning-text">{`${String(v)} (differs)`}</span> : String(v)) },
  { id: 'duration', label: 'Duration' },
  { id: 'jobId', label: 'Search job', render: (v, r) => (v ? <JobLink jobId={String(v)} typicalMs={r.typicalMs} /> : EMPTY_CELL_PLACEHOLDER) },
  { id: 'detail', label: 'Detail', render: (v) => (v ? <Text variant="body-sm-normal">{String(v)}</Text> : EMPTY_CELL_PLACEHOLDER) },
]);

/** Stream Replay: each chunk is a Collector job in Stream, which the Search job viewer can't open. */
// 1.3.123: the Collector job opens its own viewer (live stats, Live capture, search where it landed).
const collectColumnsFor = (open: (id: string) => void) => chunkColumns.map((c) => (c.id === 'jobId' ? { ...c, label: 'Collector job', render: (v: unknown) => (v ? <CollectJobLink jobId={String(v)} onOpen={open} /> : EMPTY_CELL_PLACEHOLDER) } : c)) as typeof chunkColumns;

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

/** A chunk's time so far; running, with about how far it has got (shared/run/chunkProgress.ts). */
function runningDuration(c: Chunk, now: number, typicalMs: number | undefined): string {
  const took = (c.completedAt ?? now) - (c.startedAt ?? now);
  const p = c.status === 'running' && !c.completedAt ? chunkPercent(took, typicalMs) : undefined;
  return p ? `${fmtDuration(took)} · ${percentText(p, fmtDuration)}` : fmtDuration(took);
}

function rowsFor(run: Run, live: Record<string, LiveCount> = {}): ChunkRow[] {
  const tz = run.config.timeZone;
  const now = Date.now();
  const next = waitingChunks(run)[0];
  const nextAt = nextStartAt(run, now);
  const finishing = run.chunks.filter((c) => c.status === 'running' || c.status === 'launching').length;
  const approxLive = liveCountSource(run.config) === 'metrics';
  const collecting = run.config.delivery === 'collect';
  const liveOf = (c: Chunk) => (c.status === 'running' && c.jobId ? live[c.jobId] : undefined);
  // 1.3.108: usual search time per window length, worked out once per length.
  const typicalBySpan = new Map<number, number | undefined>();
  const typical = (c: Chunk) => {
    const span = c.latest - c.earliest;
    if (!typicalBySpan.has(span)) typicalBySpan.set(span, typicalChunkMs(run.chunks, span));
    return typicalBySpan.get(span);
  };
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
      // 1.3.123: a running Collector chunk shows what Stream reports for its job (files, tasks, events).
      events: c.eventCount === undefined && liveOf(c)?.events !== undefined ? `${approxLive ? 'about ' : ''}${fmtNum(liveOf(c)!.events)} so far` : fmtNum(c.eventCount),
      sent: c.sentCount === undefined && c.droppedCount === undefined ? EMPTY_CELL_PLACEHOLDER : `${fmtNum(c.sentCount)} / ${fmtNum(c.droppedCount ?? 0)}`,
      duration: c.criblMs !== undefined && c.completedAt ? fmtDuration(c.criblMs) : c.startedAt ? runningDuration(c, now, typical(c)) : EMPTY_CELL_PLACEHOLDER,
      typicalMs: c.status === 'running' ? typical(c) : undefined,
      detail: collecting && c.status === 'running' && c.jobId && !c.error
        ? collectLiveShort(liveOf(c), fmtNum)
        : c.resume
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

/** `compact` (1.3.126, the run's pop-out): only the chunk table, shown at once (no cache card or query). */
export function ChunksTab({ run, segment, onClearSegment, compact = false }: { run: Run; segment?: Segment; onClearSegment: () => void; compact?: boolean }) {
  const inFlight = run.chunks.filter((c) => c.status === 'running' || c.status === 'launching').length;
  const liveCounts = useLiveCounts(run);
  const [collectJob, setCollectJob] = useState<string>();
  const collectColumns = useMemo(() => collectColumnsFor(setCollectJob), []);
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
  const [showChunks, setShowChunks] = useState(() => compact || !(allDone || live));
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
        Toast.error(errMsg(e));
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
      {c && !compact && (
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
        {collectJob && <CollectJobViewer run={run} jobId={collectJob} onClose={() => setCollectJob(undefined)} />}
      </div>
      )}
      {!compact && <div className="span-12 panel stack-sm">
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
      </div>}
    </>
  );
}
