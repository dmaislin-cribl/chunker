import {
  Alert, Breadcrumb, Breadcrumbs, Button, Checkbox, IconButton, Link, NumberField, PageHeader, Pill, Radio, RadioGroup, SelectField, Spinner, Step, Stepper, Table, Text, TextArea, TextField, defineColumns,
} from '@capra/core';
import { ArrowDown, ArrowUp, EditOutlined, Plus, Trash } from '@capra/icons';
import type { Key } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { LakehouseEngine, SearchDataset } from '../../shared/api';
import {
  BENCH_MAX_DATASETS, BENCH_TESTS, MAX_TIMEOUT_MINUTES, WINDOW_CHOICES, autoWindows, availableTests, isRecordSearch, testOf, testWindow, windowText, benchQuery, benchTargets, builtinTemplate, cardinality, copyLabel, copyQuery, isLibTest, libNeeds, libTestId, newBenchId, runsOn, typeOf, searchCount, specWarnings, validateSpec,
  type ArrayMode, type BenchDest, type BenchFields, type BenchShape, type BenchTestId, type Benchmark, type BenchmarkSpec, type BuiltinTestId, type LibSearch,
} from '../../shared/bench/benchmark';
import { editsOf } from '../../shared/bench/benchLibrary';
import LibSearchModal, { type LibDraft } from '../components/bench/LibSearchModal';
import { defaultSide, othersOf, picksFromRuns, runSides, sharedWindow, type BenchPick, type RunSide, type RunSides } from '../../shared/bench/benchRuns';
import DatasetPicker from '../components/DatasetPicker';
import CopyRangeButton from '../components/CopyRangeButton';
import { datasetKind } from '../../shared/sources/datasetKinds';
import { errMsg } from '../../shared/text';
import type { TimeZoneMode } from '../../shared/types';
import { PageCrumbs } from '../components/ChunkMascot';
import PageIntro from '../components/PageIntro';
import HeaderActions from '../components/HeaderActions';
import { HelpHeading } from '../components/HelpTip';
import { TimeRangePicker } from '../components/TimeRangePicker';
import { ALL_TIME_KEY, datasetsSource, TimeZoneToggle } from '../lib/useAllTime';
import { benchLibrary, startBenchmark } from '../lib/benchmarks';
import { inspectSource, newBenchmark, type SourceLook } from '../../shared/bench/benchInspect';
import { api, store } from '../lib/clients';
import { confirmWarning } from '../lib/confirm';
import { currentUser } from '../lib/env';
import { fmtNum, fmtTime, floorToHour, nowSec } from '../lib/format';
import { useSourceRange } from '../lib/useSourceRange';
import { QUICK_BUTTONS } from '../lib/timeRange';
import SaveTemplateModal from '../components/bench/SaveTemplateModal';
import { draftFromSpec, draftRange, templateSummary, type BenchDraft, type BenchTemplate } from '../../shared/bench/benchTemplates';
import { benches, benchTemplates } from '../lib/benchmarks';
import { useAppState } from '../lib/hooks';
import { useSectionMode } from '../lib/mode';
import { ModeSwitch } from '../components/newrun/SectionHead';
import { quiet } from '../../shared/app/bestEffort';
import { reads } from '../lib/criblData';

// 1.3.127: the datasets are usually already where they should be: pick them all, then the searches.
// Copies are an optional extra (of the baseline, into new Lake or Lakehouse datasets).
const STEPS = ['Datasets and time', 'Searches', 'Copies (optional)', 'Review and start'] as const;
const lookKey = (id: string, w: { earliest: number; latest: number }) => `${id}|${w.earliest}|${w.latest}`;
const SIDE_TEXT: Record<RunSide, string> = { source: 'Its source', destination: 'Its destination', both: 'Both' };

type Look = SourceLook;

type FieldRow = { id: string; name: string; card: string; distinct: string; coverage: string; top: string };

/**
 * New benchmark (1.3.117): pick a source and a window, choose the copies and the searches, start.
 * 1.3.127: pick every dataset to compare (or come from Runs with runs selected, each giving its source
 * or its destination), then the searches; copies are optional.
 */
export default function NewBenchmarkPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const runIds = useMemo(() => (params.get('runs') ?? '').split(',').map((x) => x.trim()).filter(Boolean), [params]);
  const { settings } = useAppState();
  const [step, setStep] = useState(0);
  // 1.3.134: Easy keeps the picks and the recommended searches; Expert adds the fields, N, rounds, timeout and format.
  const [benchMode] = useSectionMode('benchmark');
  const expert = benchMode === 'expert';
  const [tried, setTried] = useState<number>();
  const [tz, setTz] = useState<TimeZoneMode>(settings.defaultTimeZone ?? 'utc');
  const [datasets, setDatasets] = useState<SearchDataset[]>();
  const [listError, setListError] = useState<string>();
  const [engines, setEngines] = useState<LakehouseEngine[] | string>();
  const [picks, setPicks] = useState<BenchPick[]>([]);
  const [sides, setSides] = useState<RunSides[]>();
  const [sideOf, setSideOf] = useState<Record<string, RunSide | undefined>>({});
  const [runsError, setRunsError] = useState<string>();
  const [ownWindows, setOwnWindows] = useState(false);
  // 1.3.137: Records arrays are read as they are by default: mv-expand runs out of memory on big windows.
  const [arrayModes, setArrayModes] = useState<ArrayMode[]>(['arrays']);
  const [copyOn, setCopyOn] = useState(false);
  const source = picks[0]?.datasetId;
  // 1.3.127: the same All time as New run's (useAllTime): the first event of every dataset picked, found without reading the data.
  const { range, setRange, pick, quickKey, allTime, picker } = useSourceRange(datasetsSource(picks.map((p) => p.datasetId), datasets), {
    tz, setTz, settle: true,
    initial: () => { const l = floorToHour(nowSec(), tz); return { earliest: l - 3600, latest: l }; },
  });
  const [looks, setLooks] = useState<Record<string, Look | { error: string }>>({});
  const [looking, setLooking] = useState<string>();
  const [lookError, setLookError] = useState<string>();
  const [shapes, setShapes] = useState<BenchShape[]>(['whole', 'split']);
  const [destsChosen, setDests] = useState<BenchDest[]>(['lake', 'lakehouse']);
  const dests = copyOn ? destsChosen : [];
  const [format, setFormat] = useState<'json' | 'parquet'>('json');
  const [engine, setEngine] = useState<string>();
  const [fields, setFields] = useState<BenchFields>({});
  const [tests, setTests] = useState<BenchTestId[]>([]);
  const [custom, setCustom] = useState('');
  // 1.3.137: windows the user gave a search (seconds back from the end; 0 = the whole window); the rest are automatic.
  const [windowsChosen, setWindowsChosen] = useState<Record<string, number>>({});
  // 1.3.128: the Search library; an edited copy of a built-in search is picked in its place.
  const [library, setLibrary] = useState<LibSearch[]>([]);
  const [libError, setLibError] = useState<string>();
  const [libOpen, setLibOpen] = useState<LibDraft>();
  useEffect(() => { benchLibrary.list().then(setLibrary, (e: unknown) => setLibError(errMsg(e))); }, []);
  const libRef = useRef(library);
  libRef.current = library;
  /** The default searches, each built-in one swapped for its newest edited copy in the library. */
  const withEdits = (ids: BenchTestId[]) => ids.map((t) => (isLibTest(t) ? t : editsOf(libRef.current, t as BuiltinTestId)[0] ? libTestId(editsOf(libRef.current, t as BuiltinTestId)[0]!.id) : t));
  const [n, setN] = useState(100);
  const [repeats, setRepeats] = useState(1);
  const [timeout, setTimeoutMin] = useState(10);
  const [name, setName] = useState('');
  const [starting, setStarting] = useState(false);
  const abort = useRef<AbortController | undefined>(undefined);
  const id = useMemo(() => newBenchId(), []);
  // 1.3.138: templates (save at any step, start from one) and Edit as new (?from=<benchmark>).
  const [templates, setTemplates] = useState<BenchTemplate[]>();
  const [tplFrom, setTplFrom] = useState<BenchTemplate>();
  const [tplSave, setTplSave] = useState(false);
  const [loadError, setLoadError] = useState<string>();
  /** A draft being opened: the datasets are checked, then it goes to its step. Its own fields and searches win over the check's. */
  const [restoring, setRestoring] = useState<{ step: number; checked?: number }>();
  const keepChoices = useRef(false);
  const loadTemplates = () => benchTemplates.list().then(setTemplates, (e: unknown) => { setTemplates([]); setLoadError(errMsg(e)); });
  useEffect(() => { void loadTemplates(); }, []);

  useEffect(() => {
    reads.searchDatasets().then(setDatasets, (e: unknown) => setListError(errMsg(e)));
    reads.engines().then((l) => {
      const ok = l.filter((e) => !e.deleting);
      setEngines(ok);
      const ready = ok.find((e) => e.status === 'ready') ?? ok[0];
      if (ready) setEngine((cur) => cur ?? ready.id);
    }, (e: unknown) => setEngines(errMsg(e)));
    return () => abort.current?.abort();
  }, []);

  // From Runs > Benchmark searches: each run's source and destination, its destination first.
  useEffect(() => {
    if (!runIds.length) return;
    let live = true;
    void Promise.all(runIds.map((id) => store.getRun(id).catch(quiet('NewBenchmarkPage')))).then((runs) => {
      if (!live) return;
      const found = runs.filter((r): r is NonNullable<typeof r> => !!r).map(runSides);
      if (found.length < runIds.length) setRunsError(`${runIds.length - found.length} of the runs could not be read.`);
      const chosen = Object.fromEntries(found.map((x) => [x.runId, defaultSide(x)]));
      setSides(found);
      setSideOf(chosen);
      const p = picksFromRuns(found, chosen);
      setPicks(p);
      const w = sharedWindow(p);
      const same = new Set(found.map((x) => `${x.earliest}-${x.latest}`)).size <= 1;
      // Where the runs' ranges overlap, every dataset is searched over that (apples to apples); else each over its own.
      if (w) { setRange(w); setOwnWindows(false); } else {
        setOwnWindows(!same);
        if (p[0]?.earliest !== undefined) setRange({ earliest: p[0].earliest, latest: p[0].latest! });
      }
      if (found[0]?.timeZone) setTz(found[0].timeZone);
    });
    return () => { live = false; };
  }, [runIds]); // eslint-disable-line react-hooks/exhaustive-deps -- setRange is a state setter
  const chooseSide = (runId: string, side: RunSide) => {
    const next = { ...sideOf, [runId]: side };
    setSideOf(next);
    if (sides) setPicks(picksFromRuns(sides, next));
  };

  const ds = datasets?.find((d) => d.id === source);
  const winOf = (p: BenchPick) => (ownWindows && p.earliest !== undefined && p.latest !== undefined ? { earliest: p.earliest, latest: p.latest } : range);
  const baseWin = picks[0] ? winOf(picks[0]) : range;
  const lookOf = (p: BenchPick | undefined): Look | undefined => { const l = p && looks[lookKey(p.datasetId, winOf(p))]; return l && !('error' in l) ? l : undefined; };
  const look = lookOf(picks[0]);
  const arrayIds = new Set(picks.slice(1).filter((p) => !!lookOf(p)?.array && lookOf(p)?.array?.field === look?.array?.field).map((p) => p.datasetId));
  const others = othersOf(picks, ownWindows, arrayIds).map((o) => {
    const d = datasets?.find((x) => x.id === o.datasetId);
    return d ? { ...o, kind: datasetKind(d), type: d.type } : o;
  });
  const engineList = Array.isArray(engines) ? engines : [];

  const spec: BenchmarkSpec = {
    name: name.trim() || `${source ?? 'Benchmark'} ${fmtTime(range.earliest, tz).slice(0, 16)}`,
    source: { datasetId: source ?? '', ...(ds ? { kind: datasetKind(ds), type: ds.type } : {}), ...(look?.array ? { array: look.array } : {}) },
    earliest: baseWin.earliest,
    latest: baseWin.latest,
    timeZone: tz,
    ...(others.length ? { others } : {}),
    ...(look?.array ? { arrayModes } : {}),
    shapes: look?.array ? shapes : ['whole'],
    dests,
    lake: { lakeId: settings.lakeId, format, searchVersion: 'v2' },
    ...(engine ? { lakehouse: { engineId: engine } } : {}),
    retentionDays: 7,
    tests: tests.filter((t) => (t !== 'custom' || custom.trim()) && (!isLibTest(t) || library.some((l) => libTestId(l.id) === t))),
    fields,
    n,
    repeats,
    timeoutMinutes: timeout,
    ...(custom.trim() ? { custom: custom.trim() } : {}),
    ...(tests.some(isLibTest) ? { searches: library.filter((l) => tests.includes(libTestId(l.id))) } : {}),
  };
  const windows = autoWindows(spec, look?.count?.records, windowsChosen);
  // Saved whenever there are records (even empty), so record searches added later get the short window too.
  if (look?.array || Object.keys(windows).length) spec.windows = windows;
  const draft = newBenchmark(spec, 0, undefined, id);
  const draftTargets = benchTargets(draft);
  const problems = validateSpec(spec);
  const warnings = specWarnings(spec);
  const available = availableTests(look?.array, fields, custom);

  const toggleTest = (t: BenchTestId, on: boolean) => setTests((x) => (on ? [...x.filter((y) => y !== t), t] : x.filter((y) => y !== t)));
  /** 1.3.137: the searches run in this order; move one up or down. */
  const moveTest = (t: BenchTestId, by: -1 | 1) => setTests((x) => {
    const i = x.indexOf(t), k = i + by;
    if (i < 0 || k < 0 || k >= x.length) return x;
    const next = [...x];
    [next[i], next[k]] = [next[k]!, next[i]!];
    return next;
  });
  const addTest = (t: BenchTestId, basedOn?: BuiltinTestId) => setTests((x) => {
    const at = basedOn ? x.indexOf(basedOn) : -1;
    const rest = x.filter((y) => y !== t && y !== basedOn);
    return at >= 0 ? [...rest.slice(0, at), t, ...rest.slice(at)] : [...rest, t];
  });
  /** 1.3.138: everything the wizard has chosen, as a template's draft. */
  const currentDraft = (): BenchDraft => {
    const q = QUICK_BUTTONS.find((x) => x.key === quickKey);
    return {
      ...(name.trim() ? { name: name.trim() } : {}),
      picks,
      ...(ownWindows ? { ownWindows: true } : {}),
      range: q ? { quick: q.key, quickSec: q.sec } : { earliest: range.earliest, latest: range.latest },
      timeZone: tz,
      arrayModes,
      copyOn,
      shapes,
      dests: destsChosen,
      format,
      ...(engine ? { engine } : {}),
      fields,
      tests: spec.tests,
      ...(custom.trim() ? { custom: custom.trim() } : {}),
      ...(Object.keys(windowsChosen).length ? { windows: windowsChosen } : {}),
      n,
      repeats,
      timeoutMinutes: timeout,
      ...(spec.searches?.length ? { searches: spec.searches } : {}),
    };
  };
  /** Opens a draft (a template, or a benchmark for Edit as new): every choice, then the check, then its step. */
  const applyDraft = (d: BenchDraft, at: number) => {
    abort.current?.abort();
    keepChoices.current = true;
    setLooks({});
    setName(d.name ?? '');
    setPicks(d.picks);
    setOwnWindows(!!d.ownWindows);
    if (d.timeZone) setTz(d.timeZone);
    const r = draftRange(d);
    if (r.quick) picker.onQuick(r.quick.sec, r.quick.key);
    else if (r.earliest !== undefined && r.latest !== undefined) pick({ earliest: r.earliest, latest: r.latest });
    setArrayModes(d.arrayModes?.length ? d.arrayModes : ['arrays']);
    setCopyOn(!!d.copyOn);
    if (d.shapes?.length) setShapes(d.shapes);
    if (d.dests?.length) setDests(d.dests);
    if (d.format) setFormat(d.format);
    if (d.engine) setEngine(d.engine);
    setFields(d.fields ?? {});
    setTests(d.tests);
    setCustom(d.custom ?? '');
    setWindowsChosen(Object.fromEntries(Object.entries(d.windows ?? {}).filter((e): e is [string, number] => typeof e[1] === 'number')));
    if (d.n) setN(d.n);
    if (d.repeats) setRepeats(d.repeats);
    if (d.timeoutMinutes) setTimeoutMin(d.timeoutMinutes);
    // The draft keeps copies of its library searches, so it opens the same if the library changed.
    if (d.searches?.length) setLibrary((x) => [...x.filter((l) => !d.searches!.some((y) => y.id === l.id)), ...d.searches!]);
    setTried(undefined);
    setStep(0);
    setRestoring({ step: Math.max(0, Math.min(STEPS.length - 1, at)) });
  };
  const openTemplate = (t: BenchTemplate) => {
    const go = () => { setTplFrom(t); applyDraft(t.draft, t.step); };
    if (!picks.length) return go();
    confirmWarning({ title: `Start from ${t.name}?`, content: <Text>It replaces what you have chosen so far.</Text>, confirmButtonText: 'Use the template', onConfirm: go });
  };
  const deleteTemplate = (t: BenchTemplate) => confirmWarning({
    title: `Delete the template ${t.name}?`,
    content: <Text>Everyone who uses the app loses it. Benchmarks started from it are not touched. This can&apos;t be undone.</Text>,
    confirmButtonText: 'Delete template',
    onConfirm: async () => {
      await benchTemplates.delete(t.id);
      if (tplFrom?.id === t.id) setTplFrom(undefined);
      void loadTemplates();
    },
  });
  /**
   * What a search runs, grouped by the datasets that run the same text (the dataset's name aside), and
   * the datasets it isn't asked of.
   */
  const queriesOf = (t: BenchTestId) => {
    if (!source) return null;
    const groups: Array<{ q: string; on: string[] }> = [];
    const skipped: string[] = [];
    for (const x of draftTargets) {
      if (!runsOn(t, x, spec)) { if (!x.variantOf) skipped.push(x.datasetId); continue; }
      let q: string;
      try { q = benchQuery(draft, t, x.key).split(x.datasetId).join('{{dataset}}'); } catch { continue; }
      const g = groups.find((y) => y.q === q);
      const who = x.key === 'source' ? `${x.datasetId} (baseline)` : x.arrays && x.variantOf ? `${x.datasetId} (as arrays)` : x.datasetId;
      if (g) g.on.push(who); else groups.push({ q, on: [who] });
    }
    return (
      <div className="stack-xs" data-bench-queries>
        {groups.map((g) => (
          <div key={g.q} className="stack-xs">
            {groups.length > 1 || skipped.length ? <Text variant="body-sm-semibold">{`On ${g.on.join(', ')}`}</Text> : draftTargets.length > 1 ? <Text variant="body-sm-semibold">On every dataset</Text> : null}
            <pre className="mono trial-query">{g.q}</pre>
          </div>
        ))}
        {skipped.length > 0 && <Text variant="body-sm-normal" color="subtle">{`Not asked of ${skipped.join(', ')}: it needs one row per record, which only mv-expand gives (left off).`}</Text>}
      </div>
    );
  };
  const testTitle = (t: BenchTestId) => { const l = isLibTest(t) ? library.find((x) => libTestId(x.id) === t) : undefined; return l ? (l.basedOn ? `Your copy: ${l.title}` : l.title) : testOf(t, spec).title; };
  const testWhat = (t: BenchTestId) => {
    const l = isLibTest(t) ? library.find((x) => libTestId(x.id) === t) : undefined;
    if (l) { const needs = libNeeds(l.query, fields); return needs.length ? `Needs ${needs.join(', ')} chosen under Fields the searches use.` : l.what ?? 'Runs as written on every dataset.'; }
    const d = BENCH_TESTS.find((x) => x.id === t)!;
    return `${d.what}${d.records && look?.array && arrayModes.includes('arrays') && d.arrayQuery ? ` ${d.arrayWhat ?? ''}` : ''}`;
  };
  const span = baseWin.latest - baseWin.earliest;
  const windowItems = WINDOW_CHOICES.filter((c) => c.seconds < span).map((c) => ({ id: String(c.seconds), label: c.label }));
  /** One picked search: its place, title, window, what it shows, its queries and what can be done to it. */
  const pickedRow = (t: BenchTestId, i: number) => {
    const rec = !!look?.array && isRecordSearch(t, spec);
    const own = spec.windows?.[t] ?? 0;
    const w = testWindow(t, baseWin.earliest, baseWin.latest, spec);
    const builtin = BENCH_TESTS.find((x) => x.id === t);
    const auto = windowsChosen[t] === undefined && own > 0;
    return (
      <div key={t} className="bench-test stack-xs" data-bench-picked={t}>
        <div className="row-between">
          <div className="row-tight">
            <Text variant="body-md-semibold">{`${i + 1}. ${testTitle(t)}`}</Text>
            {rec && <Pill>Records</Pill>}
          </div>
          <div className="row-tight">
            <IconButton icon={ArrowUp} aria-label={`Move ${testTitle(t)} up`} variant="tertiary" size="sm" disabled={i === 0} onClick={() => moveTest(t, -1)} />
            <IconButton icon={ArrowDown} aria-label={`Move ${testTitle(t)} down`} variant="tertiary" size="sm" disabled={i === spec.tests.length - 1} onClick={() => moveTest(t, 1)} />
            {builtin && t !== 'custom' && <IconButton icon={EditOutlined} aria-label={`Edit a copy of ${builtin.title}`} variant="tertiary" size="sm" onClick={() => setLibOpen({ title: `${builtin.title} (edited)`, what: builtin.what, query: builtinTemplate(t as BuiltinTestId, spec), compare: builtin.compare !== 'none', basedOn: t as BuiltinTestId })} />}
            <IconButton icon={Trash} aria-label={`Remove ${testTitle(t)}`} variant="tertiary" size="sm" onClick={() => toggleTest(t, false)} />
          </div>
        </div>
        <Text variant="body-sm-normal" color="subtle">{testWhat(t)}</Text>
        {windowItems.length > 1 && (
          <div className="bench-window">
            <SelectField label="Reads" size="sm" items={windowItems} value={String(windowItems.some((x) => x.id === String(own)) ? own : 0)}
              onChange={(k: Key | null) => k !== null && setWindowsChosen((c) => ({ ...c, [t]: Number(k) }))}
              helperText={`${fmtTime(w.earliest, tz)} to ${fmtTime(w.latest, tz)}${auto ? ', chosen for you: record searches read at most an hour, the same on every dataset' : ''}`} />
          </div>
        )}
        {t === 'custom' && <TextArea label="Stages after the dataset" autoSize={{ minRows: 1, maxRows: 4 }} value={custom} onChange={setCustom} placeholder="| summarize count() by eventSource" />}
        {queriesOf(t)}
      </div>
    );
  };

  /** Looks at every dataset in turn (the baseline first: the fields and searches come from it). */
  async function checkAll() {
    if (!picks.length) return;
    abort.current?.abort();
    const ac = new AbortController();
    abort.current = ac;
    setLookError(undefined);
    try {
      for (const [i, p] of picks.entries()) {
        const w = winOf(p);
        const k = lookKey(p.datasetId, w);
        if (looks[k] && !('error' in looks[k]!)) continue;
        setLooking(p.datasetId);
        try {
          const done = await inspectSource(api, p.datasetId, w.earliest, w.latest, {
            signal: ac.signal,
            onSample: (l) => { if (i === 0 && !keepChoices.current) { setFields(l.fields); setTests(withEdits(l.tests)); } setLooks((x) => ({ ...x, [k]: l })); },
          });
          if (ac.signal.aborted) return;
          setLooks((x) => ({ ...x, [k]: done }));
        } catch (e) {
          if (ac.signal.aborted) return;
          setLooks((x) => ({ ...x, [k]: { error: errMsg(e) } }));
          if (i === 0) setLookError(errMsg(e));
        }
      }
    } finally {
      if (abort.current === ac) setLooking(undefined);
    }
  }

  // A new window needs new looks (they are kept per dataset and window, so adding a dataset keeps the rest).
  useEffect(() => { abort.current?.abort(); setLooking(undefined); }, [range.earliest, range.latest, ownWindows]);
  const addPicks = (ids: string[]) => setPicks((cur) => {
    const keep = cur.filter((p) => ids.includes(p.datasetId));
    return [...keep, ...ids.filter((id) => !keep.some((p) => p.datasetId === id)).map((datasetId) => ({ datasetId }))];
  });
  const makeBaseline = (id: string) => setPicks((cur) => [...cur.filter((p) => p.datasetId === id), ...cur.filter((p) => p.datasetId !== id)]);

  // 1.3.138: ?template=<id> opens a template; ?from=<benchmark id> opens a benchmark's choices (Edit as new).
  const tplParam = params.get('template');
  const fromParam = params.get('from');
  useEffect(() => {
    if (!tplParam && !fromParam) return;
    let live = true;
    void (async () => {
      try {
        if (tplParam) {
          const t = await benchTemplates.get(tplParam);
          if (!live) return;
          if (!t) return setLoadError(`The template ${tplParam} is gone.`);
          setTplFrom(t);
          applyDraft(t.draft, t.step);
        } else if (fromParam) {
          const b = await benches.get(fromParam);
          if (!live) return;
          if (!b) return setLoadError(`The benchmark ${fromParam} is gone.`);
          // Edit as new opens at Searches: the datasets and window are as they were, checked again.
          applyDraft({ ...draftFromSpec(b.spec), name: `${b.name} (edited)` }, 1);
        }
      } catch (e) {
        if (live) setLoadError(errMsg(e));
      }
    })();
    return () => { live = false; };
  }, [tplParam, fromParam]); // eslint-disable-line react-hooks/exhaustive-deps -- applyDraft only sets state
  // An opened draft: check its datasets once they are listed, then go to its step.
  useEffect(() => {
    if (!restoring || !datasets || !picks.length) return;
    if (looking) return;
    const baseLook = picks[0] && looks[lookKey(picks[0].datasetId, winOf(picks[0]))];
    // A range that settles after the check started aborts it: check again (three times at most).
    if (!baseLook && (restoring.checked ?? 0) < 3) {
      setRestoring({ ...restoring, checked: (restoring.checked ?? 0) + 1 });
      void checkAll();
      return;
    }
    keepChoices.current = false;
    const ok = !!look && look.rows > 0;
    setStep(ok ? restoring.step : 0);
    setRestoring(undefined);
  }, [restoring, datasets, picks, looking, looks]); // eslint-disable-line react-hooks/exhaustive-deps -- checkAll and winOf read the same state

  const stepProblems = (k: number): string[] => {
    if (k === 0) return [...(!source ? ['Choose the datasets to compare.'] : []), ...(allTime.finding ? ['Still finding where the data starts (All time): wait for it, or pick another range.'] : []), ...(range.latest <= range.earliest ? ['The window must end after it starts.'] : []), ...(source && !look ? ['Press Check the datasets: the searches are built from what the baseline holds.'] : []), ...(look && look.rows === 0 ? ['The baseline has no events in this window. Pick another window or baseline.'] : []), ...problems.filter((p) => /once|datasets besides|own window/.test(p))];
    if (k === 1) return problems.filter((p) => /search|Repeats|N must|timeout|own search/i.test(p));
    if (k === 2) return problems.filter((p) => /Lake|Lakehouse|engine|whole events/.test(p));
    return problems;
  };
  /** Back to an earlier step (always allowed: nothing is lost). */
  const goTo = (k: number) => {
    if (k < 0 || k >= step) return;
    setTried(undefined);
    setStep(k);
    window.scrollTo({ top: 0 });
  };
  const next = () => {
    const p = stepProblems(step);
    if (p.length) return setTried(step);
    setTried(undefined);
    setStep((s) => Math.min(STEPS.length - 1, s + 1));
    window.scrollTo({ top: 0 });
  };

  function start() {
    if (problems.length) return setTried(3);
    if (!draft.copies.length) {
      void (async () => {
        setStarting(true);
        try {
          const now = Date.now();
          const b: Benchmark = { ...draft, createdAt: now, updatedAt: now, createdBy: await currentUser().catch(quiet('NewBenchmarkPage')) };
          await startBenchmark(b);
          navigate(`/benchmarks/${b.id}`);
        } finally {
          setStarting(false);
        }
      })();
      return;
    }
    const copies = draft.copies;
    confirmWarning({
      title: 'Start this benchmark?',
      content: (
        <div className="stack-sm">
          <Text>It writes to your workspace:</Text>
          <ul className="plain-list">
            {copies.map((c) => <li key={c.key}>{`A new ${c.dest === 'lake' ? 'Lake' : 'Lakehouse'} dataset ${c.datasetId} (kept 7 days), filled by its own copy run`}</li>)}
            <li>{`${searchCount(spec, copies.length)} searches on ${draftTargets.length} datasets, one at a time${copies.length ? ', once the copies are checked' : ''}`}</li>
          </ul>
          <Text variant="body-sm-normal" color="subtle">{copies.length ? 'Nothing is deleted by itself. Delete the copies from the benchmark when you are done.' : 'It only reads: no dataset is written or changed.'}</Text>
        </div>
      ),
      confirmButtonText: 'Start benchmark',
      onConfirm: async () => {
        setStarting(true);
        try {
          const now = Date.now();
          const b: Benchmark = { ...draft, createdAt: now, updatedAt: now, createdBy: await currentUser().catch(quiet('NewBenchmarkPage')) };
          await startBenchmark(b);
          navigate(`/benchmarks/${b.id}`);
        } finally {
          setStarting(false);
        }
      },
    });
  }

  const profileItems = (look?.profiles ?? []).filter((p) => p.name !== '_raw' && p.types[0] !== 'object' && p.types[0] !== 'array').map((p) => ({ id: p.name, label: p.name, description: `${cardinality(p)} cardinality, ${p.distinctCapped ? `${p.distinct}+` : p.distinct} values` }));
  const top = (f: string) => look?.profiles.find((p) => p.name === f)?.top[0]?.value ?? '';
  const typeFor = (f: string) => { const p = look?.profiles.find((x) => x.name === f); return p ? typeOf(p) : {}; };
  const fieldRows: FieldRow[] = (look?.profiles ?? []).filter((p) => p.name !== '_raw').slice(0, 40).map((p) => ({
    id: p.name, name: p.name, card: cardinality(p), distinct: p.distinctCapped ? `${p.distinct}+` : String(p.distinct), coverage: `${Math.round(p.coverage * 100)}%`, top: p.top.slice(0, 3).map((t) => t.value).join(', '),
  }));
  const fieldColumns = defineColumns<FieldRow>([
    { id: 'name', label: 'Field', allowsHiding: false, render: (v) => <span className="bench-ds">{String(v)}</span> },
    { id: 'card', label: 'Cardinality', render: (v) => <Pill appearance={v === 'high' ? 'info' : 'default'}>{String(v)}</Pill> },
    { id: 'distinct', label: 'Distinct in sample' },
    { id: 'coverage', label: 'In events' },
    { id: 'top', label: 'Most common' },
  ]);

  const tried0 = tried === step ? stepProblems(step) : [];
  const stepVariant = (i: number) => (i === step ? 'current' : i < step ? 'complete' : 'waiting');

  const pickRows = picks.map((p, i) => {
    const d = datasets?.find((x) => x.id === p.datasetId);
    const l = looks[lookKey(p.datasetId, winOf(p))];
    return { p, i, d, l };
  });
  const own = ownWindows && picks.length > 1;

  const body = [
    // 1. Datasets and time
    <div className="stack-md" key="s0">
      {templates && templates.length > 0 && (
        <div className="panel stack-sm" data-bench-templates>
          <HelpHeading as="h3" help="A template keeps every choice: datasets, window (a quick range like Last 24 hours is the newest 24 hours whenever it is opened), searches, copies and settings. It opens at the step it was saved at, after checking the datasets again. Everyone who uses the app sees them.">Start from a template</HelpHeading>
          {templates.map((t) => (
            <div key={t.id} className="row-between" data-bench-template={t.id}>
              <div className="stack-xs">
                <Text variant="body-md-semibold">{t.name}{tplFrom?.id === t.id ? ' (in use)' : ''}</Text>
                <Text variant="body-sm-normal" color="subtle">{[t.description, templateSummary(t), t.createdBy && `Saved by ${t.createdBy}`].filter(Boolean).join(' ')}</Text>
              </div>
              <div className="row-tight">
                <Button size="sm" variant="secondary" onClick={() => openTemplate(t)}>Use</Button>
                <IconButton icon={Trash} aria-label={`Delete the template ${t.name}`} variant="tertiary" size="sm" onClick={() => deleteTemplate(t)} />
              </div>
            </div>
          ))}
        </div>
      )}
      {loadError && <Alert appearance="warning" layout="inline" title="Could not open it">{loadError}</Alert>}
      {restoring && <div className="row-tight"><Spinner size="sm" title="Opening" /><Text variant="body-sm-normal">Checking the datasets again, then opening at the step it was saved at…</Text></div>}
      <Text>{`Pick every dataset to compare, up to ${BENCH_MAX_DATASETS + 1}: they are searched as they are, one search at a time, so none competes with another. The first is the baseline the others are compared with.`}</Text>
      {sides && (
        <div className="panel stack-sm" data-bench-runs>
          <HelpHeading as="h3" help="From Runs: each run can be tested on the dataset it read (its source) or the dataset it wrote (its destination), or both.">{`From ${sides.length} ${sides.length === 1 ? 'run' : 'runs'}`}</HelpHeading>
          {runsError && <Alert appearance="warning" layout="inline">{runsError}</Alert>}
          {sides.map((r) => {
            const items = ([...(r.source ? ['source'] : []), ...(r.destinations.length ? ['destination'] : []), ...(r.source && r.destinations.length ? ['both'] : [])] as RunSide[]).map((k) => ({ id: k, label: SIDE_TEXT[k], description: k === 'source' ? r.source : k === 'destination' ? r.destinations.join(', ') : undefined }));
            return (
              <div key={r.runId} className="row-between bench-run-side">
                <div className="stack-xs">
                  <Text variant="body-md-semibold">{r.runName}</Text>
                  <span className="row-tight">
                    <Text variant="body-sm-normal" color="subtle">{`${fmtTime(r.earliest, tz).slice(0, 16)} to ${fmtTime(r.latest, tz).slice(0, 16)}`}</Text>
                    <CopyRangeButton earliest={r.earliest} latest={r.latest} tz={r.timeZone ?? tz} label="Copy this run's time range" />
                  </span>
                  {!items.length && <Text variant="body-sm-normal" color="subtle">{`${r.sourceWhy ?? ''} ${r.destWhy ?? ''}`.trim()}</Text>}
                </div>
                {items.length > 0 && (
                  <SelectField label="Test" aria-label={`What to test of ${r.runName}`} items={items} value={sideOf[r.runId] ?? null} onChange={(k: Key | null) => k && chooseSide(r.runId, k as RunSide)} />
                )}
              </div>
            );
          })}
        </div>
      )}
      <DatasetPicker label="Datasets to compare" required multiple datasets={datasets} error={listError} value={picks.map((p) => p.datasetId)}
        onChange={addPicks}
        helperText="Any Cribl Search datasets or Dataset views: S3 and other federated datasets, Lake or Lakehouse. Ones holding the same kind of data compare best: the searches use the baseline's fields." />
      {picks.length > 0 && (
        <div className="panel stack-xs" data-bench-picks>
          {pickRows.map(({ p, i, d, l }) => (
            <div key={p.datasetId} className="row-between bench-pick">
              <div className="stack-xs">
                <span className="row-tight">
                  <Text variant="body-md-semibold">{p.datasetId}</Text>
                  {i === 0 && <Pill appearance="info">Baseline</Pill>}
                  {p.from && <Pill>{`${p.from.runName ?? p.from.runId}: ${p.from.side}`}</Pill>}
                  {l && !('error' in l) && l.array && <Pill>{`${l.array.field} arrays`}</Pill>}
                </span>
                <Text variant="body-sm-normal" color="subtle">{[
                  d ? datasetKind(d) : undefined,
                  own && p.earliest !== undefined ? `own window ${fmtTime(p.earliest, tz).slice(0, 16)} to ${fmtTime(p.latest!, tz).slice(0, 16)}` : undefined,
                  looking === p.datasetId ? 'checking…' : l ? ('error' in l ? `could not read it: ${l.error}` : l.count ? `${fmtNum(l.count.events)} events${l.count.records !== undefined ? `, ${l.count.recordsAbout ? 'about ' : ''}${fmtNum(l.count.records)} records` : ''} in the window` : `sampled ${l.rows} events`) : undefined,
                ].filter(Boolean).join(' · ')}</Text>
              </div>
              <div className="row-tight">
                {i > 0 && <Button size="sm" variant="tertiary" onClick={() => makeBaseline(p.datasetId)}>Make baseline</Button>}
                <Button size="sm" variant="tertiary" onClick={() => setPicks((cur) => cur.filter((x) => x.datasetId !== p.datasetId))}>Remove</Button>
              </div>
            </div>
          ))}
        </div>
      )}
      {picks.some((p) => p.earliest !== undefined) && picks.length > 1 && (
        <Checkbox checked={!ownWindows} onChange={(e) => setOwnWindows(!e.target.checked)}>
          {sharedWindow(picks) ? 'Search every dataset over the same window (recommended: apples to apples)' : 'Search every dataset over the same window (the runs\' ranges don\'t overlap: pick one below)'}
        </Checkbox>
      )}
      {own ? (
        <Text variant="body-sm-normal" color="subtle">Each dataset is searched over its own run's range. More data takes longer, so the report shows the bytes and events each search read too.</Text>
      ) : (
        <>
          <div className="row-between">
            <Text variant="body-sm-semibold">Time range</Text>
            <TimeZoneToggle tz={tz} onChange={setTz} />
          </div>
          <TimeRangePicker {...picker} />
          {allTime.status}
          <Text variant="body-sm-normal" color="subtle">{quickKey === ALL_TIME_KEY
            ? 'All time starts at the first event of the datasets picked. On big datasets the searches take long: an hour is plenty to compare.'
            : look?.array
              ? `Searches that don't unroll ${look.array.field} can read a long window (a day is fine); record searches read only the end of it by themselves, at most an hour, the same on every dataset.`
              : 'An hour is plenty to compare; longer windows make slower searches.'}</Text>
        </>
      )}
      <div className="row-tight">
        <Button variant="secondary" onClick={() => void checkAll()} disabled={!picks.length || !!looking} pending={!!looking}>Check the datasets</Button>
        {looking && <Button variant="tertiary" onClick={() => { abort.current?.abort(); setLooking(undefined); }}>Stop</Button>}
      </div>
      {lookError && <Alert appearance="danger" layout="inline" title="Could not read the baseline">{lookError}</Alert>}
      {look && (
        <div className="panel stack-sm" data-bench-look>
          <HelpHeading as="h3" help="Read from the first events in the window. Cardinality is how many different values a field has in that sample: low ones are good to group by, high ones to look for one value.">{`What is in the baseline, ${source}`}</HelpHeading>
          <Text>{`${ds ? datasetKind(ds) : 'Dataset'}. ${look.count ? `${fmtNum(look.count.events)} events in the window${look.count.records !== undefined ? `, holding ${look.count.recordsAbout ? 'about ' : ''}${fmtNum(look.count.records)} records (from the sample)` : ''}.` : look.countError ? `Could not count the window: ${look.countError}` : 'Counting the window…'} Sampled ${look.rows} events.`}</Text>
          {look.array ? (
            <Alert appearance="info" layout="inline" title={`Each event holds an array of records: ${look.array.field}`}>
              {`About ${look.array.perEvent} records per event${look.array.timeField ? `, each with its own ${look.array.timeField}` : ''}. Next you choose how datasets holding these arrays answer the record questions: reading the ${look.array.field} array as it is, with mv-expand, or both. The fields below are the records'.`}
            </Alert>
          ) : <Text variant="body-sm-normal" color="subtle">No array of records inside the events.</Text>}
          {fieldRows.length > 0 && <div className="table-scroll"><Table aria-label="Fields in the baseline" columns={fieldColumns} items={fieldRows} visibleColumns={['name', 'card', 'distinct', 'coverage', 'top']} density="compact" /></div>}
        </div>
      )}
    </div>,

    // 2. Searches
    <div className="stack-md" key="s1">
      <Text>{`Each search runs on every dataset, one at a time, over ${own ? 'each dataset\'s window' : 'the same window'}, in the order listed. If Cribl has to spin up compute for a search, it is stopped once compute is up and started again, so spin-up is never timed.`}</Text>
      {look?.array && (
        <div className="panel stack-xs" data-bench-array-modes>
          <HelpHeading as="h3" help={`Read as arrays: each event's ${look.array.field} array is read as it is (array_length to count, a term match to find a value), no unrolling. mv-expand turns each record into a row first, so every record question can be asked, but it holds every record in memory: over CloudTrail it ran Cribl Search out of memory.`}>{`Datasets that still hold ${look.array.field} arrays`}</HelpHeading>
          <RadioGroup name="bench-array-mode" aria-label={`How to search ${look.array.field}`} value={arrayModes.length === 2 ? 'both' : arrayModes[0] ?? 'arrays'}
            onChange={(e) => setArrayModes(e.target.value === 'both' ? ['arrays', 'expand'] : [e.target.value as ArrayMode])}>
            <Radio value="arrays">{`Read ${look.array.field} as arrays, no mv-expand (recommended)`}</Radio>
            <Radio value="expand">mv-expand, one row per record (memory heavy)</Radio>
            <Radio value="both">Both, to see what unrolling costs</Radio>
          </RadioGroup>
          <Text variant="body-sm-normal" color="subtle">{arrayModes.includes('expand')
            ? `With mv-expand, keep the record searches' window short (an hour or less). ${arrayModes.length === 2 ? `Each such dataset is searched twice for the record questions: ${draftTargets.filter((t) => t.arrays).map((t) => t.datasetId).join(', ') || 'none picked yet'}.` : ''}`
            : `Datasets holding records one per event (an unrolled Lake or Lakehouse copy) answer every record question; ${look.array.field} arrays answer the ones they can without unrolling, and the others are left out for them.`}</Text>
        </div>
      )}
      {expert ? (
      <div className="panel stack-sm">
        <HelpHeading as="h3" help="Suggested from the baseline's sample: group by a field with few values, look for one value of a field with many. Change them to fields your team searches.">Fields the searches use</HelpHeading>
        <div className="grid-2">
          <SelectField label="Count by (few values)" canSearch items={profileItems} value={fields.groupBy ?? null} onChange={(k: Key | null) => k && setFields((f) => ({ ...f, groupBy: String(k) }))} />
          <SelectField label="Events over time, split by" canSearch items={profileItems} value={fields.timeBy ?? null} onChange={(k: Key | null) => k && setFields((f) => ({ ...f, timeBy: String(k) }))} />
          <SelectField label="High-cardinality field (not _time)" canSearch items={profileItems.filter((p) => p.id !== '_time')} value={fields.needle?.field ?? null} onChange={(k: Key | null) => k && setFields((f) => ({ ...f, needle: { field: String(k), value: top(String(k)), ...typeFor(String(k)) } }))} />
          <TextField label="…and the value to find" value={fields.needle?.value ?? ''} onChange={(v: string) => setFields((f) => (f.needle ? { ...f, needle: { ...f.needle, value: v } } : f))} />
          <SelectField label="Filter on" canSearch items={profileItems} value={fields.filter?.field ?? null} onChange={(k: Key | null) => k && setFields((f) => ({ ...f, filter: { field: String(k), value: top(String(k)), ...typeFor(String(k)) } }))} />
          <TextField label="…equal to" value={fields.filter?.value ?? ''} onChange={(v: string) => setFields((f) => (f.filter ? { ...f, filter: { ...f.filter, value: v } } : f))} />
        </div>
        <SelectField label="Few columns" selectionMode="multiple" canSearch showSelectAllButton={false} items={profileItems} value={fields.project ?? []} onChange={(keys: Set<Key>) => setFields((f) => ({ ...f, project: [...keys].map(String).slice(0, 5) }))} />
      </div>
      ) : (
        <Text variant="body-sm-normal">{`Fields, picked from the baseline's sample: count by ${fields.groupBy ?? 'none yet'}, over time split by ${fields.timeBy ?? 'none'}, look for ${fields.needle ? `${fields.needle.field} = ${fields.needle.value}` : 'none'}${fields.filter ? `, filter ${fields.filter.field} = ${fields.filter.value}` : ''}. Expert changes them.`}</Text>
      )}
      <div className="stack-sm" data-bench-searches>
        <HelpHeading as="h3" help="The searches run in this order on every dataset. Each one shows the KQL it runs (datasets that run the same text are listed together). Record searches read a shorter window by themselves; Reads changes it for any search, the same on every dataset.">{`Searches to run (${spec.tests.length})`}</HelpHeading>
        {!spec.tests.length && <Text variant="body-sm-normal" color="subtle">{look ? 'None picked. Add some below.' : 'Check the datasets in step 1: the searches are suggested from the baseline.'}</Text>}
        {spec.tests.map((t, i) => pickedRow(t, i))}
      </div>
      <div className="panel stack-sm" data-bench-add>
        <div className="row-between">
          <HelpHeading as="h3" help="Built-in searches not picked yet, and your own from the Search library (kept for every benchmark; each runs as written with {{dataset}} filled in, and the benchmark keeps its own copy).">Add searches</HelpHeading>
          <div className="row-tight">
            <Button variant="tertiary" size="sm" leadingIcon={Plus} onClick={() => setLibOpen({ title: '', query: '{{dataset}} | summarize Count=count()' })}>New search</Button>
            <Link href="/benchmarks/library">Manage the library</Link>
          </div>
        </div>
        {libError && <Alert appearance="warning" layout="inline" title="Could not read the library">{libError}</Alert>}
        {(() => {
          const builtins = BENCH_TESTS.filter((t) => (!t.arrayOnly || look?.array) && !spec.tests.includes(t.id));
          const libs = library.filter((l) => !spec.tests.includes(libTestId(l.id)));
          if (!builtins.length && !libs.length) return <Text variant="body-sm-normal" color="subtle">Every search is picked. New search adds one of your own.</Text>;
          return [
            ...builtins.map((t) => {
              const can = t.id === 'custom' || available.some((a) => a.id === t.id);
              return (
                <div key={t.id} className="row-between bench-add-row">
                  <div className="stack-xs">
                    <Text variant="body-sm-semibold">{t.title}</Text>
                    <Text variant="body-sm-normal" color="subtle">{can ? t.what : `${t.what} Needs a field chosen under Fields the searches use${expert ? '' : ' (Expert)'}.`}</Text>
                  </div>
                  <Button variant="secondary" size="sm" leadingIcon={Plus} disabled={!can} onClick={() => addTest(t.id)}>Add</Button>
                </div>
              );
            }),
            ...libs.map((l) => {
              const needs = libNeeds(l.query, fields);
              return (
                <div key={l.id} className="row-between bench-add-row">
                  <div className="stack-xs">
                    <Text variant="body-sm-semibold">{l.basedOn ? `Your copy: ${l.title}` : l.title}</Text>
                    <Text variant="body-sm-normal" color="subtle">{needs.length ? `Needs ${needs.join(', ')} chosen under Fields the searches use.` : `${l.what ?? 'From your library.'}${l.basedOn ? ` Replaces ${testOf(l.basedOn).title}.` : ''}`}</Text>
                  </div>
                  <Button variant="secondary" size="sm" leadingIcon={Plus} disabled={needs.length > 0} onClick={() => addTest(libTestId(l.id), l.basedOn)}>Add</Button>
                </div>
              );
            }),
          ];
        })()}
      </div>
      {expert ? <div className="grid-3">
        <NumberField label="N (rows to show)" min={1} max={10_000} value={n} onChange={(v) => setN(Number.isFinite(v) ? Math.round(v) : 100)} />
        <NumberField label="Rounds" min={1} max={10} value={repeats} onChange={(v) => setRepeats(Number.isFinite(v) ? Math.round(v) : 1)} helperText="1 to start. More rounds show warm versus cold, and you can add them later." />
        <NumberField label="Timeout per search (minutes)" min={1} max={MAX_TIMEOUT_MINUTES} value={timeout} onChange={(v) => setTimeoutMin(Number.isFinite(v) ? Math.round(v) : 10)} />
      </div> : <Text variant="body-sm-normal">{`${repeats} ${repeats === 1 ? 'round' : 'rounds'}, ${n} rows where a search shows events, each search stopped after ${timeout} minutes.${library.some((l) => !l.basedOn) ? ` Your own library searches are picked in Expert.` : ''}`}</Text>}
    </div>,

    // 3. Copies (optional)
    <div className="stack-md" key="s2">
      <Text>Already have the data where you want it? Skip this: the benchmark searches the datasets you picked as they are.</Text>
      <Checkbox checked={copyOn} onChange={(e) => setCopyOn(e.target.checked)}>{`Also copy the baseline (${source ?? 'the first dataset'}) into new Lake or Lakehouse datasets and search those too`}</Checkbox>
      {copyOn && (
        <>
          <Text variant="body-sm-normal" color="subtle">Each copy is a new dataset, filled by a Chunker run you can follow on Runs, kept 7 days. The searches start once every copy holds what the baseline holds.</Text>
          {look?.array && (
            <div className="stack-xs">
              <HelpHeading as="h3" help="Whole: each event stays as it is, with its array inside. Split: one event per record, so searches read the records directly.">{`The ${look.array.field} array in the copies`}</HelpHeading>
              <RadioGroup name="bench-shape" aria-label="How to copy the array" value={shapes.length === 2 ? 'both' : shapes[0]} onChange={(e) => setShapes(e.target.value === 'both' ? ['whole', 'split'] : [e.target.value as BenchShape])}>
                <Radio value="whole">{`Keep each event whole (${fmtNum(look.count?.events)} events, the array inside)`}</Radio>
                <Radio value="split">{`One event per record (${look.count?.recordsAbout ? 'about ' : ''}${fmtNum(look.count?.records)} events)`}</Radio>
                <Radio value="both">Both, to see what splitting gives</Radio>
              </RadioGroup>
            </div>
          )}
          <div className="stack-xs">
            <HelpHeading as="h3" help="Cribl Lake keeps the data as files in object storage, searched by Cribl Search. Lakehouse keeps it on an engine that stays running, for fast repeated searches.">Copy into</HelpHeading>
            <Checkbox checked={destsChosen.includes('lake')} onChange={(e) => setDests((d) => (e.target.checked ? [...new Set([...d, 'lake' as const])] : d.filter((x) => x !== 'lake')))}>Cribl Lake</Checkbox>
            {expert && destsChosen.includes('lake') && (
              <RadioGroup name="bench-format" aria-label="Lake format" layout="horizontal" value={format} onChange={(e) => setFormat(e.target.value as 'json' | 'parquet')}>
                <Radio value="json">JSON</Radio>
                <Radio value="parquet">Parquet (columns: reads only the fields a search needs)</Radio>
              </RadioGroup>
            )}
            <Checkbox checked={destsChosen.includes('lakehouse')} onChange={(e) => setDests((d) => (e.target.checked ? [...new Set([...d, 'lakehouse' as const])] : d.filter((x) => x !== 'lakehouse')))}>Lakehouse</Checkbox>
            {destsChosen.includes('lakehouse') && (
              <SelectField label="Lakehouse engine" required items={engineList.map((e) => ({ id: e.id, label: e.id, description: `${e.tierSize ?? ''} ${e.status ?? ''}`.trim() }))} value={engine ?? null}
                onChange={(k: Key | null) => k && setEngine(String(k))} placeholder={engines === undefined ? 'Loading…' : engineList.length ? 'Choose an engine' : 'No engines'}
                helperText={typeof engines === 'string' ? `Could not list the engines (${engines}).` : 'The engine that holds and searches the copy. Make one on Datasets > New engine.'} />
            )}
          </div>
          <div className="panel stack-xs">
            <Text variant="body-md-semibold">How it copies</Text>
            {draft.copies.map((c) => (
              <div key={c.key} className="stack-xs">
                <Text variant="body-sm-normal">{`${copyLabel(c, !!look?.array)} into ${c.datasetId}: a Search export, in chunks${c.shape === 'split' ? `, one event per ${look?.array?.field} record. Each record keeps its file's time, so every dataset answers over the same records` : ''}.`}</Text>
                {expert && <pre className="mono trial-query">{copyQuery(spec.source, c.shape)}</pre>}
              </div>
            ))}
            {!draft.copies.length && <Text color="subtle">Choose at least one place to copy into.</Text>}
          </div>
        </>
      )}
    </div>,

    // 4. Review and start
    <div className="stack-md" key="s3" data-step-review>
      <TextField label="Name" value={name} placeholder={spec.name} onChange={setName} />
      <ul className="plain-list">
        <li>{`Baseline: ${spec.source.datasetId}${spec.source.kind ? ` (${spec.source.kind})` : ''}, ${fmtTime(spec.earliest, tz).slice(0, 16)} to ${fmtTime(spec.latest, tz).slice(0, 16)}.`}</li>
        {others.map((o) => <li key={o.key}>{`Also searched as it is: ${o.datasetId}${o.kind ? ` (${o.kind})` : ''}${o.from ? `, ${o.from.side} of ${o.from.runName ?? o.from.runId}` : ''}${o.earliest !== undefined ? `, own window ${fmtTime(o.earliest, tz).slice(0, 16)} to ${fmtTime(o.latest!, tz).slice(0, 16)}` : ''}.`}</li>)}
        {draft.copies.map((c) => <li key={c.key}>{`New ${c.dest === 'lake' ? `Lake dataset (${format.toUpperCase()})` : `Lakehouse dataset on ${engine}`}: ${c.datasetId}, ${copyLabel(c, !!look?.array)}, kept 7 days.`}</li>)}
        <li>{`${draft.copies.length ? 'Then a check that every copy holds what the baseline holds, and ' : ''}${searchCount(spec, draft.copies.length)} searches at most on ${draftTargets.length} ${draftTargets.length === 1 ? 'dataset' : 'datasets'} (${spec.tests.length} tests, ${repeats} ${repeats === 1 ? 'round' : 'rounds'}), one at a time.`}</li>
        {Object.keys(spec.windows ?? {}).length > 0 && <li>{`Shorter windows, the same on every dataset: ${Object.entries(spec.windows!).map(([t, w]) => `${testOf(t as BenchTestId, spec).title} reads the ${windowText(w).replace(/^Last/, 'last')}`).join('; ')}. The other searches read the whole window.`}</li>}
        <li>A search that has to wait for compute to spin up is stopped once it has and started again: spin-up is never timed.</li>
        <li>{draft.copies.length ? 'Nothing is deleted by itself: the benchmark page has Delete copies.' : 'It only reads: nothing is written or changed.'}</li>
      </ul>
      {warnings.map((w) => <Alert key={w} appearance="warning" layout="inline">{w}</Alert>)}
      {tried === 3 && problems.length > 0 && <Alert appearance="danger" layout="inline" title="Before you start">{problems.join(' ')}</Alert>}
    </div>,
  ];

  return (
    <>
      <PageHeader breadcrumbs={<PageCrumbs><Breadcrumbs><Breadcrumb href="/benchmarks">Benchmarks</Breadcrumb><Breadcrumb>New benchmark</Breadcrumb></Breadcrumbs></PageCrumbs>}
        actions={<HeaderActions><Button size="sm" variant="tertiary" onClick={() => navigate('/benchmarks/sample')}>See the sample report</Button></HeaderActions>} />
      <div className="content">
        <PageIntro id="newBenchmark" />
        <div className="span-12 stack-md">
          <Stepper aria-label="Benchmark setup">
            {STEPS.map((t, i) => <Step key={t} title={t} variant={tried === i && i === step ? 'blocked' : stepVariant(i)} />)}
          </Stepper>
          {step > 0 && (
            <div className="row-tight" data-bench-back>
              <Text variant="body-sm-normal" color="subtle">Back to:</Text>
              {STEPS.slice(0, step).map((t, i) => <Link key={t} as="button" type="button" onClick={() => goTo(i)}>{`${i + 1}. ${t}`}</Link>)}
            </div>
          )}
          <div className="panel stack-md">
            <div className="row-between">
              <Text as="h2" variant="heading-sm">{`Step ${step + 1} of ${STEPS.length}: ${STEPS[step]}`}</Text>
              <ModeSwitch id="benchmark" label="New benchmark: Easy or Expert" />
            </div>
            {tried0.length > 0 && step < 3 && (
              <div data-step-problems><Alert appearance="danger" layout="inline" title={tried0.length === 1 ? tried0[0]! : 'Before you go on'}>{tried0.length > 1 && <ul className="plain-list">{tried0.map((p) => <li key={p}>{p}</li>)}</ul>}</Alert></div>
            )}
            {body[step]}
          </div>
          <div className="row-between wizard-bar">
            <div><Button variant="secondary" onClick={() => goTo(step - 1)} disabled={step === 0}>Previous</Button></div>
            <div className="row-tight">
              <Button variant="tertiary" onClick={() => navigate('/benchmarks')}>Cancel</Button>
              <Button variant="secondary" onClick={() => setTplSave(true)} disabled={!picks.length}>Save as template…</Button>
              {step < STEPS.length - 1
                ? <Button variant="primary" onClick={next}>Next</Button>
                : <Button variant="primary" onClick={start} pending={starting}>Start benchmark</Button>}
            </div>
          </div>
          {!!looking && <Spinner />}
        </div>
      </div>
      {tplSave && (
        <SaveTemplateModal draft={currentDraft()} step={step} defaultName={name.trim() || spec.name} from={tplFrom}
          onClose={() => setTplSave(false)} onSaved={(t) => { setTplFrom(t); void loadTemplates(); }} />
      )}
      {libOpen && source && (
        <LibSearchModal draft={libOpen} taken={library.map((l) => l.id)} preview={{ datasetId: source, fields, n, seconds: range.latest - range.earliest }}
          onClose={() => setLibOpen(undefined)}
          onSaved={(l) => {
            setLibrary((x) => [...x.filter((y) => y.id !== l.id), l]);
            // An edited copy takes its built-in search's place in the order.
            addTest(libTestId(l.id), l.basedOn);
          }} />
      )}
    </>
  );
}

