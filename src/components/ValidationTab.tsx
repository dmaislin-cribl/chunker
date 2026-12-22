import { Alert, Button, Card, EMPTY_CELL_PLACEHOLDER, Modal, Pill, Spinner, Table, Text, Toast, defineColumns } from '@capra/core';
import { useEffect, useMemo, useState } from 'react';
import { leafChunks } from '../../shared/run/chunking';
import { TERMINAL as TERMINAL_RUN } from '../../shared/engine/chunks';
import type { Chunk, Run } from '../../shared/types';
import {
  chunkVerdicts, edgeQueries, edgeVerdict, EDGE_ROWS, logText, refreshableChunks, rerunAdvice, runVerdict, validateRun,
  type CheckState, type Verdict,
} from '../../shared/run/validate';
import { useNavigate } from 'react-router-dom';
import { safeFileName } from '../../shared/run/resultsExport';
import { fmtBytes } from '../../shared/run/runStats';
import { confirmWarning } from '../lib/confirm';
import { fmtDuration } from '../lib/format';
import { sendCommand } from '../lib/actions';
import { api } from '../lib/clients';
import { fmtNum, fmtStamp, fmtTime, tzLabel } from '../lib/format';
import { HelpHeading } from './HelpTip';
import { JobLink } from './JobViewer';
import { Metric } from './common';
import { ResultsTable } from './QueryPanel';
import { errMsg } from '../../shared/text';
import { saveFile } from '../lib/download';
import { qualityPlan, qualityVerdict, readQuality } from '../../shared/run/dataQuality';
import { summaryStats } from '../../shared/run/runStats';

const CHECK_PILL: Record<CheckState, ['success' | 'warning' | 'danger' | 'default', string]> = {
  pass: ['success', 'Pass'],
  warn: ['warning', 'Check'],
  fail: ['danger', 'Fail'],
  unknown: ['default', 'Unknown'],
};
const VERDICT: Record<Verdict, ['success' | 'danger' | 'default', string]> = {
  verified: ['success', 'Verified'],
  review: ['danger', 'Needs review'],
  unchecked: ['default', 'Not verified'],
};

// A type literal (not an interface) so Capra's Table accepts it as a record.
type Row = {
  id: string;
  window: string;
  counted: string;
  sent: string;
  dropped: string;
  limit: string;
  /** The totals row at the bottom has no verdict of its own. */
  verdict: Verdict | 'total';
  why: string;
  jobId: string;
};

const num = (v?: number) => (v === undefined ? '—' : fmtNum(v));

/**
 * Run detail, Validation: one verdict for the run, the run-wide checks, and every chunk's own
 * verdict with its evidence. Refresh counts from Cribl reads missing figures from the search jobs
 * again; First and last events checks a chunk's events fall inside its window.
 */
/** The Total row's cells are bold; the marker class lets CSS tint the whole row. */
const totalCell = (v: unknown, r: Row) => (r.verdict === 'total' ? <strong className="total-cell">{String(v)}</strong> : String(v));

export default function ValidationTab({ run }: { run: Run }) {
  const checks = useMemo(() => validateRun(run), [run]);
  const chunks = useMemo(() => chunkVerdicts(run), [run]);
  const verdict = useMemo(() => runVerdict(run, checks, chunks), [run, checks, chunks]);
  const refreshable = useMemo(() => refreshableChunks(run), [run]);
  const [busy, setBusy] = useState(false);
  const [edges, setEdges] = useState<Chunk>();
  const [details, setDetails] = useState<Chunk>();
  const navigate = useNavigate();
  const d = run.config.delivery;
  const tz = run.config.timeZone;
  const leaves = leafChunks(run.chunks);
  const byId = new Map(chunks.map((c) => [c.id, c]));
  const totals = {
    counted: d === 'lake' ? run.cache?.verifyCount ?? sum(leaves.map((c) => c.eventCount)) : sum(leaves.map((c) => c.eventCount ?? c.sentCount)),
    sent: d === 'lake' ? run.cache?.sendEvents : d === 'search' ? undefined : sum(leaves.map((c) => c.sentCount)),
    dropped: d === 'lake' ? run.cache?.sendDropped : d === 'search' ? undefined : sum(leaves.map((c) => c.droppedCount)),
  };

  const rows: Row[] = leaves.map((c) => {
    const v = byId.get(c.id)!;
    return {
      id: c.id,
      window: `${fmtTime(c.earliest, tz)} – ${fmtTime(c.latest, tz)}`,
      counted: num(c.eventCount),
      sent: num(c.sentCount),
      dropped: num(c.droppedCount),
      limit: c.maybeTruncated ? 'Reached' : c.status === 'completed' ? 'OK' : '—',
      verdict: v.verdict,
      why: v.reasons.join(' ') || 'Counts agree.',
      jobId: c.jobId ?? c.lastJobId ?? '',
    };
  });
  // Totals at the bottom: the sum of each column above, and how many chunks were verified.
  if (leaves.length > 1) {
    const verified = chunks.filter((c) => leaves.some((l) => l.id === c.id) && c.verdict === 'verified').length;
    const reached = leaves.filter((c) => c.maybeTruncated).length;
    const first = Math.min(...leaves.map((c) => c.earliest));
    const last = Math.max(...leaves.map((c) => c.latest));
    rows.push({
      id: 'Total',
      window: `${fmtTime(first, tz)} – ${fmtTime(last, tz)}`,
      counted: num(sum(leaves.map((c) => c.eventCount))),
      sent: num(sum(leaves.map((c) => c.sentCount))),
      dropped: num(sum(leaves.map((c) => c.droppedCount))),
      limit: reached ? `${fmtNum(reached)} reached` : 'None reached',
      verdict: 'total',
      why: `${fmtNum(verified)} of ${fmtNum(leaves.length)} chunks verified.`,
      jobId: '',
    });
  }
  const columns = defineColumns<Row>([
    { id: 'id', label: 'Chunk', allowsHiding: false, render: totalCell },
    { id: 'window', label: 'Time window', render: totalCell },
    { id: 'counted', label: d === 'lake' ? 'Events cached' : 'Events', render: totalCell },
    { id: 'sent', label: d === 'export' ? 'Events written' : 'Events sent', render: totalCell },
    { id: 'dropped', label: 'Dropped', render: totalCell },
    { id: 'limit', label: 'Row limit', render: totalCell },
    { id: 'verdict', label: 'Result', render: (v) => (v === 'total' ? EMPTY_CELL_PLACEHOLDER : <Pill variant="muted" appearance={VERDICT[v as Verdict][0]} inline>{VERDICT[v as Verdict][1]}</Pill>) },
    { id: 'why', label: 'Details', render: (v) => <Text variant="body-sm-normal">{String(v)}</Text> },
    { id: 'jobId', label: 'Search job', render: (v) => (v ? <JobLink jobId={String(v)} /> : EMPTY_CELL_PLACEHOLDER) },
  ]);
  const visible: Array<keyof Row> = d === 'lake' ? ['id', 'window', 'counted', 'limit', 'verdict', 'why', 'jobId'] : d === 'search' ? ['id', 'window', 'counted', 'limit', 'verdict', 'why', 'jobId'] : ['id', 'window', 'sent', 'dropped', 'limit', 'verdict', 'why', 'jobId'];

  const needsLook = chunks.filter((c) => c.verdict === 'review').map((c) => c.id);

  /** Re-run chunks after saying what it does to the data: duplicates for Direct and Export. */
  const rerun = (ids: string[]) => {
    const a = rerunAdvice(run, ids);
    const one = a.ids.length === 1 ? leaves.find((c) => c.id === a.ids[0]) : undefined;
    if (!a.allowed) {
      confirmWarning({
        title: a.title,
        content: a.text,
        confirmButtonText: one ? 'Run this window again' : 'Close',
        onConfirm: () => {
          if (one) navigate('/runs/new', { state: { from: { ...run.config, name: `${run.config.name} (${one.id} again)`, earliest: one.earliest, latest: one.latest } } });
        },
      });
      return;
    }
    confirmWarning({
      title: a.title,
      content: a.text,
      confirmButtonText: a.duplicates ? 'Re-run and send duplicates' : a.ids.length === 1 ? 'Re-run chunk' : `Re-run ${a.ids.length} chunks`,
      onConfirm: async () => {
        try {
          const next = await sendCommand(run, 'rerunChunks', { chunkIds: a.ids });
          Toast.success(next ? `Re-running ${a.ids.join(', ')}.` : 'Re-run requested. The engine starts it within a minute.');
          setDetails(undefined);
        } catch (e) {
          Toast.error(`Could not re-run: ${errMsg(e)}`);
        }
      },
    });
  };

  const downloadLog = (chunkId?: string) => {
    saveFile(`${safeFileName(run.config.name)}${chunkId ? `_${chunkId}` : ''}_log.txt`, logText(run, chunkId), 'text/plain;charset=utf-8');
  };

  const refresh = async () => {
    setBusy(true);
    try {
      const next = await sendCommand(run, 'refreshCounts');
      const r = next?.countsRefresh;
      if (!next) Toast.info('Refresh requested. The engine reads the counts within a minute.');
      else if (r?.updated) Toast.success(`Updated ${r.updated} ${r.updated === 1 ? 'count' : 'counts'} from Cribl${r.missing ? `; Cribl no longer has statistics for ${r.missing}` : ''}.`);
      else if (r?.missing) Toast.error('Cribl no longer has statistics for these searches.');
      else Toast.success('Nothing to update.');
    } catch (e) {
      Toast.error(`Could not refresh the counts: ${errMsg(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const banner = verdict.verdict === 'verified' ? 'success' : verdict.verdict === 'review' ? 'danger' : verdict.verdict === 'no-send' ? 'info' : 'warning';
  return (
    <>
      <div className="span-12">
        <Alert appearance={banner} title={verdict.title} action={refreshable.length ? { label: busy ? 'Refreshing…' : 'Refresh counts from Cribl', onClick: () => void refresh() } : undefined}>
          {`${verdict.text}${refreshable.length ? ` ${fmtNum(refreshable.length)} ${refreshable.length === 1 ? 'chunk has' : 'chunks have'} no recorded ${d === 'direct' ? 'send metrics' : 'counts'}; Refresh counts from Cribl reads them from the search jobs again, without rerunning anything.` : ''}`}
        </Alert>
      </div>
      <div className="span-3"><Metric label="Chunks verified" tone={verdict.total && verdict.verified === verdict.total ? 'success' : verdict.verified < verdict.total && TERMINAL_RUN.has(run.status) ? 'warning' : undefined} value={`${fmtNum(verdict.verified)} of ${fmtNum(verdict.total)}`} /></div>
      <div className="span-3"><Metric label={d === 'lake' ? 'Events cached' : 'Events counted'} value={num(totals.counted)} /></div>
      <div className="span-3"><Metric label={d === 'export' ? 'Events written' : 'Events sent'} value={d === 'search' ? 'No send' : num(totals.sent)} /></div>
      <div className="span-3"><Metric label="Events dropped" tone={d === 'search' || totals.dropped === undefined ? undefined : totals.dropped > 0 ? 'danger' : 'success'} value={d === 'search' ? 'No send' : num(totals.dropped)} /></div>

      <div className="span-12 panel stack-md">
        <HelpHeading help="Run-wide checks: time coverage, completion, the row limit, dropped events and, when turned on, the source and late-data recounts.">Checks for the whole run</HelpHeading>
        {checks.map((c) => (
          <div key={c.id} className="row-between">
            <div className="stack-sm grow">
              <Text variant="body-md-semibold">{c.label}</Text>
              <Text variant="body-sm-normal" color="subtle">{c.detail}</Text>
            </div>
            <Pill variant="muted" appearance={c.waiting && c.state === 'unknown' ? 'warning' : CHECK_PILL[c.state][0]}>{c.optional ? 'Off' : c.waiting && c.state === 'unknown' ? 'Waiting' : CHECK_PILL[c.state][1]}</Pill>
          </div>
        ))}
        {run.countsRefresh && (
          <Text variant="body-sm-normal" color="subtle">
            {`Counts last refreshed from Cribl ${fmtStamp(run.countsRefresh.at)}: ${fmtNum(run.countsRefresh.updated)} updated${run.countsRefresh.missing ? `, ${fmtNum(run.countsRefresh.missing)} no longer available` : ''}.`}
          </Text>
        )}
      </div>

      <DataQuality run={run} />

      <div className="span-12 panel stack-sm">
        <HelpHeading help="Each chunk's own evidence. First and last events runs two read-only searches over the chunk's window and checks its events fall inside it.">Chunk by chunk</HelpHeading>
        <Text variant="body-sm-normal" color="subtle">
          {d === 'lake'
            ? "Each chunk is checked against the events saved in the Lake cache; the cached total is then compared with what the final send delivered. Choose First and last events on a row to see the chunk's earliest and latest events."
            : d === 'search'
              ? "Each chunk is checked against its own search job's result count. Choose First and last events on a row to see the chunk's earliest and latest events."
              : `Each chunk is checked against its own search job: events ${d === 'export' ? 'written and dropped by export' : 'sent and dropped by the send operator'}. Choose First and last events on a row to see the chunk's earliest and latest events.`}
        </Text>
        <div className="row-tight">
          {needsLook.length > 0 && <Button size="sm" variant="secondary" onClick={() => rerun(needsLook)}>{`Re-run ${needsLook.length === 1 ? 'the chunk' : `${needsLook.length} chunks`} that need review`}</Button>}
          <Button size="sm" variant="tertiary" onClick={() => downloadLog()}>Download the run&apos;s log</Button>
        </div>
        {needsLook.length > 0 && (d === 'direct' || d === 'export') && (
          <Alert appearance="warning" layout="inline" title="Re-running sends duplicates">
            {`A re-run searches the chunk's window again and ${d === 'export' ? 'writes' : 'sends'} its events again, so the destination gets the ones it already has twice. The app asks before every re-run.`}
          </Alert>
        )}
        <div className="table-scroll rows-window" tabIndex={0} aria-label="Chunk validation, scrollable">
          <Table
            aria-label="Chunk validation"
            columns={columns}
            items={rows}
            visibleColumns={visible}
            density="compact"
            renderActionColumn={(r) => {
              const c = leaves.find((x) => x.id === r.id);
              if (!c) return <span />;
              const canRerun = (c.status === 'completed' || c.status === 'failed' || c.status === 'canceled') && r.verdict !== 'verified';
              return (
                <div className="row-nowrap">
                  <Button size="sm" variant="tertiary" onClick={() => setDetails(c)}>Details</Button>
                  {canRerun && <Button size="sm" variant="tertiary" onClick={() => rerun([c.id])}>Re-run</Button>}
                  <Button size="sm" variant="tertiary" onClick={() => setEdges(c)}>First and last events</Button>
                </div>
              );
            }}
          />
        </div>
      </div>

      <div className="span-12 panel stack-sm">
        <HelpHeading help="What the reconciliation can and cannot prove.">What this does and does not show</HelpHeading>
        <Text variant="body-sm-normal">These figures come from Cribl Search: how many events each search counted, sent, wrote or dropped. Together with the exact time windows, they show that nothing was lost between your query and the send or export.</Text>
        <Text variant="body-sm-normal">They do not prove how many events Cribl Stream received or wrote to a destination. For that, compare against Stream&apos;s own Source and Destination metrics (and, for Lake Destinations, search the dataset about 5 minutes later).</Text>
        <Text variant="body-sm-normal">Late-arriving events and queries that return different results each time can make a re-run differ from the original.</Text>
      </div>
      {edges && <ChunkEdgesModal run={run} chunk={edges} onClose={() => setEdges(undefined)} />}
      {details && (
        <ChunkDetailsModal
          run={run}
          chunk={details}
          reasons={byId.get(details.id)?.reasons ?? []}
          onRerun={() => rerun([details.id])}
          onDownload={() => downloadLog(details.id)}
          onClose={() => setDetails(undefined)}
        />
      )}
    </>
  );
}

function sum(v: Array<number | undefined>): number | undefined {
  const xs = v.filter((x): x is number => x !== undefined);
  return xs.length ? xs.reduce((a, b) => a + b, 0) : undefined;
}

type Edge = { rows?: Record<string, unknown>[]; error?: string };

/** The chunk's earliest and latest events, from two read-only searches of its window (nothing is sent). */
function ChunkEdgesModal({ run, chunk, onClose }: { run: Run; chunk: Chunk; onClose: () => void }) {
  const [first, setFirst] = useState<Edge>({});
  const [last, setLast] = useState<Edge>({});
  const tz = run.config.timeZone;
  useEffect(() => {
    let live = true;
    const q = edgeQueries(run.config.query);
    const read = (query: string, set: (e: Edge) => void) =>
      api.runAndWait(query, chunk.earliest, chunk.latest, EDGE_ROWS, 120_000)
        .then((r) => live && set({ rows: r.rows }))
        .catch((e: unknown) => live && set({ error: errMsg(e) }));
    void read(q.first, setFirst).then(() => read(q.last, setLast));
    return () => {
      live = false;
    };
  }, [run.config.query, chunk.earliest, chunk.latest]);
  const ready = first.rows && last.rows;
  const v = ready ? edgeVerdict(first.rows!, last.rows!, chunk.earliest, chunk.latest) : undefined;
  return (
    <Modal
      isOpen
      size="lg"
      title={`Chunk ${chunk.id}: first and last events`}
      onIsOpenChange={(o) => !o && onClose()}
      onClose={onClose}
      footer={<Modal.FooterActions><Button variant="primary" onClick={onClose}>Close</Button></Modal.FooterActions>}
    >
      <div className="stack-md">
        <Text variant="body-sm-normal">{`Window searched: ${fmtTime(chunk.earliest, tz)} – ${fmtTime(chunk.latest, tz)} ${tzLabel(tz)} (start included, end excluded).`}</Text>
        {v?.state === 'inside' && <Alert appearance="success" title="Events fall inside the chunk window">{`Earliest event ${fmtTime(v.earliest, tz)}, latest event ${fmtTime(v.latest, tz)} ${tzLabel(tz)}.`}</Alert>}
        {v?.state === 'outside' && <Alert appearance="warning" title="Events fall outside the chunk window">{`Earliest event ${fmtTime(v.earliest, tz)}, latest event ${fmtTime(v.latest, tz)} ${tzLabel(tz)}. Check the query's time handling and the run's time zone: events outside a window can be counted twice or missed.`}</Alert>}
        {v?.state === 'no-time' && <Alert appearance="info" title="No _time field">These results have no _time field (the query may reshape them, for example with summarize), so they can&apos;t be compared with the chunk window.</Alert>}
        {v?.state === 'empty' && <Alert appearance="info" title="No events in this window">The query found nothing in this chunk&apos;s window now. If the chunk counted events when it ran, the data may have aged out.</Alert>}
        <EdgeBlock heading={`Earliest ${EDGE_ROWS} events`} edge={first} />
        <EdgeBlock heading={`Latest ${EDGE_ROWS} events`} edge={last} />
        <Text variant="body-sm-normal" color="subtle">Two read-only searches of this chunk&apos;s window and query, without any send or export step. Nothing is sent or written.</Text>
      </div>
    </Modal>
  );
}

function EdgeBlock({ heading, edge }: { heading: string; edge: Edge }) {
  return (
    <Card>
      <Card.Header><Card.Title>{heading}</Card.Title></Card.Header>
      <Card.Content>
        {edge.error ? <Alert appearance="danger" layout="inline" title="The search failed">{edge.error}</Alert>
          : !edge.rows ? <Spinner size="sm" title="Searching…" />
          : edge.rows.length ? <ResultsTable rows={edge.rows} hideSummary />
          : <Text color="subtle">No events.</Text>}
      </Card.Content>
    </Card>
  );
}

const LEVEL: Record<string, 'info' | 'warning' | 'danger'> = { info: 'info', warn: 'warning', error: 'danger' };

/** Everything recorded about one chunk: its window, attempts and jobs, counts, what Validation says, and its log lines. */
function ChunkDetailsModal({ run, chunk, reasons, onRerun, onDownload, onClose }: {
  run: Run; chunk: Chunk; reasons: string[]; onRerun: () => void; onDownload: () => void; onClose: () => void;
}) {
  const tz = run.config.timeZone;
  const lines = run.log.filter((l) => l.chunkId === chunk.id).slice().reverse();
  const start = chunk.startedAt ?? chunk.launchedAt;
  const finished = chunk.status === 'completed' || chunk.status === 'failed' || chunk.status === 'canceled';
  const facts: Array<[string, string]> = [
    ['Window', `${fmtTime(chunk.earliest, tz)} – ${fmtTime(chunk.latest, tz)} ${tzLabel(tz)}`],
    ['Status', `${chunk.status}${chunk.jobStatus && chunk.jobStatus !== chunk.status ? ` (job ${chunk.jobStatus})` : ''}`],
    ['Attempts', `${fmtNum(chunk.attempts)}${chunk.tries && chunk.tries > chunk.attempts ? ` (${fmtNum(chunk.tries)} over its life)` : ''}${chunk.reruns ? `, re-run ${fmtNum(chunk.reruns)} ${chunk.reruns === 1 ? 'time' : 'times'}` : ''}`],
    ['Events found', num(chunk.eventCount)],
    ...(run.config.delivery === 'search' ? [] : [[run.config.delivery === 'export' ? 'Events written' : 'Events sent', num(chunk.sentCount)] as [string, string], ['Dropped', num(chunk.droppedCount)] as [string, string]]),
    ...(chunk.check ? [['At the source', `${num(chunk.check.source)}${chunk.check.error ? ` (${chunk.check.error})` : ''}`] as [string, string]] : []),
    ['Read', chunk.bytesRead !== undefined ? `${fmtBytes(chunk.bytesRead)}${chunk.eventsScanned !== undefined ? `, ${fmtNum(chunk.eventsScanned)} events` : ''}` : '—'],
    ['Search time', chunk.criblMs !== undefined ? `${fmtDuration(chunk.criblMs)} in Cribl Search` : start && chunk.completedAt ? fmtDuration(chunk.completedAt - start) : '—'],
  ];
  return (
    <Modal
      isOpen
      size="lg"
      title={`Chunk ${chunk.id}: details`}
      onIsOpenChange={(o) => !o && onClose()}
      onClose={onClose}
      footer={
        <Modal.FooterActions>
          <Button variant="secondary" onClick={onDownload}>Download this chunk&apos;s log</Button>
          {finished && <Button variant="secondary" onClick={onRerun}>Re-run chunk</Button>}
          <Button variant="primary" onClick={onClose}>Close</Button>
        </Modal.FooterActions>
      }
    >
      <div className="stack-md">
        {reasons.length > 0 && (
          <Alert appearance="warning" layout="inline" title="What Validation found">
            <ul className="plain-list">{reasons.map((r) => <li key={r}>{r}</li>)}</ul>
          </Alert>
        )}
        {chunk.error && <Alert appearance="danger" layout="inline" title="Last error">{chunk.error}</Alert>}
        <dl className="facts">
          {facts.map(([k, v]) => (
            <div key={k} className="row-between"><dt><Text variant="body-sm-semibold">{k}</Text></dt><dd><Text variant="body-sm-normal">{v}</Text></dd></div>
          ))}
        </dl>
        <div className="stack-xs">
          <Text variant="body-sm-semibold">Search jobs</Text>
          {chunk.jobId ? <div className="row-tight"><Text variant="body-sm-normal">Current:</Text><JobLink jobId={chunk.jobId} /></div> : null}
          {chunk.lastJobId && chunk.lastJobId !== chunk.jobId ? <div className="row-tight"><Text variant="body-sm-normal">Earlier attempt:</Text><JobLink jobId={chunk.lastJobId} /></div> : null}
          {chunk.check?.jobId ? <div className="row-tight"><Text variant="body-sm-normal">Source count:</Text><JobLink jobId={chunk.check.jobId} /></div> : null}
          {!chunk.jobId && !chunk.lastJobId && <Text variant="body-sm-normal" color="subtle">None yet.</Text>}
        </div>
        <div className="stack-xs">
          <Text variant="body-sm-semibold">{`Log for this chunk (${fmtNum(lines.length)} ${lines.length === 1 ? 'line' : 'lines'}, newest first)`}</Text>
          {lines.length ? (
            <ul className="plain-list stack-xs">
              {lines.map((l, i) => (
                <li key={`${l.at}-${i}`} className="row-tight">
                  <Pill variant="muted" inline appearance={LEVEL[l.level] ?? 'info'}>{l.level}</Pill>
                  <Text variant="body-sm-normal" color="subtle">{fmtStamp(l.at)}</Text>
                  <Text variant="body-sm-normal">{l.message}</Text>
                </li>
              ))}
            </ul>
          ) : <Text variant="body-sm-normal" color="subtle">Nothing logged for this chunk: it ran without warnings or errors.</Text>}
        </div>
      </div>
    </Modal>
  );
}

/**
 * 1.3.134 Data quality: on a finished run, one read-only search over the destination counts duplicate
 * events (identical _raw) in the run's range, leaving out superseded attempts of a tagged export.
 */
function DataQuality({ run }: { run: Run }) {
  const plan = useMemo(() => (TERMINAL_RUN.has(run.status) ? qualityPlan(run) : undefined), [run]);
  const [state, setState] = useState<{ running?: boolean; error?: string; lines?: string[]; level?: 'pass' | 'warn'; examples?: Record<string, unknown>[] }>({});
  if (!plan) return null;
  const delivered = summaryStats(run).delivered;
  const check = () => confirmWarning({
    title: 'Check the destination for duplicates?',
    content: `One read-only search over ${plan.label} for the run's whole range (${fmtTime(plan.earliest, run.config.timeZone).slice(0, 16)} to ${fmtTime(plan.latest, run.config.timeZone).slice(0, 16)}), grouping every event by _raw. It reads every event once, like a search of that range, and changes nothing.`,
    confirmButtonText: 'Check now',
    onConfirm: async () => {
      setState({ running: true });
      try {
        const r = readQuality((await api.runAndWait(plan.query, plan.earliest, plan.latest, 1, 600_000)).rows[0]);
        if (!r) throw new Error('The search returned nothing.');
        const v = qualityVerdict(r, plan, delivered);
        const examples = r.extra > 0 ? (await api.runAndWait(plan.examples, plan.earliest, plan.latest, 20, 300_000).catch(() => ({ rows: [] }))).rows : undefined;
        setState({ lines: v.lines, level: v.level, examples });
      } catch (e) {
        setState({ error: errMsg(e) });
      }
    },
  });
  return (
    <div className="span-12 panel stack-sm" data-quality>
      <div className="row-between">
        <HelpHeading help="Duplicates are events with the same _raw in the run's range. For a tagged export, attempts that were retried are left out first, so what is left is what a clean read sees.">Data quality</HelpHeading>
        <Button size="sm" variant="secondary" pending={state.running} onClick={check}>{state.lines ? 'Check again' : 'Check for duplicates'}</Button>
      </div>
      {!state.lines && !state.error && <Text variant="body-sm-normal" color="subtle">{`Counts duplicate events in ${plan.label} over the run's range. It runs only when you ask.`}</Text>}
      {state.error && <Alert appearance="danger" layout="inline" title="Could not check">{state.error}</Alert>}
      {state.lines && (
        <Alert appearance={state.level === 'pass' ? 'success' : 'warning'} layout="inline" title={state.lines[0]!}>
          {state.lines.length > 1 && <ul className="plain-list">{state.lines.slice(1).map((l) => <li key={l}>{l}</li>)}</ul>}
        </Alert>
      )}
      {!!state.examples?.length && <ResultsTable rows={state.examples} />}
    </div>
  );
}
