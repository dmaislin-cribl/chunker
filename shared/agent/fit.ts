// 1.3.127: tool answers that don't fit what Cribl keeps of a tool result (NATIVE_RESULT_CHARS).
// Instead of cutting the JSON text at a character (which hid datasets past the cut, live on demo),
// the answer is shortened by its structure: long strings first, then long lists, each with a note
// saying what was left out and how to read it with read_result. The whole answer stays in the
// conversation (AgentLoop's stash), so no tool needs its own size cap. Pure, for tests.

type Json = Record<string, unknown>;

const len = (v: unknown) => JSON.stringify(v)?.length ?? 0;

/** Strings longer than `max` cut to it, with "…". */
function cutStrings(v: unknown, max: number): unknown {
  if (typeof v === 'string') return v.length > max ? `${v.slice(0, max - 1)}…` : v;
  if (Array.isArray(v)) return v.map((x) => cutStrings(x, max));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v as Json).map(([k, x]) => [k, cutStrings(x, max)]));
  return v;
}

const join = (base: string, k: string | number) => (base ? `${base}.${k}` : String(k));

/** Every list longer than `keep` keeps its first `keep` items and a note on the rest. */
function cutLists(v: unknown, keep: number, ref: string, base: string): unknown {
  if (Array.isArray(v)) {
    const head = v.slice(0, keep).map((x, i) => cutLists(x, keep, ref, join(base, i)));
    if (v.length <= keep) return head;
    return [...head, `… ${v.length - keep} more of ${v.length}: read_result {ref: "${ref}", path: "${base}", offset: ${keep}}`];
  }
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v as Json).map(([k, x]) => [k, cutLists(x, keep, ref, join(base, k))]));
  return v;
}

function longestList(v: unknown): number {
  if (Array.isArray(v)) return Math.max(v.length, ...v.map(longestList));
  if (v && typeof v === 'object') return Math.max(0, ...Object.values(v as Json).map(longestList));
  return 0;
}

/**
 * `value` shortened until its JSON is at most `max` characters: strings to 400, 160, then 80
 * characters, then lists to the most items that fit (at least 1). `base` is the path of `value`
 * inside the stored answer, for the notes. Undefined when even that doesn't fit.
 */
export function shrinkToFit(value: unknown, max: number, ref: string, base = ''): unknown {
  if (len(value) <= max) return value;
  let v: unknown = value;
  for (const s of [400, 160, 80]) {
    v = cutStrings(value, s);
    if (len(v) <= max) return v;
  }
  let lo = 1;
  let hi = longestList(v);
  let best: unknown;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const t = cutLists(v, mid, ref, base);
    if (len(t) <= max) {
      best = t;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return best;
}

/** The part of a stored answer at a dotted path ("result.datasets", "result.items.3"). */
export function atPath(v: unknown, path: string | undefined): { found: boolean; value?: unknown } {
  let at = v;
  for (const p of (path ?? '').split('.').filter(Boolean)) {
    if (Array.isArray(at) && /^\d+$/.test(p)) at = at[Number(p)];
    else if (at && typeof at === 'object' && p in (at as Json)) at = (at as Json)[p];
    else return { found: false };
  }
  return { found: true, value: at };
}

export interface ReadArgs {
  ref: string;
  path?: string;
  /** Lists: only items whose JSON contains this (any case). */
  match?: string;
  offset?: number;
}

/** read_result: one page of a stored answer that fits in `max`. */
export function readStored(stored: unknown, a: ReadArgs, max: number): { ok: true; value: Json } | { ok: false; error: string } {
  const { found, value } = atPath(stored, a.path);
  if (!found) return { ok: false, error: `Nothing at path ${a.path} in ${a.ref}. Paths are dotted, from the top of the answer (for example result.datasets).` };
  const offset = Math.max(0, Math.floor(a.offset ?? 0));
  const room = max - 400;
  if (Array.isArray(value)) {
    const want = a.match?.toLowerCase();
    const all = want ? value.filter((x) => JSON.stringify(x).toLowerCase().includes(want)) : value;
    const items: unknown[] = [];
    for (let i = offset; i < all.length; i++) {
      const item = shrinkToFit(all[i], room, a.ref, join(a.path ?? '', i)) ?? cutStrings(all[i], 80);
      if (items.length && len([...items, item]) > room) break;
      items.push(item);
    }
    const next = offset + items.length;
    return { ok: true, value: { ref: a.ref, path: a.path ?? '', total: all.length, ...(want ? { matching: a.match, of: value.length } : {}), offset, count: items.length, items, ...(next < all.length ? { next: { ref: a.ref, path: a.path ?? '', ...(a.match ? { match: a.match } : {}), offset: next } } : {}) } };
  }
  if (typeof value === 'string') {
    const part = value.slice(offset, offset + room);
    const next = offset + part.length;
    return { ok: true, value: { ref: a.ref, path: a.path ?? '', chars: value.length, offset, text: part, ...(next < value.length ? { next: { ref: a.ref, path: a.path ?? '', offset: next } } : {}) } };
  }
  return { ok: true, value: { ref: a.ref, path: a.path ?? '', value: shrinkToFit(value, room, a.ref, a.path ?? '') ?? cutStrings(value, 80) } };
}
