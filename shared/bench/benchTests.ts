// The tests: built-in searches, the library, search windows, and what is still to run.
// Split out of shared/bench/benchmark.ts (1.3.145), which re-exports every module.
import { kqlString } from '../plan/query.js';
import { durationText } from '../text.js';
import type { BenchExec, BenchFields, Benchmark, BenchmarkSpec, BenchTarget, BenchTestId, BuiltinTestId, LibSearch, RecordArray, StoredShape } from './benchModel.js';
import { benchTargets, targetWindow } from './benchNames.js';
import { IDENT, type ValueType } from './benchSource.js';

// ---- The tests -----------------------------------------------------------------------------------

export interface QueryCtx {
  dataset: string;
  stored: StoredShape;
  array?: RecordArray;
  fields: BenchFields;
  n: number;
  /** The window's length in seconds (for the timechart's bin). */
  seconds: number;
  custom?: string;
  /** 1.3.127: read the Records array as it is (no mv-expand) for the record questions. */
  arrays?: boolean;
}

/** Which datasets must agree on the answer: all of them, or those that store the data the same way. */
export type Compare = 'all' | 'stored' | 'none';

export interface BenchTest {
  id: BenchTestId;
  title: string;
  /** One sentence: what it shows. */
  what: string;
  /** What makes one dataset faster for it (Intermediate level). */
  why: string;
  compare: Compare;
  /** Off unless chosen. */
  optional?: boolean;
  /** Only with an array of records. */
  arrayOnly?: boolean;
  /** Fields it needs (a test without them is left out). */
  needs?: Array<keyof BenchFields>;
  /** Asks about the records: whole events unroll the array first. */
  records?: boolean;
  query: (c: QueryCtx) => string;
  /** 1.3.127: the same question asked of the Records array as it is, without mv-expand (proven live). */
  arrayQuery?: (c: QueryCtx) => string;
  /** What the Records-as-arrays answer counts, when it differs from the question. */
  arrayWhat?: string;
  /** 1.3.128: from the library (run as written on every dataset). */
  library?: LibSearch;
}

// 1.3.152: a backslash is escaped too, or a name ending in one broke out of the quotes.
export const ref = (name: string) => (IDENT.test(name) ? name : `['${name.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}']`);
const ds = (c: QueryCtx) => `dataset=${kqlString(c.dataset)}`;
const needleOf = (c: QueryCtx) => c.fields.needle!;
/** A value as KQL: a boolean or number field compared with a string ("true") matches nothing. */
export function kqlValue(v: { value: string; type?: ValueType }): string {
  const t = v.value.trim();
  if (v.type === 'boolean' && /^(true|false)$/i.test(t)) return t.toLowerCase();
  if (v.type === 'number') { const n = plainNumber(t); if (n !== undefined) return n; }
  return kqlString(v.value);
}

/**
 * 1.3.152: a number as a plain decimal literal, never an exponent (Cribl KQL refuses `1e-7` and `1e3`;
 * JavaScript prints small and large numbers that way). Undefined when the text isn't a finite number
 * or needs more than 20 decimals (the caller quotes it then).
 */
export function plainNumber(text: string): string | undefined {
  const t = text.trim();
  if (/^-?\d+(\.\d+)?$/.test(t)) return t;
  if (!/^-?(\d+(\.\d*)?|\.\d+)e[+-]?\d+$/i.test(t)) return undefined;
  const m = /^(-?)(\d*)\.?(\d*)e([+-]?\d+)$/i.exec(t)!;
  const [, sign, int, frac, expText] = m;
  const exp = Number(expText);
  let digits = `${int}${frac}`.replace(/^0+(?=\d)/, '');
  let point = int.replace(/^0+/, '').length + exp;
  if (int.replace(/^0+/, '') === '') { const lead = frac.match(/^0*/)![0].length; digits = frac.slice(lead); point = exp - lead; }
  if (!digits || /^0+$/.test(digits)) return '0';
  if (point > 40 || -point > 20) return undefined;
  let out: string;
  if (point <= 0) out = `0.${'0'.repeat(-point)}${digits}`;
  else if (point >= digits.length) out = digits + '0'.repeat(point - digits.length);
  else out = `${digits.slice(0, point)}.${digits.slice(point)}`;
  out = out.includes('.') ? out.replace(/0+$/, '').replace(/\.$/, '') : out;
  return `${sign}${out}`;
}

/** The fields a record test reads, so the unroll stage extends only those. */
function fieldsUsed(id: BenchTestId, f: BenchFields): string[] {
  switch (id) {
    case 'groupBy': return [f.groupBy!];
    case 'needle': return [f.needle!.field];
    case 'timechart': return [f.timeBy ?? f.groupBy!];
    case 'filterCount': return [f.filter!.field];
    case 'distinct': return [f.needle!.field];
    case 'top10': return [f.needle!.field];
    case 'project': return f.project ?? [];
    default: return [];
  }
}

/** Whole events with an array: one row per record, with the fields the test reads lifted to the top. */
export function unrollStage(array: RecordArray, fields: string[]): string {
  const lift = fields.filter((x, i, a) => a.indexOf(x) === i).map((f) => `${ref(f)}=_bench_r.${ref(f)}`);
  // 1.3.150: `mv-expand x=<path>`, never `extend x=<path> | mv-expand x`: live on real JSON events (CloudTrail_V2,
  // 2026-12-23) the extended path is not unrolled (5 events in, 5 out, _raw still the array) unless
  // something read it as an array first; the assignment form unrolls (5 events, 363 records). print literals
  // unroll either way, which is why the earlier print check passed.
  return `extend _bench_o=parse_json(_raw) | mv-expand _bench_r=_bench_o.${ref(array.field)}${lift.length ? ` | extend ${lift.join(', ')}` : ''} | project-away _bench_o, _bench_r`;
}

/** The start of a record test: the dataset, unrolled when it stores whole events. */
function recordsOf(c: QueryCtx, id: BenchTestId): string {
  if (c.stored !== 'whole' || !c.array) return ds(c);
  return `${ds(c)} | ${unrollStage(c.array, fieldsUsed(id, c.fields))}`;
}

/** _bench_n = the records in each event, without unrolling (parse_json must be its own stage, live). */
export function arrayLengthStage(array: RecordArray): string {
  return `extend _bench_o=parse_json(_raw) | extend _bench_n=array_length(_bench_o.${ref(array.field)})`;
}

/** Events whose Records array holds a value anywhere (a term match on the array's text, no unroll). */
function arrayHas(c: QueryCtx, value: string): string {
  return `${ds(c)} | extend _bench_o=parse_json(_raw) | extend _bench_r=tostring(_bench_o.${ref(c.array!.field)}) | where _bench_r has ${kqlString(value)} | summarize Count=count()`;
}

/** A bin for the timechart that gives about 60 points. */
export function timechartSpan(seconds: number): string {
  const nice = [60, 300, 600, 900, 1800, 3600, 7200, 14_400, 21_600, 43_200, 86_400];
  const s = nice.find((x) => seconds / x <= 60) ?? 86_400;
  return s % 3600 === 0 ? `${s / 3600}h` : `${s / 60}m`;
}

export const BENCH_TESTS: readonly BenchTest[] = [
  {
    id: 'show', title: 'Show N events', compare: 'none',
    what: 'Returns the first events it finds, with no other terms. The quickest answer a dataset can give.',
    why: 'Nothing to filter or add up: the search stops once it has N events, so this mostly shows how fast a dataset starts answering (finding and opening the first files, or the engine replying).',
    query: (c) => `${ds(c)} | limit ${c.n}`,
  },
  {
    id: 'count', title: 'Count the events', compare: 'stored',
    what: 'Counts every stored event in the window.',
    why: 'Every event in the window is counted, so this shows how fast the whole window is read. Lakehouse keeps counts ready on its engine; Lake and S3 read the files in the window.',
    query: (c) => `${ds(c)} | summarize Count=count()`,
  },
  {
    id: 'records', title: 'Count the records', compare: 'all', arrayOnly: true, records: true,
    what: 'Counts the records inside the events (with mv-expand, whole events unroll their array first).',
    why: 'A split copy already holds one record per event, so it just counts. Whole events are parsed and unrolled on every search: that is the price of not splitting at ingest.',
    query: (c) => `${recordsOf(c, 'records')} | summarize Records=count()`,
    arrayQuery: (c) => `${ds(c)} | ${arrayLengthStage(c.array!)} | summarize Records=sum(_bench_n)`,
    arrayWhat: 'Records as arrays: adds up each event\'s array length, without unrolling.',
  },
  {
    id: 'groupBy', title: 'Count by a field', compare: 'all', records: true, needs: ['groupBy'],
    what: 'Counts events for each value of a field, most first.',
    why: 'Reads one field of every event. Column-oriented storage (Parquet in Lake, Lakehouse) reads only that column; JSON files are read and parsed whole.',
    query: (c) => `${recordsOf(c, 'groupBy')} | summarize Count=count() by ${ref(c.fields.groupBy!)} | sort by Count desc`,
  },
  {
    id: 'needle', title: 'Find one value of a high-cardinality field', compare: 'all', records: true, needs: ['needle'],
    what: 'Looks for one exact value of a field that is different in nearly every event (a needle in a haystack).',
    why: 'Lakehouse can skip what can\'t match; Lake and S3 read every file in the window to find a few events.',
    query: (c) => `${recordsOf(c, 'needle')} | where ${ref(needleOf(c).field)} == ${kqlValue(needleOf(c))} | summarize Count=count()`,
    arrayQuery: (c) => arrayHas(c, needleOf(c).value),
    arrayWhat: 'Records as arrays: counts the events whose Records hold the value anywhere (a term match), not the records.',
  },
  {
    id: 'timechart', title: 'Events over time', compare: 'all', records: true, needs: ['groupBy'],
    what: 'Counts events per time bucket, split by a field: the data behind a timechart.',
    why: 'A full read of the window grouped by time and one field: what most dashboards ask over and over.',
    query: (c) => `${recordsOf(c, 'timechart')} | timestats span=${timechartSpan(c.seconds)} Count=count() by ${ref(c.fields.timeBy ?? c.fields.groupBy!)}`,
  },
  {
    id: 'term', title: 'Search a term anywhere', compare: 'stored', needs: ['needle'],
    what: 'Free-text search for the same value in the whole event, without naming the field.',
    why: 'Compare with Find one value: naming the field lets a dataset narrow faster than a text search through every event.',
    query: (c) => `${ds(c)} ${kqlString(needleOf(c).value)} | summarize Count=count()`,
  },
  {
    id: 'filterCount', title: 'Filter, then count', compare: 'all', records: true, needs: ['filter'],
    what: 'Keeps events with a common value of a field, then counts them.',
    why: 'A typical first question in an investigation. A filter on a common value still reads much of the window.',
    query: (c) => `${recordsOf(c, 'filterCount')} | where ${ref(c.fields.filter!.field)} == ${kqlValue(c.fields.filter!)} | summarize Count=count()`,
    arrayQuery: (c) => arrayHas(c, c.fields.filter!.value),
    arrayWhat: 'Records as arrays: counts the events whose Records hold the value anywhere (a term match), not the records.',
  },
  {
    id: 'distinct', title: 'Distinct values', compare: 'all', records: true, needs: ['needle'],
    what: 'Counts the different values of a high-cardinality field.',
    why: 'Heavier than a count: every value has to be kept and compared. Shows how a dataset copes with many distinct values.',
    query: (c) => `${recordsOf(c, 'distinct')} | summarize Distinct=dcount(${ref(needleOf(c).field)})`,
  },
  {
    id: 'top10', title: 'Top 10 of a high-cardinality field', compare: 'all', records: true, needs: ['needle'],
    what: 'The 10 most common values of a field that has many.',
    why: 'Groups by a field with many values, then keeps the 10 largest: more work to group than Count by a field.',
    query: (c) => `${recordsOf(c, 'top10')} | summarize Count=count() by ${ref(needleOf(c).field)} | top 10 by Count`,
  },
  {
    id: 'newest', title: 'Newest N, sorted', compare: 'none',
    what: 'The N most recent events, newest first.',
    why: 'Sorting needs every event in the window before the first can be returned, unlike Show N events.',
    query: (c) => `${ds(c)} | sort by _time desc | limit ${c.n}`,
  },
  {
    id: 'project', title: 'Few columns', compare: 'none', records: true, needs: ['project'],
    what: 'Returns N events with only a few fields.',
    why: 'Column-oriented storage reads only the columns asked for; row-oriented files are read whole.',
    query: (c) => `${recordsOf(c, 'project')} | project _time, ${(c.fields.project ?? []).map(ref).join(', ')} | limit ${c.n}`,
  },
  {
    id: 'narrow', title: 'A narrow slice of time', compare: 'stored',
    what: 'Counts the events in only the last tenth of the window.',
    why: 'Shows pruning by time: a dataset that knows which files or parts hold which times reads only those.',
    query: (c) => `${ds(c)} | summarize Count=count()`,
  },
  {
    id: 'custom', title: 'Your own search', compare: 'none', optional: true,
    what: 'Your own stages after the dataset, run the same way on every dataset.',
    why: 'Whatever your search does: the same rules apply (same window, one at a time).',
    query: (c) => `${ds(c)} ${(c.custom ?? '').trim().replace(/^\|?\s*/, '| ')}`,
  },
];

// ---- The library (1.3.128) -----------------------------------------------------------------------

export const libTestId = (id: string): BenchTestId => `lib:${id}`;
export const isLibTest = (id: string): id is `lib:${string}` => id.startsWith('lib:');
export const LIB_ID = /^[a-z0-9][a-z0-9_-]{0,47}$/;

/** The tokens a library search can use, and what fills each one. */
export const LIB_TOKENS: ReadonlyArray<{ token: string; means: string; needs?: keyof BenchFields }> = [
  { token: '{{dataset}}', means: 'the dataset term, dataset="…" (required, or start the search with |)' },
  { token: '{{n}}', means: 'N, the rows to show' },
  { token: '{{span}}', means: 'a time bin that gives about 60 points over the window' },
  { token: '{{groupBy}}', means: 'the Count by field', needs: 'groupBy' },
  { token: '{{timeBy}}', means: 'the Events over time split field', needs: 'timeBy' },
  { token: '{{needle.field}}', means: 'the high-cardinality field', needs: 'needle' },
  { token: '{{needle.value}}', means: 'the value to find, quoted', needs: 'needle' },
  { token: '{{filter.field}}', means: 'the Filter on field', needs: 'filter' },
  { token: '{{filter.value}}', means: 'the value it equals, quoted', needs: 'filter' },
  { token: '{{earliest}}', means: 'the window\'s start (filled by Cribl, as in any Chunker search)' },
  { token: '{{latest}}', means: 'the window\'s end' },
];
const LIB_TOKEN = /\{\{\s*([a-zA-Z.]+)(?::[a-z_]+)?\s*\}\}/g;
const TIME_TOKENS = new Set(['earliest', 'latest']);

/** The fields a library search needs that aren't chosen. */
export function libNeeds(query: string, fields: BenchFields): string[] {
  const out = new Set<string>();
  for (const m of query.matchAll(LIB_TOKEN)) {
    const t = LIB_TOKENS.find((x) => x.token === `{{${m[1]}}}`);
    if (t?.needs && fields[t.needs] === undefined) out.add(t.needs);
  }
  return [...out];
}

/** Problems with a library search before it is saved. */
export function validateLibSearch(s: Pick<LibSearch, 'id' | 'title' | 'query'>): string[] {
  const out: string[] = [];
  if (!LIB_ID.test(s.id)) out.push('The id needs lowercase letters, digits, - or _ (up to 48).');
  if (!s.title.trim()) out.push('Give the search a title.');
  const q = s.query.trim();
  if (!q) out.push('Write the search.');
  else if (!/\{\{\s*dataset\s*\}\}/.test(q) && !q.startsWith('|')) out.push('Put {{dataset}} where the dataset goes, or start the search with | (the dataset is added in front).');
  for (const m of q.matchAll(LIB_TOKEN)) {
    if (!TIME_TOKENS.has(m[1]!) && !LIB_TOKENS.some((x) => x.token === `{{${m[1]}}}`)) out.push(`Unknown token {{${m[1]}}}. Use one of: ${LIB_TOKENS.map((x) => x.token).join(' ')}.`);
  }
  if (/\|\s*(export|send)\b/i.test(q)) out.push('A benchmark search can\'t export or send: it only reads.');
  return [...new Set(out)];
}

/** A library search's KQL for one dataset. */
export function fillLibQuery(query: string, c: QueryCtx): string {
  const missing = libNeeds(query, c.fields);
  if (missing.length) throw new Error(`Needs ${missing.join(', ')} chosen under Fields the searches use.`);
  const f = c.fields;
  const filled = query.trim().replace(LIB_TOKEN, (all, name: string) => {
    switch (name) {
      case 'dataset': return ds(c);
      case 'n': return String(c.n);
      case 'span': return timechartSpan(c.seconds);
      case 'groupBy': return ref(f.groupBy!);
      case 'timeBy': return ref(f.timeBy ?? f.groupBy!);
      case 'needle.field': return ref(f.needle!.field);
      case 'needle.value': return kqlValue(f.needle!);
      case 'filter.field': return ref(f.filter!.field);
      case 'filter.value': return kqlValue(f.filter!);
      default: return all; // {{earliest}} / {{latest}}: Cribl's time tokens (fillTimeTokens)
    }
  });
  return filled.startsWith('|') ? `${ds(c)} ${filled}` : filled;
}

export function libTest(l: LibSearch): BenchTest {
  return {
    id: libTestId(l.id),
    title: l.title,
    what: l.what?.trim() || 'A search from your library.',
    why: 'Your own search, run as written on every dataset (same window, one at a time).',
    compare: l.compare ? 'stored' : 'none',
    library: l,
    query: (c) => fillLibQuery(l.query, c),
  };
}

const BENCH_DS_MARK = '__chunker_bench_dataset__';
/**
 * A built-in search as a library query, to edit a copy of it: the dataset becomes {{dataset}}, the
 * fields stay as chosen. Records questions keep their mv-expand (the copy runs as written everywhere).
 */
export function builtinTemplate(test: BuiltinTestId, spec: Pick<BenchmarkSpec, 'source' | 'fields' | 'n' | 'earliest' | 'latest' | 'custom'>): string {
  const def = BENCH_TESTS.find((t) => t.id === test)!;
  const q = def.query({ dataset: BENCH_DS_MARK, stored: spec.source.array ? 'whole' : 'flat', array: spec.source.array, fields: spec.fields, n: spec.n, seconds: spec.latest - spec.earliest, custom: spec.custom });
  return q.split(`dataset=${kqlString(BENCH_DS_MARK)}`).join('{{dataset}}');
}

/** A test by id: built in, or from the benchmark's library searches. */
export function testOf(id: BenchTestId, spec?: Pick<BenchmarkSpec, 'searches'>): BenchTest {
  const builtin = BENCH_TESTS.find((t) => t.id === id);
  if (builtin) return builtin;
  const l = isLibTest(id) ? spec?.searches?.find((x) => libTestId(x.id) === id) : undefined;
  if (l) return libTest(l);
  return {
    id, title: id.replace(/^lib:/, ''), what: 'A library search this benchmark no longer holds.', why: '', compare: 'none',
    query: () => { throw new Error(`The search ${id} isn't in this benchmark.`); },
  };
}

/** The tests that can run for this source and these fields. */
export function availableTests(array: RecordArray | undefined, fields: BenchFields, custom?: string): BenchTest[] {
  return BENCH_TESTS.filter((t) => (!t.arrayOnly || !!array) && (t.needs ?? []).every((k) => fields[k] !== undefined && (!Array.isArray(fields[k]) || (fields[k] as unknown[]).length > 0)) && (t.id !== 'custom' || !!custom?.trim()));
}

/**
 * On by default: every available test that isn't optional. 1.3.139: never Count the records (it reads
 * each event's array); it can still be added.
 */
export function defaultTests(array: RecordArray | undefined, fields: BenchFields): BenchTestId[] {
  return availableTests(array, fields).filter((t) => !t.optional && !t.arrayOnly).map((t) => t.id);
}

/**
 * The window a test reads: the whole one, or (1.3.137) the last part its own window says (`spec.windows`),
 * then for A narrow slice the last tenth of that.
 */
export function testWindow(id: BenchTestId, earliest: number, latest: number, spec?: Pick<BenchmarkSpec, 'windows'>): { earliest: number; latest: number } {
  const own = spec?.windows?.[id];
  const start = own && own > 0 && latest - own > earliest ? latest - own : earliest;
  if (id !== 'narrow') return { earliest: start, latest };
  return { earliest: Math.floor(latest - Math.max(60, (latest - start) / 10)), latest };
}

// ---- Search windows (1.3.137) --------------------------------------------------------------------

/** The windows a search can be given (seconds back from the window's end); 0 = the whole window. */
export const WINDOW_CHOICES: ReadonlyArray<{ seconds: number; label: string }> = [
  { seconds: 0, label: 'The whole window' },
  { seconds: 300, label: 'Last 5 minutes' },
  { seconds: 900, label: 'Last 15 minutes' },
  { seconds: 1800, label: 'Last 30 minutes' },
  { seconds: 3600, label: 'Last hour' },
  { seconds: 4 * 3600, label: 'Last 4 hours' },
  { seconds: 86_400, label: 'Last day' },
];
/** Record searches read at most this much by themselves. */
export const RECORD_WINDOW_MAX = 3600;
/** …and about this many records at most, when the baseline's count is known. */
export const RECORD_BUDGET = 2_000_000;

/**
 * Whether a search asks about the records inside an array (CloudTrail's Records): built-in record
 * questions, and library searches that unroll or name the array.
 */
export function isRecordSearch(id: BenchTestId, spec: Pick<BenchmarkSpec, 'searches' | 'source'> & { sameSearch?: boolean }): boolean {
  const def = testOf(id, spec);
  if (def.arrayOnly || (def.records && !spec.sameSearch)) return true;
  const a = spec.source.array;
  const q = def.library?.query ?? '';
  return !!a && (/\bmv-expand\b/.test(q) || new RegExp(`\\b${a.field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(q));
}

/**
 * The window record searches read by themselves: the longest choice up to an hour that the whole
 * window holds and that keeps to about RECORD_BUDGET records (from the baseline's count, when known).
 * Undefined when the whole window is already short enough.
 */
export function recordWindowSeconds(spanSeconds: number, recordsInSpan?: number): number | undefined {
  if (spanSeconds <= 0) return undefined;
  const fits = (x: number) => recordsInSpan === undefined || recordsInSpan * (x / spanSeconds) <= RECORD_BUDGET;
  if (spanSeconds <= RECORD_WINDOW_MAX && fits(spanSeconds)) return undefined;
  const pick = [...WINDOW_CHOICES].reverse().find((c) => c.seconds > 0 && c.seconds <= RECORD_WINDOW_MAX && c.seconds < spanSeconds && fits(c.seconds));
  return pick?.seconds ?? WINDOW_CHOICES[1]!.seconds;
}

/**
 * The windows to start with: every record search gets `recordWindowSeconds` unless the user gave it one
 * (`chosen`, by test id; 0 = the whole window on purpose). Only with an array of records.
 */
export function autoWindows(spec: Pick<BenchmarkSpec, 'tests' | 'searches' | 'source' | 'earliest' | 'latest'> & { sameSearch?: boolean }, recordsInSpan?: number, chosen: Partial<Record<string, number>> = {}): Partial<Record<string, number>> {
  const out: Partial<Record<string, number>> = {};
  const auto = spec.source.array ? recordWindowSeconds(spec.latest - spec.earliest, recordsInSpan) : undefined;
  for (const t of spec.tests) {
    if (chosen[t] !== undefined) { if (chosen[t]! > 0) out[t] = chosen[t]; continue; }
    if (auto && isRecordSearch(t, spec)) out[t] = auto;
  }
  return out;
}

/** A search's window in words ("Last hour of the window"). */
export function windowText(seconds: number | undefined): string {
  if (!seconds) return 'The whole window';
  const c = WINDOW_CHOICES.find((x) => x.seconds === seconds);
  return `${c ? c.label : `Last ${durationText(seconds * 1000, 'words')}`} of the window`;
}

export function benchQuery(b: Pick<Benchmark, 'spec' | 'copies'>, test: BenchTestId, targetKey: string): string {
  const t = benchTargets(b).find((x) => x.key === targetKey);
  if (!t) throw new Error(`No dataset ${targetKey} in this benchmark.`);
  const s = b.spec;
  const tw = targetWindow(s, t);
  const w = testWindow(test, tw.earliest, tw.latest, s);
  const def = testOf(test, b.spec);
  // 1.3.139: the same search everywhere: only Count the records (added on purpose) still unrolls.
  const stored = s.sameSearch && !def.arrayOnly ? 'flat' : t.stored;
  const c: QueryCtx = { dataset: t.datasetId, stored, array: s.source.array, fields: s.fields, n: s.n, seconds: w.latest - w.earliest, custom: s.custom, ...(t.arrays ? { arrays: true } : {}) };
  // 1.3.128: a question Records as arrays can't ask its own way is asked the plain way (mv-expand for
  // records), so its cell can be filled on request (Run what wasn't run); sameSearchAs says so.
  if (t.arrays && def.records && def.arrayQuery) return def.arrayQuery(c);
  return def.query(c);
}

/**
 * Whether a test is in a benchmark's plan for a dataset. Records as arrays answers only the record
 * questions it can ask without unrolling; a dataset's arrays variant leaves the other questions to the
 * dataset itself. 1.3.128: the rest can still be run on request (missingExecs), with the plain search.
 */
export function runsOn(test: BenchTestId, t: Pick<BenchTarget, 'arrays' | 'variantOf'>, spec?: Pick<BenchmarkSpec, 'searches'>): boolean {
  if (!t.arrays) return true;
  const def = testOf(test, spec);
  return def.records ? !!def.arrayQuery : !t.variantOf;
}

/** The dataset whose search a Records-as-arrays cell repeats, when it can't ask the question its own way. */
export function sameSearchAs(test: BenchTestId, t: Pick<BenchTarget, 'arrays' | 'variantOf'>, spec?: Pick<BenchmarkSpec, 'searches'>): string | undefined {
  if (!t.arrays || !t.variantOf) return undefined;
  const def = testOf(test, spec);
  return def.records && def.arrayQuery ? undefined : t.variantOf;
}

/** Whether a test can be asked of a dataset at all (its fields are chosen and its query builds). */
export function canAsk(b: Pick<Benchmark, 'spec' | 'copies'>, test: BenchTestId, key: string): boolean {
  try { return !!benchQuery(b, test, key); } catch { return false; }
}

/**
 * 1.3.128: the searches that would fill every empty cell: a test and dataset with no search at all
 * (not in the plan, or added later), one per round the benchmark has (up to its rounds). A stopped
 * benchmark's searches still waiting count too (missingCount).
 */
export function missingExecs(b: Pick<Benchmark, 'spec' | 'copies' | 'execs'>): BenchExec[] {
  const s = b.spec;
  const have = new Set(b.execs.map((e) => `${e.test}\u0000${e.target}`));
  const seen = [...new Set(b.execs.map((e) => e.round))].sort((x, y) => x - y);
  const rounds = (seen.length ? seen : [0]).slice(0, Math.max(1, s.repeats));
  const out: BenchExec[] = [];
  const targets = benchTargets(b);
  for (const r of rounds) {
    for (const test of s.tests) {
      for (const t of targets) {
        // 1.3.139: a cell the plan left out stays out (it would run another search than its dataset's).
        if (have.has(`${test}\u0000${t.key}`) || !runsOn(test, t, s) || !canAsk(b, test, t.key)) continue;
        const tw = targetWindow(s, t);
        const w = testWindow(test, tw.earliest, tw.latest, s);
        out.push({ test, target: t.key, round: r, earliest: w.earliest, latest: w.latest, status: 'pending' });
      }
    }
  }
  return out;
}

/** Searches to run so every cell has a time: the empty cells, plus (stopped) those still waiting. */
export function missingCount(b: Pick<Benchmark, 'spec' | 'copies' | 'execs' | 'phase'>): number {
  return missingExecs(b).length + (b.phase === 'stopped' ? b.execs.filter((e) => e.status === 'pending' || e.status === 'running').length : 0);
}

/** 1.3.139: what Run what wasn't run would run, by search: which datasets have no time for it. */
export interface MissingSearch { test: BenchTestId; title: string; targets: Array<{ key: string; label: string }>; searches: number }

export function missingList(b: Pick<Benchmark, 'spec' | 'copies' | 'execs' | 'phase'>): MissingSearch[] {
  const targets = benchTargets(b);
  const waiting = b.phase === 'stopped' ? b.execs.filter((e) => e.status === 'pending' || e.status === 'running') : [];
  const all = [...missingExecs(b), ...waiting];
  return b.spec.tests.flatMap((test) => {
    const xs = all.filter((e) => e.test === test);
    if (!xs.length) return [];
    const keys = [...new Set(xs.map((e) => e.target))];
    return [{ test, title: testOf(test, b.spec).title, targets: targets.filter((t) => keys.includes(t.key)).map((t) => ({ key: t.key, label: t.label })), searches: xs.length }];
  });
}

/** 1.3.140: the exact searches a press would run, by search: each dataset and the query it runs. */
export interface RunPreview { test: BenchTestId; title: string; rows: Array<{ target: string; label: string; query: string; searches: number }> }

export function runPreview(b: Pick<Benchmark, 'spec' | 'copies'>, cells: Array<Pick<BenchExec, 'test' | 'target'>>): RunPreview[] {
  const targets = benchTargets(b);
  return b.spec.tests.flatMap((test) => {
    const xs = cells.filter((e) => e.test === test);
    if (!xs.length) return [];
    const rows = targets.filter((t) => xs.some((e) => e.target === t.key)).map((t) => {
      let query = '';
      try { query = benchQuery(b, test, t.key); } catch { query = ''; }
      return { target: t.key, label: t.label, query, searches: xs.filter((e) => e.target === t.key).length };
    });
    return [{ test, title: testOf(test, b.spec).title, rows }];
  });
}

/** What Run what wasn't run would run now (missingExecs, plus a stopped benchmark's waiting searches). */
export function missingCells(b: Pick<Benchmark, 'spec' | 'copies' | 'execs' | 'phase'>): BenchExec[] {
  return [...missingExecs(b), ...(b.phase === 'stopped' ? b.execs.filter((e) => e.status === 'pending' || e.status === 'running') : [])];
}

/** 1.3.139: whether a benchmark searches datasets differently (pre-1.3.139 rules), so it can be switched to the same search everywhere. */
export function canUseSameSearch(b: Pick<Benchmark, 'spec' | 'copies'>): boolean {
  if (b.spec.sameSearch || !b.spec.source.array) return false;
  const targets = benchTargets(b);
  return targets.some((t) => t.arrays || t.stored === 'whole' && b.spec.tests.some((x) => testOf(x, b.spec).records));
}

/**
 * 1.3.143: a search that was canceled rather than answered: it timed out (the app cancels it), it was
 * canceled in Cribl, or the benchmark was stopped while it ran. Remove canceled searches drops them.
 */
export function isCanceled(e: BenchExec, b?: Pick<Benchmark, 'phase'>): boolean {
  if (e.canceled || e.status === 'timeout') return true;
  if (e.status === 'failed') return /\bcancel(?:l?ed)?\b/i.test(e.error ?? '');
  return e.status === 'running' && b?.phase === 'stopped';
}
export const canceledCount = (b: Pick<Benchmark, 'execs' | 'phase'>) => b.execs.filter((e) => isCanceled(e, b)).length;

export const failedCount = (b: Pick<Benchmark, 'execs'>) => b.execs.filter((e) => e.status === 'failed' || e.status === 'timeout').length;
