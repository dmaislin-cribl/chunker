// 1.3.146: Stream objects (1.3.93): the model. Types, Settings rules, KV records, one group as read, the inventory and its CSV.
// Split out of streamObjects.ts, which re-exports every part (layered in the order model, cleanup, sweep, map).
import { csvText } from '../report/tables.js';
import type { CriblApi } from '../api.js';
import { collectorRulesets, isBreakersFile } from './breakers.js';
import { isJobsFile } from './collect.js';
import { isAppId, isAppLakeOutput, isSharedRouteId, stripAppPrefix } from '../ids.js';
import type { KvStore } from '../store.js';
import { type GitStatus, type RoutesTable, statusPaths } from './streamRouting.js';
import type { Run, Settings } from '../types.js';
import { errMsg } from '../text.js';
import { quiet } from '../app/bestEffort.js';

export type ObjKind = 'collector' | 'ruleset' | 'route' | 'router' | 'lake';
export type RuleClass = 'collectors' | 'rulesets' | 'routes';
export type CleanupRule = 'keep' | 'after_run' | 'unused';
export type CleanupMode = 'press' | 'auto' | 'quiet';

export const OBJ_PREFIX = 'streamobj/';
export const UNDO_PREFIX = 'streamobj-undo/';
export const HISTORY_PREFIX = 'streamobj-history/';
/** Removed objects can be put back for this long. */
export const UNDO_DAYS = 7;
/** The backend looks every this many minutes (5 minutes after the alert search cleanup). */
export const SWEEP_EVERY_MIN = 10;
/** Most runs kept in a record. */
const RECORD_RUNS = 10;
const DAY = 86_400_000;

export const KIND_LABEL: Record<ObjKind, string> = { collector: 'Collector', ruleset: 'Event Breaker ruleset', route: 'Route', router: 'Output Router', lake: 'Cribl Lake Destination' };
export const objLabel = (o: Pick<ObjItem, 'kind' | 'id'>) => `${KIND_LABEL[o.kind]} ${o.id}`;
export const ruleClass = (k: ObjKind): RuleClass => (k === 'collector' ? 'collectors' : k === 'ruleset' ? 'rulesets' : 'routes');

/** The file each kind lives in, under groups/<group>/local/cribl/. */
export function isKindFile(kind: ObjKind, path: string): boolean {
  if (kind === 'collector') return isJobsFile(path);
  if (kind === 'ruleset') return isBreakersFile(path);
  // 1.3.110 fix (as isJobsFile): only the group's local file. Cribl's shipped default/cribl/*.yml can be
  // uncommitted after an upgrade (live on demo, 2026-12-20); it is not the app's and must not hold a cleanup.
  if (kind === 'route') return /(^|\/)local\/cribl\/pipelines\/route\.yml$/.test(path);
  return /(^|\/)local\/cribl\/outputs\.yml$/.test(path);
}
export const KIND_FILE: Record<ObjKind, string> = { collector: 'jobs.yml', ruleset: 'breakers.yml', route: 'pipelines/route.yml', router: 'outputs.yml', lake: 'outputs.yml' };

// ---- Settings -------------------------------------------------------------------------------------

export interface CleanupSettings {
  mode: CleanupMode;
  rules: Record<RuleClass, CleanupRule>;
  /** Unused for this many days (rule 'unused'). */
  days: number;
  /** Quiet hours, UTC, start inclusive and end exclusive (may wrap past midnight). */
  quietStart: number;
  quietEnd: number;
}

// 1.3.111: removals deploy the group, and a deploy restarts its Workers' processes (live, 2026-12-20), so
// leftovers go together in one deploy during quiet hours, and the app's rulesets (made once, reused by
// every run) are kept.
export const DEFAULT_CLEANUP: CleanupSettings = { mode: 'quiet', rules: { collectors: 'unused', rulesets: 'keep', routes: 'keep' }, days: 7, quietStart: 22, quietEnd: 6 };

const RULES: CleanupRule[] = ['keep', 'after_run', 'unused'];
export function cleanupSettings(s: Partial<Settings>): CleanupSettings {
  const int = (v: unknown, d: number, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d);
  const rule = (v: unknown, d: CleanupRule) => (RULES.includes(v as CleanupRule) ? (v as CleanupRule) : d);
  return {
    mode: s.objectCleanupMode === 'auto' || s.objectCleanupMode === 'quiet' || s.objectCleanupMode === 'press' ? s.objectCleanupMode : DEFAULT_CLEANUP.mode,
    rules: { collectors: rule(s.cleanupCollectors, DEFAULT_CLEANUP.rules.collectors), rulesets: rule(s.cleanupRulesets, DEFAULT_CLEANUP.rules.rulesets), routes: rule(s.cleanupRoutes, DEFAULT_CLEANUP.rules.routes) },
    days: int(s.cleanupUnusedDays, DEFAULT_CLEANUP.days, 1, 365),
    quietStart: int(s.cleanupQuietStart, DEFAULT_CLEANUP.quietStart, 0, 23),
    quietEnd: int(s.cleanupQuietEnd, DEFAULT_CLEANUP.quietEnd, 0, 23),
  };
}

/** Whether `now` is inside the quiet hours (UTC). Equal start and end: all day. */
export function inQuietHours(c: Pick<CleanupSettings, 'quietStart' | 'quietEnd'>, now: number): boolean {
  const h = new Date(now).getUTCHours();
  if (c.quietStart === c.quietEnd) return true;
  return c.quietStart < c.quietEnd ? h >= c.quietStart && h < c.quietEnd : h >= c.quietStart || h < c.quietEnd;
}

export function ruleText(rule: CleanupRule, days: number): string {
  return rule === 'keep' ? 'Kept until you remove it' : rule === 'after_run' ? 'Removed once no run uses it' : `Removed after ${days} ${days === 1 ? 'day' : 'days'} unused`;
}

// ---- Records --------------------------------------------------------------------------------------

export interface ObjRecord {
  group: string;
  kind: ObjKind;
  id: string;
  /** When the app first saw it (made it, or found it on a read). */
  firstSeen: number;
  /** The runs that used it, newest first. */
  runs?: Array<{ id: string; name: string; at: number }>;
  /** Never removed by a cleanup rule (Keep). */
  keep?: boolean;
  /** Hash of the object as first seen after the app last saved it: a different one means edited in Stream. */
  confHash?: string;
  /** The last automatic cleanup waits: why, since when. */
  hold?: string;
  holdSince?: number;
  /** 1.3.134: someone approved its removal (Stream map); the automatic cleanup removes nothing without it. */
  approvedAt?: number;
  approvedBy?: string;
}

/** Shared by the other streamObj parts. */
export const keyPart = (s: string) => s.replace(/[^A-Za-z0-9_.-]/g, '_');
export const recordKey = (group: string, kind: ObjKind, id: string) => `${OBJ_PREFIX}${keyPart(group)}/${kind}/${keyPart(id)}`;
export const undoKey = (group: string, kind: ObjKind, id: string) => `${UNDO_PREFIX}${keyPart(group)}/${kind}/${keyPart(id)}`;

/** Stable JSON (sorted keys), without what Cribl adds or changes by itself. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v as object).filter((k) => k !== 'status' && k !== 'notes').sort().map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

export function confHash(conf: unknown): string {
  let h = 0x811c9dc5;
  const s = stable(conf);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

/** A record with this run added at the front (a run once, newest first) and the conf baseline reset when the app saved it. */
export function touchRecord(prev: ObjRecord | undefined, o: { group: string; kind: ObjKind; id: string }, run: { id: string; name: string }, now: number, saved = false): ObjRecord {
  const runs = [{ id: run.id, name: run.name, at: now }, ...(prev?.runs ?? []).filter((r) => r.id !== run.id)].slice(0, RECORD_RUNS);
  const next: ObjRecord = { ...(prev ?? { firstSeen: now }), group: o.group, kind: o.kind, id: o.id, runs };
  if (saved) delete next.confHash;
  delete next.hold;
  delete next.holdSince;
  return next;
}

/** The engine: these objects are used by this run (and `saved` ones were just written by the app). Best effort. */
export async function noteObjects(kv: Pick<KvStore, 'get' | 'put'>, objs: Array<{ group: string; kind: ObjKind; id: string; saved?: boolean }>, run: Pick<Run, 'id' | 'config'>, now: number): Promise<void> {
  await Promise.all(objs.filter((o) => isAppId(o.id)).map(async (o) => {
    const key = recordKey(o.group, o.kind, o.id);
    const prev = await kv.get<ObjRecord>(key).catch(quiet('streamObjects'));
    await kv.put(key, touchRecord(prev, o, { id: run.id, name: run.config.name }, now, o.saved));
  }));
}

// ---- One Worker Group as read -------------------------------------------------------------------

export interface GroupSnapshot {
  group: string;
  jobs: Array<Record<string, unknown>>;
  breakers: Array<Record<string, unknown>>;
  routes: RoutesTable;
  outputs: Array<Record<string, unknown>>;
  inputs: Array<Record<string, unknown>>;
  status?: GitStatus;
  /** Read errors of the optional parts (inputs, rulesets, Collectors). */
  partial?: string[];
}

/** Reads what the map and the cleanup need (six calls). Routes and outputs must read; the rest may fail. */
export async function readGroup(api: CriblApi, group: string): Promise<GroupSnapshot> {
  const partial: string[] = [];
  const soft = <T>(what: string, p: Promise<T>, d: T) => p.catch((e: unknown) => {
    partial.push(`${what}: ${errMsg(e)}`);
    return d;
  });
  const [routes, outputs, jobs, breakers, inputs, status] = await Promise.all([
    api.routesTable(group),
    api.streamOutputs(group),
    soft('Collectors', api.streamJobs(group), []),
    soft('Event Breaker rulesets', api.streamBreakerConfs(group), []),
    soft('Sources', api.streamInputs(group), []),
    api.versionStatus(group).catch(quiet('streamObjects')),
  ]);
  return { group, jobs, breakers, routes, outputs, inputs, status, ...(partial.length ? { partial } : {}) };
}

// ---- The inventory --------------------------------------------------------------------------------

export type ObjStatus = 'in_use' | 'left_over' | 'kept';

export interface ObjItem {
  group: string;
  kind: ObjKind;
  id: string;
  status: ObjStatus;
  /** Active runs that use it. */
  usedByRuns: Array<{ id: string; name: string }>;
  /** Things outside the app (or other app objects that stay) that use it. */
  usedBy: string[];
  /** Why it can't be removed now. */
  blocked?: string;
  /** The run that used it last, and when it was last used (ms; undefined: unknown). */
  lastRun?: { id: string; name: string };
  lastUsed?: number;
  firstSeen?: number;
  /** Its file has uncommitted changes (anyone's). */
  uncommitted?: boolean;
  /** Changed in Stream since the app saved it: never removed by a rule. */
  edited?: boolean;
  keep?: boolean;
  disabled?: boolean;
  /** Reusable Route or Output Router (shared by runs). */
  reusable?: boolean;
  /** Lake Destination: the dataset it writes to. */
  dataset?: string;
  /** Collector: what it reads. */
  detail?: string;
  hold?: string;
  /** Due under the cleanup rules, and why. */
  due?: boolean;
  dueWhy?: string;
  /** 1.3.134: its removal is approved (on the Stream map, or by a run's cleanup task). */
  approved?: boolean;
  conf: Record<string, unknown>;
}

export interface RunUse {
  id: string;
  name: string;
  active: boolean;
  /** Epoch ms of the run's last update (≈ when it ended, for finished runs). */
  updatedAt: number;
}

/** What one active run uses in Stream (from the full Run). */
export function runObjects(run: Run): Array<{ group: string; kind: ObjKind; id: string }> {
  const out: Array<{ group: string; kind: ObjKind; id: string }> = [];
  const c = run.config.collect;
  if (c && run.collect?.jobId) out.push({ group: c.group, kind: 'collector', id: run.collect.jobId });
  if (c) for (const r of collectorRulesets(c.source)) out.push({ group: c.group, kind: 'ruleset', id: r });
  // 1.3.152: a Stream Replay landing sends through this Lake Destination, so it is in use while the run is.
  if (c?.output && isAppLakeOutput(c.output)) out.push({ group: c.group, kind: 'lake', id: c.output });
  for (const s of run.streamSetup ?? []) {
    if (s.cleanup === 'completed' && !s.shared) continue;
    out.push({ group: s.group, kind: 'route', id: s.routeId });
    if (s.routerId) out.push({ group: s.group, kind: 'router', id: s.routerId });
    for (const id of s.createdOutputs ?? []) out.push({ group: s.group, kind: 'lake', id });
  }
  return out;
}

/** Shared by the other streamObj parts. */
export const confRulesets = (conf: Record<string, unknown> | undefined): string[] => {
  const v = (conf?.input as { breakerRulesets?: unknown } | undefined)?.breakerRulesets ?? conf?.breakerRulesets;
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
};

/** Shared by the other streamObj parts. */
export function collectorDetail(j: Record<string, unknown>): string | undefined {
  const c = j.collector as { type?: string; conf?: Record<string, unknown> } | undefined;
  if (!c) return undefined;
  const conf = c.conf ?? {};
  const unq = (v: unknown) => String(v ?? '?').replace(/^(['"`])(.*)\1$/, '$2');
  if (c.type === 's3') return `S3 bucket ${unq(conf.bucket)}${conf.path ? `, path ${String(conf.path)}` : ''}`;
  if (c.type === 'cribl_lake') return `Cribl Lake dataset ${unq(conf.dataset)}`;
  return c.type;
}

/**
 * The app's objects in one group, with what uses them, when they were last used and whether a rule
 * makes them due. `active` maps "group/kind/id" to the active runs that use it.
 */
export function inventoryOf(snap: GroupSnapshot, records: Map<string, ObjRecord>, runs: RunUse[], active: Map<string, Array<{ id: string; name: string }>>, c: CleanupSettings, now: number): ObjItem[] {
  const g = snap.group;
  const pending = new Set(snap.status ? statusPaths(snap.status) : []);
  const uncommitted = (kind: ObjKind) => [...pending].some((p) => p.startsWith(`groups/${g}/`) && isKindFile(kind, p));
  const runOf = new Map(runs.map((r) => [r.id, r]));
  const items: ObjItem[] = [];
  const add = (kind: ObjKind, conf: Record<string, unknown>, extra: Partial<ObjItem> = {}) => {
    const id = String(conf.id);
    const rec = records.get(recordKey(g, kind, id));
    const usedByRuns = active.get(`${g}/${kind}/${id}`) ?? [];
    // Last used: the newest run in the record (its last update), or a run named in the id (Routes).
    const known = (rec?.runs ?? []).map((r) => ({ r, at: Math.max(r.at, runOf.get(r.id)?.updatedAt ?? 0) }));
    const owner = kind === 'route' || kind === 'router' ? runs.filter((r) => (stripAppPrefix(id) ?? '').startsWith(`${r.id}_`)).sort((a, b) => b.id.length - a.id.length)[0] : undefined;
    if (owner && !known.some((k) => k.r.id === owner.id)) known.push({ r: { id: owner.id, name: owner.name, at: owner.updatedAt }, at: owner.updatedAt });
    known.sort((a, b) => b.at - a.at);
    const last = known[0];
    const edited = (kind === 'collector' || kind === 'ruleset') && !!rec?.confHash && rec.confHash !== confHash(conf);
    items.push({
      group: g, kind, id, conf,
      status: usedByRuns.length ? 'in_use' : rec?.keep ? 'kept' : 'left_over',
      usedByRuns,
      usedBy: [],
      ...(last ? { lastRun: { id: last.r.id, name: last.r.name }, lastUsed: usedByRuns.length ? now : last.at } : {}),
      firstSeen: rec?.firstSeen,
      uncommitted: uncommitted(kind),
      edited,
      keep: rec?.keep,
      hold: rec?.hold,
      ...extra,
    });
  };
  for (const j of snap.jobs) if (j.type === 'collection' && isAppId(j.id)) add('collector', j, { detail: collectorDetail(j) });
  for (const b of snap.breakers) if (isAppId(b.id)) add('ruleset', b, { detail: `${Array.isArray(b.rules) ? b.rules.length : 0} rule${Array.isArray(b.rules) && b.rules.length === 1 ? '' : 's'}` });
  for (const r of snap.routes.routes) if (isAppId(r.id)) add('route', r as Record<string, unknown>, { disabled: r.disabled === true, reusable: isSharedRouteId(String(r.id)), detail: `${r.pipeline ? `Pipeline ${String(r.pipeline)}, ` : ''}to ${String(r.output ?? '?')}` });
  for (const o of snap.outputs) {
    if (!isAppId(o.id)) continue;
    const lake = isAppLakeOutput(String(o.id));
    const ds = o.destPath ?? o.dest;
    add(lake ? 'lake' : 'router', o, { reusable: !lake && isSharedRouteId(String(o.id)), ...(lake && typeof ds === 'string' ? { dataset: ds, detail: `Lake dataset ${ds}` } : {}) });
  }
  // What uses each one, outside active runs.
  for (const i of items) {
    if (i.kind === 'ruleset') {
      i.usedBy = [
        ...snap.inputs.filter((x) => confRulesets(x).includes(i.id)).map((x) => `Source ${String(x.id)}`),
        ...snap.jobs.filter((x) => x.id !== i.id && confRulesets(x).includes(i.id)).map((x) => `Collector ${String(x.id)}`),
      ];
    } else if (i.kind === 'router' || i.kind === 'lake') {
      i.usedBy = [
        ...snap.routes.routes.filter((r) => r.output === i.id && r.disabled !== true).map((r) => `Route ${String(r.id)}`),
        ...snap.outputs.filter((o) => o.id !== i.id && JSON.stringify(o.rules ?? o.conf ?? '').includes(`"${i.id}"`)).map((o) => `Output Router ${String(o.id)}`),
        ...snap.jobs.filter((j) => (j.input as { output?: unknown } | undefined)?.output === i.id).map((j) => `Collector ${String(j.id)}`),
      ];
    }
    if (i.usedBy.length && i.status === 'left_over') i.status = 'in_use';
    i.blocked = i.usedByRuns.length
      ? `Run ${i.usedByRuns.map((r) => r.name).join(', ')} ${i.usedByRuns.length === 1 ? 'uses' : 'use'} it.`
      : i.usedBy.length ? `${i.usedBy.slice(0, 3).join(', ')}${i.usedBy.length > 3 ? ', …' : ''} ${i.usedBy.length === 1 ? 'uses' : 'use'} it.` : undefined;
    const d = dueFor(i, c, now);
    i.due = d.due;
    i.dueWhy = d.why;
  }
  return items;
}

/**
 * Whether a cleanup rule makes it due. Never while something uses it, kept, or edited in Stream; Routes
 * and Destinations only once nothing sends to them. Objects with no known use count from first seen.
 */
export function dueFor(i: Pick<ObjItem, 'kind' | 'blocked' | 'keep' | 'edited' | 'lastUsed' | 'firstSeen' | 'status'>, c: CleanupSettings, now: number): { due: boolean; why: string } {
  const rule = c.rules[ruleClass(i.kind)];
  if (i.blocked) return { due: false, why: i.blocked };
  if (i.keep) return { due: false, why: 'You chose Keep.' };
  if (i.edited) return { due: false, why: 'Changed in Stream since the app saved it, so no rule removes it. Remove it yourself if no one needs it.' };
  if (rule === 'keep') return { due: false, why: `${ruleText(rule, c.days)} (Settings).` };
  const since = i.lastUsed ?? i.firstSeen;
  if (rule === 'after_run') return { due: true, why: 'No run uses it.' };
  if (since === undefined) return { due: false, why: 'Not used yet.' };
  const left = since + c.days * DAY - now;
  if (left <= 0) return { due: true, why: `Unused for ${Math.floor((now - since) / DAY)} days.` };
  return { due: false, why: `Due in ${Math.ceil(left / DAY)} ${Math.ceil(left / DAY) === 1 ? 'day' : 'days'} if no run uses it.` };
}

export function inventoryCsv(items: ObjItem[]): string {
  const head = ['worker_group', 'type', 'id', 'status', 'file', 'last_run', 'last_used_utc', 'first_seen_utc', 'uncommitted', 'edited_in_stream', 'keep', 'due', 'why', 'detail'];
  const iso = (n?: number) => (n ? new Date(n).toISOString() : '');
  const rows = items.map((i) => [i.group, KIND_LABEL[i.kind], i.id, i.status, KIND_FILE[i.kind], i.lastRun?.name, iso(i.lastUsed), iso(i.firstSeen), i.uncommitted ? 'yes' : '', i.edited ? 'yes' : '', i.keep ? 'yes' : '', i.due ? 'yes' : '', i.dueWhy, i.detail]);
  return csvText([head, ...rows], { end: false });
}
