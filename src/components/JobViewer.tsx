import {
  Alert,
  Button,
  IconButton,
  Link,
  Modal,
  Pagination,
  Pill,
  Progress,
  SelectField,
  Spinner,
  Text,
  TextArea,
  TextField,
  Toast,
  ToggleButtonGroup,
  type Key,
} from '@capra/core';
import { EventList } from './EventList';
import { chunkPercent, percentText } from '../../shared/run/chunkProgress';
import { aggregated } from '../lib/events';
import { ArrowLeft, Copy, Download, Play, Reload, Search, Trash } from '@capra/icons';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ApiError, isTerminalJobStatus, type SearchJobInfo } from '../../shared/api';
import { destinationQuery, exportedDataset, jobReadProblem, readOnlyQuery, vtResultsQuery, writesData } from '../../shared/app/jobs';
import { profileFields } from '../../shared/sources/schema';
import { api, store } from '../lib/clients';
import { removeJob, stopJob } from '../lib/jobControl';
import { searchHistoryUrl, searchJobUrl } from '../lib/criblLinks';
import { fmtDuration, fmtNum, fmtStamp } from '../lib/format';
import { ResultsTable, cellText, resultKeys } from './QueryPanel';
import { confirmWarning, confirmDanger } from '../lib/confirm';
import ExportResultsModal from './ExportResultsModal';
import { epochSeconds, type ExportCandidate } from '../../shared/run/resultsExport';
import { errMsg } from '../../shared/text';
import { writeClipboard } from '../lib/clipboard';
import { useEvery } from '../lib/hooks';
import { quiet, noteQuiet } from '../../shared/app/bestEffort';

const PAGE_SIZE = 50;
const DEFAULT_COLUMNS = 12;
type View = 'table' | 'events' | 'fields';

/** typicalMs (1.3.108): how long the run's finished chunks like this one usually took, for about N% while it runs. */
type OpenJob = (jobId: string, opts?: { onDeleted?: (id: string) => void; typicalMs?: number }) => void;
const Ctx = createContext<OpenJob>(() => undefined);

/** Opens a Cribl Search job in the in-app viewer (Cribl Search itself can't be framed here). */
export const useOpenJob = () => useContext(Ctx);

/** Link-styled button that opens a job in the viewer. */
export function JobLink({ jobId, typicalMs }: { jobId: string; typicalMs?: number }) {
  const open = useOpenJob();
  return (
    <Link as="button" type="button" onClick={() => open(jobId, typicalMs ? { typicalMs } : undefined)} aria-label={`Open search job ${jobId}`}>
      {jobId}
    </Link>
  );
}

export function JobViewerProvider({ children }: { children: ReactNode }) {
  // A stack, so reruns and $vt_results searches can go back to the job they came from.
  const [stack, setStack] = useState<string[]>([]);
  const deletedCb = useRef<((id: string) => void) | undefined>(undefined);
  // The typical time belongs to the job opened from the run, not to jobs opened from inside the viewer.
  const [typical, setTypical] = useState<{ id: string; ms: number }>();
  const open = useCallback<OpenJob>((id, opts) => {
    deletedCb.current = opts?.onDeleted;
    setTypical(opts?.typicalMs ? { id, ms: opts.typicalMs } : undefined);
    setStack([id]);
  }, []);
  const current = stack[stack.length - 1];
  return (
    <Ctx.Provider value={open}>
      {children}
      {current && (
        <JobViewer
          key={current}
          jobId={current}
          typicalMs={typical?.id === current ? typical.ms : undefined}
          canGoBack={stack.length > 1}
          onBack={() => setStack((s) => s.slice(0, -1))}
          onOpen={(id) => setStack((s) => [...s, id])}
          onClose={() => setStack([])}
          onDeleted={(id) => {
            deletedCb.current?.(id);
            setStack((s) => s.filter((x) => x !== id));
          }}
        />
      )}
    </Ctx.Provider>
  );
}

/** Job times are seconds (this app) or milliseconds, or relative strings like "-1h". */
function fmtBound(v?: number | string): string {
  if (v === undefined || v === '') return '—';
  if (typeof v === 'string' && !/^\d+(\.\d+)?$/.test(v)) return v;
  const n = Number(v);
  return fmtStamp(n < 1e11 ? n * 1000 : n);
}

const STATUS_APPEARANCE: Record<string, 'success' | 'danger' | 'info' | 'warning' | 'default'> = {
  completed: 'success',
  failed: 'danger',
  canceled: 'warning',
  cancelled: 'warning',
  running: 'info',
  queued: 'info',
  new: 'info',
};

function JobViewer({ jobId, typicalMs, canGoBack, onBack, onOpen, onClose, onDeleted }: { jobId: string; typicalMs?: number; canGoBack: boolean; onBack: () => void; onOpen: (id: string) => void; onClose: () => void; onDeleted?: (id: string) => void }) {
  const [info, setInfo] = useState<SearchJobInfo>();
  const [infoError, setInfoError] = useState<{ message: string; status?: number }>();
  /** When Cribl last answered about the job. */
  const [infoAt, setInfoAt] = useState<number>();
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<Record<string, unknown>[]>();
  const [total, setTotal] = useState<number>();
  const [exporting, setExporting] = useState<ExportCandidate[]>();
  const [rowsError, setRowsError] = useState<string>();
  const [loadingRows, setLoadingRows] = useState(false);
  // Events first, as in Cribl Search; a summarize-like query opens on Table (1.3.64).
  const [view, setView] = useState<View>('events');
  const viewChosen = useRef(false);
  const [columns, setColumns] = useState<string[]>();
  const [filter, setFilter] = useState('');
  const [editor, setEditor] = useState<string>();
  const [starting, setStarting] = useState(false);
  const alive = useRef(true);

  const running = info ? !isTerminalJobStatus(info.status) : false;
  const completed = info?.status === 'completed';
  const writes = info ? writesData(info.query) : false;
  // 1.3.80: the dataset an export job wrote to, searched over the job's own time range.
  const target = info ? exportedDataset(info.query) : undefined;

  const loadInfo = useCallback(async () => {
    try {
      const i = await api.getJob(jobId);
      if (alive.current) {
        setInfo(i);
        setInfoAt(Date.now());
        setInfoError(undefined);
      }
      return i;
    } catch (e) {
      if (alive.current) setInfoError({ message: errMsg(e), status: e instanceof ApiError ? e.status : undefined });
      return undefined;
    }
  }, [jobId]);

  const loadRows = useCallback(async (p: number) => {
    setLoadingRows(true);
    try {
      const res = await api.resultsPage(jobId, (p - 1) * PAGE_SIZE, PAGE_SIZE);
      if (!alive.current) return;
      setRows(res.rows);
      setTotal(res.total);
      setRowsError(undefined);
    } catch (e) {
      if (alive.current) setRowsError(errMsg(e));
    } finally {
      if (alive.current) setLoadingRows(false);
    }
  }, [jobId]);

  useEffect(() => {
    alive.current = true;
    void loadInfo();
    void loadRows(1);
    return () => {
      alive.current = false;
    };
  }, [loadInfo, loadRows]);

  // Poll while the job runs, then load its final results once.
  useEvery(async () => {
    const i = await loadInfo();
    if (i && isTerminalJobStatus(i.status)) void loadRows(page);
  }, 2000, running);

  useEffect(() => {
    if (!info || viewChosen.current) return;
    viewChosen.current = true;
    if (aggregated(info.query) || writesData(info.query)) setView('table');
  }, [info]);

  const keys = useMemo(() => resultKeys(rows ?? []), [rows]);
  const shownCols = useMemo(() => (columns ?? keys.slice(0, DEFAULT_COLUMNS)).filter((c) => keys.includes(c)), [columns, keys]);
  const filtered = useMemo(() => {
    const f = filter.trim().toLowerCase();
    if (!f) return rows ?? [];
    return (rows ?? []).filter((r) => JSON.stringify(r).toLowerCase().includes(f));
  }, [rows, filter]);
  const fields = useMemo(() => (view === 'fields' ? profileFields(rows ?? []) : []), [view, rows]);
  // An export with tee=false keeps only its statistics as results.
  const statsOnly = writes && (rows ?? []).length > 0 && (rows ?? []).length <= 3 && keys.every((k) => !['_raw', '_time'].includes(k));

  async function startJob(query: string, title: string) {
    if (!info) return;
    setStarting(true);
    try {
      const id = await api.createJob(query, info.earliest ?? '-1h', info.latest ?? 'now');
      await store.trackJob({ id, query, source: `${title} of job ${jobId}`, at: Date.now(), earliest: info.earliest, latest: info.latest }).catch(quiet('JobViewer'));
      Toast.success(`${title} started. It runs in the background, so you can close this and find it under Search jobs.`);
      onOpen(id);
    } catch (e) {
      Toast.error(`Could not start the search: ${errMsg(e)}`);
    } finally {
      setStarting(false);
    }
  }

  const rerunReadOnly = () => {
    if (!info) return;
    const ro = readOnlyQuery(info.query);
    void startJob(ro.query, 'Read-only rerun');
  };

  const rerunExact = () => {
    if (!info) return;
    if (!writes) return void startJob(info.query, 'Rerun');
    confirmDanger({
      title: 'Rerun and write the events again?',
      content: `This query ends with ${readOnlyQuery(info.query).removed.join(' | ')}. Rerunning it writes the same events to that destination a second time, so they are duplicated there. To only look at the events, choose Rerun read-only instead.`,
      confirmButtonText: 'Rerun and write again',
      onConfirm: () => startJob(info.query, 'Rerun'),
    });
  };

  const runEditor = () => {
    if (!editor?.trim()) return;
    if (writesData(editor)) {
      Toast.error('Searches from here only read data. Remove export or send.');
      return;
    }
    void startJob(editor, 'Search');
  };

  const cancel = () =>
    confirmWarning({
      title: `Cancel search job ${jobId}?`,
      content: writes
        ? 'The search stops. Events it already wrote to the destination stay there.'
        : 'The search stops. Results found so far stay available.',
      confirmButtonText: 'Cancel job',
      cancelButtonText: 'Keep running',
      onConfirm: async () => {
        const out = await stopJob(jobId);
        if (out.stopped) Toast.success(`Stopped (Cribl reports it ${out.status === 'gone' ? 'gone' : out.status}).`);
        else Toast.error(`Cribl still reports the job ${out.status}${out.error ? `: ${out.error}` : ''}. Try Delete, or cancel it in Cribl Search.`);
        void loadInfo();
      },
    });

  const remove = () =>
    confirmDanger({
      title: `Delete search job ${jobId}?`,
      content: `The job${running ? ' is canceled and' : ''} and its stored results are removed from Cribl Search history, so $vt_results can no longer read them.${writes ? ' Events it wrote to a dataset or Stream are not touched.' : ''} This can't be undone.`,
      confirmButtonText: 'Delete job',
      onConfirm: async () => {
        try {
          const out = await removeJob(jobId);
          if (out.error) Toast.error(`Cribl wouldn't delete ${jobId} (${out.error}). The app no longer lists it as its own search.`);
          else Toast.success(`Deleted job ${jobId}.`);
          onDeleted?.(jobId);

        } catch (e) {
          Toast.error(`Could not delete the job: ${errMsg(e)}`);
        }
      },
    });

  const copy = async (text: string, what: string) => {
    try {
      await writeClipboard(text);
      Toast.success(`${what} copied.`);
    } catch (quietErr) {
      noteQuiet('JobViewer', quietErr);
      Toast.info(`Select the ${what.toLowerCase()} and copy it.`);
    }
  };

  const problem = infoError ? jobReadProblem(infoError.message, infoError.status, info?.status, infoAt, (t) => new Date(t).toLocaleTimeString()) : undefined;
  const duration = info?.completed && (info.started ?? info.created) ? info.completed - (info.started ?? info.created ?? 0) : undefined;
  // 1.3.108: while it runs, the time so far and, opened from a run, about how far it has got.
  const startedAt = info?.started ?? info?.created;
  const progress = running && startedAt ? chunkPercent(Date.now() - startedAt, typicalMs) : undefined;
  const runningText = !startedAt ? 'Running…' : `Running for ${fmtDuration(Date.now() - startedAt)}${progress ? ` · ${percentText(progress, fmtDuration)}${progress.slow ? '' : ` (chunks like it took about ${fmtDuration(progress.typicalMs)})`}` : ''}`;

  const footer = (
    <Modal.FooterActions>
      <Button variant="secondary" onClick={onClose}>Close</Button>
    </Modal.FooterActions>
  );

  return (
    <>
    <Modal
      isOpen
      size="xl"
      onClose={onClose}
      onIsOpenChange={(o) => !o && onClose()}
      title={
        <div className="row-tight">
          {canGoBack && <IconButton icon={ArrowLeft} aria-label="Back to the previous job" variant="tertiary" size="sm" onClick={onBack} />}
          <Modal.Heading>{`Search job ${jobId}`}</Modal.Heading>
          {info && (problem?.stale
            ? <Pill appearance="default">{`last seen ${info.status}`}</Pill>
            : <Pill appearance={STATUS_APPEARANCE[info.status] ?? 'default'}>{info.status}</Pill>)}
        </div>
      }
      footer={footer}
    >
      <div className="stack-md">
        {problem && <Alert appearance={problem.appearance} title={problem.title}>{problem.text}</Alert>}
        {!info && !infoError && <Spinner title="Loading the job" />}

        {info && (
          <>
            <div className="row-between">
              <div className="row-tight">
                <Button size="sm" variant="primary" leadingIcon={Play} pending={starting} onClick={writes ? rerunReadOnly : rerunExact}>
                  {writes ? 'Rerun read-only' : 'Rerun'}
                </Button>
                {writes && <Button size="sm" variant="secondary" onClick={rerunExact} disabled={starting}>Rerun and write again</Button>}
                <Button size="sm" variant="secondary" leadingIcon={Search} disabled={!completed}
                  onClick={() => setEditor(vtResultsQuery(jobId, 'limit 1000'))}>
                  Search these results
                </Button>
                {target && (
                  <Button size="sm" variant="secondary" leadingIcon={Search} disabled={!completed}
                    onClick={() => setEditor(destinationQuery(target.dataset))}>
                    {`Search the destination (${target.dataset})`}
                  </Button>
                )}
                {running && <Button size="sm" variant="secondary" appearance="danger" onClick={cancel}>Cancel job</Button>}
                <Button size="sm" variant="tertiary" appearance="danger" leadingIcon={Trash} onClick={remove}>Delete job</Button>
              </div>
              <div className="row-tight">
                <Button size="sm" variant="secondary" leadingIcon={Download} disabled={!completed}
                  onClick={() => setExporting([{ jobId, earliest: epochSeconds(info.earliest), latest: epochSeconds(info.latest), events: total }])}>
                  Export results
                </Button>
                <IconButton icon={Reload} aria-label="Refresh" variant="tertiary" size="sm" onClick={() => { void loadInfo(); void loadRows(page); }} />
                <IconButton icon={Copy} aria-label="Copy job ID" variant="tertiary" size="sm" onClick={() => void copy(jobId, 'Job ID')} />
                <Link href={searchJobUrl(jobId)} isExternal>Open in Cribl Search</Link>
              </div>
            </div>

            <dl className="summary">
              <dt>Time range</dt><dd>{`${fmtBound(info.earliest)} → ${fmtBound(info.latest)}`}</dd>
              <dt>Started</dt><dd>{fmtStamp(info.started ?? info.created)}</dd>
              <dt>Duration</dt><dd>{running ? runningText : fmtDuration(duration)}</dd>
              <dt>Results</dt><dd>{total === undefined ? '—' : fmtNum(total)}</dd>
              {(info.user || info.displayUser) && <><dt>Owner</dt><dd>{info.appOwned ? `This app (${info.user}), run by the server-side engine` : info.displayUser ?? info.user}</dd></>}
            </dl>
            {progress && <Progress size="sm" aria-label="Search progress (estimated)" value={progress.percent} aria-valuetext={percentText(progress, fmtDuration)} />}
            {info.appOwned && (
              <Alert appearance="info" layout="inline">
                {'The server-side engine runs searches as the app, not as you, so in Cribl Search this job is listed under History → All History, not My History. '}
                <Link href={searchHistoryUrl(jobId)} isExternal>Find it in Cribl Search History</Link>
              </Alert>
            )}

            <div className="stack-xs">
              <div className="row-between">
                <Text variant="body-sm-semibold">Query</Text>
                <Button size="sm" variant="tertiary" leadingIcon={Copy} onClick={() => void copy(info.query, 'Query')}>Copy query</Button>
              </div>
              <div className="mono">{info.query || '—'}</div>
            </div>

            {info.status === 'failed' && <Alert appearance="danger" title="The job failed">{info.completionInfo ?? 'Cribl Search did not report a reason.'}</Alert>}
            {statsOnly && (
              <Alert appearance="info" layout="inline">
                This job wrote its events to a destination, so its results only hold the write statistics. Choose Rerun read-only to see the events without writing them again.
              </Alert>
            )}

            {editor !== undefined && (
              <div className="panel stack-sm">
                <TextArea
                  label="Search"
                  autoSize={{ minRows: 2, maxRows: 8 }}
                  value={editor}
                  onChange={setEditor}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                      e.preventDefault();
                      runEditor();
                    }
                  }}
                  helperText={editor.includes('$vt_results')
                    ? '$vt_results reads this job\'s stored results without rerunning it. Add stages after the pipe, for example | summarize count() by host. Ctrl+Enter runs it.'
                    : `Searches the dataset over this job's time range, so it finds what this job wrote (and anything else in that range). Ctrl+Enter runs it.`}
                />
                <div className="row-end">
                  <Button size="sm" variant="tertiary" onClick={() => setEditor(undefined)}>Cancel</Button>
                  <Button size="sm" variant="primary" leadingIcon={Play} pending={starting} onClick={runEditor} disabled={!editor.trim()}>Run search</Button>
                </div>
              </div>
            )}

            <div className="row-between">
              <ToggleButtonGroup
                aria-label="Results view"
                size="sm"
                disallowEmptySelection
                selectedKeys={new Set([view])}
                onSelectionChange={(k) => { viewChosen.current = true; setView(([...k][0] as View) ?? view); }}
                items={[{ key: 'events', text: 'Events' }, { key: 'table', text: 'Table' }, { key: 'fields', text: `Fields (${keys.length})` }]}
              />
              {view !== 'fields' && (
                <div className="row-tight">
                  <TextField label="Filter this page" value={filter} onChange={setFilter} placeholder="Filter this page" />
                  {view === 'table' && keys.length > 0 && (
                    <SelectField
                      label="Columns"
                      selectionMode="multiple"
                      canSearch
                      items={keys.map((k) => ({ id: k, label: k }))}
                      value={shownCols}
                      onChange={(v: Set<Key>) => setColumns([...v].map(String))}
                    />
                  )}
                </div>
              )}
            </div>

            {rowsError && <Alert appearance="warning" layout="inline">{`Could not read the results: ${rowsError}`}</Alert>}
            {loadingRows && !rows && <Spinner title="Loading results" />}
            {rows && rows.length === 0 && !loadingRows && (
              <Text color="subtle">{running ? 'No results yet. They appear as the job runs.' : 'This job returned no results.'}</Text>
            )}

            {rows && rows.length > 0 && view === 'table' && (
              <ResultsTable rows={filtered} columns={shownCols} hideSummary />
            )}
            {rows && rows.length > 0 && view === 'events' && (
              <EventList rows={filtered} label="Job results" />
            )}
            {rows && rows.length > 0 && view === 'fields' && (
              <div className="field-list">
                {fields.map((f) => (
                  <div key={f.name} className="field-item">
                    <div className="stack-xs grow">
                      <div className="row-tight">
                        <Text variant="body-sm-semibold">{f.name}</Text>
                        <Pill variant="muted">{f.types[0]}</Pill>
                      </div>
                      <Text variant="body-sm-normal" color="subtle">
                        {`${Math.round(f.coverage * 100)}% of rows on this page · ${fmtNum(f.distinct)}${f.distinctCapped ? '+' : ''} values${f.top.length ? ` · top: ${f.top.slice(0, 3).map((t) => `${cellText(t.value)} (${t.count})`).join(', ')}` : ''}`}
                      </Text>
                    </div>
                    {completed && (
                      <Button size="sm" variant="tertiary"
                        onClick={() => setEditor(vtResultsQuery(jobId, `summarize count() by ${/^[A-Za-z_][A-Za-z0-9_]*$/.test(f.name) ? f.name : `['${f.name.replace(/'/g, "\\'")}']`} | sort by count_ desc`))}>
                        Count by
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {(total ?? 0) > PAGE_SIZE && (
              <div className="row-between">
                <Text variant="body-sm-normal" color="subtle">
                  {`Rows ${fmtNum((page - 1) * PAGE_SIZE + 1)}–${fmtNum(Math.min(page * PAGE_SIZE, total ?? 0))} of ${fmtNum(total)}${filter ? ` · ${fmtNum(filtered.length)} match the filter` : ''}`}
                </Text>
                <Pagination aria-label="Result pages" total={total ?? 0} pageSize={PAGE_SIZE} current={page} disabled={loadingRows}
                  onChange={(p) => { setPage(p); void loadRows(p); }} />
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
    {exporting && <ExportResultsModal title={`Export results: ${jobId}`} fileBase={`search-job_${jobId}`} candidates={exporting} onClose={() => setExporting(undefined)} />}
    </>
  );
}
