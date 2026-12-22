// Stream objects the app made (1.3.93): its Collectors, Event Breaker rulesets, Routes, Output Routers
// and Cribl Lake Destinations (all chunker_*), with a small record of each, cleanup rules, and a
// cleanup that commits and deploys only the app's own files.
//
//   record   KV streamobj/<group>/<kind>/<id>: when the app first saw it, the runs that used it (newest
//            first), whether to keep it, and a hash of it as first seen (to tell an edit made in Stream)
//   rules    Settings: per type keep, after the run, or after N days unused (default 7 days unused,
//            Routes and Destinations kept: runs already remove their own)
//   cleanup  per Worker Group: delete the chosen objects, commit only their files, deploy that commit.
//            Cribl commits whole files and deploys whole versions, so it waits on hold, writing nothing,
//            while one of those files has someone else's uncommitted change, or the group has commits
//            not yet deployed (a deploy would make them live too).
//   undo     KV streamobj-undo/...: a copy of each removed Collector, ruleset or Destination for
//            UNDO_DAYS; Put back saves it again and commits and deploys the same way.
//   sweep    the backend, every 10 minutes, one group at a time: due objects, when Settings allow it
//            (on press only by default; automatic; or automatic within quiet hours, UTC).
//
// Pure except readGroup, cleanupGroup, restoreObject, noteObjects and sweepStreamObjects.

import type { CriblApi } from '../api.js';
import { collectorRulesets, isBreakersFile } from './breakers.js';
import { isJobsFile } from './collect.js';
import { GROUP_LOCK_MS, changeRoutingTable, outputUsed } from '../engine/stream.js';
import { assertAppId, isAppId, isAppLakeOutput, isSharedRouteId, stripAppPrefix } from '../ids.js';
import type { KvStore, RunStore } from '../store.js';
import { type GitStatus, type RoutesTable, hasRoute, shortFiles, statusPaths, undeployedChanges, withoutRoute } from './streamRouting.js';
import type { Run, RunSummary, Settings } from '../types.js';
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
const ACTIVE = new Set<RunSummary['status']>(['running', 'paused', 'waiting_to_send']);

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

const keyPart = (s: string) => s.replace(/[^A-Za-z0-9_.-]/g, '_');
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
  for (const s of run.streamSetup ?? []) {
    if (s.cleanup === 'completed' && !s.shared) continue;
    out.push({ group: s.group, kind: 'route', id: s.routeId });
    if (s.routerId) out.push({ group: s.group, kind: 'router', id: s.routerId });
    for (const id of s.createdOutputs ?? []) out.push({ group: s.group, kind: 'lake', id });
  }
  return out;
}

const confRulesets = (conf: Record<string, unknown> | undefined): string[] => {
  const v = (conf?.input as { breakerRulesets?: unknown } | undefined)?.breakerRulesets ?? conf?.breakerRulesets;
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
};

function collectorDetail(j: Record<string, unknown>): string | undefined {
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

// ---- Cleanup --------------------------------------------------------------------------------------

export interface CleanupResult {
  group: string;
  removed: Array<{ kind: ObjKind; id: string }>;
  skipped: Array<{ kind: ObjKind; id: string; why: string }>;
  /** Nothing written: why it waits. */
  hold?: string;
  holdFor?: 'commit' | 'deploy' | 'read';
  commit?: string;
  deployed?: boolean;
  /** The files committed. */
  files?: string[];
  /** Other uncommitted files in the group, left alone. */
  leftAlone?: string[];
  error?: string;
}

/** What would stop a cleanup touching these kinds in the group now (read-only, three calls). */
export async function cleanupGuard(api: CriblApi, group: string, kinds: ObjKind[]): Promise<{ hold?: string; holdFor?: 'commit' | 'deploy' | 'read'; theirs: string[]; status?: GitStatus }> {
  const status = await api.versionStatus(group);
  if (!status) return { hold: `The app couldn't read Worker Group ${group}'s uncommitted changes, so it can't tell whether a commit would take someone else's along.`, holdFor: 'read', theirs: [] };
  const theirs = statusPaths(status).filter((p) => p.startsWith(`groups/${group}/`));
  const inFiles = theirs.filter((p) => kinds.some((k) => isKindFile(k, p)));
  if (inFiles.length) return { hold: `Worker Group ${group} has uncommitted changes in ${shortFiles(inFiles, group)}, the file${inFiles.length === 1 ? '' : 's'} this cleanup would commit. Cribl commits whole files, so committing now would take those changes along. Commit or undo them in Stream first.`, holdFor: 'commit', theirs, status };
  const live = await api.groupConfigVersion(group).catch(quiet('streamObjects'));
  const changed = live ? await api.filesChangedSince(group, live).catch(quiet('streamObjects')) : undefined;
  const others = undeployedChanges(group, changed, status);
  if (others.length) return { hold: `Worker Group ${group} has changes committed but not deployed (${shortFiles(others, group)}). A deploy makes every commit up to it live, so the cleanup's deploy would make those live too. Deploy or revert them in Stream first.`, holdFor: 'deploy', theirs, status };
  return { theirs, status };
}

/** Removal order: what sends first, what is sent to last. */
const ORDER: ObjKind[] = ['route', 'router', 'lake', 'collector', 'ruleset'];

/** Strips anything that looks like a credential before keeping an undo copy (the app's own objects have none). */
export function undoCopy(conf: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(conf)) {
    if (/secret|password|passwd|token|access_?key|private/i.test(k)) continue;
    out[k] = v && typeof v === 'object' && !Array.isArray(v) ? undoCopy(v as Record<string, unknown>) : v;
  }
  delete out.status;
  return out;
}

export interface CleanupCtx {
  kv?: Pick<KvStore, 'put' | 'get' | 'delete'>;
  /** Who: a user, or 'Automatic cleanup'. */
  by: string;
  now: () => number;
  /** Takes the group's lease (the runs' Stream lock). */
  lock?: (name: string, ttlMs: number) => Promise<(() => Promise<void>) | undefined>;
  /** Commit and deploy (default true). */
  deploy?: boolean;
}

/**
 * Removes these objects from one group, commits only their files, and deploys that commit. Re-checks
 * each object first (still there, still the app's, nothing uses it). Holds, writing nothing, when
 * someone else's change is in a file it would commit or a deploy would make others' commits live.
 */
export async function cleanupGroup(api: CriblApi, group: string, targets: Array<Pick<ObjItem, 'kind' | 'id'>>, activeUse: Map<string, Array<{ id: string; name: string }>>, ctx: CleanupCtx): Promise<CleanupResult> {
  const res: CleanupResult = { group, removed: [], skipped: [] };
  const list = [...targets].filter((t) => isAppId(t.id)).sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
  if (!list.length) return res;
  const release = ctx.lock ? await ctx.lock(`stream/${group}`, GROUP_LOCK_MS) : undefined;
  if (ctx.lock && !release) return { ...res, hold: `A Chunker run is changing Worker Group ${group} right now.`, holdFor: 'read' };
  try {
    const kinds = [...new Set(list.map((t) => t.kind))];
    const guard = await cleanupGuard(api, group, kinds);
    if (guard.hold) return { ...res, hold: guard.hold, holdFor: guard.holdFor };
    const snap = await readGroup(api, group);
    const removing = new Set(list.map((t) => `${t.kind}/${t.id}`));
    for (const t of list) {
      assertAppId(t.id, KIND_LABEL[t.kind], 'delete');
      const runs = activeUse.get(`${group}/${t.kind}/${t.id}`);
      if (runs?.length) { res.skipped.push({ ...t, why: `Run ${runs.map((r) => r.name).join(', ')} uses it.` }); continue; }
      try {
        const conf = await removeOne(api, snap, t, removing);
        if (!conf) { res.skipped.push({ ...t, why: 'Already gone.' }); continue; }
        if ('why' in conf) { res.skipped.push({ ...t, why: conf.why as string }); continue; }
        res.removed.push({ kind: t.kind, id: t.id });
        if (ctx.kv && t.kind !== 'route') await ctx.kv.put(undoKey(group, t.kind, t.id), { group, kind: t.kind, id: t.id, at: ctx.now(), by: ctx.by, conf: undoCopy(conf) }).catch(quiet('streamObjects'));
        await ctx.kv?.delete(recordKey(group, t.kind, t.id)).catch(quiet('streamObjects'));
      } catch (e) {
        res.skipped.push({ ...t, why: errMsg(e) });
      }
    }
    if (!res.removed.length) return res;
    const done = await commitOwn(api, group, [...new Set(res.removed.map((r) => r.kind))], guard.theirs, `Chunker: clean up ${res.removed.length === 1 ? objLabel(res.removed[0]) : `${res.removed.length} objects (${res.removed.map((r) => r.id).join(', ')})`}`, ctx.deploy !== false);
    Object.assign(res, done);
    await ctx.kv?.put(`${HISTORY_PREFIX}${ctx.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, { at: ctx.now(), by: ctx.by, action: 'remove', group, objects: res.removed, commit: res.commit, files: res.files, deployed: res.deployed }).catch(quiet('streamObjects'));
    return res;
  } catch (e) {
    return { ...res, error: errMsg(e) };
  } finally {
    await release?.();
  }
}

/** Deletes one object (fresh checks); its conf, undefined when gone, or {why} when something uses it. */
async function removeOne(api: CriblApi, snap: GroupSnapshot, t: Pick<ObjItem, 'kind' | 'id'>, removing: Set<string>): Promise<Record<string, unknown> | undefined> {
  const g = snap.group;
  if (t.kind === 'route') {
    const r = snap.routes.routes.find((x) => x.id === t.id);
    if (!r) return undefined;
    await changeRoutingTable({ api }, g, (tb) => withoutRoute(tb, t.id, 'remove'), (tb) => !hasRoute(tb, t.id, false));
    return r as Record<string, unknown>;
  }
  if (t.kind === 'router' || t.kind === 'lake') {
    const o = snap.outputs.find((x) => x.id === t.id);
    if (!o) return undefined;
    const table = await api.routesTable(g);
    const outputs = await api.streamOutputs(g);
    if (outputUsed(t.id, table, outputs.filter((x) => !removing.has(`router/${String(x.id)}`)))) return { why: 'Something still sends to it.' };
    await api.deleteStreamOutput(g, t.id);
    return o;
  }
  if (t.kind === 'collector') {
    const j = snap.jobs.find((x) => x.id === t.id);
    if (!j) return undefined;
    await api.deleteCollector(g, t.id);
    return j;
  }
  const b = snap.breakers.find((x) => x.id === t.id);
  if (!b) return undefined;
  const users = [
    ...snap.inputs.filter((x) => confRulesets(x).includes(t.id)).map((x) => `Source ${String(x.id)}`),
    ...snap.jobs.filter((x) => !removing.has(`collector/${String(x.id)}`) && confRulesets(x).includes(t.id)).map((x) => `Collector ${String(x.id)}`),
  ];
  if (users.length) return { why: `${users.join(', ')} ${users.length === 1 ? 'uses' : 'use'} it.` };
  await api.deleteBreaker(g, t.id);
  return b;
}

/** Commits only the files of these kinds that the app just changed (not `before`, which were clean), then deploys. */
export async function commitOwn(api: CriblApi, group: string, kinds: ObjKind[], before: string[], message: string, deploy: boolean): Promise<Pick<CleanupResult, 'commit' | 'deployed' | 'files' | 'leftAlone'>> {
  const after = await api.versionStatus(group);
  const paths = (after ? statusPaths(after) : []).filter((p) => p.startsWith(`groups/${group}/`));
  const files = paths.filter((p) => kinds.some((k) => isKindFile(k, p)) && !before.includes(p));
  const leftAlone = paths.filter((p) => !files.includes(p));
  if (!files.length) return { files, leftAlone };
  const commit = await api.commitFiles(group, files, message.slice(0, 200));
  if (!commit || !deploy) return { commit, files, leftAlone, deployed: false };
  await api.deployGroup(group, commit);
  return { commit, files, leftAlone, deployed: true };
}

// ---- Put back -------------------------------------------------------------------------------------

export interface UndoEntry {
  group: string;
  kind: ObjKind;
  id: string;
  at: number;
  by: string;
  conf: Record<string, unknown>;
}

/** Saves a removed object again, then commits and deploys only its file (same holds as cleanup). */
export async function restoreObject(api: CriblApi, u: UndoEntry, ctx: CleanupCtx): Promise<CleanupResult> {
  assertAppId(u.id, KIND_LABEL[u.kind], 'restore');
  const res: CleanupResult = { group: u.group, removed: [], skipped: [] };
  if (u.kind === 'route') return { ...res, error: 'Routes are not put back: their place in the Routing table may have changed. A run adds its Route again when it needs one.' };
  const release = ctx.lock ? await ctx.lock(`stream/${u.group}`, GROUP_LOCK_MS) : undefined;
  if (ctx.lock && !release) return { ...res, hold: `A Chunker run is changing Worker Group ${u.group} right now.`, holdFor: 'read' };
  try {
    const guard = await cleanupGuard(api, u.group, [u.kind]);
    if (guard.hold) return { ...res, hold: guard.hold, holdFor: guard.holdFor };
    const conf = { ...u.conf, id: u.id };
    if (u.kind === 'collector') await api.saveCollector(u.group, conf, !!(await api.savedCollector(u.group, u.id)));
    else if (u.kind === 'ruleset') await api.saveBreaker(u.group, conf, !!(await api.streamBreaker(u.group, u.id)));
    else await api.putStreamOutput(u.group, conf);
    const done = await commitOwn(api, u.group, [u.kind], guard.theirs, `Chunker: put back ${objLabel(u)}`, ctx.deploy !== false);
    await ctx.kv?.delete(undoKey(u.group, u.kind, u.id)).catch(quiet('streamObjects'));
    await ctx.kv?.put(recordKey(u.group, u.kind, u.id), { group: u.group, kind: u.kind, id: u.id, firstSeen: ctx.now(), keep: true } satisfies ObjRecord).catch(quiet('streamObjects'));
    await ctx.kv?.put(`${HISTORY_PREFIX}${ctx.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, { at: ctx.now(), by: ctx.by, action: 'restore', group: u.group, objects: [{ kind: u.kind, id: u.id }], commit: done.commit, files: done.files, deployed: done.deployed }).catch(quiet('streamObjects'));
    return { ...res, ...done };
  } catch (e) {
    return { ...res, error: errMsg(e) };
  } finally {
    await release?.();
  }
}

// ---- Loading for the page and the sweep ---------------------------------------------------------

/** Records, by key. */
export async function readRecords(kv: Pick<KvStore, 'keys' | 'get'>, group?: string): Promise<Map<string, ObjRecord>> {
  const keys = await kv.keys(group ? `${OBJ_PREFIX}${keyPart(group)}/` : OBJ_PREFIX);
  const recs = await Promise.all(keys.map(async (k) => [k, await kv.get<ObjRecord>(k).catch(quiet('streamObjects'))] as const));
  return new Map(recs.filter((r): r is readonly [string, ObjRecord] => !!r[1]));
}

/** Records for objects seen for the first time (no record yet), with their conf baseline; and baselines for records without one. */
export function newRecords(items: ObjItem[], records: Map<string, ObjRecord>, now: number): ObjRecord[] {
  const out: ObjRecord[] = [];
  for (const i of items) {
    const key = recordKey(i.group, i.kind, i.id);
    const rec = records.get(key);
    const hashed = i.kind === 'collector' || i.kind === 'ruleset';
    if (!rec) out.push({ group: i.group, kind: i.kind, id: i.id, firstSeen: now, ...(hashed && !i.usedByRuns.length ? { confHash: confHash(i.conf) } : {}) });
    else if (!rec.confHash && !i.usedByRuns.length && hashed) out.push({ ...rec, confHash: confHash(i.conf) });
  }
  return out;
}

/** Active runs' objects: "group/kind/id" → runs (reads each active run in full; usually a few). */
/** 1.3.118: a Collector an active run reads with other rulesets than its own, in the run's body only. */
export interface RunLink { group: string; collector: string; rulesets: string[]; run: { id: string; name: string } }

export function runLinks(runs: Array<Run | undefined>): RunLink[] {
  const out: RunLink[] = [];
  for (const r of runs) {
    const c = r?.config.collect;
    if (!r || !c || c.source.kind !== 'saved') continue;
    const rulesets = collectorRulesets(c.source);
    if (c.source.breakerRulesets || c.source.newRuleset) out.push({ group: c.group, collector: c.source.id, rulesets, run: { id: r.id, name: r.config.name } });
  }
  return out;
}

export async function activeUses(store: Pick<RunStore, 'getRun'>, summaries: RunSummary[], links?: RunLink[]): Promise<Map<string, Array<{ id: string; name: string }>>> {
  const map = new Map<string, Array<{ id: string; name: string }>>();
  const active = summaries.filter((s) => ACTIVE.has(s.status));
  const runs = await Promise.all(active.map((s) => store.getRun(s.id).catch(quiet('streamObjects'))));
  if (links) links.push(...runLinks(runs));
  for (const r of runs) {
    if (!r) continue;
    for (const o of runObjects(r)) {
      const k = `${o.group}/${o.kind}/${o.id}`;
      map.set(k, [...(map.get(k) ?? []).filter((x) => x.id !== r.id), { id: r.id, name: r.config.name }]);
    }
  }
  return map;
}

export const runUses = (summaries: RunSummary[]): RunUse[] => summaries.map((s) => ({ id: s.id, name: s.name, active: ACTIVE.has(s.status), updatedAt: s.updatedAt }));

/** 1.3.134 Hold text for a due object nobody approved yet. */
export const AWAITING_APPROVAL = 'Waiting for your approval: approve it on the Stream map (Cleanup > Stream) or on the run that made it.';

/**
 * 1.3.134: marks approved items (a record's approvedAt, or a run's approved Collector task) and makes an
 * approved one due once nothing uses it, whatever its rule. Kept, edited and in-use items never become due.
 */
export function markApprovals(items: ObjItem[], records: Map<string, ObjRecord>, summaries: Array<Pick<RunSummary, 'cleanupApproved'>>): ObjItem[] {
  const fromRuns = new Set(summaries.flatMap((s) => (s.cleanupApproved ?? []).map((a) => `${a.group}/collector/${a.id}`)));
  for (const i of items) {
    i.approved = !!records.get(recordKey(i.group, i.kind, i.id))?.approvedAt || fromRuns.has(`${i.group}/${i.kind}/${i.id}`);
    if (i.approved && !i.due && i.status === 'left_over' && !i.keep && !i.edited && !i.usedBy.length) {
      i.due = true;
      i.dueWhy = 'Its removal was approved and nothing uses it.';
    }
  }
  return items;
}

/** Whether the backend sweeps this tick (every SWEEP_EVERY_MIN minutes, offset from the alert cleanup). */
export const isSweepMinute = (now: number) => Math.floor(now / 60_000) % SWEEP_EVERY_MIN === 5;

/**
 * The backend's automatic cleanup: one Worker Group per sweep (in turn), its due objects, when
 * Settings allow it now. Holds are written on the records, so the Stream map shows why it waits.
 * About 15 calls plus one per record; skipped when `budget` is below 30.
 */
export async function sweepStreamObjects(api: CriblApi, store: RunStore, now: number, budget: number): Promise<CleanupResult | { skipped: string }> {
  const settings = await store.settings();
  const c = cleanupSettings(settings);
  if (c.mode === 'press') return { skipped: 'on press only' };
  if (c.mode === 'quiet' && !inQuietHours(c, now)) return { skipped: 'outside quiet hours' };
  if (budget < 30) return { skipped: 'call budget' };
  const groups = await api.workerGroups();
  if (!groups.length) return { skipped: 'no Worker Groups' };
  // In turn, groups with records first; one that can't be read is skipped this sweep.
  const turn = Math.floor(now / (SWEEP_EVERY_MIN * 60_000)) % groups.length;
  const rotated = [...groups.slice(turn), ...groups.slice(0, turn)].map((g) => g.id);
  const recorded = new Set((await store.kv.keys(OBJ_PREFIX)).map((k) => k.slice(OBJ_PREFIX.length).split('/')[0]));
  const order = [...rotated.filter((g) => recorded.has(keyPart(g))), ...rotated.filter((g) => !recorded.has(keyPart(g)))];
  let snap: GroupSnapshot | undefined;
  for (const g of order) {
    snap = await readGroup(api, g).catch(quiet('streamObjects'));
    if (snap) break;
  }
  if (!snap) return { skipped: 'no Worker Group could be read' };
  const group = snap.group;
  const [records, summaries] = await Promise.all([readRecords(store.kv, group), store.summaries()]);
  const active = await activeUses(store, summaries);
  const items = markApprovals(inventoryOf(snap, records, runUses(summaries), active, c, now), records, summaries);
  for (const r of newRecords(items, records, now)) await store.kv.put(recordKey(r.group, r.kind, r.id), r);
  // 1.3.134: the sweep only proposes; it removes only what someone approved.
  for (const i of items.filter((x) => x.due && !x.approved)) {
    const key = recordKey(group, i.kind, i.id);
    const rec = records.get(key) ?? { group, kind: i.kind, id: i.id, firstSeen: now };
    if (rec.hold !== AWAITING_APPROVAL) await store.kv.put(key, { ...rec, hold: AWAITING_APPROVAL, holdSince: rec.holdSince ?? now });
  }
  const due = items.filter((i) => i.due && i.approved);
  if (!due.length) return { group, removed: [], skipped: [] };
  const holder = `sweep-${now}`;
  const res = await cleanupGroup(api, group, due, active, {
    kv: store.kv, by: 'Automatic cleanup', now: () => Date.now(),
    lock: async (name, ttl) => ((await store.acquireLease(name, holder, ttl)) ? () => store.releaseLease(name, holder) : undefined),
  });
  if (res.hold) {
    for (const i of due) {
      const key = recordKey(group, i.kind, i.id);
      const rec = records.get(key) ?? { group, kind: i.kind, id: i.id, firstSeen: now };
      if (rec.hold !== res.hold) await store.kv.put(key, { ...rec, hold: res.hold, holdSince: rec.holdSince ?? now });
    }
  }
  return res;
}

// ---- The map ---------------------------------------------------------------------------------------

export type MapColumn = 'sources' | 'breakers' | 'routes' | 'pipelines' | 'destinations';
export const MAP_COLUMNS: Array<{ id: MapColumn; title: string }> = [
  { id: 'sources', title: 'Sources and Collectors' },
  { id: 'breakers', title: 'Event Breakers' },
  { id: 'routes', title: 'Routes (top to bottom)' },
  { id: 'pipelines', title: 'Pipelines' },
  { id: 'destinations', title: 'Destinations' },
];

export interface MapNode {
  key: string;
  column: MapColumn;
  label: string;
  sub?: string;
  /** The app's object (an inventory item key "kind/id"). */
  item?: string;
  mine: boolean;
  disabled?: boolean;
}

/** `runs`: the edge exists only in these active runs' own copy of a Collector (1.3.118), not in Stream. */
export interface MapEdge { from: string; to: string; mine: boolean; runs?: string[] }

export interface GroupMap {
  nodes: MapNode[];
  edges: MapEdge[];
  /** Per column, nodes not drawn (over the cap). */
  hidden: Partial<Record<MapColumn, number>>;
}

/** The group's layout: Sources → Event Breakers → Routes → Pipelines → Destinations. `onlyMine` keeps the app's objects and what they connect to. */
export function groupMap(snap: GroupSnapshot, opts: { onlyMine?: boolean; cap?: number; links?: RunLink[] } = {}): GroupMap {
  const cap = opts.cap ?? 25;
  const nodes = new Map<string, MapNode>();
  const edges: MapEdge[] = [];
  const node = (n: MapNode) => {
    const prev = nodes.get(n.key);
    if (!prev) nodes.set(n.key, n);
    else if (n.mine) prev.mine = true;
    return n.key;
  };
  const edge = (from: string, to: string, mine: boolean) => {
    if (!edges.some((e) => e.from === from && e.to === to)) edges.push({ from, to, mine });
  };
  const outKey = (id: string) => `out:${id}`;
  const outNode = (id: string, mine = false) => {
    const o = snap.outputs.find((x) => x.id === id);
    const app = isAppId(id);
    return node({ key: outKey(id), column: 'destinations', label: id, sub: o ? String(o.type ?? '') + (isAppLakeOutput(id) && typeof (o.destPath ?? o.dest) === 'string' ? ` → ${String(o.destPath ?? o.dest)}` : '') : 'not found', mine: mine || app, ...(app ? { item: `${isAppLakeOutput(id) ? 'lake' : 'router'}/${id}` } : {}) });
  };
  const pipeNode = (id: string, mine: boolean) => node({ key: `pipe:${id}`, column: 'pipelines', label: id, mine });
  const rsNode = (id: string, mine: boolean) => node({ key: `rs:${id}`, column: 'breakers', label: id, mine: mine || isAppId(id), ...(isAppId(id) ? { item: `ruleset/${id}` } : {}) });

  for (const i of snap.inputs) {
    const id = String(i.id ?? '');
    if (!id) continue;
    const k = node({ key: `in:${id}`, column: 'sources', label: id, sub: String(i.type ?? 'Source'), mine: false, disabled: i.disabled === true });
    for (const r of confRulesets(i)) edge(k, rsNode(r, false), false);
  }
  for (const j of snap.jobs) {
    if (j.type !== 'collection') continue;
    const id = String(j.id ?? '');
    const app = isAppId(id);
    const k = node({ key: `job:${id}`, column: 'sources', label: id, sub: `Collector${collectorDetail(j) ? `: ${collectorDetail(j)}` : ''}`, mine: app, ...(app ? { item: `collector/${id}` } : {}) });
    for (const r of confRulesets(j)) edge(k, rsNode(r, app), app);
    const inp = j.input as { sendToRoutes?: boolean; output?: string; pipeline?: string } | undefined;
    if (inp?.sendToRoutes === false && inp.output) {
      const p = pipeNode(inp.pipeline ?? 'passthru', app);
      edge(k, p, app);
      edge(p, outNode(inp.output, app), app);
    }
  }
  for (const b of snap.breakers) if (isAppId(b.id)) rsNode(String(b.id), true);
  // 1.3.118: rulesets an active run uses with a saved Collector, in its own copy only (dashed).
  for (const l of opts.links ?? []) {
    if (l.group !== snap.group) continue;
    const k = `job:${l.collector}`;
    if (!nodes.has(k)) continue;
    for (const r of l.rulesets) {
      const to = rsNode(r, true);
      const e = edges.find((x) => x.from === k && x.to === to);
      if (e && !e.runs) continue;
      if (e) e.runs = [...new Set([...(e.runs ?? []), l.run.name])];
      else edges.push({ from: k, to, mine: true, runs: [l.run.name] });
    }
  }
  for (const r of snap.routes.routes) {
    const id = String(r.id ?? '');
    const app = isAppId(id);
    const k = node({ key: `route:${id}`, column: 'routes', label: String(r.name ?? id), sub: String(r.filter ?? 'true').slice(0, 60), mine: app, disabled: r.disabled === true, ...(app ? { item: `route/${id}` } : {}) });
    const p = pipeNode(String(r.pipeline ?? 'passthru'), app);
    edge(k, p, app);
    if (r.output) edge(p, outNode(String(r.output), app), app);
  }
  // Output Routers send on to their rules' Destinations.
  for (const o of snap.outputs) {
    if (o.type !== 'router') continue;
    const id = String(o.id);
    const app = isAppId(id);
    if (!app && !opts.onlyMine) continue;
    const from = outNode(id, app);
    for (const rule of (o.rules as Array<{ output?: string }> | undefined) ?? []) if (rule.output) edge(from, outNode(rule.output, app), app);
  }
  for (const o of snap.outputs) if (isAppId(o.id)) outNode(String(o.id), true);

  let list = [...nodes.values()];
  let es = edges;
  if (opts.onlyMine) {
    list = list.filter((n) => n.mine);
    const keep = new Set(list.map((n) => n.key));
    es = edges.filter((e) => keep.has(e.from) && keep.has(e.to));
  }
  // The app's first, then others, capped per column (Routes keep table order).
  const hidden: GroupMap['hidden'] = {};
  const shown: MapNode[] = [];
  for (const col of MAP_COLUMNS) {
    let inCol = list.filter((n) => n.column === col.id);
    if (col.id !== 'routes') inCol = [...inCol.filter((n) => n.mine), ...inCol.filter((n) => !n.mine)];
    const linked = new Set(es.filter((e) => e.mine).flatMap((e) => [e.from, e.to]));
    const must = inCol.filter((n) => n.mine || linked.has(n.key));
    const rest = inCol.filter((n) => !must.includes(n));
    const room = Math.max(0, cap - must.length);
    const keep = new Set([...must, ...rest.slice(0, room)].map((n) => n.key));
    const kept = inCol.filter((n) => keep.has(n.key));
    if (inCol.length > kept.length) hidden[col.id] = inCol.length - kept.length;
    shown.push(...kept);
  }
  const keys = new Set(shown.map((n) => n.key));
  return { nodes: shown, edges: es.filter((e) => keys.has(e.from) && keys.has(e.to)), hidden };
}

/** CSV of the inventory (Inventory > Export CSV). */
export function inventoryCsv(items: ObjItem[]): string {
  const cell = (v: unknown) => {
    const s = v === undefined || v === null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ['worker_group', 'type', 'id', 'status', 'file', 'last_run', 'last_used_utc', 'first_seen_utc', 'uncommitted', 'edited_in_stream', 'keep', 'due', 'why', 'detail'];
  const iso = (n?: number) => (n ? new Date(n).toISOString() : '');
  const rows = items.map((i) => [i.group, KIND_LABEL[i.kind], i.id, i.status, KIND_FILE[i.kind], i.lastRun?.name, iso(i.lastUsed), iso(i.firstSeen), i.uncommitted ? 'yes' : '', i.edited ? 'yes' : '', i.keep ? 'yes' : '', i.due ? 'yes' : '', i.dueWhy, i.detail].map(cell).join(','));
  return [head.join(','), ...rows].join('\n');
}
