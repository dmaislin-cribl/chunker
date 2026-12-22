// 1.3.123: what a Stream Replay run is doing right now, in words, for the run page. Before the first
// chunk the app sets Stream up (saves its ruleset, Collector or Destination, commits and deploys only its
// own files, then waits for the Workers to settle on the new version), and the server-side engine moves
// one step a minute, so the first chunk can take about three minutes to start. Until a chunk finishes
// there is no time left to show, so this says which step it is on instead of only "Estimating…".
import { leafChunks } from '../run/chunking.js';
import type { Run } from '../types.js';

export interface CollectNow {
  /** Short, for the Time left tile. */
  value: string;
  /** One sentence: what is happening and what comes next. */
  text: string;
}

const mins = (ms: number) => {
  const m = Math.max(0, Math.round(ms / 60_000));
  return m < 1 ? 'under a minute' : `${m} minute${m === 1 ? '' : 's'}`;
};

/** Undefined when the run isn't Stream Replay, has ended, or has a chunk finished (Time left is known). */
export function collectNow(run: Run, now: number): CollectNow | undefined {
  if (run.config.delivery !== 'collect' || !['running', 'paused'].includes(run.status)) return undefined;
  const s = run.collect;
  const g = run.config.collect?.group ?? 'default';
  const tick = run.engine === 'backend' ? ' The server-side engine moves one step a minute.' : '';
  if (!s || s.state === 'pending') {
    if (s?.hold) return { value: 'On hold', text: `On hold: ${s.hold}` };
    if (s?.error) return { value: 'Retrying set-up', text: `Setting up Stream failed for now and is tried again: ${s.error}` };
    if (s?.deployedAt) {
      return { value: 'Waiting for Workers', text: `Deployed to Worker Group ${g} ${mins(now - s.deployedAt)} ago; waiting for every Worker to run the new version before the first chunk (at most 3 minutes)${s.settleWhy ? `: ${s.settleWhy}` : ''}.${tick}` };
    }
    const what = [s?.rulesetSaved && 'its Event Breaker ruleset', s?.saved && 'the Collector', s?.outputSaved && 'the Lake Destination'].filter(Boolean);
    return {
      value: 'Setting up Stream',
      text: `Setting up Worker Group ${g}${what.length ? `: saved ${what.join(', ')}; next it commits and deploys only those files` : ': saving what the run needs, then committing and deploying only the app\'s own files'}. The first chunk starts once the Workers have the new version.${tick}`,
    };
  }
  if (s.state === 'failed') return { value: 'Set-up failed', text: s.error ? `Setting up Stream failed: ${s.error}` : 'Setting up Stream failed.' };
  const leaves = leafChunks(run.chunks);
  if (leaves.some((c) => c.status === 'completed')) return undefined;
  const running = leaves.filter((c) => c.status === 'running' || c.status === 'launching').length;
  if (!running) return { value: 'Starting', text: `Stream is ready; the first Collector jobs start on the next step.${tick}` };
  return { value: 'First chunks running', text: `${running} Collector ${running === 1 ? 'job is' : 'jobs are'} running in Stream. Time left shows once the first one finishes; Live capture shows the events they read now.` };
}
