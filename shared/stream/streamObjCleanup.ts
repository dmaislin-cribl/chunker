// 1.3.146: Stream objects: removing the app's own objects, committing only their files and deploying, and putting them back.
// Split out of streamObjects.ts, which re-exports every part (layered in the order model, cleanup, sweep, map).
import type { CriblApi } from '../api.js';
import { GROUP_LOCK_MS, changeRoutingTable, outputUsed } from '../engine/stream.js';
import { assertAppId, isAppId } from '../ids.js';
import type { KvStore } from '../store.js';
import { type GitStatus, hasRoute, shortFiles, statusPaths, undeployedChanges, withoutRoute } from './streamRouting.js';
import { errMsg } from '../text.js';
import { quiet } from '../app/bestEffort.js';
import { type GroupSnapshot, HISTORY_PREFIX, KIND_LABEL, type ObjItem, type ObjKind, type ObjRecord, isKindFile, objLabel, readGroup, recordKey, undoKey, confRulesets } from './streamObjModel.js';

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
  /** 1.3.152: someone else's commits not deployed, found right before the commit: committed, not deployed. */
  undeployedOthers?: string[];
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
export async function commitOwn(api: CriblApi, group: string, kinds: ObjKind[], before: string[], message: string, deploy: boolean): Promise<Pick<CleanupResult, 'commit' | 'deployed' | 'files' | 'leftAlone' | 'undeployedOthers'>> {
  const after = await api.versionStatus(group);
  const paths = (after ? statusPaths(after) : []).filter((p) => p.startsWith(`groups/${group}/`));
  const files = paths.filter((p) => kinds.some((k) => isKindFile(k, p)) && !before.includes(p));
  const leftAlone = paths.filter((p) => !files.includes(p));
  if (!files.length) return { files, leftAlone };
  // 1.3.152: the guard ran before the write; someone may have committed meanwhile. The app's commit holds only
  // its own files, but a deploy would make theirs live too, so then it commits without deploying.
  let late: string[] = [];
  if (deploy) {
    const live = await api.groupConfigVersion(group).catch(quiet('streamObjects'));
    const changed = live ? await api.filesChangedSince(group, live).catch(quiet('streamObjects')) : undefined;
    late = undeployedChanges(group, changed, after);
  }
  const commit = await api.commitFiles(group, files, message.slice(0, 200));
  if (late.length) return { commit, files, leftAlone, deployed: false, undeployedOthers: late };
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
