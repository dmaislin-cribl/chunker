import { numText } from '../text.js';
// 1.3.103: events longer than the dataset's datatype allows. Cribl Search splits such an event into
// pieces of exactly Max Event Bytes; each full-size piece carries __isBroken=true (docs: v2 Datatypes,
// v1 Datatypes). For CloudTrail that turns one file into several pieces that aren't JSON, and a copy
// made from them is wrong. Seen live (demo, 2026-12-19): 2,873 of 9,198 CloudTrail files in 2 days were
// over 64 KB, the largest 7.5 MB, against v2's default of 65,536 bytes.
//
// The check reads the dataset's config and its datatypes (or v1 rulesets) and looks at the test
// sample. The fix raises the limit on the datatype the dataset uses: in place for your own (custom)
// datatype; for one of Cribl's, as a chunker_ copy that the dataset is then pointed at. Only on a
// button press, after a confirmation that says exactly what changes.

/** v2 datatypes without maxEventBytes, and Cribl's documented range. */
export const V2_DEFAULT_EVENT_BYTES = 65_536;
export const V1_DEFAULT_EVENT_BYTES = 51_200;
export const MAX_EVENT_BYTES = 134_217_728;
/** Cribl's search results hold at most this much of an event's _raw (live 2026-12-19: 4 MB files came back
 * as exactly 2,097,152 bytes in results, while strlen(_raw) in a summarize said 4,016,828). */
export const RESULT_RAW_CAP = 2_097_152;
/** Raising never goes below this (1 MiB). */
const MIN_RAISE = 1_048_576;
/** An event this close to the limit (share of it) is worth a warning. */
const NEAR = 0.5;

export interface LimitSource {
  kind: 'datatype' | 'ruleset';
  id: string;
  /** 'cribl' = built-in, read-only; 'custom' = yours. */
  lib?: string;
  bytes: number;
  /** maxEventBytes was set on it (false: Cribl's default applies). */
  set: boolean;
}

type Obj = Record<string, unknown>;
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);

/** The datatypes (v2: paths[].filters[].dataTypeId) or rulesets (v1: breakerRulesets) a dataset uses, with their limits. */
export function eventLimits(dataset: Obj, datatypes: Obj[], rulesets: Obj[]): LimitSource[] {
  const paths = Array.isArray(dataset.paths) ? (dataset.paths as Obj[]) : [];
  const typeIds = [...new Set(paths.flatMap((p) => (Array.isArray(p.filters) ? (p.filters as Obj[]) : [])).map((f) => f.dataTypeId).filter((v): v is string => typeof v === 'string' && !!v))];
  if (dataset.searchVersion === 'v2' || typeIds.length) {
    return typeIds.map((id) => {
      const dt = datatypes.find((d) => d.id === id);
      const bytes = num(dt?.maxEventBytes);
      return { kind: 'datatype' as const, id, lib: typeof dt?.lib === 'string' ? dt.lib : undefined, bytes: bytes ?? V2_DEFAULT_EVENT_BYTES, set: bytes !== undefined };
    });
  }
  const ids = Array.isArray(dataset.breakerRulesets) ? (dataset.breakerRulesets as unknown[]).filter((v): v is string => typeof v === 'string') : [];
  return ids.map((id) => {
    const rs = rulesets.find((r) => r.id === id);
    const rules = (Array.isArray(rs?.rules) ? (rs!.rules as Obj[]) : []).filter((r) => !r.disabled);
    const sizes = rules.map((r) => num(r.maxEventBytes)).filter((v): v is number => v !== undefined);
    return { kind: 'ruleset' as const, id, lib: typeof rs?.lib === 'string' ? rs.lib : undefined, bytes: sizes.length ? Math.min(...sizes) : V1_DEFAULT_EVENT_BYTES, set: sizes.length > 0 };
  });
}

export interface SampleSizes {
  /** Events with _raw in the sample. */
  checked: number;
  /** Pieces Cribl split off (__isBroken, or exactly the limit long). */
  broken: number;
  /** Bytes of the longest _raw. */
  largest: number;
  /** The longest came back cut at RESULT_RAW_CAP, so it is at least that long. */
  capped?: boolean;
}

const bytesOf = (s: string) => new TextEncoder().encode(s).length;

export function sampleSizes(rows: Obj[], limit: number): SampleSizes {
  let checked = 0, broken = 0, largest = 0, capped = false;
  for (const r of rows) {
    const raw = r._raw;
    const isBroken = r.__isBroken === true || r.__isBroken === 'true';
    if (typeof raw !== 'string') {
      if (isBroken) broken++;
      continue;
    }
    checked++;
    const n = bytesOf(raw);
    largest = Math.max(largest, n);
    if (n === RESULT_RAW_CAP && limit !== RESULT_RAW_CAP) capped = true;
    if (isBroken || n === limit) broken++;
  }
  return { checked, broken, largest, ...(capped ? { capped } : {}) };
}

/** A limit with room: four times the largest event seen, a power of two, 1 MiB to 128 MiB. When events
 * were split, their real size is unknown, so the most Cribl allows. */
export function proposedLimit(s: SampleSizes): number {
  if (s.broken || s.capped) return MAX_EVENT_BYTES;
  let v = MIN_RAISE;
  while (v < s.largest * 4 && v < MAX_EVENT_BYTES) v *= 2;
  return Math.min(v, MAX_EVENT_BYTES);
}

export interface SizeAdvice {
  state: 'broken' | 'over' | 'near' | 'ok' | 'unknown';
  title: string;
  text: string;
  /** What Raise the limit would do; absent when the app can't (v1 rulesets) or there is nothing to do. */
  fix?: { source: LimitSource; to: number; copy?: string };
}

export const kb = (n: number) => (n >= 1_048_576 ? `${(n / 1_048_576).toFixed(n % 1_048_576 ? 1 : 0)} MB` : `${numText(Math.round(n / 1024))} KB`);

/** The id of the app's copy of one of Cribl's datatypes. */
export const copyId = (id: string) => `chunker_${id.replace(/[^A-Za-z0-9_]/g, '_')}_large`.slice(0, 100);

export function sizeAdvice(datasetId: string, limits: LimitSource[], s: SampleSizes): SizeAdvice {
  if (!limits.length) return { state: 'unknown', title: 'Event size not checked', text: `${datasetId} names no datatype, so its event size limit isn't known.` };
  // The tightest limit is the one that bites first.
  const src = limits.reduce((a, b) => (b.bytes < a.bytes ? b : a));
  const what = `${src.kind === 'datatype' ? 'datatype' : 'ruleset'} ${src.id}`;
  const longest = s.capped ? `at least ${kb(s.largest)} (search results hold at most ${kb(RESULT_RAW_CAP)} of an event; Check every event measures the whole)` : kb(s.largest);
  const limitText = `${kb(src.bytes)} (${numText(src.bytes)} bytes${src.set ? '' : `, Cribl's default`})`;
  if (!s.checked && !s.broken) return { state: 'unknown', title: 'Event size not checked', text: `The test events have no _raw to measure. ${datasetId}'s ${what} allows events up to ${limitText}.` };
  const to = proposedLimit(s);
  const canFix = src.kind === 'datatype' && to > src.bytes;
  const fix = canFix ? { source: src, to, ...(src.lib === 'custom' ? {} : { copy: copyId(src.id) }) } : undefined;
  const how = !canFix
    ? src.kind === 'ruleset' ? ` Raise Max Event Bytes on the ruleset's rules in Cribl Search (Data > Datatypes, v1): Cribl's own rulesets can't be edited, so clone one first and point the dataset at the clone. Or move the dataset to v2 datatypes.` : ''
    : fix?.copy
      ? ` ${src.id} is one of Cribl's datatypes and can't be changed, so Raise the limit makes a copy, ${fix.copy}, allowing ${kb(to)}, and points ${datasetId} at it.`
      : ` Raise the limit sets ${src.id} to ${kb(to)}.`;
  if (s.broken) {
    return {
      state: 'broken',
      title: `Events are split: longer than ${datasetId}'s ${what} allows`,
      text: `${numText(s.broken)} of the ${numText(s.checked || s.broken)} test events are pieces of longer ones: Cribl Search cuts an event at ${limitText} and passes on the pieces separately, so the copy would hold broken events (JSON split mid-way, counts too high).${how} Run Test query again after that; runs already made from this dataset hold the broken pieces and need running again.`,
      ...(fix ? { fix } : {}),
    };
  }
  if (s.largest > src.bytes) {
    // 1.3.106: whole events longer than the limit still need it raised. 1.3.104 called this fine because
    // a sample came back whole; the user's CloudTrail runs then failed until the datatype's Max Event
    // Bytes was raised, and ran with no errors after (2026-12-19). Some reads cut, some don't.
    return {
      state: 'over',
      title: `Events are longer than ${datasetId}'s ${what} allows`,
      text: `The longest test event is ${longest}, but the ${what} allows ${limitText}. These came back whole, but Cribl Search can still cut events at the limit, and large JSON events (CloudTrail files) failed in real runs until the limit was raised.${how || ` Raise Max Event Bytes on it in Cribl Search (Data > Datatypes); if it is one of Cribl's, which can't be edited, clone it, raise the clone and point ${datasetId} at it.`} Do this before starting the run.`,
      ...(fix ? { fix } : {}),
    };
  }
  if (s.largest >= src.bytes * NEAR) {
    return {
      state: 'near',
      title: `Some events are close to ${datasetId}'s event size limit`,
      text: `The longest test event is ${longest}, ${Math.round((s.largest / src.bytes) * 100)}% of what the ${what} allows (${limitText}). A longer one elsewhere in the range would be split into pieces.${how}`,
      ...(fix ? { fix } : {}),
    };
  }
  return { state: 'ok', title: 'Event size is fine', text: `The longest test event is ${longest}; the ${what} allows ${limitText}.` };
}

/** Every event in a window, not just the test sample: how long the longest is and how many are pieces
 * cut at the limit (proven live: strlen(_raw) works in summarize on S3 and Lake datasets). */
export function sizeCheckQuery(datasetId: string, limit: number): string {
  // A piece is exactly the limit long or marked __isBroken (queryable, live). Longer whole events still
  // count against the limit: largest > limit is the 'over' warning (1.3.106).
  return `dataset=${JSON.stringify(datasetId)} | extend n=strlen(_raw) | summarize events=count(), largest=max(n), broken=countif(n == ${Math.floor(limit)} or __isBroken == true)`;
}

export function readSizeCheck(row: Record<string, unknown> | undefined): SampleSizes | undefined {
  if (!row) return undefined;
  const n = (k: string) => (typeof row[k] === 'number' ? (row[k] as number) : Number(row[k]));
  const events = n('events');
  if (!Number.isFinite(events)) return undefined;
  return { checked: events, broken: Number.isFinite(n('broken')) ? n('broken') : 0, largest: Number.isFinite(n('largest')) ? n('largest') : 0 };
}
