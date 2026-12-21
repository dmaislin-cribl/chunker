import {
  Alert, Breadcrumb, Breadcrumbs, Button, Checkbox, NumberField, PageHeader, Pill, Radio, RadioGroup, SelectField, Spinner, Step, Stepper, Table, Text, TextArea, TextField, defineColumns,
} from '@capra/core';
import type { Key } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { LakehouseEngine, SearchDataset } from '../../shared/api';
import {
  BENCH_TESTS, availableTests, benchQuery, cardinality, copyLabel, copyQuery, newBenchId, typeOf, searchCount, specWarnings, validateSpec,
  type BenchDest, type BenchFields, type BenchShape, type BenchTestId, type Benchmark, type BenchmarkSpec,
} from '../../shared/benchmark';
import { datasetKind } from '../../shared/datasetKinds';
import { errMsg } from '../../shared/text';
import type { TimeZoneMode } from '../../shared/types';
import { PageCrumbs } from '../components/ChunkMascot';
import { HelpHeading } from '../components/HelpTip';
import { TimeRangePicker } from '../components/TimeRangePicker';
import { startBenchmark } from '../lib/benchmarks';
import { inspectSource, newBenchmark, type SourceLook } from '../../shared/benchInspect';
import { api } from '../lib/clients';
import { confirmWarning } from '../lib/confirm';
import { currentUser } from '../lib/env';
import { fmtNum, fmtTime, floorToHour, quickRange } from '../lib/format';
import { useAppState } from '../lib/hooks';

const STEPS = ['Source and time', 'Copies', 'Searches', 'Review and start'] as const;
const nowSec = () => Math.floor(Date.now() / 1000);

type Look = SourceLook;

type FieldRow = { id: string; name: string; card: string; distinct: string; coverage: string; top: string };

/** New benchmark (1.3.117): pick a source and a window, choose the copies and the searches, start. */
export default function NewBenchmarkPage() {
  const navigate = useNavigate();
  const { settings } = useAppState();
  const [step, setStep] = useState(0);
  const [tried, setTried] = useState<number>();
  const tz: TimeZoneMode = settings.defaultTimeZone ?? 'utc';
  const [datasets, setDatasets] = useState<SearchDataset[]>();
  const [listError, setListError] = useState<string>();
  const [engines, setEngines] = useState<LakehouseEngine[] | string>();
  const [source, setSource] = useState<string>();
  const [range, setRange] = useState(() => { const l = floorToHour(nowSec(), tz); return { earliest: l - 3600, latest: l }; });
  const [quickKey, setQuickKey] = useState<string>();
  const [look, setLook] = useState<Look>();
  const [looking, setLooking] = useState(false);
  const [lookError, setLookError] = useState<string>();
  const [shapes, setShapes] = useState<BenchShape[]>(['whole', 'split']);
  const [dests, setDests] = useState<BenchDest[]>(['lake', 'lakehouse']);
  const [format, setFormat] = useState<'json' | 'parquet'>('json');
  const [engine, setEngine] = useState<string>();
  const [fields, setFields] = useState<BenchFields>({});
  const [tests, setTests] = useState<BenchTestId[]>([]);
  const [custom, setCustom] = useState('');
  const [n, setN] = useState(100);
  const [repeats, setRepeats] = useState(1);
  const [timeout, setTimeoutMin] = useState(10);
  const [name, setName] = useState('');
  const [starting, setStarting] = useState(false);
  const abort = useRef<AbortController | undefined>(undefined);
  const id = useMemo(() => newBenchId(), []);

  useEffect(() => {
    api.searchDatasets().then(setDatasets, (e: unknown) => setListError(errMsg(e)));
    api.listEngines().then((l) => {
      const ok = l.filter((e) => !e.deleting);
      setEngines(ok);
      const ready = ok.find((e) => e.status === 'ready') ?? ok[0];
      if (ready) setEngine((cur) => cur ?? ready.id);
    }, (e: unknown) => setEngines(errMsg(e)));
    return () => abort.current?.abort();
  }, []);

  const ds = datasets?.find((d) => d.id === source);
  const sourceItems = (datasets ?? []).filter((d) => !d.view).map((d) => ({ id: d.id, label: d.id, description: datasetKind(d) }));
  const engineList = Array.isArray(engines) ? engines : [];

  const spec: BenchmarkSpec = {
    name: name.trim() || `${source ?? 'Benchmark'} ${fmtTime(range.earliest, tz).slice(0, 16)}`,
    source: { datasetId: source ?? '', ...(ds ? { kind: datasetKind(ds), type: ds.type } : {}), ...(look?.array ? { array: look.array } : {}) },
    earliest: range.earliest,
    latest: range.latest,
    timeZone: tz,
    shapes: look?.array ? shapes : ['whole'],
    dests,
    lake: { lakeId: settings.lakeId, format, searchVersion: 'v2' },
    ...(engine ? { lakehouse: { engineId: engine } } : {}),
    retentionDays: 7,
    tests: tests.filter((t) => t !== 'custom' || custom.trim()),
    fields,
    n,
    repeats,
    timeoutMinutes: timeout,
    ...(custom.trim() ? { custom: custom.trim() } : {}),
  };
  const draft = newBenchmark(spec, 0, undefined, id);
  const problems = validateSpec(spec);
  const warnings = specWarnings(spec);
  const available = availableTests(look?.array, fields, custom);

  async function checkSource() {
    if (!source) return;
    abort.current?.abort();
    const ac = new AbortController();
    abort.current = ac;
    setLooking(true);
    setLookError(undefined);
    setLook(undefined);
    try {
      const done = await inspectSource(api, source, range.earliest, range.latest, {
        signal: ac.signal,
        onSample: (l) => { setFields(l.fields); setTests(l.tests); setLook(l); },
      });
      if (!ac.signal.aborted) setLook(done);
    } catch (e) {
      if (!ac.signal.aborted) setLookError(errMsg(e));
    } finally {
      if (abort.current === ac) setLooking(false);
    }
  }

  // A new source or window needs a new look.
  useEffect(() => { abort.current?.abort(); setLook(undefined); setLooking(false); }, [source, range.earliest, range.latest]);

  const stepProblems = (k: number): string[] => {
    if (k === 0) return [...(!source ? ['Choose the source dataset.'] : []), ...(range.latest <= range.earliest ? ['The window must end after it starts.'] : []), ...(source && !look ? ['Press Check the source: the searches are built from what it finds.'] : []), ...(look && look.rows === 0 ? ['The source has no events in this window. Pick another window.'] : [])];
    if (k === 1) return problems.filter((p) => /Lake|Lakehouse|engine|whole events/.test(p));
    if (k === 2) return problems.filter((p) => /search|Repeats|N must|timeout|own search/i.test(p));
    return problems;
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
    const copies = draft.copies;
    confirmWarning({
      title: 'Start this benchmark?',
      content: (
        <div className="stack-sm">
          <Text>It writes to your workspace:</Text>
          <ul className="plain-list">
            {copies.map((c) => <li key={c.key}>{`A new ${c.dest === 'lake' ? 'Lake' : 'Lakehouse'} dataset ${c.datasetId} (kept 7 days), filled by its own copy run`}</li>)}
            <li>{`${searchCount(spec, copies.length)} searches, one at a time, once the copies are checked`}</li>
          </ul>
          <Text variant="body-sm-normal" color="subtle">Nothing is deleted by itself. Delete the copies from the benchmark when you are done.</Text>
        </div>
      ),
      confirmButtonText: 'Start benchmark',
      onConfirm: async () => {
        setStarting(true);
        try {
          const now = Date.now();
          const b: Benchmark = { ...draft, createdAt: now, updatedAt: now, createdBy: await currentUser().catch(() => undefined) };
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

  const body = [
    // 1. Source and time
    <div className="stack-md" key="s0">
      <Text>Pick what to compare and when. The copies and every search use exactly this window.</Text>
      <SelectField label="Source dataset" required canSearch items={sourceItems} value={source ?? null} onChange={(k: Key | null) => k && setSource(String(k))}
        placeholder={datasets ? 'Choose a dataset' : listError ? 'Could not list datasets' : 'Loading datasets…'}
        helperText={listError ? `Could not list datasets: ${listError}` : 'Any Cribl Search dataset: S3 and other federated datasets, Lake or Lakehouse. It is searched too, as the baseline.'} />
      <TimeRangePicker earliest={range.earliest} latest={range.latest} endsNow={false} tz={tz} nowSec={nowSec} quickKey={quickKey}
        onChange={(r) => { setRange({ earliest: r.earliest, latest: r.endsNow ? floorToHour(nowSec(), tz) : r.latest }); setQuickKey(undefined); }}
        onQuick={(sec, key) => { const r = quickRange(sec, nowSec() - 120, tz); setRange({ earliest: Math.floor(r.earliest / 60) * 60, latest: Math.floor(r.latest / 60) * 60 }); setQuickKey(key); }} />
      <Text variant="body-sm-normal" color="subtle">An hour is plenty to compare; longer windows make longer copies and slower source searches.</Text>
      <div className="row-tight">
        <Button variant="secondary" onClick={() => void checkSource()} disabled={!source || looking} pending={looking}>Check the source</Button>
        {looking && <Button variant="tertiary" onClick={() => { abort.current?.abort(); setLooking(false); }}>Stop</Button>}
      </div>
      {lookError && <Alert appearance="danger" layout="inline" title="Could not read the source">{lookError}</Alert>}
      {look && (
        <div className="panel stack-sm" data-bench-look>
          <HelpHeading as="h3" help="Read from the first events in the window. Cardinality is how many different values a field has in that sample: low ones are good to group by, high ones to look for one value.">What is in the source</HelpHeading>
          <Text>{`${ds ? datasetKind(ds) : 'Dataset'}. ${look.count ? `${fmtNum(look.count.events)} events in the window${look.count.records !== undefined ? `, holding ${fmtNum(look.count.records)} records` : ''}.` : look.countError ? `Could not count the window: ${look.countError}` : 'Counting the window…'} Sampled ${look.rows} events.`}</Text>
          {look.array ? (
            <Alert appearance="info" layout="inline" title={`Each event holds an array of records: ${look.array.field}`}>
              {`About ${look.array.perEvent} records per event${look.array.timeField ? `, each with its own ${look.array.timeField}` : ''}. Next you choose whether the copies keep each event whole, split it into one event per record, or both. The fields below are the records'.`}
            </Alert>
          ) : <Text variant="body-sm-normal" color="subtle">No array of records inside the events: every copy keeps the events as they are.</Text>}
          {fieldRows.length > 0 && <div className="table-scroll"><Table aria-label="Fields in the source" columns={fieldColumns} items={fieldRows} visibleColumns={['name', 'card', 'distinct', 'coverage', 'top']} density="compact" /></div>}
        </div>
      )}
    </div>,

    // 2. Copies
    <div className="stack-md" key="s1">
      <Text>Choose where the window is copied. Each copy is a new dataset, filled by a Chunker run you can follow on Runs, and kept for 7 days.</Text>
      {look?.array && (
        <div className="stack-xs">
          <HelpHeading as="h3" help="Whole: each event stays as it is, with its array inside; searches about the records unroll it every time. Split: one event per record, so searches read the records directly.">{`The ${look.array.field} array`}</HelpHeading>
          <RadioGroup name="bench-shape" aria-label="How to copy the array" value={shapes.length === 2 ? 'both' : shapes[0]} onChange={(e) => setShapes(e.target.value === 'both' ? ['whole', 'split'] : [e.target.value as BenchShape])}>
            <Radio value="whole">{`Keep each event whole (${fmtNum(look.count?.events)} events, the array inside)`}</Radio>
            <Radio value="split">{`One event per record (${fmtNum(look.count?.records)} events)`}</Radio>
            <Radio value="both">Both, to see what splitting gives (recommended)</Radio>
          </RadioGroup>
        </div>
      )}
      <div className="stack-xs">
        <HelpHeading as="h3" help="Cribl Lake keeps the data as files in object storage, searched by Cribl Search. Lakehouse keeps it on an engine that stays running, for fast repeated searches.">Copy into</HelpHeading>
        <Checkbox checked={dests.includes('lake')} onChange={(e) => setDests((d) => (e.target.checked ? [...new Set([...d, 'lake' as const])] : d.filter((x) => x !== 'lake')))}>Cribl Lake</Checkbox>
        {dests.includes('lake') && (
          <RadioGroup name="bench-format" aria-label="Lake format" layout="horizontal" value={format} onChange={(e) => setFormat(e.target.value as 'json' | 'parquet')}>
            <Radio value="json">JSON</Radio>
            <Radio value="parquet">Parquet (columns: reads only the fields a search needs)</Radio>
          </RadioGroup>
        )}
        <Checkbox checked={dests.includes('lakehouse')} onChange={(e) => setDests((d) => (e.target.checked ? [...new Set([...d, 'lakehouse' as const])] : d.filter((x) => x !== 'lakehouse')))}>Lakehouse</Checkbox>
        {dests.includes('lakehouse') && (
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
            <pre className="mono trial-query">{copyQuery(spec.source, c.shape)}</pre>
          </div>
        ))}
        {!draft.copies.length && <Text color="subtle">Choose at least one place to copy into.</Text>}
      </div>
    </div>,

    // 3. Searches
    <div className="stack-md" key="s2">
      <Text>Each search runs on the source and on every copy, one at a time, over the same window. Each has a plain title, what it shows, and the query behind it.</Text>
      {look?.array && <Alert appearance="info" layout="inline" title="Record questions">{`Searches marked "records" ask about the ${look.array.field} records. Datasets that keep whole events unroll the array first; split copies read records directly. That difference is part of what the benchmark shows.`}</Alert>}
      <div className="panel stack-sm">
        <HelpHeading as="h3" help="Suggested from the sample: group by a field with few values, look for one value of a field with many. Change them to fields your team searches.">Fields the searches use</HelpHeading>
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
      <div className="stack-sm">
        {BENCH_TESTS.filter((t) => !t.arrayOnly || look?.array).map((t) => {
          const can = available.some((a) => a.id === t.id) || t.id === 'custom';
          let q = '';
          try { q = can && source ? benchQuery(draft, t.id, 'source') : ''; } catch { q = ''; }
          return (
            <div key={t.id} className="bench-test stack-xs">
              <Checkbox checked={tests.includes(t.id)} disabled={!can} onChange={(e) => setTests((x) => (e.target.checked ? [...x.filter((y) => y !== t.id), t.id] : x.filter((y) => y !== t.id)))}>
                {`${t.title}${t.records && look?.array ? ' (records)' : ''}`}
              </Checkbox>
              <Text variant="body-sm-normal" color="subtle">{can ? t.what : `${t.what} Needs a field chosen above.`}</Text>
              {t.id === 'custom' && tests.includes('custom') && <TextArea label="Stages after the dataset" autoSize={{ minRows: 1, maxRows: 4 }} value={custom} onChange={setCustom} placeholder="| summarize count() by eventSource" />}
              {q && tests.includes(t.id) && <pre className="mono trial-query">{q}</pre>}
            </div>
          );
        })}
      </div>
      <div className="grid-3">
        <NumberField label="N (rows to show)" min={1} max={10_000} value={n} onChange={(v) => setN(Number.isFinite(v) ? Math.round(v) : 100)} />
        <NumberField label="Rounds" min={1} max={10} value={repeats} onChange={(v) => setRepeats(Number.isFinite(v) ? Math.round(v) : 1)} helperText="1 to start. More rounds show warm versus cold, and you can add them later." />
        <NumberField label="Timeout per search (minutes)" min={1} max={60} value={timeout} onChange={(v) => setTimeoutMin(Number.isFinite(v) ? Math.round(v) : 10)} />
      </div>
    </div>,

    // 4. Review and start
    <div className="stack-md" key="s3" data-step-review>
      <TextField label="Name" value={name} placeholder={spec.name} onChange={setName} />
      <ul className="plain-list">
        <li>{`Source: ${spec.source.datasetId}${spec.source.kind ? ` (${spec.source.kind})` : ''}, ${fmtTime(spec.earliest, tz).slice(0, 16)} to ${fmtTime(spec.latest, tz).slice(0, 16)}.`}</li>
        {draft.copies.map((c) => <li key={c.key}>{`New ${c.dest === 'lake' ? `Lake dataset (${format.toUpperCase()})` : `Lakehouse dataset on ${engine}`}: ${c.datasetId}, ${copyLabel(c, !!look?.array)}, kept 7 days.`}</li>)}
        <li>{`Then a check that every copy holds what the source holds, and ${searchCount(spec, draft.copies.length)} searches: ${spec.tests.length} tests × ${draft.copies.length + 1} datasets × ${repeats} ${repeats === 1 ? 'round' : 'rounds'}, one at a time.`}</li>
        <li>Nothing is deleted by itself: the benchmark page has Delete copies.</li>
      </ul>
      {warnings.map((w) => <Alert key={w} appearance="warning" layout="inline">{w}</Alert>)}
      {tried === 3 && problems.length > 0 && <Alert appearance="danger" layout="inline" title="Before you start">{problems.join(' ')}</Alert>}
    </div>,
  ];

  return (
    <>
      <PageHeader breadcrumbs={<PageCrumbs><Breadcrumbs><Breadcrumb href="/benchmarks">Benchmarks</Breadcrumb><Breadcrumb>New benchmark</Breadcrumb></Breadcrumbs></PageCrumbs>} />
      <div className="content">
        <div className="span-12 stack-md">
          <Stepper aria-label="Benchmark setup">
            {STEPS.map((t, i) => <Step key={t} title={t} variant={tried === i && i === step ? 'blocked' : stepVariant(i)} />)}
          </Stepper>
          <div className="panel stack-md">
            <Text as="h2" variant="heading-sm">{`Step ${step + 1} of ${STEPS.length}: ${STEPS[step]}`}</Text>
            {tried0.length > 0 && step < 3 && (
              <div data-step-problems><Alert appearance="danger" layout="inline" title={tried0.length === 1 ? tried0[0]! : 'Before you go on'}>{tried0.length > 1 && <ul className="plain-list">{tried0.map((p) => <li key={p}>{p}</li>)}</ul>}</Alert></div>
            )}
            {body[step]}
          </div>
          <div className="row-between wizard-bar">
            <div>{step > 0 && <Button variant="secondary" onClick={() => setStep((s) => s - 1)}>Previous</Button>}</div>
            <div className="row-tight">
              <Button variant="tertiary" onClick={() => navigate('/benchmarks')}>Cancel</Button>
              {step < STEPS.length - 1
                ? <Button variant="primary" onClick={next}>Next</Button>
                : <Button variant="primary" onClick={start} pending={starting}>Start benchmark</Button>}
            </div>
          </div>
          {looking && <Spinner />}
        </div>
      </div>
    </>
  );
}

