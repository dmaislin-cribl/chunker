// 1.3.146: Stream objects: the Stream map of one Worker Group (columns, nodes, edges).
// Split out of streamObjects.ts, which re-exports every part (layered in the order model, cleanup, sweep, map).
import { isAppId, isAppLakeOutput } from '../ids.js';
import { type GroupSnapshot, confRulesets, collectorDetail } from './streamObjModel.js';
import { type RunLink } from './streamObjSweep.js';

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
