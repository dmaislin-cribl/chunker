import {
  Alert, Breadcrumb, Breadcrumbs, Button, Card, Checkbox, IconButton, Link, Menu, Modal, NumberField, PageHeader, Pill, SelectField, Spinner, Step, Stepper, Table, Text, TextArea, TextField, Toast, ToggleButtonGroup, defineColumns,
} from '@capra/core';
import DatasetPicker from '../components/DatasetPicker';
import HeaderActions from '../components/HeaderActions';
import { Ellipsis, Reload } from '@capra/icons';
import { useCallback, useEffect, useMemo, useRef, useState, type Key } from 'react';
import type { LakehouseEngine, SearchDataset } from '../../shared/api';
import { inspectSource } from '../../shared/bench/benchInspect';
import { datasetKind } from '../../shared/sources/datasetKinds';
import { useNavigate, useParams } from 'react-router-dom';
import {
  BENCH_PREFIX, COUNT_UNFINISHED, MAX_BENCH_NOTE, MAX_TIMEOUT_MINUTES, canUseSameSearch, missingCells, missingList, runPreview, PHASE_TEXT, availableTests, benchColors, benchQuery, benchTargets, builtTargets, isLibTest, libNeeds, libTestId, failedCount, fmtMs, isCanceled, missingCount, reportModel, speedWords, testOf,
  type BenchExec, type BenchTestId, type Benchmark, type DatasetFact, type LibSearch, type ReportModel, type ScoreCell, type Scorecard,
} from '../../shared/bench/benchmark';
import { SAMPLE_BENCH_ID, sampleBenchmark } from '../../shared/bench/benchSample';
import PerformanceCharts from '../components/bench/PerformanceCharts';
import { benchActive } from '../../shared/bench/benchStore';
import { errMsg, fmtBytes } from '../../shared/text';
import { PageCrumbs } from '../components/ChunkMascot';
import { HelpHeading } from '../components/HelpTip';
import BenchJobsCard from '../components/bench/BenchJobsCard';
import SaveTemplateModal from '../components/bench/SaveTemplateModal';
import EditSearchesModal from '../components/bench/EditSearchesModal';
import BenchSettingsCard from '../components/bench/BenchSettingsCard';
import TestComment from '../components/bench/TestComment';
import { draftFromSpec } from '../../shared/bench/benchTemplates';
import { JobLink } from '../components/JobViewer';
import EChart from '../components/viz/EChart';
import { useVizColors, type VizColors } from '../components/viz/vizTheme';
import { addBenchDatasets, addSearches, benchCommand, benchLibrary, benches, deleteBenchmark, deleteCopies, editBenchSearches, exportBenchmark, fillIn, renameBenchmark, resumeBenchmark, runAgain, saveBenchNote, saveTestNote, type ExportKind } from '../lib/benchmarks';
import { confirmDanger, confirmWarning } from '../lib/confirm';
import { api } from '../lib/clients';
import { currentUser } from '../lib/env';
import { fmtNum, fmtTime } from '../lib/format';
import { useAppState, useEvery } from '../lib/hooks';
import TypedDeleteModal from '../components/TypedDeleteModal';
import RunPreviewModal, { type RunPreviewAsk } from '../components/bench/RunPreviewModal';
import { editTests } from '../../shared/engine/benchmark';
import { quiet } from '../../shared/app/bestEffort';
import { reads } from '../lib/criblData';

type Level = 'executive' | 'intermediate' | 'expert';
const LEVELS: Array<{ key: Level; text: string }> = [
  { key: 'executive', text: 'Executive' },
  { key: 'intermediate', text: 'Intermediate' },
  { key: 'expert', text: 'Expert' },
];

/** Fixed colour per dataset in this benchmark (benchColors: the copies' own, the others in the free palette slots). */
type ColorMap = Record<string, string>;
const colorOf = (key: string, cmap: ColorMap) => cmap[key] ?? '#8a8a8a';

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
  const saveNote = async (text: string): Promise<boolean> => {
    try {
      await saveBenchNote(b, text, await currentUser().catch(quiet('BenchmarkPage')));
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
    { id: 'status', label: 'Status', render: (v) => <Pill appearance={v === 'done' ? 'success' : v === 'failed' || v === 'timeout' ? 'danger' : v === 'canceled' ? 'warning' : v === 'running' ? 'info' : 'default'}>{v === 'timeout' ? 'timed out' : String(v)}</Pill> },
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
            <Text as="h1" variant="heading-md">{b.name}</Text>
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
            {level === 'executive' && <Executive m={model} colors={colors} cmap={cmap} ask={noteAsk} {...(isSample ? {} : { onNote: (text: string) => saveNote(text) })} />}
            {level === 'intermediate' && <Intermediate m={model} cmap={cmap} labelOf={labelOf} {...onComment} />}
            {level === 'expert' && <Expert b={b} m={model} labelOf={labelOf} {...onComment} />}
          </div>
          {b.execs.some((e) => e.status === 'done') && <Comparison sc={model.scorecard} cmap={cmap} {...(isSample ? {} : { onRename: () => setRenameOpen(true) })} {...(searchable && !isSample ? { onRun: (test: BenchTestId, target: string) => fill('runMissing', { test, target }) } : {})} />}
          {b.execs.some((e) => e.status === 'done') && <PerformanceCharts m={model} colors={colors} colorOf={(k) => colorOf(k, cmap)} />}

          {active && <BenchJobsCard b={b} tz={tz} active />}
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

          {!active && <BenchJobsCard b={b} tz={tz} active={false} {...(isSample ? { sample: true } : {})} />}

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

// Each dataset's cell is a field of its own: Table renders a column from the item's field of that id.
type ScoreRow = { id: string; title: string; records?: boolean; summary?: boolean } & Record<string, unknown>;

/** 1.3.127: the review's comparison table: every dataset against every test, fastest marked, the totals and the ranking. */
function Comparison({ sc, cmap, onRun, onRename }: { sc: Scorecard; cmap: ColorMap; onRun?: (test: BenchTestId, target: string) => void; onRename?: () => void }) {
  const items: ScoreRow[] = [
    ...sc.rows.map((r): ScoreRow => ({ id: r.test, title: r.title, ...(r.records ? { records: true } : {}), ...Object.fromEntries(r.cells.map((c) => [`d_${c.target}`, c])) })),
    ...sc.summary.map((x, i): ScoreRow => ({ id: `sum${i}`, title: x.label, summary: true, ...Object.fromEntries(sc.columns.map((c, j) => [`d_${c.key}`, x.cells[j] ?? '—'])) })),
  ];
  const columns = defineColumns<ScoreRow>([
    { id: 'title', label: 'Test', allowsHiding: false, resizing: { defaultWidth: 220, minWidth: 160 }, render: (_v: unknown, r: ScoreRow) => <Text variant={r.summary ? 'body-sm-semibold' : 'body-sm-normal'}>{`${r.title}${r.records ? ' (records)' : ''}`}</Text> },
    ...sc.columns.map((c) => ({
      id: `d_${c.key}`,
      label: c.label,
      // 1.3.130: wide enough for the dataset's whole name (up to 360 px); drag a header's edge to resize.
      resizing: { defaultWidth: Math.min(360, Math.max(190, 40 + c.label.length * 7.5)), minWidth: 140 },
      render: (v: unknown, r: ScoreRow) => {
        const x = v as ScoreCell | string | undefined;
        if (typeof x === 'string' || !x) return <Text variant="body-sm-semibold">{x ?? '—'}</Text>;
        return (
          <span className={`bench-score${x.best ? ' is-best' : ''}`}>
            <Text variant={x.best ? 'body-sm-semibold' : 'body-sm-normal'} color={x.na || x.failed ? 'subtle' : undefined}>{x.text}</Text>
            {x.best && <Pill appearance="success">Fastest</Pill>}
            {x.sub && <Text variant="body-sm-normal" color="subtle">{x.sub}</Text>}
            {x.note && <Text variant="body-sm-normal" color="subtle">{x.note}</Text>}
            {x.missing && onRun && <span className="bench-cell-run"><Button variant="tertiary" size="sm" onClick={() => onRun(r.id as BenchTestId, c.key)}>Run it</Button></span>}
          </span>
        );
      },
    })),
  ] as never);
  return (
    <div className="panel stack-sm" data-bench-comparison>
      <div className="row-between">
        <HelpHeading as="h2" help="Median search time per test: Cribl's own job time, from starting to completing. A search that had to spin up compute was stopped and run again, so spin-up is never in a time. Fastest per test is marked. Drag the edge of a column's header to make it wider or narrower.">Comparison</HelpHeading>
        {onRename && <Button variant="tertiary" size="sm" onClick={onRename}>Rename datasets…</Button>}
      </div>
      {sc.verdict && <Text variant="heading-xs">{sc.verdict}</Text>}
      {sc.ranking.length > 1 && (
        <ol className="bench-rank">
          {sc.ranking.map((r) => (
            <li key={r.key}>
              <span className="bench-swatch" style={{ background: colorOf(r.key, cmap) }} />
              <Text variant="body-sm-semibold">{r.label}</Text>
              <Text variant="body-sm-normal" color="subtle">{` ${r.key === 'source' ? 'baseline' : speedWords(r.speedup)} · fastest on ${r.wins} of ${sc.rows.length}`}</Text>
            </li>
          ))}
        </ol>
      )}
      <div className="table-scroll">
        <Table aria-label="Every dataset against every test" enableColumnResize columns={columns} items={items} visibleColumns={['title', ...sc.columns.map((c) => `d_${c.key}`)] as never} density="compact" />
      </div>
      <Text variant="body-sm-normal" color="subtle">{sc.columns.map((c) => `${c.label}: ${c.kind}`).join(' · ')}</Text>
    </div>
  );
}

/** 1.3.139: the summary someone wrote, and Write or Edit it. */
function NoteEditor({ m, onNote, ask = 0 }: { m: ReportModel; onNote?: (text: string) => Promise<boolean>; ask?: number }) {
  const [draft, setDraft] = useState<string>();
  const box = useRef<HTMLDivElement>(null);
  // 1.3.143: the header's Executive summary… opens the editor here and brings it into view.
  const noteText = m.note?.text ?? '';
  useEffect(() => {
    if (!ask || !onNote) return;
    setDraft(noteText);
    requestAnimationFrame(() => box.current?.scrollIntoView({ block: 'center' }));
  }, [ask]); // eslint-disable-line react-hooks/exhaustive-deps
  const [busy, setBusy] = useState(false);
  const save = async (text: string) => {
    if (!onNote) return;
    setBusy(true);
    if (await onNote(text)) setDraft(undefined);
    setBusy(false);
  };
  if (draft !== undefined) {
    return (
      <div className="stack-xs" data-bench-note-edit ref={box}>
        <TextArea label="Executive summary" helperText="Your own words for the readers: what was compared, what it showed and what you recommend. It comes first in the report and every export." autoSize={{ minRows: 4, maxRows: 16 }} maxLength={MAX_BENCH_NOTE} value={draft} onChange={setDraft} />
        <div className="row-tight">
          <Button variant="primary" size="sm" pending={busy} onClick={() => void save(draft)}>Save summary</Button>
          <Button variant="secondary" size="sm" disabled={busy} onClick={() => setDraft(undefined)}>Cancel</Button>
          {m.note && <Button variant="tertiary" size="sm" disabled={busy} onClick={() => void save('')}>Remove it</Button>}
        </div>
      </div>
    );
  }
  return (
    <div className="stack-xs" data-bench-note>
      <div className="row-between">
        <Text variant="body-md-semibold">Executive summary</Text>
        {onNote && <Button variant="tertiary" size="sm" onClick={() => setDraft(m.note?.text ?? '')}>{m.note ? 'Edit summary' : 'Write a summary'}</Button>}
      </div>
      {m.note
        ? <>{m.note.text.split(/\n+/).map((x, i) => <Text key={i}>{x}</Text>)}<Text variant="body-sm-normal" color="subtle">{`Written${m.note.by ? ` by ${m.note.by}` : ''}, ${new Date(m.note.at).toISOString().slice(0, 10)}.`}</Text></>
        : <Text variant="body-sm-normal" color="subtle">{onNote ? 'Write a few lines for the people who will read this report: they come first, above the numbers, in the report and in every export.' : 'No summary written.'}</Text>}
    </div>
  );
}

type FactRow = { id: string; label: string; kind: string; shape: string; events: string; stored: string; size: string };

/** 1.3.139: the datasets compared, with their events, size and the size of one event, and two bar charts. */
function DatasetsCompared({ m, cmap }: { m: ReportModel; cmap: ColorMap }) {
  const rows: FactRow[] = m.datasets.map((f) => ({ id: f.key, label: f.label, kind: f.kind ?? '—', shape: f.shape, events: f.events !== undefined ? fmtNum(f.events) : '—', stored: f.storedBytes ? fmtBytes(f.storedBytes) : '—', size: f.bytesPerEvent ? `${f.bytesFrom === 'read' ? 'about ' : ''}${fmtBytes(Math.round(f.bytesPerEvent))}` : '—' }));
  const columns = defineColumns<FactRow>([
    { id: 'label', label: 'Dataset', render: (v, r) => <span className="row-tight"><span className="bench-swatch" style={{ background: colorOf(r.id, cmap) }} /><Text variant="body-sm-normal">{String(v)}</Text></span> },
    { id: 'kind', label: 'Kind' },
    { id: 'shape', label: 'Holds' },
    { id: 'events', label: 'Events in the window' },
    { id: 'stored', label: 'Stored' },
    { id: 'size', label: 'One event' },
  ]);
  const bars = (title: string, value: (f: DatasetFact) => number | undefined, text: (f: DatasetFact) => string) => {
    const max = Math.max(1, ...m.datasets.map((f) => value(f) ?? 0));
    return (
      <div className="stack-xs">
        <Text variant="body-sm-semibold">{title}</Text>
        <div className="bench-bars" role="table" aria-label={title}>
          {m.datasets.map((f) => (
            <div key={f.key} className="bench-bar-row" role="row">
              <span className="bench-bar-label" role="rowheader">{f.label}</span>
              <span className="bench-bar-track" role="cell">{value(f) ? <span className="bench-bar" style={{ inlineSize: `${Math.max(2, (value(f)! / max) * 100)}%`, background: colorOf(f.key, cmap) }} /> : <span className="bench-bar-none">not known</span>}</span>
              <span className="bench-bar-value" role="cell">{text(f)}</span>
            </div>
          ))}
        </div>
      </div>
    );
  };
  return (
    <div className="stack-sm" data-bench-datasets>
      <Text variant="body-md-semibold">Datasets compared</Text>
      <Text>{m.datasetsText}</Text>
      <div className="table-scroll"><Table aria-label="Datasets compared" columns={columns} items={rows} visibleColumns={['label', 'kind', 'shape', 'events', 'stored', 'size']} density="compact" /></div>
      {m.datasets.some((f) => f.events !== undefined) && bars('Events in the window', (f) => f.events, (f) => (f.events !== undefined ? fmtNum(f.events) : '—'))}
      {m.datasets.filter((f) => f.bytesPerEvent).length > 1 && bars('Size of one event (about: from what the searches read)', (f) => f.bytesPerEvent, (f) => (f.bytesPerEvent ? `${f.bytesFrom === 'read' ? 'about ' : ''}${fmtBytes(Math.round(f.bytesPerEvent))}` : '—'))}
      {m.sizes.length > 0 && (
        <div className="stack-xs" data-bench-sizes>
          <Text variant="body-sm-semibold">One event with an array against unrolled events</Text>
          {m.sizes.map((x) => <Text key={x} variant="body-sm-normal">{x}</Text>)}
        </div>
      )}
    </div>
  );
}

function Executive({ m, colors, cmap, onNote, ask }: { m: ReportModel; colors: VizColors; cmap: ColorMap; onNote?: (text: string) => Promise<boolean>; ask?: number }) {
  const bars = m.targets.filter((t) => t.speedup !== undefined);
  const option = {
    grid: { left: 8, right: 56, top: 8, bottom: 8, containLabel: true },
    xAxis: { type: 'value', axisLabel: { formatter: (v: number) => `${v}×` }, splitLine: { lineStyle: { opacity: 0.4 } } },
    yAxis: { type: 'category', inverse: true, data: bars.map((t) => t.target.label), axisTick: { show: false } },
    tooltip: { trigger: 'item', formatter: (p: { name: string; value: number }) => `${p.name}: ${/^(Source|Baseline)/.test(p.name) ? 'the baseline' : speedWords(p.value)}` },
    series: [{
      type: 'bar', barMaxWidth: 22,
      data: bars.map((t) => ({ value: +(t.speedup ?? 0).toFixed(2), itemStyle: { color: colorOf(t.target.key, cmap), borderRadius: [0, 4, 4, 0] } })),
      label: { show: true, position: 'right', formatter: (p: { value: number }) => `${p.value}×`, color: colors.text },
    }],
  };
  return (
    <div className="stack-md" data-level="executive">
      <NoteEditor m={m} {...(ask ? { ask } : {})} {...(onNote ? { onNote } : {})} />
      {m.headline && <Text variant="heading-sm">{m.headline}</Text>}
      <div className="bench-heroes">
        {m.heroes.map((h) => (
          <Card key={h.label}><div className="stack-xs"><Text variant="body-sm-normal" color="subtle">{h.label}</Text><Text variant="heading-md">{h.value}</Text><Text variant="body-sm-normal">{h.detail}</Text></div></Card>
        ))}
      </div>
      {bars.length > 1 && (
        <div className="stack-xs">
          <Text variant="body-md-semibold">How much faster than the baseline, typical search</Text>
          <EChart option={option} label="How much faster each dataset is than the baseline" className="viz-chart bench-chart" />
          <Text variant="body-sm-normal" color="subtle">{bars.map((t) => `${t.target.label}: ${t.target.key === 'source' ? 'baseline (1×)' : speedWords(t.speedup)}`).join('. ')}.</Text>
        </div>
      )}
      <div className="stack-xs">
        <Text variant="body-md-semibold">What it means</Text>
        {m.executive.map((p) => <Text key={p}>{p}</Text>)}
      </div>
      <DatasetsCompared m={m} cmap={cmap} />
      <Alert appearance="info" layout="inline" title="Keep in mind">{m.caveats[0]}</Alert>
    </div>
  );
}

function Intermediate({ m, cmap, labelOf, onComment }: { m: ReportModel; cmap: ColorMap; labelOf: (k: string) => string; onComment?: (test: BenchTestId, text: string) => Promise<boolean> }) {
  return (
    <div className="stack-md" data-level="intermediate">
      {m.tests.map(({ test, row, sentence, agree, comment }) => {
        const max = Math.max(1, ...row.cells.map((c) => c.runMs ?? 0));
        return (
          <Card key={test.id}>
            <div className="stack-sm">
              <Text variant="heading-xs">{test.title}</Text>
              <Text variant="body-sm-normal">{test.what}</Text>
              <div className="bench-bars" role="table" aria-label={`${test.title}: search time per dataset`}>
                {row.cells.map((c) => (
                  <div key={c.target} className="bench-bar-row" role="row">
                    <span className="bench-bar-label" role="rowheader">{labelOf(c.target)}</span>
                    <span className="bench-bar-track" role="cell">
                      {c.runMs !== undefined
                        ? <span className="bench-bar" style={{ inlineSize: `${Math.max(2, (c.runMs / max) * 100)}%`, background: colorOf(c.target, cmap) }} />
                        : <span className="bench-bar-none">{c.na ? (c.missing ? 'not run yet' : 'left out') : c.error ?? (c.done ? '' : 'not run yet')}</span>}
                    </span>
                    <span className="bench-bar-value" role="cell">{c.runMs !== undefined ? `${fmtMs(c.runMs)}${c.target !== 'source' && c.speedup ? ` · ${speedWords(c.speedup)}` : ''}` : '—'}</span>
                  </div>
                ))}
              </div>
              <Text variant="body-sm-normal">{sentence}</Text>
              <Text variant="body-sm-normal" color="subtle">{`Why: ${test.why}`}</Text>
              {agree && !agree.agree && <Alert appearance="warning" layout="inline" title="The answers differed">{agree.note ?? agree.answers.map((a) => `${labelOf(a.target)}: ${a.answer ?? '—'}`).join('; ')}</Alert>}
              <TestComment title={test.title} {...(comment ? { comment } : {})} {...(onComment ? { onSave: (text: string) => onComment(test.id, text) } : {})} />
            </div>
          </Card>
        );
      })}
      {m.copies.length > 0 && <div className="stack-xs">
        <Text variant="body-md-semibold">The copies</Text>
        <ul className="plain-list">
          {m.copies.map((c) => <li key={c.datasetId}>{`${c.label}: ${c.events !== undefined ? `${fmtNum(c.events)} events` : 'not finished'}${c.copyMs ? ` in ${fmtMs(c.copyMs)}` : ''}${c.bytes ? `, ${fmtBytes(c.bytes)} stored` : ''}.`}</li>)}
        </ul>
      </div>}
    </div>
  );
}

function Expert({ b, m, labelOf, onComment }: { b: Benchmark; m: ReportModel; labelOf: (k: string) => string; onComment?: (test: BenchTestId, text: string) => Promise<boolean> }) {
  const targets = benchTargets(b);
  return (
    <div className="stack-md" data-level="expert">
      <div className="stack-xs"><Text variant="body-md-semibold">Method</Text><ul className="plain-list">{m.method.map((x) => <li key={x}>{x}</li>)}</ul></div>
      <div className="stack-xs"><Text variant="body-md-semibold">Environment</Text><ul className="plain-list">{m.env.map((x) => <li key={x}>{x}</li>)}</ul></div>
      <div className="stack-xs"><Text variant="body-md-semibold">Caveats</Text><ul className="plain-list">{m.caveats.map((x) => <li key={x}>{x}</li>)}</ul></div>
      {m.tests.map(({ test, row, agree, comment }) => (
        <div key={test.id} className="stack-xs bench-expert-test">
          <Text variant="body-md-semibold">{test.title}</Text>
          <TestComment title={test.title} {...(comment ? { comment } : {})} {...(onComment ? { onSave: (text: string) => onComment(test.id, text) } : {})} />
          <div className="table-scroll">
            <table className="bench-table">
              <thead><tr><th>Dataset</th><th>Median</th><th>First round</th><th>Later rounds</th><th>Wait for compute</th><th>Events read</th><th>Speedup</th><th>Answer</th></tr></thead>
              <tbody>
                {row.cells.map((c) => (
                  <tr key={c.target}>
                    <td>{labelOf(c.target)}</td>
                    <td>{c.runMs !== undefined ? fmtMs(c.runMs) : c.error ?? '—'}</td>
                    <td>{fmtMs(c.coldMs)}</td>
                    <td>{fmtMs(c.warmMs)}</td>
                    <td>{fmtMs(c.waitMs)}</td>
                    <td>{c.events !== undefined ? fmtNum(c.events) : '—'}</td>
                    <td>{c.target === 'source' ? 'baseline' : c.speedup ? speedWords(c.speedup) : '—'}</td>
                    <td className="mono">{agree?.answers.find((a) => a.target === c.target)?.answer ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {targets.map((t) => {
            let q = '';
            try { q = benchQuery(b, test.id, t.key); } catch { q = ''; }
            return q ? <pre key={t.key} className="mono trial-query" title={t.label}>{`${t.label}:\n${q}`}</pre> : null;
          })}
        </div>
      ))}
    </div>
  );
}

function AgainModal({ b, onClose, onDone }: { b: Benchmark; onClose: () => void; onDone: () => void }) {
  const [rounds, setRounds] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const n = b.spec.tests.length * (benchTargets(b).length) * rounds;
  const go = async () => {
    setBusy(true);
    try {
      await runAgain(b, rounds, await currentUser().catch(quiet('BenchmarkPage')));
      Toast.success('The searches will run again on the same copies.');
      onDone();
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal isOpen size="sm" title="Run the searches again?" onClose={onClose} onIsOpenChange={(o) => !o && !busy && onClose()}
      footer={<Modal.FooterActions><Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button><Button variant="primary" onClick={() => void go()} pending={busy}>Run them</Button></Modal.FooterActions>}>
      <div className="stack-md">
        <Text>Adds rounds on the same copies: nothing is copied again. More rounds show first-round (cold) against later-round (warm) times.</Text>
        <NumberField label="Rounds to add" min={1} max={10} value={rounds} onChange={(v) => setRounds(Number.isFinite(v) ? Math.max(1, Math.min(10, Math.round(v))) : 1)} />
        <Text variant="body-sm-normal" color="subtle">{`${fmtNum(n)} searches, one at a time.`}</Text>
        {error && <Alert appearance="danger" layout="inline" title="Could not start">{error}</Alert>}
      </div>
    </Modal>
  );
}

/** 1.3.130: rename the benchmark and each dataset as the report shows it. Empty = the app's name. */
function RenameModal({ b, onClose, onDone }: { b: Benchmark; onClose: () => void; onDone: () => void }) {
  const defaults = builtTargets(b);
  const [name, setName] = useState(b.name);
  const [labels, setLabels] = useState<Record<string, string>>(() => ({ ...b.spec.labels }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const go = async () => {
    if (!name.trim()) { setError('Give the benchmark a name.'); return; }
    setBusy(true);
    try {
      const all: Record<string, string> = {};
      for (const t of defaults) all[t.key] = labels[t.key] ?? '';
      await renameBenchmark(b, { name, labels: all }, await currentUser().catch(quiet('BenchmarkPage')));
      Toast.success(benchActive(b) ? 'The new names apply within a minute.' : 'Renamed.');
      onDone();
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal isOpen size="md" title="Rename" onClose={onClose} onIsOpenChange={(o) => !o && !busy && onClose()}
      footer={<Modal.FooterActions><Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button><Button variant="primary" onClick={() => void go()} pending={busy}>Save names</Button></Modal.FooterActions>}>
      <div className="stack-md" data-bench-rename>
        <TextField label="Benchmark name" value={name} maxLength={120} onChange={setName} />
        <Text>The names the report, the charts and every export use for each dataset. Leave one empty for the app's name, shown greyed. The datasets themselves aren't renamed.</Text>
        {defaults.map((t) => (
          <TextField key={t.key} label={t.label} helperText={t.datasetId} placeholder={t.label} maxLength={80}
            value={labels[t.key] ?? ''} onChange={(v) => setLabels((m) => ({ ...m, [t.key]: v }))} />
        ))}
        {error && <Alert appearance="danger" layout="inline" title="Could not rename">{error}</Alert>}
      </div>
    </Modal>
  );
}

/**
 * 1.3.130: more datasets for this benchmark, as new columns of the same report: datasets already in
 * Search (searched as they are), or a new Lake or Lakehouse copy of the baseline. Only they are counted
 * and searched; the times already in the report stay.
 */
function AddDatasetsModal({ b, lakeId, onClose, onDone }: { b: Benchmark; lakeId: string; onClose: () => void; onDone: () => void }) {
  const s = b.spec;
  const [datasets, setDatasets] = useState<SearchDataset[] | string>();
  const [engines, setEngines] = useState<LakehouseEngine[] | string>();
  const [picked, setPicked] = useState<string[]>([]);
  const [lake, setLake] = useState(false);
  const [lakehouse, setLakehouse] = useState(false);
  const [engine, setEngine] = useState<string | undefined>(s.lakehouse?.engineId);
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    reads.searchDatasets().then(setDatasets, (e: unknown) => setDatasets(errMsg(e)));
    reads.engines().then((l) => {
      const ok = l.filter((e) => !e.deleting);
      setEngines(ok);
      setEngine((cur) => cur ?? (ok.find((e) => e.status === 'ready') ?? ok[0])?.id);
    }, (e: unknown) => setEngines(errMsg(e)));
  }, []);
  const inUse = new Set([s.source.datasetId, ...(s.others ?? []).map((o) => o.datasetId), ...b.copies.map((c) => c.datasetId)]);
  const canLake = !s.dests.includes('lake');
  const canLakehouse = !s.dests.includes('lakehouse');
  // Lakehouse keeps an event's own time only inside its expected range (by default the last 30 days).
  const oldWindow = s.earliest < Date.now() / 1000 - 29 * 86_400;
  const nothing = !picked.length && !(lake && canLake) && !(lakehouse && canLakehouse);
  const go = async () => {
    if (lakehouse && canLakehouse && !engine) { setError('Pick a Lakehouse engine for the copy.'); return; }
    setError(undefined);
    try {
      const all = Array.isArray(datasets) ? datasets : [];
      const others = [];
      for (const id of picked) {
        const d = all.find((x) => x.id === id);
        let hasArray = false;
        if (s.source.array) {
          // Only whether each event holds the baseline's array of records (its fields come from the baseline).
          setBusy(`Looking at ${id}…`);
          const l = await inspectSource(api, id, s.earliest, s.latest).catch(quiet('BenchmarkPage'));
          hasArray = !!l?.array && l.array.field === s.source.array.field;
        }
        others.push({ datasetId: id, ...(d ? { kind: datasetKind(d), type: d.type } : {}), ...(hasArray ? { hasArray: true } : {}) });
      }
      setBusy('Adding…');
      const dests = [...(lake && canLake ? ['lake' as const] : []), ...(lakehouse && canLakehouse ? ['lakehouse' as const] : [])];
      const n = await addBenchDatasets(b, {
        others, dests,
        ...(dests.includes('lake') ? { lake: s.lake ?? { lakeId, format: 'json', searchVersion: 'v2' } } : {}),
        ...(dests.includes('lakehouse') && engine ? { lakehouse: { engineId: engine } } : {}),
      }, await currentUser().catch(quiet('BenchmarkPage')));
      Toast.success(n ? (dests.length ? 'Added. The copies run first, then every test runs on the new datasets.' : 'Added. Counting the new datasets, then every test runs on them.') : 'Nothing new to add.');
      onDone();
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(undefined);
    }
  };
  const engineList = Array.isArray(engines) ? engines : [];
  return (
    <Modal isOpen size="md" title="Add datasets" onClose={onClose} onIsOpenChange={(o) => !o && !busy && onClose()}
      footer={<Modal.FooterActions><Button variant="secondary" onClick={onClose} disabled={!!busy}>Cancel</Button><Button variant="primary" onClick={() => void go()} pending={!!busy} disabled={nothing}>Add them</Button></Modal.FooterActions>}>
      <div className="stack-md" data-bench-add-datasets>
        <Text>Each new dataset becomes a column of this report. It is counted over the same window, then every test runs on it, one search at a time. The times already in the report stay.</Text>
        <DatasetPicker label="Datasets already in Search" multiple datasets={Array.isArray(datasets) ? datasets : undefined} error={typeof datasets === 'string' ? datasets : undefined}
          exclude={inUse} value={picked} onChange={setPicked}
          helperText="Datasets and Dataset views, searched as they are, like a Lakehouse or Lake dataset you already have. Ones holding the same kind of data as the baseline compare best: the searches use its fields." />
        {(canLake || canLakehouse) && (
          <div className="stack-sm">
            <Text as="h3" variant="heading-xs">{`Or copy the baseline (${s.source.datasetId}) into`}</Text>
            {canLake && <Checkbox checked={lake} onChange={(e) => setLake(e.target.checked)}>A new Cribl Lake dataset</Checkbox>}
            {canLakehouse && <Checkbox checked={lakehouse} onChange={(e) => setLakehouse(e.target.checked)}>A new Lakehouse dataset</Checkbox>}
            {lakehouse && canLakehouse && (
              <SelectField label="Lakehouse engine" items={engineList.map((e) => ({ id: e.id, label: e.id, description: `${e.tierSize ?? ''} ${e.status ?? ''}`.trim() }))} value={engine ?? null}
                onChange={(k: Key | null) => k && setEngine(String(k))}
                placeholder={engines === undefined ? 'Loading engines…' : typeof engines === 'string' ? 'Could not list engines' : engineList.length ? 'Choose an engine' : 'No Lakehouse engine: create one on Datasets first'} />
            )}
            {(lake || lakehouse) && <Text variant="body-sm-normal" color="subtle">{`The copy is a Chunker run into a new chunker_bench_* dataset, kept ${s.retentionDays} days, made the way this benchmark's copies are${s.source.array ? ` (${s.shapes.join(' and ')} events)` : ''}.`}</Text>}
            {lakehouse && canLakehouse && oldWindow && <Alert appearance="warning" layout="inline" title="This window is older than 30 days">Lakehouse keeps an event&apos;s own time only inside the dataset&apos;s expected range (by default the last 30 days). The copy&apos;s count check will say if events were re-timed.</Alert>}
          </div>
        )}
        {busy && <Text variant="body-sm-normal" color="subtle">{busy}</Text>}
        {error && <Alert appearance="danger" layout="inline" title="Could not add them">{error}</Alert>}
      </div>
    </Modal>
  );
}

/** 1.3.130: more searches for this benchmark. They run on every dataset over the same window, on the same copies. */
function AddSearchesModal({ b, onClose, onDone }: { b: Benchmark; onClose: () => void; onDone: () => void }) {
  const have = new Set(b.spec.tests);
  const builtins = availableTests(b.spec.source.array, b.spec.fields, b.spec.custom).filter((t) => t.id !== 'custom' && !isLibTest(t.id) && !have.has(t.id));
  const [library, setLibrary] = useState<LibSearch[]>();
  const [picked, setPicked] = useState<BenchTestId[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => { benchLibrary.list().then(setLibrary, (e: unknown) => { setLibrary([]); setError(errMsg(e)); }); }, []);
  const lib = (library ?? []).filter((l) => !have.has(libTestId(l.id)));
  const toggle = (id: BenchTestId, on: boolean) => setPicked((p) => (on ? [...new Set([...p, id])] : p.filter((x) => x !== id)));
  const targets = benchTargets(b).length;
  const n = picked.length * targets;
  const go = async () => {
    setBusy(true);
    try {
      const searches = lib.filter((l) => picked.includes(libTestId(l.id)));
      const queued = await addSearches(b, picked, searches, await currentUser().catch(quiet('BenchmarkPage')));
      Toast.success(queued === undefined ? 'The searches are added within a minute.' : queued ? `${fmtNum(queued)} searches will run on the same copies.` : 'Added: they run with the rest of the plan.');
      onDone();
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal isOpen size="md" title="Add searches" onClose={onClose} onIsOpenChange={(o) => !o && !busy && onClose()}
      footer={<Modal.FooterActions><Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button><Button variant="primary" onClick={() => void go()} pending={busy} disabled={!picked.length}>Add them</Button></Modal.FooterActions>}>
      <div className="stack-md" data-bench-add>
        <Text>Each search runs once on every dataset in this benchmark ({fmtNum(targets)}), over the same window and on the same copies: nothing is copied again. The report adds them beside the others.</Text>
        <Text as="h3" variant="heading-xs">Built-in searches</Text>
        {builtins.length ? builtins.map((t) => (
          <div key={t.id} className="stack-xs">
            <Checkbox checked={picked.includes(t.id)} onChange={(e) => toggle(t.id, e.target.checked)}>{t.title}</Checkbox>
            <Text variant="body-sm-normal" color="subtle">{t.what}</Text>
          </div>
        )) : <Text color="subtle">This benchmark already runs every built-in search its fields allow.</Text>}
        <Text as="h3" variant="heading-xs">From your library</Text>
        {library === undefined ? <Spinner /> : lib.length ? lib.map((l) => {
          const needs = libNeeds(l.query, b.spec.fields);
          const id = libTestId(l.id);
          return (
            <div key={l.id} className="stack-xs">
              <Checkbox checked={picked.includes(id)} disabled={needs.length > 0} onChange={(e) => toggle(id, e.target.checked)}>{l.title}</Checkbox>
              <Text variant="body-sm-normal" color="subtle">{needs.length ? `Needs ${needs.join(', ')}, which this benchmark didn't choose.` : l.what ?? 'Runs as written on every dataset.'}</Text>
            </div>
          );
        }) : <Text color="subtle">No library searches left to add. Save one from New benchmark.</Text>}
        {picked.length > 0 && <Text variant="body-sm-normal" color="subtle">{`${fmtNum(n)} searches, one at a time.`}</Text>}
        {error && <Alert appearance="danger" layout="inline" title="Could not add them">{error}</Alert>}
      </div>
    </Modal>
  );
}

function DeleteCopiesModal({ b, lakeId, onClose, onDone }: { b: Benchmark; lakeId: string; onClose: () => void; onDone: () => void }) {
  const own = b.copies.filter((c) => c.datasetId.startsWith(BENCH_PREFIX));
  return (
    <TypedDeleteModal title="Delete this benchmark's copies?" words={['DELETE']} button="Delete copies" errorTitle="Some copies were not deleted" onClose={onClose}
      onConfirm={async () => {
        const r = await deleteCopies(b, lakeId);
        if (r.failed.length) return r.failed.map((f) => `${f.id}: ${f.error}`).join('; ');
        Toast.success(`Deleted ${r.deleted.length} ${r.deleted.length === 1 ? 'copy' : 'copies'}. The report stays.`);
        onDone();
      }}>
      <Text>These datasets and every event in them are deleted. The source, the report and the copy runs stay. This can&apos;t be undone.</Text>
      <ul className="plain-list">{own.map((c) => <li key={c.key} className="mono">{`${c.datasetId} (${c.dest === 'lake' ? 'Cribl Lake' : 'Lakehouse'})`}</li>)}</ul>
    </TypedDeleteModal>
  );
}
