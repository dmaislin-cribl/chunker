// 1.3.138: a benchmark's Search jobs, like Cribl Search's History: every count and search it started,
// newest first, with its live status while it runs, and Open to see its results (or a preview of a
// running job) in the app's job viewer.
import { Link, Pill, Table, Text, ToggleButtonGroup, defineColumns } from '@capra/core';
import { useCallback, useMemo, useState } from 'react';
import { isTerminalJobStatus } from '../../../shared/api';
import { benchJobs, benchTargets, testOf, type BenchJob, type Benchmark } from '../../../shared/bench/benchmark';
import type { TimeZoneMode } from '../../../shared/types';
import { quiet } from '../../../shared/app/bestEffort';
import { api } from '../../lib/clients';
import { searchJobUrl } from '../../lib/criblLinks';
import { fmtDuration, fmtNum, fmtTime } from '../../lib/format';
import { useEvery } from '../../lib/hooks';
import { HelpHeading } from '../HelpTip';
import { useOpenJob } from '../JobViewer';

type Show = 'all' | 'running' | 'searches' | 'counts';
const SHOW: Array<{ key: Show; text: string }> = [
  { key: 'all', text: 'All' },
  { key: 'running', text: 'Running' },
  { key: 'searches', text: 'Searches' },
  { key: 'counts', text: 'Counts' },
];
/** Live status is read for at most this many unfinished jobs per pass. */
const LIVE_MAX = 50;
const SHOWN_MAX = 300;

type Row = { id: string; j: BenchJob; at: string; what: string; dataset: string; window: string; status: string; ran: string; found: string; open: string };

const APPEARANCE: Record<string, 'success' | 'danger' | 'warning' | 'info' | 'default'> = {
  completed: 'success', done: 'success', failed: 'danger', timeout: 'danger', canceled: 'warning', running: 'info', queued: 'info', new: 'info',
};

export default function BenchJobsCard({ b, tz, active, sample }: { b: Benchmark; tz: TimeZoneMode; active: boolean; sample?: boolean }) {
  const openJob = useOpenJob();
  const [show, setShow] = useState<Show>(active ? 'all' : 'searches');
  const [live, setLive] = useState<Record<string, string>>({});
  const jobs = useMemo(() => benchJobs(b), [b]);
  const targets = useMemo(() => benchTargets(b), [b]);

  /** What the benchmark itself knows about a job: its search or count, and whether it was replaced. */
  const known = useCallback((j: BenchJob) => {
    const e = j.kind === 'search' ? b.execs.find((x) => x.jobId === j.jobId) : undefined;
    const c = j.kind !== 'search' ? b.checks.find((x) => x.jobId === j.jobId) : undefined;
    if (j.kind === 'search' && !e) return { status: 'canceled', note: 'started again (spin-up)' };
    if (e) return { status: e.status === 'done' ? 'completed' : e.status === 'pending' ? 'canceled' : e.status, ran: e.runMs, found: e.results ?? e.events, e };
    if (c) return { status: c.error ? 'failed' : c.events !== undefined || j.kind === 'objects' ? (c.events !== undefined || !active ? 'completed' : 'running') : 'running', found: c.events, c };
    return { status: 'completed' };
  }, [b, active]);

  const unfinished = jobs.filter((j) => { const k = known(j).status; return k === 'running' && !isTerminalJobStatus(live[j.jobId] ?? 'running'); }).slice(0, LIVE_MAX);
  const ids = unfinished.map((j) => j.jobId).join(',');
  const poll = useCallback(async () => {
    if (!ids) return;
    const states = await api.jobStates(ids.split(',')).catch(quiet('BenchJobsCard', new Map<string, { status: string }>()));
    setLive((m) => { const next = { ...m }; for (const [id, s] of states) next[id] = s.status; return next; });
  }, [ids]);
  useEvery(poll, 4000, !sample && !!ids, true);

  const labelOf = (key?: string) => (key ? targets.find((t) => t.key === key)?.label ?? key : 'Baseline and Lake copies');
  const rows: Row[] = jobs
    .filter((j) => (show === 'all' ? true : show === 'counts' ? j.kind !== 'search' : show === 'searches' ? j.kind === 'search' : (live[j.jobId] ?? known(j).status) === 'running'))
    .slice(0, SHOWN_MAX)
    .map((j) => {
      const k = known(j);
      const status = live[j.jobId] && !isTerminalJobStatus(k.status) ? live[j.jobId]! : k.status;
      return {
        id: j.jobId, j,
        at: fmtTime(Math.floor(j.at / 1000), tz).slice(5, 19),
        what: j.kind === 'search' ? `${j.test ? testOf(j.test, b.spec).title : 'Search'}${j.round !== undefined && b.spec.repeats > 1 ? `, round ${j.round + 1}` : ''}` : j.kind === 'objects' ? 'List the stored objects' : 'Count the window',
        dataset: labelOf(j.target),
        window: `${fmtTime(j.earliest, tz).slice(0, 16)} to ${fmtTime(j.latest, tz).slice(0, 16)}`,
        status: 'note' in k && k.note ? `${status}: ${k.note}` : status,
        ran: 'ran' in k && k.ran !== undefined ? fmtDuration(k.ran) : '—',
        found: 'found' in k && k.found !== undefined ? fmtNum(k.found) : '—',
        open: j.jobId,
      };
    });

  const columns = defineColumns<Row>([
    { id: 'at', label: 'Started' },
    { id: 'what', label: 'What', render: (v, r) => <div className="stack-xs"><span>{String(v)}</span><span className="bench-job-query" title={r.j.query}>{r.j.query}</span></div> },
    { id: 'dataset', label: 'Dataset' },
    { id: 'window', label: 'Window' },
    { id: 'status', label: 'Status', render: (v) => <Pill appearance={APPEARANCE[String(v).split(':')[0]!] ?? 'default'}>{String(v)}</Pill> },
    { id: 'ran', label: 'Search time' },
    { id: 'found', label: 'Events or results' },
    {
      id: 'open', label: 'Results', allowsHiding: false,
      render: (_v, r) => sample ? <Text variant="body-sm-normal" color="subtle">Sample</Text> : (
        <div className="row-tight">
          <Link as="button" type="button" onClick={() => openJob(r.j.jobId)} aria-label={`Open the results of ${r.what} on ${r.dataset}`}>Open</Link>
          <Link href={searchJobUrl(r.j.jobId)} target="_blank" aria-label={`Open ${r.j.jobId} in Cribl Search`}>In Cribl</Link>
        </div>
      ),
    },
  ]);

  const running = jobs.filter((j) => (live[j.jobId] ?? known(j).status) === 'running').length;
  return (
    <div className="panel stack-sm" data-bench-jobs>
      <div className="row-between">
        <HelpHeading as="h2" help="Every Cribl Search job this benchmark started, newest first: the counts that check each dataset's window, then each timed search (a search stopped after compute spun up shows as started again). Open shows its results, or a preview while it runs; In Cribl opens it in Cribl Search.">Search jobs</HelpHeading>
        <ToggleButtonGroup aria-label="Which jobs" size="sm" disallowEmptySelection selectedKeys={new Set([show])} onSelectionChange={(k) => setShow(([...k][0] as Show) ?? show)} items={SHOW} />
      </div>
      <Text variant="body-sm-normal" color="subtle">{jobs.length
        ? `${fmtNum(jobs.length)} ${jobs.length === 1 ? 'job' : 'jobs'}${running ? `, ${running} running` : ''}${jobs.length > SHOWN_MAX ? `; the newest ${SHOWN_MAX} are listed` : ''}.`
        : 'No search jobs yet: they start once the copies (if any) are made.'}</Text>
      {rows.length > 0 && (
        <div className="table-scroll rows-window">
          <Table aria-label="Search jobs" columns={columns} items={rows} density="compact" visibleColumns={['at', 'what', 'dataset', 'window', 'status', 'ran', 'found', 'open']} />
        </div>
      )}
    </div>
  );
}
