// 1.3.138: New benchmark templates, in the app's KV store:
//   bench/tpl/<id>   one BenchTemplate: the wizard's choices (datasets, window, searches, copies, settings)
//                    and the step it was saved at.
// A template saved from a quick range ("Last 24 hours") keeps the quick range, so opening it later
// searches the newest 24 hours; any other window is kept as it was. Templates are shared by everyone
// who uses the app, like the Search library. Pure parts are tested in tests/benchTemplates.test.ts.
import type { KvStore } from '../store.js';
import type { TimeZoneMode } from '../types.js';
import { quiet } from '../app/bestEffort.js';
import type { BenchPick } from './benchRuns.js';
import {
  MAX_TIMEOUT_MINUTES, type ArrayMode, type BenchDest, type BenchFields, type BenchShape, type BenchTestId, type BenchmarkSpec, type LibSearch,
} from './benchmark.js';

export const BENCH_TPL = 'bench/tpl/';
/** KV keys take only these characters (a 400 otherwise, live). */
export const TEMPLATE_ID = /^[a-z0-9][a-z0-9_-]{0,47}$/;
export const MAX_TEMPLATE_NAME = 120;

/** Everything New benchmark asks, as plain data. */
export interface BenchDraft {
  name?: string;
  picks: BenchPick[];
  /** Each dataset over its own run's range. */
  ownWindows?: boolean;
  /** A quick range (re-applied from now when opened), or a fixed window (epoch seconds). */
  range: { quick?: string; quickSec?: number; earliest?: number; latest?: number };
  timeZone?: TimeZoneMode;
  arrayModes?: ArrayMode[];
  copyOn?: boolean;
  shapes?: BenchShape[];
  dests?: BenchDest[];
  format?: 'json' | 'parquet';
  engine?: string;
  fields?: BenchFields;
  tests: BenchTestId[];
  custom?: string;
  /** Windows the person gave searches (the automatic ones are worked out again). */
  windows?: Record<string, number>;
  n?: number;
  repeats?: number;
  timeoutMinutes?: number;
  /** Copies of the library searches it picks, so it opens the same if the library changes. */
  searches?: LibSearch[];
}

export interface BenchTemplate {
  id: string;
  name: string;
  description?: string;
  /** The step (0-3) it was saved at, where it opens. */
  step: number;
  draft: BenchDraft;
  createdAt: number;
  createdBy?: string;
  updatedAt: number;
}

/** A template id from its name: lowercase words joined by -, unique among the ids taken. */
export function templateIdFor(name: string, taken: Iterable<string>): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'benchmark';
  const used = new Set(taken);
  if (!used.has(base) && TEMPLATE_ID.test(base)) return base;
  for (let i = 2; ; i++) {
    const id = `${base.slice(0, 44)}-${i}`;
    if (!used.has(id)) return id;
  }
}

export function validateTemplate(t: Pick<BenchTemplate, 'id' | 'name' | 'step' | 'draft'>): string[] {
  const out: string[] = [];
  if (!TEMPLATE_ID.test(t.id)) out.push('The template id must be lowercase letters, digits, - or _ (48 at most).');
  if (!t.name.trim()) out.push('Name the template.');
  if (t.name.length > MAX_TEMPLATE_NAME) out.push(`The name can be ${MAX_TEMPLATE_NAME} characters at most.`);
  if (!(t.step >= 0 && t.step <= 3)) out.push('The step must be 0 to 3.');
  if (!Array.isArray(t.draft?.picks) || !Array.isArray(t.draft?.tests)) out.push('The template has no datasets or searches list.');
  const to = t.draft?.timeoutMinutes;
  if (to !== undefined && !(to >= 1 && to <= MAX_TIMEOUT_MINUTES)) out.push(`The timeout must be 1 to ${MAX_TIMEOUT_MINUTES} minutes.`);
  return out;
}

/**
 * A benchmark's choices as a draft (Edit as new, Save as template on a benchmark). Its window is kept as
 * it was; the windows it gave searches are kept as chosen.
 */
export function draftFromSpec(s: BenchmarkSpec): BenchDraft {
  const picks: BenchPick[] = [
    { datasetId: s.source.datasetId },
    ...(s.others ?? []).map((o) => ({ datasetId: o.datasetId, ...(o.from ? { from: o.from } : {}), ...(o.earliest !== undefined ? { earliest: o.earliest, latest: o.latest } : {}) })),
  ];
  const own = (s.others ?? []).some((o) => o.earliest !== undefined);
  return {
    name: s.name,
    picks,
    ...(own ? { ownWindows: true } : {}),
    range: { earliest: s.earliest, latest: s.latest },
    ...(s.timeZone ? { timeZone: s.timeZone } : {}),
    ...(s.arrayModes ? { arrayModes: s.arrayModes } : {}),
    copyOn: s.dests.length > 0,
    shapes: s.shapes,
    ...(s.dests.length ? { dests: s.dests } : {}),
    ...(s.lake?.format ? { format: s.lake.format } : {}),
    ...(s.lakehouse?.engineId ? { engine: s.lakehouse.engineId } : {}),
    fields: s.fields,
    tests: s.tests,
    ...(s.custom ? { custom: s.custom } : {}),
    ...(s.windows && Object.keys(s.windows).length ? { windows: Object.fromEntries(Object.entries(s.windows).filter((e): e is [string, number] => typeof e[1] === 'number')) } : {}),
    n: s.n,
    repeats: s.repeats,
    timeoutMinutes: s.timeoutMinutes,
    ...(s.searches?.length ? { searches: s.searches } : {}),
  };
}

/** The window a draft opens with: its quick range from now, or its fixed window. */
export function draftRange(d: Pick<BenchDraft, 'range'>): { quick?: { key: string; sec: number }; earliest?: number; latest?: number } {
  if (d.range.quick && d.range.quickSec) return { quick: { key: d.range.quick, sec: d.range.quickSec } };
  return d.range.earliest !== undefined && d.range.latest !== undefined ? { earliest: d.range.earliest, latest: d.range.latest } : {};
}

/** In words, for the template list. */
export function templateSummary(t: BenchTemplate): string {
  const d = t.draft;
  const sets = d.picks.map((p) => p.datasetId);
  const win = d.range.quick ? `the newest ${d.range.quick}` : 'a fixed window';
  return `${sets.length ? `${sets[0]}${sets.length > 1 ? ` and ${sets.length - 1} more` : ''}` : 'No datasets yet'}, ${win}, ${d.tests.length} ${d.tests.length === 1 ? 'search' : 'searches'}${d.copyOn ? ', with copies' : ''}.`;
}

export class BenchTemplates {
  readonly kv: KvStore;
  constructor(kv: KvStore) {
    this.kv = kv;
  }

  async list(): Promise<BenchTemplate[]> {
    const keys = await this.kv.keys(BENCH_TPL);
    const out: BenchTemplate[] = [];
    for (const k of keys) {
      const v = await this.kv.get<BenchTemplate>(k).catch(quiet('benchTemplates'));
      if (v && v.draft && Array.isArray(v.draft.picks)) out.push(v);
    }
    return out.sort((a, z) => a.name.localeCompare(z.name));
  }

  get(id: string): Promise<BenchTemplate | undefined> {
    return this.kv.get<BenchTemplate>(`${BENCH_TPL}${id}`);
  }

  async save(t: BenchTemplate): Promise<void> {
    const problems = validateTemplate(t);
    if (problems.length) throw new Error(problems.join(' '));
    await this.kv.put(`${BENCH_TPL}${t.id}`, t);
  }

  delete(id: string): Promise<void> {
    if (!TEMPLATE_ID.test(id)) throw new Error(`Not a template id: ${id}`);
    return this.kv.delete(`${BENCH_TPL}${id}`);
  }
}
