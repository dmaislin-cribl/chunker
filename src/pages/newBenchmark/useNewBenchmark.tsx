// 1.3.147: New benchmark's state, effects and handlers (split out of src/pages/NewBenchmarkPage.tsx).
// The page renders the four steps (newBenchmark/steps.tsx) from what this returns; new state goes here.
import { IconButton, Pill, SelectField, Text, TextArea, defineColumns } from '@capra/core';
import { ArrowDown, ArrowUp, EditOutlined, Trash } from '@capra/icons';
import type { Key } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useWizardSteps } from '../../lib/useWizardSteps';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { LakehouseEngine, SearchDataset } from '../../../shared/api';
import { BENCH_TESTS, WINDOW_CHOICES, autoWindows, availableTests, isRecordSearch, testOf, testWindow, benchQuery, benchTargets, builtinTemplate, cardinality, isLibTest, libNeeds, libTestId, newBenchId, runsOn, typeOf, searchCount, specWarnings, usableField, validateSpec, type ArrayMode, type BenchDest, type BenchFields, type BenchShape, type BenchTestId, type Benchmark, type BenchmarkSpec, type BuiltinTestId, type LibSearch } from '../../../shared/bench/benchmark';
import { editsOf } from '../../../shared/bench/benchLibrary';
import { type LibDraft } from '../../components/bench/LibSearchModal';
import { defaultSide, othersOf, picksFromRuns, runSides, sharedWindow, type BenchPick, type RunSide, type RunSides } from '../../../shared/bench/benchRuns';
import { datasetKind } from '../../../shared/sources/datasetKinds';
import { errMsg } from '../../../shared/text';
import type { TimeZoneMode } from '../../../shared/types';
import { datasetsSource } from '../../lib/useAllTime';
import { benchLibrary, startBenchmark } from '../../lib/benchmarks';
import { inspectSource, newBenchmark, type SourceLook } from '../../../shared/bench/benchInspect';
import { api, store } from '../../lib/clients';
import { confirmWarning } from '../../lib/confirm';
import { currentUser } from '../../lib/env';
import { fmtTime, floorToHour, nowSec } from '../../lib/format';
import { useSourceRange } from '../../lib/useSourceRange';
import { QUICK_BUTTONS } from '../../lib/timeRange';
import { draftFromSpec, draftRange, type BenchDraft, type BenchTemplate } from '../../../shared/bench/benchTemplates';
import { benches, benchTemplates } from '../../lib/benchmarks';
import { useAppState } from '../../lib/hooks';
import { useSectionMode } from '../../lib/mode';
import { quiet } from '../../../shared/app/bestEffort';
import { reads } from '../../lib/criblData';
// 1.3.127: the datasets are usually already where they should be: pick them all, then the searches.
// Copies are an optional extra (of the baseline, into new Lake or Lakehouse datasets).

export const STEPS = ['Datasets and time', 'Searches', 'Copies (optional)', 'Review and start'] as const;
export const lookKey = (id: string, w: { earliest: number; latest: number }) => `${id}|${w.earliest}|${w.latest}`;
export const SIDE_TEXT: Record<RunSide, string> = { source: 'Its source', destination: 'Its destination', both: 'Both' };

export type Look = SourceLook;

export type FieldRow = { id: string; name: string; card: string; distinct: string; coverage: string; top: string };

/**
 * New benchmark (1.3.117): pick a source and a window, choose the copies and the searches, start.
 * 1.3.127: pick every dataset to compare (or come from Runs with runs selected, each giving its source
 * or its destination), then the searches; copies are optional.
 */
export function useNewBenchmark() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const runIds = useMemo(() => (params.get('runs') ?? '').split(',').map((x) => x.trim()).filter(Boolean), [params]);
  const { settings } = useAppState();
  // The step flow New run uses too (src/lib/useWizardSteps.ts): a step change lands on the step's header.
  const { step, setStep, tried, setTried, top: stepTop, head: stepHead, goStep } = useWizardSteps({ titles: STEPS, blocked: (k) => stepProblems(k).length > 0, problemCount: (k) => stepProblems(k).length });
  // 1.3.134: Easy keeps the picks and the recommended searches; Expert adds the fields, N, rounds, timeout and format.
  const [benchMode] = useSectionMode('benchmark');
  const expert = benchMode === 'expert';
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
    // 1.3.139: every dataset runs exactly the same query text.
    sameSearch: true,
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
    return d.what;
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
    goStep(k);
  };
  /** On when the step is filled in; else it stays, shows why and focuses the first thing to fix. */
  const next = () => {
    if (!stepProblems(step).length) setTried(undefined);
    goStep(step + 1);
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

  // 1.3.152: with an array, only the record fields the copies lift (usableField).
  const profileItems = (look?.profiles ?? []).filter((p) => p.name !== '_raw' && p.types[0] !== 'object' && p.types[0] !== 'array' && usableField(p.name, look?.array)).map((p) => ({ id: p.name, label: p.name, description: `${cardinality(p)} cardinality, ${p.distinctCapped ? `${p.distinct}+` : p.distinct} values` }));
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

  return { abort, addPicks, addTest, allTime, available, checkAll, chooseSide, copyOn, currentDraft, custom, datasets, deleteTemplate, destsChosen, draft, draftTargets, ds, engine, engineList, engines, expert, fieldColumns, fieldRows, fields, format, goTo, id, libError, libOpen, library, listError, loadError, loadTemplates, look, lookError, looking, makeBaseline, n, name, navigate, next, openTemplate, others, own, ownWindows, pick, pickRows, pickedRow, picker, picks, problems, profileItems, quickKey, range, repeats, restoring, runsError, setCopyOn, setDests, setEngine, setFields, setFormat, setLibOpen, setLibrary, setLooking, setN, setName, setOwnWindows, setPicks, setRepeats, setShapes, setTimeoutMin, setTplFrom, setTplSave, setTz, settings, shapes, sideOf, sides, source, span, spec, start, starting, step, stepHead, stepTop, stepVariant, templates, tests, timeout, top, tplFrom, tplSave, tried, tried0, typeFor, tz, warnings, windows };
}

/** What the steps read. */
export type View = ReturnType<typeof useNewBenchmark>;
