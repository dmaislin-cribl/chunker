// 1.3.134: the "On hold or stuck" alert (AlertEvent 'stuck'). Pure: `stuckReason` names why a running run
// isn't moving, `trackStuck` keeps one episode per reason on the run (`run.stuck`), and `stuckDue` says
// when to alert: once per episode, after STUCK_AFTER_MS on hold or STUCK_IDLE_MS without a finished chunk.
import type { Run } from '../types.js';

/** On hold this long before the alert (a commit usually takes a few minutes). */
export const STUCK_AFTER_MS = 10 * 60_000;
/** No chunk finished for this long while chunks run. */
export const STUCK_IDLE_MS = 60 * 60_000;

export type StuckKey = 'commit' | 'deploy' | 'collect' | 'sharing' | 'idle';

export interface StuckState {
  key: StuckKey;
  since: number;
  text: string;
  alertedAt?: number;
}

const RUNNING = new Set<Run['status']>(['running', 'paused']);

/** Why the run isn't moving now, or undefined. Paused by a person is not stuck. */
export function stuckReason(run: Pick<Run, 'status' | 'chunks' | 'streamSetup' | 'collect' | 'sharing' | 'startedAt' | 'createdAt'>, now: number): { key: StuckKey; text: string } | undefined {
  if (!RUNNING.has(run.status) || run.status === 'paused') return undefined;
  const awaiting = run.streamSetup?.find((s) => s.awaiting);
  if (awaiting) return { key: awaiting.awaiting === 'deploy' ? 'deploy' : 'commit', text: `On hold: Worker Group ${awaiting.group} needs someone to ${awaiting.awaiting === 'deploy' ? 'deploy' : 'commit and deploy'} the app's Stream changes.` };
  if (run.collect?.hold) return { key: 'collect', text: `On hold: ${run.collect.hold}` };
  if (run.sharing?.state === 'paused') return { key: 'sharing', text: `Held back for other people's searches${run.sharing.why ? `: ${run.sharing.why}` : '.'}` };
  const running = run.chunks.some((c) => c.status === 'running' || c.status === 'launching');
  if (!running) return undefined;
  const last = Math.max(run.startedAt ?? run.createdAt, ...run.chunks.map((c) => c.completedAt ?? 0));
  if (now - last >= STUCK_IDLE_MS) return { key: 'idle', text: 'No chunk has finished for an hour or more while chunks run.' };
  return undefined;
}

/** The episode after this pass: a new reason starts a new one, no reason ends it. */
export function trackStuck(prev: StuckState | undefined, reason: { key: StuckKey; text: string } | undefined, now: number): StuckState | undefined {
  if (!reason) return undefined;
  if (prev && prev.key === reason.key) return { ...prev, text: reason.text };
  return { key: reason.key, since: now, text: reason.text };
}

/** Whether this episode's alert is due (idle already waited STUCK_IDLE_MS to become a reason). */
export function stuckDue(s: StuckState | undefined, now: number): boolean {
  if (!s || s.alertedAt) return false;
  return s.key === 'idle' || now - s.since >= STUCK_AFTER_MS;
}
