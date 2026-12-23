// 1.3.146: Stream objects: loading records and run uses for the page, approvals, and the backend's sweep.
// Split out of streamObjects.ts, which re-exports every part (layered in the order model, cleanup, sweep, map).
import type { CriblApi } from '../api.js';
import { collectorRulesets } from './breakers.js';
import type { KvStore, RunStore } from '../store.js';
import type { Run, RunSummary } from '../types.js';
import { quiet } from '../app/bestEffort.js';
import { type GroupSnapshot, OBJ_PREFIX, type ObjItem, type ObjRecord, type RunUse, SWEEP_EVERY_MIN, cleanupSettings, confHash, inQuietHours, inventoryOf, readGroup, recordKey, runObjects, keyPart } from './streamObjModel.js';
import { type CleanupResult, cleanupGroup } from './streamObjCleanup.js';

const ACTIVE = new Set<RunSummary['status']>(['running', 'paused', 'waiting_to_send']);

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
