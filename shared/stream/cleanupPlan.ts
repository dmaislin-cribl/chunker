// 1.3.134 Cleanup approval: every change the app would make in Stream after a run (remove or disable
// its Routes, put a Worker Group's size back, remove the Collector it saved) is a task the customer
// approves first, at Start or afterwards. Pure: the tasks are computed from the run's state, and only
// the decisions are stored (Run.cleanupDecisions), so a repeated step can't make them disagree.
// Runs without RunConfig.cleanupApproval (older ones) clean up as before.
import { isAppId } from '../ids.js';
import { mbpsOf, restoreOwed } from './groupScale.js';
import { routedTargets } from './streamRouting.js';
import type { CleanupDecision, Run, RunConfig, StreamSetup } from '../types.js';
import { CUSTOM_URL_GROUP } from '../plan/query.js';

export interface CleanupTask {
  id: string;
  kind: 'routing' | 'scale' | 'collector';
  group: string;
  title: string;
  /** What exactly it changes, in words. */
  lines: string[];
  state: 'proposed' | 'approved' | 'kept' | 'done';
  decision?: CleanupDecision;
}

/** The run plans its cleanup as tasks (1.3.134+): asks first, or was approved at Start. */
export const cleanupAsks = (run: Pick<Run, 'config'>): boolean => run.config.cleanupApproval !== undefined;
/** Approved at Start: every task may run unless someone keeps it. */
const atStart = (run: Pick<Run, 'config'>): boolean => run.config.cleanupApproval === 'approved';

const routingMode = (run: Run, s: StreamSetup): 'remove' | 'disable' | 'keep' => {
  const r = routedTargets(run.config).find((t) => t.key === s.key)?.send.routing;
  if (s.shared) return s.cleanupMode ?? r?.reuseCleanup ?? 'keep';
  return s.cleanupMode ?? r?.cleanup ?? 'remove';
};

/** This setup's cleanup would change Stream (not just keep things as they are). */
export function routingChanges(run: Run, s: StreamSetup): boolean {
  if (s.cleanup !== 'pending' && s.cleanup !== 'running') return false;
  const mode = routingMode(run, s);
  if (mode === 'keep') return false;
  return s.shared ? s.state === 'ready' || (!!s.written && !s.reused) : !!s.written;
}

const decided = (run: Run, id: string) => run.cleanupDecisions?.[id];

/** The task is approved, or the run doesn't ask (older runs). */
export function taskApproved(run: Run, id: string): boolean {
  const d = decided(run, id);
  return d ? d.approved : !cleanupAsks(run) || atStart(run);
}

export const routingTaskId = (s: Pick<StreamSetup, 'key' | 'group'>) => `routing:${s.group}:${s.key}`;
export const scaleTaskId = (group: string) => `scale:${group}`;
export const collectorTaskId = (group: string, id: string) => `collector:${group}/${id}`;

/** A Route cleanup that may run now: nothing to change, or approved. */
export const routingMayRun = (run: Run, s: StreamSetup): boolean => !routingChanges(run, s) || taskApproved(run, routingTaskId(s));

/** Every cleanup task of the run, with its state. Empty while the run has made nothing to clean up. */
export function cleanupTasks(run: Run): CleanupTask[] {
  const out: CleanupTask[] = [];
  const state = (id: string, done: boolean): CleanupTask['state'] => {
    if (done) return 'done';
    const d = decided(run, id);
    return d ? (d.approved ? 'approved' : 'kept') : !cleanupAsks(run) || atStart(run) ? 'approved' : 'proposed';
  };
  for (const s of run.streamSetup ?? []) {
    const id = routingTaskId(s);
    const done = s.cleanup === 'completed';
    if (!done && !routingChanges(run, s) && !decided(run, id)) continue;
    if (done && !decided(run, id) && cleanupAsks(run) && !atStart(run)) continue;
    const mode = routingMode(run, s);
    const verb = mode === 'disable' ? 'Turn off' : 'Remove';
    const lines = [
      `${verb} ${s.shared ? 'reusable ' : ''}Route ${s.routeId}${s.shared ? ' (only when no other run uses it)' : ''}.`,
      ...(s.routerId && mode === 'remove' ? [`Remove Output Router ${s.routerId}.`] : []),
      ...(mode === 'remove' ? (s.createdOutputs ?? []).map((o) => `Remove Lake Destination ${o}, unless something else sends to it (its dataset is kept).`) : []),
      `Then you commit and deploy ${s.group} in Stream: the app never commits a Route change itself.`,
    ];
    out.push({ id, kind: 'routing', group: s.group, title: `${verb} the run's Route in ${s.group}`, lines, state: state(id, done), ...(decided(run, id) ? { decision: decided(run, id) } : {}) });
  }
  const sc = run.scale;
  if (sc && (restoreOwed(sc) || sc.state === 'restored' || decided(run, scaleTaskId(sc.group)))) {
    const id = scaleTaskId(sc.group);
    out.push({
      id, kind: 'scale', group: sc.group, title: `Put ${sc.group}'s size back`,
      lines: [
        `Change Worker Group ${sc.group} from ${mbpsOf(sc.to)} MB/s back to ${mbpsOf(sc.from)} MB/s (unless someone changed it meanwhile). Cribl.Cloud bills the bigger size until then.`,
        ...(sc.restoreBy ? [`The safety limit chosen at Start puts it back by ${new Date(sc.restoreBy).toISOString().slice(0, 16).replace('T', ' ')} UTC anyway.`] : []),
      ],
      state: state(id, sc.state === 'restored'), ...(decided(run, id) ? { decision: decided(run, id) } : {}),
    });
  }
  const c = run.config.collect;
  if (c && run.collect?.saved && run.collect.jobId && isAppId(run.collect.jobId)) {
    const id = collectorTaskId(c.group, run.collect.jobId);
    out.push({
      id, kind: 'collector', group: c.group, title: `Remove Collector ${run.collect.jobId}`,
      lines: [
        `Remove the Collector the app saved in ${c.group}, once no run uses it (a later run to the same source saves it again).`,
        `The automatic cleanup does it in the hours Settings > Stream cleanup allows: it commits only jobs.yml and deploys ${c.group}, and waits instead when someone else's change is pending there.`,
      ],
      state: state(id, false), ...(decided(run, id) ? { decision: decided(run, id) } : {}),
    });
  }
  return out;
}

/** Tasks waiting for a decision (finished runs only: the plan isn't final while the run runs). */
export function openCleanup(run: Run, terminal: boolean): CleanupTask[] {
  return terminal && run.config.cleanupApproval === 'ask' ? cleanupTasks(run).filter((t) => t.state === 'proposed') : [];
}

/** Records a decision on the given tasks (missing ids = every open one). Returns the tasks decided. */
export function decideCleanup(run: Run, approve: boolean, by: string | undefined, now: number, ids?: string[], atStart = false): CleanupTask[] {
  const tasks = cleanupTasks(run).filter((t) => t.state !== 'done' && (ids ? ids.includes(t.id) : t.state === 'proposed' || (!approve && t.state === 'approved')));
  if (!tasks.length) return [];
  run.cleanupDecisions = { ...run.cleanupDecisions };
  for (const t of tasks) run.cleanupDecisions[t.id] = { approved: approve, at: now, ...(by ? { by } : {}), ...(atStart ? { atStart } : {}) };
  return tasks;
}

/** Collectors whose removal is approved on this run (a decision, or approved at Start): the sweep may remove them once unused (shared/stream/streamObjects.ts). Older runs: none. */
export function approvedCollectors(run: Run): Array<{ group: string; id: string }> {
  if (!cleanupAsks(run)) return [];
  return cleanupTasks(run).filter((t) => t.kind === 'collector' && t.state === 'approved').map((t) => ({ group: t.group, id: t.id.slice(`collector:${t.group}/`.length) }));
}

/** One line for logs, the run page and the Start review. */
export function cleanupSummary(tasks: CleanupTask[]): string {
  const open = tasks.filter((t) => t.state === 'proposed');
  if (!tasks.length) return 'Nothing to clean up in Stream.';
  if (open.length) return `${open.length} Stream cleanup ${open.length === 1 ? 'task waits' : 'tasks wait'} for approval: ${open.map((t) => t.title.toLowerCase()).join('; ')}.`;
  return tasks.map((t) => `${t.title}: ${t.state === 'done' ? 'done' : t.state === 'approved' ? 'approved' : 'kept'}`).join('; ') + '.';
}

/** What a new run would clean up in Stream afterwards, for New run's Start review and plan_run. */
export function plannedCleanup(config: RunConfig): Array<Pick<CleanupTask, 'kind' | 'group' | 'title' | 'lines'>> {
  const out: Array<Pick<CleanupTask, 'kind' | 'group' | 'title' | 'lines'>> = [];
  for (const t of routedTargets(config)) {
    const r = t.send.routing;
    if (r?.mode !== 'route' || t.send.group === CUSTOM_URL_GROUP) continue;
    const mode = r.reuse ? r.reuseCleanup ?? 'keep' : r.cleanup ?? 'remove';
    if (mode === 'keep') continue;
    out.push({ kind: 'routing', group: t.send.group, title: `${mode === 'disable' ? 'Turn off' : 'Remove'} the run's Route in ${t.send.group}`,
      lines: [`${mode === 'disable' ? 'Turn off' : 'Remove'} the ${r.reuse ? 'reusable ' : ''}Route the run adds${mode === 'remove' ? ', its Output Router and the Lake Destinations it makes (unless something else sends to them)' : ''}; then you commit and deploy ${t.send.group}.`] });
  }
  const c = config.collect;
  if (config.delivery === 'collect' && c) {
    if (c.scale) out.push({ kind: 'scale', group: c.group, title: `Put ${c.group}'s size back`, lines: [`Change ${c.group} from ${mbpsOf(c.scale.to)} MB/s back to its size now. Cribl.Cloud bills the bigger size until then; the safety limit (${c.scale.maxHours ?? 12} h) applies either way.`] });
    if (c.source.kind !== 'saved') out.push({ kind: 'collector', group: c.group, title: 'Remove the Collector the app saves', lines: [`Remove it from ${c.group} once no run uses it, in the hours Settings > Stream cleanup allows (one commit of jobs.yml and a deploy).`] });
  }
  return out;
}
