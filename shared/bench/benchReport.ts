// The report model: dataset facts, the scorecard and everything the three levels show.
// Split out of shared/bench/benchmark.ts (1.3.145), which re-exports every module.
import { fmtBytes, numText } from '../text.js';
import type { Benchmark, BenchmarkSpec, BenchNote, BenchTarget, BenchTestId, CountCheck, RecordArray, StoredShape } from './benchModel.js';
import { benchTargets, copyLabel, DEST_LABEL, otherLabel, sameWindow } from './benchNames.js';
import { type BenchTest, isRecordSearch, testOf } from './benchTests.js';
import { recordTotal } from './benchCopy.js';
import { type AnswerCheck, answersAgree, type TargetResult, targetResults, type TestRow, testRows } from './benchScore.js';
import { fmtMs, fmtTimes, headline, recordMethod, speedWords, windowsMethod } from './benchWords.js';

// ---- The report ----------------------------------------------------------------------------------

/** 1.3.128: said first in every level and export of the sample report. */
export const SAMPLE_CAVEAT = 'Sample report: the numbers are illustrative, modelled on a typical run of these searches, not measured in your workspace. Start a benchmark to measure your own data.';

/** 1.3.139: one dataset of the comparison, for the executive summary. */
export interface DatasetFact {
  key: string;
  label: string;
  datasetId: string;
  /** What it is: the dataset's kind, or the copy's destination. */
  kind?: string;
  role: BenchTarget['role'];
  stored: StoredShape;
  /** How its events hold the data, in words. */
  shape: string;
  events?: number;
  storedBytes?: number;
  /** Average size of one event: stored bytes ÷ events, else from what the searches read (about). */
  bytesPerEvent?: number;
  bytesFrom?: 'stored' | 'read';
  /** Records in one event (whole events: the sample's average). */
  recordsPerEvent?: number;
}

/** The datasets compared: kind, how they hold the data, events in the window, size and size of one event. */
export function datasetFacts(b: Pick<Benchmark, 'spec' | 'copies' | 'execs' | 'checks' | 'env'>): DatasetFact[] {
  const s = b.spec;
  const a = s.source.array;
  return benchTargets(b).filter((t) => !t.arrays || !t.variantOf).map((t): DatasetFact => {
    const check = b.checks.find((c) => c.key === (t.variantOf ?? t.key));
    const copy = b.copies.find((c) => c.key === t.key);
    const other = s.others?.find((o) => o.key === t.key);
    const kind = t.role === 'source' ? s.source.kind : t.role === 'other' ? other?.kind : DEST_LABEL[t.role];
    const shape = t.stored === 'whole' && a ? `whole events, each with a ${a.field} array (about ${a.perEvent} records)`
      : t.stored === 'split' ? 'one event per record (unrolled by the benchmark\'s copy)'
      : a && t.role === 'other' ? `one record per event (already unrolled before it landed, no ${a.field} array)`
      : 'events as stored';
    const storedBytes = t.role === 'source' ? b.env.sourceBytes : copy?.bytes;
    const events = check?.events;
    let bytesPerEvent: number | undefined;
    let bytesFrom: DatasetFact['bytesFrom'];
    if (storedBytes && events) { bytesPerEvent = storedBytes / events; bytesFrom = 'stored'; } else {
      const ratios = b.execs.filter((e) => e.target === t.key && e.status === 'done' && (e.events ?? 0) > 0 && (e.bytes ?? 0) > 0).map((e) => e.bytes! / e.events!);
      if (ratios.length) { bytesPerEvent = Math.max(...ratios); bytesFrom = 'read'; }
    }
    return {
      key: t.key, label: t.label, datasetId: t.datasetId, role: t.role, stored: t.stored, shape,
      ...(kind ? { kind } : {}),
      ...(events !== undefined ? { events } : {}),
      ...(storedBytes ? { storedBytes } : {}),
      ...(bytesPerEvent ? { bytesPerEvent, bytesFrom } : {}),
      ...(a ? { recordsPerEvent: t.stored === 'whole' ? a.perEvent : 1 } : {}),
    };
  });
}

export const aboutBytes = (f: DatasetFact) => `${f.bytesFrom === 'read' ? 'about ' : ''}${fmtBytes(Math.round(f.bytesPerEvent!))}`;

/**
 * 1.3.139: one event holding an array of records against the already unrolled events: their sizes and
 * how many events the window holds in each. Empty without an array, or with nothing unrolled to compare.
 */
export function sizeComparison(facts: DatasetFact[], array: RecordArray | undefined): string[] {
  if (!array) return [];
  const whole = facts.filter((f) => f.stored === 'whole');
  const flat = facts.filter((f) => f.stored !== 'whole');
  const w = whole.find((f) => f.bytesPerEvent) ?? whole[0];
  if (!w || !flat.length) return [];
  const out = [`One event in ${w.label} holds a ${array.field} array of about ${array.perEvent} records (from the sample)${w.bytesPerEvent ? ` and is ${aboutBytes(w)} on average` : ''}.`];
  for (const f of flat) {
    const how = f.stored === 'split' ? 'as the benchmark\'s copy unrolled it' : 'as it was unrolled before it landed';
    const size = f.bytesPerEvent ? ` is ${aboutBytes(f)}` : '';
    const ratio = w.bytesPerEvent && f.bytesPerEvent ? `: one whole event is ${fmtTimes(w.bytesPerEvent / f.bytesPerEvent)} the size of one of these` : '';
    const count = w.events && f.events !== undefined ? ` Over the window it holds ${numText(f.events)} events where ${w.label} holds ${numText(w.events)}${f.events > w.events ? ` (${fmtTimes(f.events / w.events)} as many), so its counts are higher by design` : ''}.` : '';
    if (size || count) out.push(`An event in ${f.label}, one record per event ${how},${size || ' holds one record'}${ratio}.${count}`);
  }
  if (out.length > 1 && facts.some((f) => f.bytesFrom === 'read')) out.push('Sizes marked about come from what the searches read (bytes ÷ events), where the stored size isn\'t known.');
  return out.length > 1 ? out : [];
}

/** 1.3.139: the datasets compared in a few sentences: the baseline, then the others grouped by how they hold the data. */
export function datasetsSummary(facts: DatasetFact[], s: Pick<BenchmarkSpec, 'sameSearch'>, same: boolean): string {
  const facts1 = (f: DatasetFact) => [f.events !== undefined ? `${numText(f.events)} events in the window` : undefined, f.storedBytes ? `${fmtBytes(f.storedBytes)} stored` : undefined].filter(Boolean).join(', ');
  const name = (f: DatasetFact) => `${f.label}${f.kind && !f.label.includes(f.kind) ? ` (${f.kind})` : ''}`;
  const [base, ...rest] = facts;
  if (!base) return '';
  const out = [`${facts.length} ${facts.length === 1 ? 'dataset was' : 'datasets were'} compared${same ? ' over the same window' : ''}, with ${s.sameSearch ? 'exactly the same searches on each' : 'the same questions on each'}.`];
  out.push(`The baseline, ${base.datasetId}${base.kind ? ` (${base.kind})` : ''}, holds ${base.shape}${facts1(base) ? `: ${facts1(base)}` : ''}.`);
  const groups = new Map<string, DatasetFact[]>();
  for (const f of rest) groups.set(f.shape, [...(groups.get(f.shape) ?? []), f]);
  for (const [shape, g] of groups) {
    const one = new Set(g.map((f) => f.events)).size === 1 && g[0]!.events !== undefined;
    const list = g.length === 1 ? name(g[0]!) : `${g.slice(0, -1).map(name).join(', ')} and ${name(g.at(-1)!)}`;
    out.push(`${list} ${g.length === 1 ? 'holds' : 'hold'} ${shape}${one ? `: ${numText(g[0]!.events)} events in the window${g.length > 1 ? ' each' : ''}` : ''}${!one && g.some((f) => f.events !== undefined) ? ` (${g.map((f) => `${f.label} ${numText(f.events)}`).join(', ')} events)` : ''}.`);
  }
  return out.join(' ');
}

export interface ReportModel {
  title: string;
  window: string;
  /** 1.3.139: the executive summary someone wrote. */
  note?: BenchNote;
  /** 1.3.139: the datasets compared, and one event with an array against the unrolled ones. */
  datasets: DatasetFact[];
  datasetsText: string;
  sizes: string[];
  headline?: string;
  heroes: Array<{ label: string; value: string; detail: string }>;
  executive: string[];
  caveats: string[];
  targets: TargetResult[];
  tests: Array<{ test: BenchTest; row: TestRow; sentence: string; agree?: AnswerCheck; comment?: BenchNote }>;
  copies: Array<{ label: string; datasetId: string; events?: number; copyMs?: number; bytes?: number; check?: CountCheck }>;
  method: string[];
  env: string[];
  /** 1.3.127: every dataset against every test, the ranking and the verdict. */
  scorecard: Scorecard;
}

export interface ScoreCell {
  target: string;
  /** Median search time, or why there is none. */
  text: string;
  /** Against the baseline ("3.1× faster"). */
  sub?: string;
  ms?: number;
  /** The fastest dataset for this test. */
  best?: boolean;
  na?: boolean;
  /** 1.3.128: no search yet, but one can be run. */
  missing?: boolean;
  failed?: boolean;
  /** 1.3.128: a short note under the time (Records as arrays repeating another dataset's search). */
  note?: string;
}

export interface Scorecard {
  columns: Array<{ key: string; label: string; datasetId: string; kind: string }>;
  rows: Array<{ test: BenchTestId; title: string; records?: boolean; cells: ScoreCell[] }>;
  /** Rows under the tests: typical speedup, fastest on, total time, failed. */
  summary: Array<{ label: string; cells: string[] }>;
  ranking: Array<{ rank: number; key: string; label: string; speedup?: number; wins: number; tests: number; totalMs?: number }>;
  verdict?: string;
}

/** What a dataset is in the benchmark, for the scorecard's column heads. */
export function targetKind(t: BenchTarget, spec?: Pick<BenchmarkSpec, 'sameSearch' | 'source'>): string {
  const base = t.role === 'source' ? 'Baseline' : t.role === 'other' ? (t.from ? `Run ${t.from.side}` : 'Dataset') : `Copy (${DEST_LABEL[t.role]})`;
  if (spec?.sameSearch) return t.stored === 'whole' ? `${base}, whole events (${spec.source.array?.field ?? 'arrays'} arrays)` : t.stored === 'split' ? `${base}, one event per record` : base;
  return t.arrays ? `${base}, Records as arrays` : t.stored === 'whole' ? `${base}, mv-expand` : t.stored === 'split' ? `${base}, one event per record` : base;
}

/** The comparison table: every dataset against every test, fastest marked, then the totals and the ranking. */
export function scorecard(b: Pick<Benchmark, 'spec' | 'copies' | 'execs'>, rows = testRows(b), res = targetResults(b, rows)): Scorecard {
  const targets = benchTargets(b);
  const columns = targets.map((t) => ({ key: t.key, label: t.label, datasetId: t.datasetId, kind: targetKind(t, b.spec) }));
  const outRows = rows.map((r) => {
    const def = testOf(r.test, b.spec);
    return {
      test: r.test,
      title: def.title,
      ...(b.spec.source.array && isRecordSearch(r.test, b.spec) ? { records: true } : {}),
      cells: targets.map((t): ScoreCell => {
        const c = r.cells.find((x) => x.target === t.key);
        if (!c || c.na) return c?.missing ? { target: t.key, text: 'not run yet', na: true, missing: true } : { target: t.key, text: 'left out', na: true };
        const note = c.sameAs ? `same search as ${label(targets, c.sameAs)}` : undefined;
        if (c.runMs === undefined) return c.failed ? { target: t.key, text: c.error && c.error.length < 40 ? c.error : 'failed', failed: true } : { target: t.key, text: '—' };
        return {
          target: t.key,
          text: fmtMs(c.runMs),
          ms: c.runMs,
          ...(note ? { note } : {}),
          ...(t.key !== 'source' && c.speedup !== undefined ? { sub: speedWords(c.speedup) } : t.key === 'source' ? { sub: 'baseline' } : {}),
          ...(r.fastest === t.key && r.cells.filter((x) => x.runMs !== undefined).length > 1 ? { best: true } : {}),
        };
      }),
    };
  });
  const by = new Map(res.map((x) => [x.target.key, x]));
  const summary = [
    { label: 'Typical search vs the baseline (geometric mean)', cells: targets.map((t) => (t.key === 'source' ? 'baseline' : speedWords(by.get(t.key)?.speedup))) },
    { label: 'Fastest on', cells: targets.map((t) => { const x = by.get(t.key); return x ? `${x.wins} of ${rows.length}` : '—'; }) },
    { label: 'Total of the medians', cells: targets.map((t) => { const x = by.get(t.key); return x?.totalMs === undefined ? '—' : `${fmtMs(x.totalMs)}${x.tests < rows.length ? ` (${x.tests} ${x.tests === 1 ? 'test' : 'tests'})` : ''}`; }) },
    { label: 'Failed or timed out', cells: targets.map((t) => String(by.get(t.key)?.failed ?? 0)) },
  ];
  const ranked = [...res].filter((x) => x.tests > 0).sort((a, z) => (z.speedup ?? 0) - (a.speedup ?? 0) || z.wins - a.wins);
  const ranking = ranked.map((x, i) => ({ rank: i + 1, key: x.target.key, label: x.target.label, ...(x.speedup !== undefined ? { speedup: x.speedup } : {}), wins: x.wins, tests: x.tests, ...(x.totalMs !== undefined ? { totalMs: x.totalMs } : {}) }));
  const top = ranking[0];
  const verdict = !top || ranking.length < 2 ? undefined
    : top.key === 'source'
      ? `The baseline, ${b.spec.source.datasetId}, was the fastest overall: no other dataset beat it on a typical search. It was fastest on ${top.wins} of ${rows.length} tests.`
      : `${top.label} was the fastest overall: ${speedWords(top.speedup)} than the baseline on a typical search, and fastest on ${top.wins} of ${rows.length} tests.`;
  return { columns, rows: outRows, summary, ranking, ...(verdict ? { verdict } : {}) };
}

export const label = (targets: BenchTarget[], key: string) => targets.find((t) => t.key === key)?.label ?? key;

function testSentence(row: TestRow, targets: BenchTarget[]): string {
  const baseWord = targets.some((t) => t.role === 'other') ? 'the baseline' : 'the source';
  const ok = row.cells.filter((c) => c.runMs !== undefined);
  const failed = row.cells.filter((c) => c.runMs === undefined && c.failed > 0);
  const fail = failed.length ? ` ${failed.map((c) => `${label(targets, c.target)}: ${c.error ?? 'failed'}`).join('; ')}.` : '';
  if (!ok.length) return `No dataset finished this search.${fail}`;
  const fastest = ok.reduce((a, c) => (c.runMs! < a.runMs! ? c : a));
  const base = row.cells.find((c) => c.target === 'source');
  const vs = fastest.target !== 'source' && base?.runMs ? `, ${speedWords(fastest.speedup)} than ${baseWord} (${fmtMs(base.runMs)})` : '';
  return `${label(targets, fastest.target)} answered fastest in ${fmtMs(fastest.runMs)}${vs}.${fail}`;
}

/** Everything the three levels show, in one place, for the page and every export. */
export function reportModel(b: Benchmark, fmtTime: (sec: number) => string = (s) => new Date(s * 1000).toISOString().slice(0, 16).replace('T', ' ')): ReportModel {
  const targets = benchTargets(b);
  const rows = testRows(b);
  const res = targetResults(b, rows);
  const agree = answersAgree(b);
  const s = b.spec;
  const arr = s.source.array;
  const copies = res.filter((r) => r.target.key !== 'source' && r.speedup !== undefined);
  const best = [...copies].sort((a, z) => (z.speedup ?? 0) - (a.speedup ?? 0))[0];
  const searches = b.execs.filter((e) => e.status === 'done').length;
  const failed = b.execs.filter((e) => e.status === 'failed' || e.status === 'timeout').length;
  const hours = (s.latest - s.earliest) / 3600;
  const window = `${fmtTime(s.earliest)} to ${fmtTime(s.latest)}${s.timeZone === 'local' ? ' (local time)' : ' UTC'}, ${hours < 1 ? `${Math.round(hours * 60)} minutes` : `${+hours.toFixed(1)} ${+hours.toFixed(1) === 1 ? 'hour' : 'hours'}`}`;
  const src = b.checks.find((c) => c.key === 'source');
  // 1.3.139: the records in the source, counted or (about) from the sample; never "0 records" for events.
  const srcRecords = src?.events ? (src.records ? src.records : recordTotal({ events: src.events }, arr)) : undefined;
  const srcRecordsAbout = !src?.records || !!src.recordsAbout;
  const facts = datasetFacts(b);

  const heroes: ReportModel['heroes'] = [];
  const others = s.others ?? [];
  const baseWord = others.length ? 'the baseline' : 'the source';
  if (best) heroes.push({ label: b.copies.length && !others.length ? 'Fastest copy' : 'Fastest dataset', value: speedWords(best.speedup), detail: `${best.target.label}, against ${baseWord}, typical search` });
  const wins = [...res].sort((a, z) => z.wins - a.wins)[0];
  if (wins && wins.wins) heroes.push({ label: 'Fastest most often', value: wins.target.label, detail: `Fastest on ${wins.wins} of ${rows.length} searches` });
  heroes.push({ label: 'Searches timed', value: numText(searches), detail: `${s.tests.length} tests on ${targets.length} datasets${s.repeats > 1 ? `, ${s.repeats} rounds` : ''}${failed ? `; ${failed} failed` : ''}` });

  const executive: string[] = [];
  if (best?.speedup !== undefined) {
    executive.push(others.length
      ? `The same questions came back ${speedWords(best.speedup)} from ${best.target.label} than from the baseline, ${s.source.datasetId}${s.source.kind ? ` (${s.source.kind})` : ''}.`
      : `The same questions, asked of the same ${window.split(', ').pop()} of ${s.source.datasetId}, came back ${speedWords(best.speedup)} from ${best.target.label} than from the source${s.source.kind ? ` (${s.source.kind})` : ''}.`);
    executive.push('Faster answers mean shorter investigations and dashboards that load while people wait, and less compute spent per question.');
  } else {
    executive.push('The searches have not finished on enough datasets to compare yet.');
  }
  const split = res.find((r) => r.target.stored === 'split');
  const whole = res.find((r) => r.target.stored === 'whole' && r.target.key !== 'source');
  if (arr && split?.sharedMs && whole?.sharedMs) {
    executive.push(`Splitting each ${arr.field} array into one event per record made the searches every dataset finished ${speedWords(whole.sharedMs / split.sharedMs)} overall: whole events must be unrolled on every search.`);
  }
  for (const r of copies) if (r.target.key !== best?.target.key) executive.push(`${r.target.label}: ${speedWords(r.speedup)} than ${baseWord}.`);

  const caveats: string[] = [
    ...(b.sample ? [SAMPLE_CAVEAT] : []),
    `One window, ${s.repeats === 1 ? 'one round' : `${s.repeats} rounds`}: results depend on the data, the window and what else Cribl was running. Run the searches again to add rounds.`,
  ];
  if (others.length) caveats.push(`${others.length} ${others.length === 1 ? 'dataset was' : 'datasets were'} searched as ${others.length === 1 ? 'it is' : 'they are'}: ${others.length === 1 ? 'it holds' : 'they hold'} other data than the baseline, so the times compare how fast each answers, not the same events.`);
  if (!sameWindow(b)) caveats.push('Not every dataset was searched over the same window (each run\'s own range): more data takes longer, so compare the bytes and events read too.');
  if (b.searchAnyway) caveats.push('Searched anyway: at least one dataset didn\'t hold what it should when the searches started (a copy short of the source, or nothing in the window), so its answers and times can differ.');
  const emptyOthers = others.filter((o) => b.checks.some((c) => c.key === o.key && c.events === 0));
  if (emptyOthers.length) caveats.push(`${emptyOthers.map((o) => otherLabel(o)).join(', ')} held no events in the window, so ${emptyOthers.length === 1 ? 'its times are' : 'their times are'} for searching nothing: don't read ${emptyOthers.length === 1 ? 'it' : 'them'} as faster.`);
  const disagree = agree.filter((a) => !a.agree);
  if (disagree.length) caveats.push(`Answers differed for ${disagree.map((a) => testOf(a.test, s).title).join(', ')}: see the Expert level.`);
  const busy = b.execs.filter((e) => (e.others ?? 0) > 0).length;
  if (busy) caveats.push(`${busy} of the searches ran while other searches were running in Cribl Search; times can be higher for those.`);

  const copyRows = b.copies.map((c) => ({ label: copyLabel(c, !!arr && new Set(b.copies.map((x) => x.shape)).size > 1), datasetId: c.datasetId, events: c.events, copyMs: c.copyMs, bytes: c.bytes, check: b.checks.find((x) => x.key === c.key) }));

  const method = [
    sameWindow(b)
      ? `Window: ${window}. Every dataset was searched over exactly this window (A narrow slice: its last tenth).`
      : `Window: ${window}, except where a dataset's own window is listed under Environment (its run's range). A narrow slice reads the last tenth of each.`,
    ...(others.length ? [`Searched as they are (no copy, no count check): ${others.map((o) => otherLabel(o)).join('; ')}. The fields and tests come from the baseline.`] : []),
    ...(b.copies.length ? [] : ['No copies were made.']),
    `Copies: one Chunker run per copy (Search export, chunked like any run${arr ? `; split copies unroll ${arr.field} so each record is one event and keeps its file's _time` : ''}).`,
    'Verify: searches start only once each copy holds what the source holds (whole copies: the same events; split copies: one event per record).',
    'One search at a time. Each round runs every test on every dataset, and the order of datasets rotates each round.',
    'Search time is Cribl\'s own: from the job starting to completing. Waiting for compute (provisioning, queue) is shown apart and not counted.',
    `Spin-up: a search that had to wait for compute (Cribl provisioning it, or more than 10 s before it started) was stopped once compute was up and started again, up to twice, so spin-up is never in a time.${b.execs.some((e) => e.restarts) ? ` ${b.execs.filter((e) => e.restarts).length} searches were started again.` : ''}`,
    arr ? recordMethod(s) : 'The source has no array of records: every dataset holds the same events.',
    ...windowsMethod(s),
    'Speedup = the source\'s median search time ÷ the dataset\'s, per test; the overall figure is the geometric mean over the tests both finished.',
    'A failed or timed-out search is recorded as failed, never as a time.',
  ];
  const env = [
    `Source: ${s.source.datasetId}${s.source.kind ? ` (${s.source.kind})` : ''}${src?.events !== undefined ? `, ${numText(src.events)} events${srcRecords ? ` holding ${srcRecordsAbout ? 'about ' : ''}${numText(srcRecords)} records` : ''} in the window` : ''}${b.env.sourceBytes ? `, ${fmtBytes(b.env.sourceBytes)} stored` : ''}.`,
    ...others.map((o) => {
      const c = b.checks.find((x) => x.key === o.key);
      const own = o.earliest !== undefined && o.latest !== undefined && (o.earliest !== s.earliest || o.latest !== s.latest);
      return `${otherLabel(o)}${o.kind ? ` (${o.kind})` : ''}${own ? `, own window ${fmtTime(o.earliest!)} to ${fmtTime(o.latest!)}` : ''}${c?.events !== undefined ? `, ${numText(c.events)} events in the window` : ''}.`;
    }),
    ...(s.dests.includes('lake') ? [`Cribl Lake: ${s.lake?.lakeId ?? 'default'}, ${(b.env.lake?.format ?? s.lake?.format ?? 'json').toUpperCase()}${b.env.lake?.searchVersion ?? s.lake?.searchVersion ? `, Search ${b.env.lake?.searchVersion ?? s.lake?.searchVersion}` : ''}.`] : []),
    ...(s.dests.includes('lakehouse') ? [`Lakehouse engine: ${b.env.engine?.id ?? s.lakehouse?.engineId}${b.env.engine?.size ? ` (${b.env.engine.size})` : ''}.`] : []),
    `Tests: ${s.tests.length}; rounds: ${s.repeats}; N = ${s.n}; timeout ${s.timeoutMinutes} minutes per search.`,
    ...(arr ? [`Records: ${arr.field}, about ${arr.perEvent} per event${arr.timeField ? `; each record's own time is in ${arr.timeField}` : ''}.`] : []),
  ];

  const datasetsText = datasetsSummary(facts, s, sameWindow(b));
  return {
    title: b.name,
    window,
    ...(b.note?.text.trim() ? { note: b.note } : {}),
    datasets: facts,
    datasetsText,
    sizes: sizeComparison(facts, arr),
    ...(headline(b) ? { headline: headline(b) } : {}),
    heroes,
    executive,
    caveats,
    targets: res,
    tests: rows.map((row) => {
      const t = testOf(row.test, s);
      const comment = b.testNotes?.[row.test];
      return { test: t, row, sentence: testSentence(row, targets), agree: agree.find((a) => a.test === row.test), ...(comment?.text.trim() ? { comment } : {}) };
    }),
    copies: copyRows,
    method,
    env,
    scorecard: scorecard(b, rows, res),
  };
}
