import { Alert, Breadcrumb, Breadcrumbs, Button, IconButton, Link, Menu, NumberField, PageHeader, Pill, Spinner, Step, Stepper, Table, Text, Toast, ToggleButtonGroup, defineColumns } from '@capra/core';
import { JobStatusPill } from '../components/common';
import HeaderActions from '../components/HeaderActions';
import { EditOutlined, Ellipsis, Reload } from '@capra/icons';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { COUNT_UNFINISHED, MAX_TIMEOUT_MINUTES, canUseSameSearch, missingCells, missingList, runPreview, PHASE_TEXT, benchColors, benchTargets, failedCount, fmtMs, isCanceled, missingCount, reportModel, testOf, type BenchExec, type BenchTestId, type Benchmark } from '../../shared/bench/benchmark';
import { SAMPLE_BENCH_ID, sampleBenchmark } from '../../shared/bench/benchSample';
import PerformanceCharts from '../components/bench/PerformanceCharts';
import { benchActive } from '../../shared/bench/benchStore';
import { errMsg } from '../../shared/text';
import { PageCrumbs } from '../components/ChunkMascot';
import { HelpHeading } from '../components/HelpTip';
import BenchJobsCard from '../components/bench/BenchJobsCard';
import SaveTemplateModal from '../components/bench/SaveTemplateModal';
import EditSearchesModal from '../components/bench/EditSearchesModal';
import BenchSettingsCard from '../components/bench/BenchSettingsCard';
import { type SaveHow } from '../components/bench/SummaryEditor';
import { resultsKey } from '../../shared/bench/benchSummaryAi';
import { draftFromSpec } from '../../shared/bench/benchTemplates';
import { JobLink } from '../components/JobViewer';
import { useVizColors } from '../components/viz/vizTheme';
import { benchCommand, benches, deleteBenchmark, editBenchSearches, exportBenchmark, fillIn, resumeBenchmark, saveBenchNote, saveTestNote, draftBenchSummary, type ExportKind } from '../lib/benchmarks';
import { confirmDanger, confirmWarning } from '../lib/confirm';
import { currentUser } from '../lib/env';
import { fmtNum, fmtTime } from '../lib/format';
import { useAppState, useEvery } from '../lib/hooks';
import RunPreviewModal, { type RunPreviewAsk } from '../components/bench/RunPreviewModal';
import { editTests } from '../../shared/engine/benchmark';
import { quiet } from '../../shared/app/bestEffort';
import { Comparison, Executive, Expert, Intermediate, colorOf, type ColorMap } from '../components/bench/BenchReportViews';
import { AddDatasetsModal, AddSearchesModal, AgainModal, DeleteCopiesModal, RenameModal } from '../components/bench/BenchModals';

type Level = 'executive' | 'intermediate' | 'expert';
const LEVELS: Array<{ key: Level; text: string }> = [
  { key: 'executive', text: 'Executive' },
  { key: 'intermediate', text: 'Intermediate' },
  { key: 'expert', text: 'Expert' },
];


const STEPS = ['Copy', 'Check the copies', 'Search', 'Report'] as const;
// 1.3.127: with no copies (every dataset already in place) the first two steps are one count.
const STEPS_NO_COPY = ['Count each dataset', 'Search', 'Report'] as const;
const stepOf = (b: Benchmark) => (b.phase === 'copy' || b.phase === 'wait' ? 0 : b.phase === 'verify' ? 1 : b.phase === 'search' ? 2 : b.phase === 'done' ? 3 : b.execs.some((e) => e.status !== 'pending') ? 2 : b.checks.length ? 1 : 0);

type ExecRow = { id: string; label: string; title: string; round: number; status: BenchExec['status'] | 'canceled'; error?: string; runMs?: number; waitMs?: number; spinupMs?: number; events?: number; results?: number; jobId?: string };
type CopyRow = { id: string; label: string; datasetId: string; runId: string; status: string; events: string; check: string; ok?: boolean };

/** One benchmark (1.3.117): its progress, the report at three levels, exports and cleanup. */
export default function BenchmarkPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { settings } = useAppState();
  const colors = useVizColors();
  const [b, setB] = useState<Benchmark | null>();
  const [error, setError] = useState<string>();
  const [level, setLevel] = useState<Level>('executive');
  const [againOpen, setAgainOpen] = useState(false);
  const [tplOpen, setTplOpen] = useState(false);
  // 1.3.138: Edit searches; Stop and edit opens it once the stop has landed.
  const [editOpen, setEditOpen] = useState(false);
  const [editAfterStop, setEditAfterStop] = useState(false);
  const [preview, setPreview] = useState<RunPreviewAsk>();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [addDsOpen, setAddDsOpen] = useState(false);
  const [allOpen, setAllOpen] = useState(false);
  const [timeoutDraft, setTimeoutDraft] = useState(60);
  // 1.3.143: the header's Executive summary… opens the editor (a new number each press).
  const [noteAsk, setNoteAsk] = useState(0);

  const isSample = id === SAMPLE_BENCH_ID;
  const load = useCallback(async () => {
    if (isSample) { setB(sampleBenchmark()); return; }
    try {
      setB((await benches.get(id)) ?? null);
      setError(undefined);
    } catch (e) {
      setError(errMsg(e));
    }
  }, [id, isSample]);

  const active = b ? benchActive(b) : false;
  useEvery(load, active ? (editAfterStop ? 2000 : 5000) : 30_000, !isSample, true);
  useEffect(() => { if (editAfterStop && b && !active) { setEditAfterStop(false); setEditOpen(true); } }, [editAfterStop, active, b]);

  const tz = b?.spec.timeZone ?? 'utc';
  const model = useMemo(() => (b ? reportModel(b, (s) => fmtTime(s, tz).slice(0, 16)) : undefined), [b, tz]);

  if (b === undefined) return <div className="content"><div className="span-12">{error ? <Alert appearance="danger" title="Could not read the benchmark">{error}</Alert> : <Spinner />}</div></div>;
  if (b === null || !model) {
    return (
      <div className="content">
        <div className="span-12"><Alert appearance="warning" title="No such benchmark">It may have been deleted. <Link href="/benchmarks">Back to Benchmarks</Link></Alert></div>
      </div>
    );
  }

  const targets = benchTargets(b);
  const labelOf = (key: string) => targets.find((t) => t.key === key)?.label ?? key;
  const done = b.execs.filter((e) => e.status !== 'pending' && e.status !== 'running').length;
  const noCopy = !b.copies.length;
  const steps: readonly string[] = noCopy ? STEPS_NO_COPY : STEPS;
  const step = noCopy ? Math.max(0, stepOf(b) - 1) : stepOf(b);
  const variant = (i: number) => (b.phase === 'stopped' && i === step ? 'blocked' : i < step || b.phase === 'done' ? 'complete' : i === step ? (b.hold ? 'blocked' : 'current') : 'waiting');
  const cmap: ColorMap = benchColors(b, colors.dark);
  const countUnfinished = !!b.hold && b.phase === 'verify' && b.checks.some((c) => c.error === COUNT_UNFINISHED);

  const command = async (kind: 'stop' | 'searchAnyway') => {
    try {
      await benchCommand(b, { kind, at: Date.now(), by: await currentUser().catch(quiet('BenchmarkPage')) });
      Toast.success(kind === 'stop' ? 'Stopping. The searches that finished stay in the report.' : 'Searching anyway. The report will say so.');
      setTimeout(() => void load(), 1500);
    } catch (e) {
      Toast.error(errMsg(e));
    }
  };

  const stopAndEdit = () => confirmWarning({
    title: 'Stop the benchmark to edit its searches?',
    content: <Text>It stops after the search running now (kept if it finishes). The copies and every time so far are kept. Then you can change, remove or re-window searches, and Save and run goes on with the same datasets.</Text>,
    confirmButtonText: 'Stop and edit',
    onConfirm: async () => { await command('stop'); setEditAfterStop(true); },
  });
  const resume = async () => {
    try {
      const ok = await resumeBenchmark(b, await currentUser().catch(quiet('BenchmarkPage')));
      Toast.success(ok ? 'Resumed where it stopped.' : 'Nothing to resume.');
      void load();
    } catch (e) {
      Toast.error(errMsg(e));
    }
  };

  /** 1.3.128: a longer timeout per search and count; a count that didn't finish counts again. */
  const changeTimeout = async (minutes: number) => {
    try {
      await benchCommand(b, { kind: 'timeout', minutes, at: Date.now(), by: await currentUser().catch(quiet('BenchmarkPage')) });
      Toast.success(countUnfinished ? `Counting again, with up to ${minutes} minutes per count and search.` : `Searches can now run up to ${minutes} minutes each.`);
      setTimeout(() => void load(), 1500);
    } catch (e) {
      Toast.error(errMsg(e));
    }
  };

  const missing = isSample ? 0 : missingCount(b);
  const missingItems = isSample ? [] : missingList(b);
  const convertible = !isSample && !active && canUseSameSearch(b);
  /** 1.3.139: switch an older benchmark to the same search on every dataset. */
  const toSameSearch = () => {
    // Shown from the benchmark as it will be after the switch: exactly the queries that will run.
    const after = structuredClone(b);
    try { editTests(after, Date.now(), { sameSearch: true }); } catch { /* the press reports it */ }
    setPreview({
      title: 'Use the same search on every dataset?',
      intro: 'From now on every dataset runs exactly the same query, with only the dataset changed. The searches whose query changes on a dataset lose their times there and run again now; the others keep theirs. Nothing is copied or deleted.',
      items: runPreview(after, missingCells(after)),
      confirmText: 'Use the same search',
      onConfirm: async () => {
        try {
          const r = await editBenchSearches(b, { sameSearch: true }, true, await currentUser().catch(quiet('BenchmarkPage')));
          Toast.success(`${r.dropped ? `${fmtNum(r.dropped)} times dropped. ` : ''}${r.queued ? 'Running the searches again on every dataset.' : 'Every search already had the same query.'}`);
          setTimeout(() => void load(), 1500);
        } catch (e) {
          Toast.error(errMsg(e));
        }
      },
    });
  };
  const failedN = isSample ? 0 : failedCount(b);
  const searchable = b.execs.length > 0 && !b.hold && (b.phase === 'search' || b.phase === 'done' || b.phase === 'stopped');
  /** 1.3.128: Run what wasn't run (every empty cell, or one), or Re-run the failed. */
  const fill = (kind: 'runMissing' | 'retryFailed', only?: { test: BenchTestId; target: string }) => {
    const n = only ? 1 : kind === 'runMissing' ? missing : failedN;
    const what = only
      ? `${testOf(only.test, b.spec).title} on ${labelOf(only.target)}`
      : kind === 'runMissing' ? `${n} ${n === 1 ? 'search' : 'searches'} for the cells with no time yet` : `the ${n} failed or timed-out ${n === 1 ? 'search' : 'searches'}`;
    const cells: Array<Pick<BenchExec, 'test' | 'target'>> = only ? [only]
      : kind === 'runMissing' ? missingCells(b)
      : b.execs.filter((e) => e.status === 'failed' || e.status === 'timeout');
    setPreview({
      title: only ? 'Run this search?' : kind === 'runMissing' ? 'Run what wasn\'t run?' : 'Re-run the failed searches?',
      intro: `Runs ${what}, on the datasets as they are, and adds the times to this report. It only reads: nothing is copied or deleted.`,
      items: runPreview(b, cells),
      confirmText: only ? 'Run it' : 'Run them',
      onConfirm: async () => {
        try {
          const ran = await fillIn(b, kind, await currentUser().catch(quiet('BenchmarkPage')), only);
          Toast.success(ran === 0 ? 'Nothing to run: every cell already has a search.' : 'Running. The report fills in as each search finishes.');
          setTimeout(() => void load(), 1500);
        } catch (e) {
          Toast.error(errMsg(e));
        }
      },
    });
  };

  /** 1.3.139: the executive summary someone writes; it leads every level and export. */
  const saveNote = async (text: string, how: SaveHow = {}): Promise<boolean> => {
    try {
      await saveBenchNote(b, text, await currentUser().catch(quiet('BenchmarkPage')), how);
      Toast.success(text.trim() ? 'Executive summary saved: it leads the report and every export.' : 'Executive summary removed.');
      setTimeout(() => void load(), active ? 1500 : 0);
      return true;
    } catch (e) {
      Toast.error(errMsg(e));
      return false;
    }
  };

  /** 1.3.143: a comment on one test's results; it shows under the test in every level and export. */
  const saveComment = async (test: BenchTestId, text: string): Promise<boolean> => {
    try {
      await saveTestNote(b, test, text, await currentUser().catch(quiet('BenchmarkPage')));
      Toast.success(text.trim() ? 'Comment saved: it shows under the test in the report and every export.' : 'Comment removed.');
      setTimeout(() => void load(), active ? 1500 : 0);
      return true;
    } catch (e) {
      Toast.error(errMsg(e));
      return false;
    }
  };
  const onComment = isSample ? {} : { onComment: saveComment };

  const doExport = (kind: ExportKind) => {
    try {
      const how = exportBenchmark(b, kind);
      if (kind === 'pdf') Toast.info(how === 'printed' ? 'The report opened in a new window: choose Save as PDF in the print dialog.' : 'This frame refused a new window, so the report was downloaded as HTML. Open it and print it to PDF.');
    } catch (e) {
      Toast.error(`Could not export: ${errMsg(e)}`);
    }
  };

  const deleteBench = () => confirmDanger({
    title: `Delete benchmark ${b.name}?`,
    content: <Text>{`${active ? 'It is stopped first. ' : ''}This deletes the benchmark and its report from the app. ${b.copies.length ? 'Its copies (datasets) and their copy runs stay until their retention ends: delete the copies first if you want them gone now. ' : 'The datasets it searched are not touched. '}This can't be undone.`}</Text>,
    confirmButtonText: 'Delete benchmark',
    onConfirm: async () => {
      try {
        await deleteBenchmark(b.id, await currentUser().catch(quiet('BenchmarkPage')));
        Toast.success('Benchmark deleted.');
        navigate('/benchmarks');
      } catch (e) {
        Toast.error(`Could not delete: ${errMsg(e)}`);
      }
    },
  });

  const copyRows: CopyRow[] = b.copies.map((c) => {
    const check = b.checks.find((x) => x.key === c.key);
    return {
      id: c.key,
      label: labelOf(c.key),
      datasetId: c.datasetId,
      runId: c.runId,
      status: c.skipped ? 'Left out' : c.status ?? 'waiting',
      events: c.events !== undefined ? fmtNum(c.events) : '—',
      check: check ? (check.error ? `Could not count: ${check.error}` : `${fmtNum(check.events)} of ${fmtNum(check.expected)} expected`) : '—',
      ...(check?.ok !== undefined ? { ok: check.ok } : {}),
    };
  });
  const copyColumns = defineColumns<CopyRow>([
    { id: 'label', label: 'Copy', allowsHiding: false },
    { id: 'datasetId', label: 'Dataset', render: (v) => <span className="bench-ds">{String(v)}</span> },
    { id: 'runId', label: 'Copy run', render: (v) => <span className="nowrap"><Link href={`/runs/${String(v)}`}>Open run</Link></span> },
    { id: 'status', label: 'Status', render: (v) => <Pill appearance={v === 'completed' ? 'success' : v === 'failed' ? 'danger' : 'info'}>{String(v)}</Pill> },
    { id: 'events', label: 'Events written' },
    { id: 'check', label: 'Check', render: (v, r) => <Text variant="body-sm-normal" color={r.ok === false ? 'attention' : undefined}>{String(v)}</Text> },
  ]);

  const execRows: ExecRow[] = b.execs.map((e, i) => ({ id: String(i), label: labelOf(e.target), title: testOf(e.test).title, round: e.round, status: e.status === 'failed' && isCanceled(e, b) ? 'canceled' : e.status, error: e.error, runMs: e.runMs, waitMs: e.waitMs, spinupMs: e.spinupMs, events: e.events, results: e.results, jobId: e.jobId }));
  const execColumns = defineColumns<ExecRow>([
    { id: 'title', label: 'Search', allowsHiding: false },
    { id: 'label', label: 'Dataset' },
    { id: 'round', label: 'Round', render: (v) => String(Number(v) + 1) },
    { id: 'status', label: 'Status', render: (v) => <JobStatusPill status={String(v)} label={v === 'timeout' ? 'timed out' : undefined} /> },
    { id: 'runMs', label: 'Search time', render: (v) => fmtMs(v as number | undefined) },
    { id: 'waitMs', label: 'Wait for compute', render: (v) => fmtMs(v as number | undefined) },
    { id: 'spinupMs', label: 'Spin-up (not timed)', render: (v) => fmtMs(v as number | undefined) },
    { id: 'events', label: 'Events read', render: (v) => (v === undefined ? '—' : fmtNum(v as number)) },
    { id: 'results', label: 'Results', render: (v) => (v === undefined ? '—' : fmtNum(v as number)) },
    { id: 'jobId', label: 'Job', render: (v) => (v ? <JobLink jobId={String(v)} /> : '—') },
  ]);

  return (
    <>
      {preview && <RunPreviewModal ask={preview} onClose={() => setPreview(undefined)} />}
      <PageHeader
        breadcrumbs={<PageCrumbs><Breadcrumbs><Breadcrumb href="/benchmarks">Benchmarks</Breadcrumb><Breadcrumb>{b.name}</Breadcrumb></Breadcrumbs></PageCrumbs>}
        actions={
          <HeaderActions tight>
            {!isSample && <IconButton icon={Reload} aria-label="Refresh" variant="tertiary" onClick={() => void load()} />}
            {active && <Button variant="secondary" onClick={() => void command('stop')}>Stop</Button>}
            <Menu trigger={<Button variant="secondary">Export</Button>}>
              <Menu.Item label="PDF (print)" onPress={() => doExport('pdf')} />
              <Menu.Item label="HTML report" onPress={() => doExport('html')} />
              <Menu.Item label="CSV (every search)" onPress={() => doExport('csv')} />
              <Menu.Item label="Markdown" onPress={() => doExport('md')} />
              <Menu.Item label="JSON (everything)" onPress={() => doExport('json')} />
              {!isSample && <Menu.Item label="Change the report title…" onPress={() => setRenameOpen(true)} />}
            </Menu>
            {isSample && <Button variant="primary" onClick={() => navigate('/benchmarks/new')}>Start a benchmark</Button>}
            {!isSample && <Button variant="secondary" onClick={() => { setLevel('executive'); setNoteAsk((x) => x + 1); }}>Executive summary…</Button>}
            {!isSample && <Button variant="secondary" onClick={() => setRenameOpen(true)}>Rename…</Button>}
            {!isSample && b.phase === 'stopped' && <Button variant="primary" onClick={() => void resume()}>Resume</Button>}
            {!isSample && (active
              ? <Button variant="secondary" onClick={stopAndEdit} pending={editAfterStop}>Stop and edit…</Button>
              : <Button variant="secondary" onClick={() => setEditOpen(true)}>Edit searches…</Button>)}
            {!isSample && <Button variant="secondary" onClick={() => setAddOpen(true)}>Add searches…</Button>}
            {!active && !isSample && <Button variant="secondary" onClick={() => setAddDsOpen(true)}>Add datasets…</Button>}
            {!active && !isSample && <Button variant="primary" onClick={() => setAgainOpen(true)}>Run the searches again</Button>}
            {!isSample && <Menu trigger={<IconButton icon={Ellipsis} aria-label="More actions" variant="tertiary" />}>
              <Menu.Item label="Edit as new benchmark…" onPress={() => navigate(`/benchmarks/new?from=${encodeURIComponent(b.id)}`)} />
              <Menu.Item label="Save as template…" onPress={() => setTplOpen(true)} />
              <Menu.Item label="See the sample report" onPress={() => navigate('/benchmarks/sample')} />
              {!active && <Menu.Item label="Delete copies…" onPress={() => setDeleteOpen(true)} />}
              <Menu.Item label="Delete benchmark…" onPress={deleteBench} />
              {active && <Menu.Item label="Stop the benchmark" onPress={() => void command('stop')} />}
            </Menu>}
          </HeaderActions>
        }
      />
      <div className="content">
        <div className="span-12 stack-md" data-bench={b.id}>
          {error && <Alert appearance="warning" layout="inline" title="Could not refresh">{error}</Alert>}
          {isSample && (
            <Alert appearance="info" title="Sample report">
              {'Amazon S3 federated search against a Lakehouse copy of the same 24 hours of CloudTrail, in the shape of a real run: three rounds, cold and warm times, waits for compute. The numbers are illustrative, not measured in your workspace. Start a benchmark to measure your own data; your report looks like this one.'}
            </Alert>
          )}
          <div className="stack-xs">
            <div className="row-tight" data-bench-title>
              <Text as="h1" variant="heading-md">{b.name}</Text>
              {!isSample && <IconButton icon={EditOutlined} aria-label="Change the title (the report and exports use it)" variant="tertiary" size="sm" onClick={() => setRenameOpen(true)} />}
            </div>
            <Text color="subtle">{`${b.spec.others?.length ? `${targets.length} datasets, baseline ` : ''}${b.spec.source.datasetId}${b.spec.source.kind ? ` (${b.spec.source.kind})` : ''}: ${model.window}.`}</Text>
          </div>
          <div className="stepper-fit">
            <Stepper aria-label="Benchmark progress">
              {steps.map((t, i) => <Step key={t} title={t} variant={variant(i)} />)}
            </Stepper>
          </div>
          <Text>
            <Pill appearance={b.hold ? 'warning' : b.phase === 'done' ? 'success' : active ? 'info' : 'default'}>{b.hold ? 'Waiting for you' : PHASE_TEXT[b.phase]}</Pill>
            {` ${b.execs.length ? `${done} of ${b.execs.length} searches.` : ''}`}
          </Text>
          <BenchSettingsCard b={b} {...(isSample ? { sample: true } : {})} labelOf={labelOf} onRunAgain={() => setAgainOpen(true)} onChanged={() => void load()} />
          {b.hold && (
            <Alert appearance="warning" title={countUnfinished ? 'A count search ran out of time' : b.copies.length ? 'The copies don\'t match the source yet' : 'Not every dataset is ready to search'}>
              <div className="stack-sm">
                <Text>{b.hold}</Text>
                {!countUnfinished && <Text variant="body-sm-normal">{b.copies.length
                  ? 'Search anyway to time the searches now; the report will say which datasets differed. Or Stop, and look at the copy runs.'
                  : 'Search anyway to time the searches now; the report will say which datasets held nothing. Or Stop, and start again with another window or dataset.'}</Text>}
                {countUnfinished && (
                  <Text variant="body-sm-normal">{`Counts and searches may take up to ${b.spec.timeoutMinutes < 15 ? 15 : b.spec.timeoutMinutes} minutes now. A long window over federated data can need more: count again with a longer timeout, which also gives every search that long.`}</Text>
                )}
                {countUnfinished && (
                  <div className="row-tight">
                    <NumberField label="Timeout per count and search (minutes)" min={1} max={MAX_TIMEOUT_MINUTES} value={timeoutDraft} onChange={(v) => setTimeoutDraft(Number.isFinite(v) ? Math.round(v) : 60)} />
                    <div className="bench-timeout-go"><Button variant="primary" onClick={() => void changeTimeout(timeoutDraft)}>Count again</Button></div>
                  </div>
                )}
                <div className="row-tight">
                  <Button variant={countUnfinished ? 'secondary' : 'primary'} onClick={() => void command('searchAnyway')}>Search anyway</Button>
                  <Button variant="secondary" onClick={() => void command('stop')}>Stop</Button>
                </div>
              </div>
            </Alert>
          )}

          {!noCopy && (
            <div className="panel stack-sm">
              <HelpHeading as="h2" help="Each copy is a Chunker run into a new dataset, kept 7 days. The check counts each copy over the window: whole copies must hold the source's events, split copies one event per record.">Copies</HelpHeading>
              <div className="table-scroll"><Table aria-label="Copies" columns={copyColumns} items={copyRows} visibleColumns={['label', 'datasetId', 'runId', 'status', 'events', 'check']} density="compact" /></div>
            </div>
          )}

          {searchable && (missing > 0 || failedN > 0) && (
            <Alert appearance="info" title={missing > 0 ? `${fmtNum(missing)} ${missing === 1 ? 'search hasn\'t' : 'searches haven\'t'} run yet` : `${fmtNum(failedN)} ${failedN === 1 ? 'search' : 'searches'} failed or timed out`}>
              <div className="stack-sm">
                <Text>{missing > 0
                  ? `These cells have no time yet: the search was added or edited after the others ran, or the benchmark was stopped before it got to them. Run them to fill every cell; the report updates as each one finishes.${failedN ? ` ${fmtNum(failedN)} failed or timed out: run those again too.` : ''}`
                  : 'Run them again on a fresh job: their cells fill in if they finish this time. A search that fails again keeps its new reason.'}</Text>
                {missingItems.length > 0 && (
                  <ul className="plain-list" data-bench-missing>
                    {missingItems.map((m) => <li key={m.test}><Text variant="body-sm-normal"><b>{m.title}</b>{`: ${m.targets.map((t) => t.label).join(', ')}${m.searches > m.targets.length ? ` (${fmtNum(m.searches)} searches over the rounds)` : ''}`}</Text></li>)}
                  </ul>
                )}
                <div className="row-tight">
                  {missing > 0 && <Button variant="primary" onClick={() => fill('runMissing')}>{`Run the ${fmtNum(missing)} not run yet`}</Button>}
                  {failedN > 0 && <Button variant={missing > 0 ? 'secondary' : 'primary'} onClick={() => fill('retryFailed')}>{`Re-run the ${fmtNum(failedN)} failed`}</Button>}
                </div>
              </div>
            </Alert>
          )}
          {convertible && (
            <Alert appearance="info" title="Some datasets run another search" data-bench-same-search-offer>
              <div className="stack-sm">
                <Text>{`Datasets holding whole events answer some searches another way than the others (records unrolled, or read as arrays), and some cells were left out of the plan. Use the same search on every dataset: each query is then identical everywhere, only the dataset changes.`}</Text>
                <div className="row-tight"><Button variant="primary" onClick={toSameSearch}>Use the same search on every dataset</Button></div>
              </div>
            </Alert>
          )}
          <div className="panel stack-md">
            <div className="row-between">
              <HelpHeading as="h2" help="Executive: the summary, the datasets compared and what it means. Intermediate: each search, what it measures and why one dataset is faster. Expert: method, environment, every query and every execution.">Report</HelpHeading>
              <ToggleButtonGroup aria-label="Report level" size="sm" disallowEmptySelection selectedKeys={new Set([level])} onSelectionChange={(k) => setLevel(([...k][0] as Level) ?? level)} items={LEVELS} />
            </div>
            {level === 'executive' && <Executive m={model} colors={colors} cmap={cmap} ask={noteAsk} basis={resultsKey(b)} {...(isSample ? {} : { onNote: saveNote, onDraft: () => draftBenchSummary(b) })} />}
            {level === 'intermediate' && <Intermediate m={model} cmap={cmap} labelOf={labelOf} {...onComment} />}
            {level === 'expert' && <Expert b={b} m={model} labelOf={labelOf} {...onComment} />}
          </div>
          {b.execs.some((e) => e.status === 'done') && <Comparison sc={model.scorecard} cmap={cmap} {...(isSample ? {} : { onRename: () => setRenameOpen(true) })} {...(searchable && !isSample ? { onRun: (test: BenchTestId, target: string) => fill('runMissing', { test, target }) } : {})} />}
          {b.execs.some((e) => e.status === 'done') && <PerformanceCharts m={model} colors={colors} colorOf={(k) => colorOf(k, cmap)} />}

          {active && <BenchJobsCard b={b} tz={tz} active onChanged={() => void load()} />}
          {!b.execs.some((e) => e.status === 'done') && !isSample && (
            <Text variant="body-sm-normal" color="subtle">The report fills in as searches finish. To see what a finished one looks like, open the <Link href="/benchmarks/sample">sample report</Link>.</Text>
          )}


          {b.execs.length > 0 && (
            <div className="panel stack-sm">
              <HelpHeading as="h2" help="One search at a time, in rotating order each round. Search time is Cribl's own, from the job starting to completing; waiting for compute is apart.">Every search</HelpHeading>
              <div className="row-tight">
                <Text variant="body-sm-normal" color="subtle">{`${b.execs.length} searches: ${b.execs.filter((e) => e.status === 'done').length} done, ${b.execs.filter((e) => e.status === 'failed' || e.status === 'timeout').length} failed or timed out.`}</Text>
                <Button variant="tertiary" size="sm" onClick={() => setAllOpen((o) => !o)}>{allOpen ? 'Hide them' : 'Show every search'}</Button>
              </div>
              {(allOpen || active) && <div className="table-scroll rows-window"><Table aria-label="Every search" columns={execColumns} items={execRows} visibleColumns={['title', 'label', 'round', 'status', 'runMs', 'waitMs', 'spinupMs', 'events', 'results', 'jobId']} density="compact" /></div>}
            </div>
          )}

          {!active && <BenchJobsCard b={b} tz={tz} active={false} onChanged={() => void load()} {...(isSample ? { sample: true } : {})} />}

          {b.log.length > 0 && (
            <div className="panel stack-xs">
              <HelpHeading as="h2" help="What the engine did, newest last.">Activity</HelpHeading>
              <ul className="plain-list bench-log">
                {b.log.slice(-40).map((l, i) => <li key={i}><Text variant="body-sm-normal" color={l.level === 'error' ? 'attention' : l.level === 'warn' ? 'warning' : undefined}>{`${fmtTime(Math.floor(l.at / 1000), tz).slice(11, 19)}  ${l.message}`}</Text></li>)}
              </ul>
            </div>
          )}
        </div>
      </div>
      {tplOpen && <SaveTemplateModal draft={draftFromSpec(b.spec)} step={1} defaultName={b.name} onClose={() => setTplOpen(false)} />}
      {againOpen && <AgainModal b={b} onClose={() => setAgainOpen(false)} onDone={() => void load()} />}
      {renameOpen && <RenameModal b={b} onClose={() => setRenameOpen(false)} onDone={() => void load()} />}
      {addDsOpen && <AddDatasetsModal b={b} lakeId={settings.lakeId} onClose={() => setAddDsOpen(false)} onDone={() => void load()} />}
      {editOpen && b && <EditSearchesModal b={b} onClose={() => setEditOpen(false)} onDone={() => void load()} />}
      {addOpen && <AddSearchesModal b={b} onClose={() => setAddOpen(false)} onDone={() => void load()} />}
      {deleteOpen && <DeleteCopiesModal b={b} lakeId={settings.lakeId} onClose={() => setDeleteOpen(false)} onDone={() => void load()} />}
    </>
  );
}


/** 1.3.127: the review's comparison table: every dataset against every test, fastest marked, the totals and the ranking. */
