// 1.3.141 Fields to accelerate: which fields of a Lakehouse dataset (or a Dataset view over Lakehouse
// datasets) are worth accelerating, best first. Pure; the page is src/pages/AccelerationPage.tsx.
//
// What acceleration does (Cribl docs, Create Search Datasets; Cribl engineering notes on lakehouse
// engines): an accelerated field is copied out of each event, at write time, into its own narrow column
// (`acc_<name>`, text), with a min/max index. A search that filters on it reads that column first and
// skips the events that can't match, instead of parsing every event's fields. It costs ingest and
// storage, so Cribl recommends no more than 15. Only top-level fields: the id must match
// ^[a-zA-Z0-9][\w-]{0,63}$, and Cribl refuses names starting with `_` or `cribl_`, and its own fields
// (dataset, datatype, source). Nested paths (a.b) aren't supported yet.
//
// The ranking: how often people's searches filter or group on the field (Search history; the docs'
// advice is "the fields you search often"), how many events have it, whether its values tell events
// apart, and how long its values are. Every reason is shown with the score.
import type { SearchDataset } from '../api';
import { datasetsInQuery } from '../plan/query';
import { profileFields, splitStages, type FieldProfile, type FieldType } from './schema';
import { csvCell } from '../run/resultsExport';
import { numText } from '../text';

/** Cribl's own advice: "We recommend no more than 15 fields." */
export const MAX_RECOMMENDED = 15;
/** Events sampled per dataset. */
export const ACCEL_SAMPLE = 1_000;
/** Fields measured exactly in one search (Measure exactly). */
export const MAX_MEASURED = 25;
/** Search history jobs read for field use. */
export const HISTORY_JOBS = 1_000;
/** Selected datasets per scan. */
export const MAX_ACCEL_DATASETS = 10;

/** Cribl's accelerated field id rule (DatasetMgr, Cribl source). */
export const ACCEL_ID = /^[a-zA-Z0-9][\w-]{0,63}$/;
/** Names Cribl reserves (SearchEventModel.isReservedFieldName, plus every `_` name). */
const RESERVED = new Set(['dataset', 'datatype', 'source']);

export type AccelKind = 'dataset' | 'view' | 'other';

/** A Lakehouse dataset that holds log events (the engine's metrics datasets take no accelerated fields). */
export function isLakehouseLogs(d: { lakehouse?: boolean; provider?: string; view?: boolean }): boolean {
  return !!d.lakehouse && !d.view && d.provider !== 'metrics';
}

export interface AccelTarget {
  id: string;
  kind: AccelKind;
  /** For a view: the Lakehouse datasets its query reads (where acceleration would go). */
  stores: string[];
  /** The view's query is withheld (no update permission on it). */
  queryHidden?: boolean;
  /** Fields already accelerated, by the dataset they're set on. */
  accelerated: string[];
  /** Why it can't be scanned. */
  why?: string;
}

/** What each picked id is: a Lakehouse dataset, a view over Lakehouse datasets, or neither. */
export function accelTarget(id: string, all: SearchDataset[]): AccelTarget {
  const d = all.find((x) => x.id === id);
  if (!d) return { id, kind: 'other', stores: [], accelerated: [], why: 'Not in Cribl Search\'s dataset list.' };
  if (d.view) {
    if (!d.query) return { id, kind: 'view', stores: [], queryHidden: true, accelerated: [] };
    const stores = datasetsInQuery(d.query).filter((s) => { const x = all.find((y) => y.id.toLowerCase() === s.toLowerCase()); return !!x && isLakehouseLogs(x); });
    const ids = stores.map((s) => all.find((y) => y.id.toLowerCase() === s.toLowerCase())!.id);
    if (!ids.length) return { id, kind: 'other', stores: [], accelerated: [], why: 'This view reads no Lakehouse dataset, so nothing it reads can be accelerated.' };
    return { id, kind: 'view', stores: ids, accelerated: [...new Set(ids.flatMap((s) => all.find((y) => y.id === s)?.acceleratedFields ?? []))] };
  }
  if (!d.lakehouse) return { id, kind: 'other', stores: [], accelerated: [], why: 'Not a Lakehouse dataset: accelerated fields are a Lakehouse setting.' };
  if (!isLakehouseLogs(d)) return { id, kind: 'other', stores: [], accelerated: [], why: 'A metrics dataset: accelerated fields apply to log datasets only.' };
  return { id, kind: 'dataset', stores: [d.id], accelerated: d.acceleratedFields ?? [] };
}

/** Is a field name one Cribl takes as an accelerated field? Empty when it is. */
export function idProblem(name: string): string | undefined {
  if (name.startsWith('_')) return 'A Cribl field (its name starts with _): Cribl refuses it.';
  if (name.startsWith('cribl_') || RESERVED.has(name)) return `Cribl's own field: Cribl refuses ${name} as an accelerated field.`;
  if (name.includes('.')) return 'A nested field: Cribl accelerates top-level fields only.';
  if (!ACCEL_ID.test(name)) return 'Cribl takes names of letters, digits, _ and - only, up to 64 characters.';
  return undefined;
}

// ---- Search history: which fields searches filter and group on

export interface FieldUse { filters: number; groups: number }
export interface HistoryUse { searches: number; fields: Record<string, FieldUse> }

const OPS = String.raw`(?:==|!=|=~|!~|<=|>=|<|>|!?in~?\b|!?has(?:_cs|prefix(?:_cs)?|suffix(?:_cs)?|_any|_all)?\b|!?contains(?:_cs)?\b|!?startswith(?:_cs)?\b|!?endswith(?:_cs)?\b|matches\s+regex\b|between\b)`;
const NAME = String.raw`[A-Za-z_@][\w@.-]*`;
const NOT_FIELDS = new Set(['and', 'or', 'not', 'where', 'by', 'true', 'false', 'null', 'dataset', 'let', 'set', 'search']);
const GROUPERS = /^(summarize|timestats|eventstats|dedup|distinct)\b/i;

/** Quoted strings out, bracketed refs (['a b']) in as plain names, `let`/`set` statements dropped. */
function normalize(query: string): { text: string; names: string[] } {
  const names: string[] = [];
  let text = query.replace(/\[\s*(?:'([^']+)'|"([^"]+)")\s*\]/g, (_m, a?: string, b?: string) => { names.push(a ?? b ?? ''); return ` __ref${names.length - 1}__ `; });
  text = text.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, '""');
  text = text.replace(/\b(?:let|set)\s+[\w.]+\s*=[^;]*;/gi, ' ');
  return { text, names };
}
const named = (n: string, names: string[]) => { const m = n.match(/^__ref(\d+)__$/); return m ? names[Number(m[1])]! : n; };

/** The fields one query filters on and groups by. */
export function queryFieldUse(query: string): { filters: string[]; groups: string[] } {
  const { text, names } = normalize(query);
  const stages = splitStages(text);
  const filters = new Set<string>();
  const groups = new Set<string>();
  stages.forEach((raw, i) => {
    const s = raw.trim();
    const where = /^where\b/i.test(s);
    if (where || i === 0) {
      const ops = i === 0 && !where ? String.raw`(?:==|!=|=|<=|>=|<|>)` : OPS;
      for (const m of s.matchAll(new RegExp(String.raw`(?<![\w@.(])(${NAME})\s*${ops}`, 'g'))) {
        const n = named(m[1]!, names);
        if (!NOT_FIELDS.has(n.toLowerCase())) filters.add(n);
      }
    }
    if (GROUPERS.test(s)) {
      const list = /^(dedup|distinct)\b/i.test(s) ? s.replace(GROUPERS, '') : (s.split(/\bby\b/i)[1] ?? '');
      for (const item of list.split(',')) {
        const x = item.trim().replace(/^\w+\s*=\s*/, '');
        if (new RegExp(String.raw`^${NAME}$`).test(x)) {
          const n = named(x, names);
          if (!NOT_FIELDS.has(n.toLowerCase())) groups.add(n);
        }
      }
    }
  });
  return { filters: [...filters], groups: [...groups] };
}

/** Field use over the history queries that read any of `ids` (each field counted once per search). */
export function historyUse(queries: string[], ids: string[]): HistoryUse {
  const want = new Set(ids.map((i) => i.toLowerCase()));
  const fields: Record<string, FieldUse> = {};
  let searches = 0;
  for (const q of queries) {
    if (!datasetsInQuery(q).some((d) => want.has(d.toLowerCase()))) continue;
    searches++;
    const u = queryFieldUse(q);
    for (const f of u.filters) (fields[f] ??= { filters: 0, groups: 0 }).filters++;
    for (const f of u.groups) (fields[f] ??= { filters: 0, groups: 0 }).groups++;
  }
  return { searches, fields };
}

// ---- The sample, the exact measure and the ranking

export interface Measured { events: number; present: number; distinct: number; maxLen: number }

/** One search for the exact figures of up to MAX_MEASURED fields over the window. */
export function measureQuery(datasetId: string, fields: string[]): string {
  const ref = (f: string) => (/^[A-Za-z_][\w]*$/.test(f) ? f : `['${f.replace(/'/g, "\\'")}']`);
  const parts = fields.slice(0, MAX_MEASURED).flatMap((f, i) => [`p${i}=countif(isnotnull(${ref(f)}))`, `d${i}=dcount(${ref(f)})`, `l${i}=max(strlen(tostring(${ref(f)})))`]);
  return `dataset="${datasetId.replace(/"/g, '\\"')}" | summarize events=count(), ${parts.join(', ')}`;
}

export function readMeasure(row: Record<string, unknown> | undefined, fields: string[]): Record<string, Measured> {
  const out: Record<string, Measured> = {};
  if (!row) return out;
  const n = (v: unknown) => (typeof v === 'number' ? v : Number(v) || 0);
  fields.slice(0, MAX_MEASURED).forEach((f, i) => { out[f] = { events: n(row.events), present: n(row[`p${i}`]), distinct: n(row[`d${i}`]), maxLen: n(row[`l${i}`]) }; });
  return out;
}

/** The longest value of each field in the sample, as text. */
export function valueLengths(rows: Record<string, unknown>[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rows) for (const [k, v] of Object.entries(r)) {
    if (v === null || v === undefined) continue;
    const len = typeof v === 'object' ? JSON.stringify(v).length : String(v).length;
    if (len > (out[k] ?? 0)) out[k] = len;
  }
  return out;
}

export type AccelGrade = 'best' | 'good' | 'fair' | 'poor' | 'no';
export const GRADE_TEXT: Record<AccelGrade, string> = { best: 'Best', good: 'Good', fair: 'Fair', poor: 'Poor', no: 'Can\'t' };
const GRADE_ORDER: Record<AccelGrade, number> = { best: 0, good: 1, fair: 2, poor: 3, no: 4 };

export interface AccelCandidate {
  name: string;
  grade: AccelGrade;
  /** 0-100; blocked fields are 0. */
  score: number;
  accelerated: boolean;
  type: FieldType;
  coverage: number;
  distinct: number;
  /** More distinct values than the sample could show. */
  distinctMore: boolean;
  maxLen: number;
  use: FieldUse;
  /** The figures are exact (Measure exactly), not from the sample. */
  exact: boolean;
  reasons: string[];
  blocker?: string;
}

export interface RankInput {
  profiles: FieldProfile[];
  /** Sample size. */
  sample: number;
  lengths: Record<string, number>;
  history?: HistoryUse;
  accelerated: string[];
  /** For a view: the fields its Lakehouse datasets hold (top-level). Absent = not known. */
  stored?: Set<string>;
  measured?: Record<string, Measured>;
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
/** An ISO date and time, or epoch seconds or milliseconds. */
const TIMESTAMP = /^(?:\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}|1\d{9}(?:\d{3})?(?:\.\d+)?$)/;

/** Every field, best candidate first; fields Cribl can't accelerate last. */
export function rankFields(inp: RankInput): AccelCandidate[] {
  const history = !!inp.history;
  const maxUse = Math.max(1, ...Object.values(inp.history?.fields ?? {}).map((u) => 3 * u.filters + u.groups));
  const out = inp.profiles.map((p): AccelCandidate => {
    const m = inp.measured?.[p.name];
    const use = inp.history?.fields[p.name] ?? { filters: 0, groups: 0 };
    const coverage = m ? (m.events ? m.present / m.events : 0) : p.coverage;
    const present = m ? m.present : p.present;
    const distinct = m ? m.distinct : p.distinct;
    const distinctMore = !m && p.distinctCapped;
    const maxLen = m ? m.maxLen : inp.lengths[p.name] ?? 0;
    const type: FieldType = p.types.find((t) => t !== 'null') ?? 'null';
    const accelerated = inp.accelerated.includes(p.name);
    const base = { name: p.name, accelerated, type, coverage, distinct, distinctMore, maxLen, use, exact: !!m };
    const blocker = idProblem(p.name)
      ?? (type === 'object' ? 'Holds an object: Cribl accelerates top-level values; accelerate a value you filter on by its own field instead.' : undefined)
      ?? (type === 'array' ? 'Holds an array: a list can\'t be one value to filter on.' : undefined)
      ?? (type === 'null' ? 'Never has a value in the sample.' : undefined)
      ?? (inp.stored && !inp.stored.has(p.name) ? 'Made by the view\'s query, not stored in its Lakehouse datasets: accelerate the field it comes from.' : undefined);
    if (blocker) return { ...base, grade: 'no', score: 0, reasons: [], blocker };

    const reasons: string[] = [];
    const where = m ? 'in the window' : 'in the sample';
    // Use in searches: a filter counts three times a group-by (filters are what the column speeds up).
    const u = 3 * use.filters + use.groups;
    const useScore = Math.min(1, Math.log2(1 + u) / Math.log2(1 + maxUse));
    if (history) {
      const how = [use.filters && `filtered on in ${numText(use.filters)}`, use.groups && `grouped by in ${numText(use.groups)}`].filter(Boolean).join(' and ');
      if (how) reasons.push(`${how[0]!.toUpperCase()}${how.slice(1)} of ${numText(inp.history!.searches)} recent ${inp.history!.searches === 1 ? 'search' : 'searches'} of this data.`);
      else reasons.push('No recent search filters or groups on it.');
    }
    // Coverage.
    if (coverage >= 0.9) reasons.push(`In ${pct(coverage)} of events ${where}.`);
    else if (coverage >= 0.3) reasons.push(`In ${pct(coverage)} of events ${where}: a filter on it helps where it's set.`);
    else reasons.push(`In only ${pct(coverage)} of events ${where}.`);
    // Distinct values.
    let card: number;
    const ratio = distinct / Math.max(1, present);
    if (distinct <= 1) { card = 0; reasons.push(`One value ${where}: a filter on it can't tell events apart.`); }
    else if (distinctMore || (present >= 20 && ratio >= 0.9)) { card = 0.65; reasons.push(`Nearly every event has its own value (like an ID): good for finding one event, but the column stores a different value for each.`); }
    else { card = 1; reasons.push(`${numText(distinct)} distinct values ${where}: a filter on one skips the others.`); }
    // A timestamp (live: k8s eventTime, firstTimestamp): searches narrow by the time range, on _time.
    const stamps = p.top.filter((v) => TIMESTAMP.test(v.value)).reduce((a, v) => a + v.count, 0);
    const timestamp = p.top.length > 0 && stamps >= p.top.reduce((a, v) => a + v.count, 0) * 0.8;
    if (timestamp) { card = Math.min(card, 0.3); reasons.push('Looks like a timestamp: searches narrow by time with the time range (on _time), not by this field.'); }
    // Value length.
    let len = 1;
    if (maxLen > 1024) { len = 0; reasons.push(`Values up to ${numText(maxLen)} characters: a wide column costs storage and is slow to compare.`); }
    else if (maxLen > 256) { len = 0.4; reasons.push(`Values up to ${maxLen} characters: long for a column.`); }
    else if (maxLen > 64) len = 0.8;
    if (p.types.filter((t) => t !== 'null').length > 1) reasons.push(`Holds ${p.types.filter((t) => t !== 'null').join(' and ')} values: Cribl stores them as text.`);

    const data = 0.2 * Math.min(1, coverage) + 0.25 * card + 0.1 * len;
    const raw = Math.round(100 * (history ? 0.45 * useScore + data : data / 0.55));
    // One value, or values too long for a column, make it poor whatever else it has; the score agrees.
    const capped = card === 0 || len === 0;
    // Never recommended on the data alone (live: unsearched fields filled the list): a field no recent
    // search uses tops out at Fair, and with no history at all, at Good.
    const unused = history && !use.filters && !use.groups;
    const score = capped ? Math.min(raw, 29) : unused ? Math.min(raw, 49) : !history ? Math.min(raw, 69) : raw;
    const grade: AccelGrade = capped ? 'poor' : score >= 70 ? 'best' : score >= 50 ? 'good' : score >= 30 ? 'fair' : 'poor';
    if (accelerated) reasons.push(grade === 'poor' || (history && !use.filters && !use.groups) ? 'Already accelerated, but it earns little: consider removing it to save ingest.' : 'Already accelerated.');
    return { ...base, grade, score, reasons };
  });
  return out.sort((a, b) => GRADE_ORDER[a.grade] - GRADE_ORDER[b.grade] || b.score - a.score || a.name.localeCompare(b.name));
}

/** The fields to accelerate: best and good ones, at most MAX_RECOMMENDED, best first. */
export function recommended(c: AccelCandidate[]): AccelCandidate[] {
  return c.filter((x) => x.grade === 'best' || x.grade === 'good').slice(0, MAX_RECOMMENDED);
}

/** Fields accelerated today that earn little. */
export function worthRemoving(c: AccelCandidate[]): AccelCandidate[] {
  return c.filter((x) => x.accelerated && (x.grade === 'poor' || x.grade === 'no' || x.grade === 'fair'));
}

/** Rank from a sample of rows (the page's path). */
export function rankSample(rows: Record<string, unknown>[], rest: Omit<RankInput, 'profiles' | 'sample' | 'lengths'>): AccelCandidate[] {
  return rankFields({ profiles: profileFields(rows), sample: rows.length, lengths: valueLengths(rows), ...rest });
}

/** The top-level fields a dataset's sample holds. */
export function storedFields(rows: Record<string, unknown>[]): Set<string> {
  return new Set(rows.flatMap((r) => Object.keys(r)));
}

export function accelCsv(scans: Array<{ id: string; stores: string[]; fields: AccelCandidate[] }>): string {
  const head = ['dataset', 'accelerate_on', 'rank', 'field', 'grade', 'score', 'accelerated', 'type', 'coverage', 'distinct', 'max_length', 'filters', 'groups', 'exact', 'why'];
  const lines = [head.join(',')];
  for (const s of scans) s.fields.forEach((f, i) => lines.push([
    s.id, s.stores.join(' '), i + 1, f.name, GRADE_TEXT[f.grade], f.score, f.accelerated ? 'yes' : 'no', f.type, f.coverage.toFixed(3), `${f.distinct}${f.distinctMore ? '+' : ''}`, f.maxLen, f.use.filters, f.use.groups, f.exact ? 'yes' : 'no', f.blocker ?? f.reasons.join(' '),
  ].map((v) => csvCell(String(v))).join(',')));
  return `${lines.join('\n')}\n`;
}

// ---- Accelerate these (1.3.141): the change to a dataset's accelerated fields, shown before it's made

export interface AccelChange {
  /** The Lakehouse dataset whose settings change. */
  dataset: string;
  before: string[];
  after: string[];
  added: string[];
  removed: string[];
}

/** The fields a dataset ends with, adding `add` and taking out `remove`; refuses names Cribl refuses. */
export function accelChange(dataset: string, before: string[], add: string[], remove: string[]): AccelChange | { error: string } {
  const bad = add.map((n) => [n, idProblem(n)] as const).filter(([, p]) => p);
  if (bad.length) return { error: bad.map(([n, p]) => `${n}: ${p}`).join(' ') };
  const out = new Set(remove);
  const after = [...new Set([...before.filter((f) => !out.has(f)), ...add.filter((f) => !out.has(f))])];
  return { dataset, before, after, added: after.filter((f) => !before.includes(f)), removed: before.filter((f) => !after.includes(f)) };
}

/** What a change does, one line each, for the confirmation. */
export function describeAccelChange(c: AccelChange): string[] {
  const list = (xs: string[]) => xs.join(', ');
  return [
    c.added.length ? `Accelerate on ${c.dataset}: ${list(c.added)}.` : undefined,
    c.removed.length ? `Stop accelerating on ${c.dataset}: ${list(c.removed)}.` : undefined,
    `${c.dataset} then has ${c.after.length ? `${c.after.length} accelerated ${c.after.length === 1 ? 'field' : 'fields'}: ${list(c.after)}` : 'no accelerated fields'}.`,
    c.after.length > MAX_RECOMMENDED ? `That is more than the ${MAX_RECOMMENDED} Cribl recommends: each one costs ingest and storage.` : undefined,
  ].filter((x): x is string => !!x);
}

/** For a view over several datasets: the ones whose sample holds the field (all of them when unknown). */
export function storesHolding(field: string, stores: string[], storedBy?: Record<string, string[]>): string[] {
  if (!storedBy) return stores;
  return stores.filter((s) => storedBy[s]?.includes(field));
}

/** The change on each of `stores` for the ticked fields (a field goes only to the datasets that hold it). */
export function accelChanges(stores: string[], all: Pick<SearchDataset, 'id' | 'acceleratedFields'>[], add: string[], remove: string[], storedBy?: Record<string, string[]>): Array<AccelChange | { dataset: string; error: string }> {
  return stores.map((st) => {
    const before = all.find((d) => d.id === st)?.acceleratedFields ?? [];
    const c = accelChange(st, before, add.filter((f) => storesHolding(f, stores, storedBy).includes(st)), remove);
    return 'error' in c ? { dataset: st, error: c.error } : c;
  });
}
