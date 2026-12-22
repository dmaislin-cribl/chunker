// Part of Chunker's tool list (shared/agent/tools.ts; 1.3.109: split by area, same tools in the same order).

import { describeDestination, runDestinations } from '../../plan/deliver.js';
import { stopPickUp, stoppedChunks } from '../../plan/pickUp.js';
import { leafChunks } from '../../run/chunking.js';
import { issueCommand } from '../../app/commands.js';
import { needsEngine } from '../../store.js';
import type { CommandType, Run } from '../../types.js';
import { confirmFirst, deps, fail, isOutcome, loadRun, num, ok } from '../kit.js';
import { othersRunNote } from '../../run/ownership.js';
import { type AgentTool } from './types.js';

// ---------------------------------------------------------------------------------------------
// Run commands

export interface CommandToolDef {
  name: string;
  title: string;
  type: CommandType;
  description: string;
  allowed: (run: Run) => string | undefined;
  line: (run: Run) => string;
}

export const COMMAND_TOOLS: CommandToolDef[] = [
  {
    name: 'pause_run',
    title: 'Pause a run',
    type: 'pause',
    description: 'Pause a running run: no new chunks start, running chunks finish. resume_run carries on; resize_run can change the chunk size while paused.',
    allowed: (r) => (r.status === 'running' ? undefined : `The run is ${r.status}; only running runs can be paused.`),
    line: (r) => `Pause "${r.config.name}". Running chunks finish; no new chunks start until you resume.`,
  },
  {
    name: 'resume_run',
    title: 'Resume a paused run',
    type: 'resume',
    description: 'Resume a paused run where it left off.',
    allowed: (r) => (r.status === 'paused' ? undefined : `The run is ${r.status}, not paused.`),
    line: (r) => `Resume "${r.config.name}" where it left off.`,
  },
  {
    name: 'stop_run',
    title: 'Stop a run',
    type: 'stop',
    description: 'Stop a run: cancels running chunk searches and starts no more. Finished chunks keep what they delivered. Cannot be undone, but retry_run can start the unfinished chunks again.',
    allowed: (r) => (r.status === 'running' || r.status === 'paused' || r.status === 'waiting_to_send' ? undefined : `The run is already ${r.status}.`),
    line: (r) => `Stop "${r.config.name}": cancel its running searches and start no more chunks. Finished chunks are kept.`,
  },
  {
    name: 'retry_failed_chunks',
    title: 'Retry failed chunks',
    type: 'retryFailed',
    description: 'Retry only the chunks that failed. Safe while the run is going.',
    allowed: (r) => (leafChunks(r.chunks).some((c) => c.status === 'failed') ? undefined : 'No chunks have failed.'),
    line: (r) => `Retry the ${leafChunks(r.chunks).filter((c) => c.status === 'failed').length} failed chunks of "${r.config.name}".`,
  },
  {
    name: 'retry_run',
    title: 'Retry a stopped or failed run',
    type: 'retry',
    description: 'For a finished, failed or stopped run: start every unfinished chunk (failed, canceled, never started) again.',
    allowed: (r) => (needsEngine(r) ? 'The run is still going; use retry_failed_chunks instead.' : leafChunks(r.chunks).some((c) => c.status !== 'completed') || (r.cache && r.cache.verify !== 'completed' && r.cache.verify !== 'skipped') ? undefined : 'Every chunk already completed.'),
    line: (r) => `Start the unfinished chunks of "${r.config.name}" again (${leafChunks(r.chunks).filter((c) => c.status !== 'completed').length} chunks).${r.config.delivery === 'direct' || r.config.delivery === 'export' ? ' Chunks that failed part way may deliver some events twice.' : ''}`,
  },
  {
    name: 'send_cache',
    title: 'Send or deliver a verified Lake cache',
    type: 'send',
    description: 'Lake-cache runs: send the verified cache to Stream once, or deliver it to every destination of a run with several. Only when the run is waiting_to_send, or after a delivery failed (then only the failed batches run again).',
    allowed: (r) => (r.config.delivery !== 'lake' ? 'Only Lake-cache runs have a cache to send.' : r.status !== 'waiting_to_send' && !(r.cache?.send === 'failed' && r.cache.verify === 'completed') ? `The run is ${r.status}; the cache must be complete and verified first.` : r.cache?.send === 'running' || (r.cache?.sendRequested && r.cache.send !== 'failed') ? 'A send is already under way.' : undefined),
    line: (r) => {
      const failed = r.cache?.deliveries?.filter((b) => b.status === 'failed').length ?? 0;
      if (r.config.lake?.destinations?.length) {
        return failed
          ? `Deliver the ${failed} failed ${failed === 1 ? 'batch' : 'batches'} of "${r.config.name}" again. Batches that finished are not repeated; a failed batch may have delivered part of its events.`
          : `Deliver the cache of "${r.config.name}" (${num(r.cache?.verifyCount) ?? 'verified'} events) to ${runDestinations(r.config).map(describeDestination).join(', ')}.`;
      }
      return `Send the cache of "${r.config.name}" (${num(r.cache?.verifyCount) ?? 'verified'} events) to Stream ${r.config.send?.url ?? `Worker Group ${r.config.send?.group ?? 'default'}`} once.`;
    },
  },
  {
    name: 'scale_start_now',
    title: 'Start without waiting for the new Workers',
    type: 'scaleSkip',
    description: 'Stream Replay with Scale up: start the chunks now instead of waiting for every new Worker (they keep joining).',
    allowed: (r) => (r.scale?.state === 'waiting' ? undefined : 'The run is not waiting for new Workers.'),
    line: (r) => `Start "${r.config.name}" now, at the Workers ${r.scale?.group ?? 'the group'} has (${r.scale?.processes ?? '?'} Worker Processes); more keep joining.`,
  },
  {
    name: 'scale_put_back',
    title: 'Put the Worker Group size back',
    type: 'scaleRestore',
    description: 'Stream Replay with Scale up: put the Worker Group\'s original size back now, even while the run runs (it goes on at that size).',
    allowed: (r) => (r.scale && (r.scale.applied || r.scale.state === 'failed') && r.scale.state !== 'restored' ? undefined : 'The run has no size to put back.'),
    line: (r) => `Put Worker Group ${r.scale?.group} back to its original size (estimatedIngestRate ${r.scale?.from}) now.`,
  },
];

/** retry_run (1.3.80): what happens to the chunks Stop cut off part-way. */
export function stoppedLine(run: Run, skip: boolean): string[] {
  const n = stoppedChunks(run).length;
  if (!n) return [];
  const how = stopPickUp(run);
  if (how === 'exact') return [`${n} chunks Stop cut off pick up exactly: only their missing events are written.`];
  if (how === 'clean') return [];
  return [skip ? `${n} chunks Stop cut off stay stopped, so nothing arrives twice.` : `${n} chunks Stop cut off run again from the start and may deliver some events twice.`];
}

export function commandTool(d: CommandToolDef): AgentTool {
  return {
    name: d.name,
    title: d.title,
    description: d.description,
    readOnly: false,
    inputSchema: { type: 'object', required: ['runId'], properties: { runId: { type: 'string' }, ...(d.type === 'retry' ? { skipStopped: { type: 'boolean', description: 'Leave chunks Stop cut off part-way stopped (they could deliver twice). Ask the user.' } } : {}) } },
    async run(ctx, args, { confirm }) {
      const run = await loadRun(ctx, args);
      if (isOutcome(run)) return run;
      const why = d.allowed(run);
      if (why) return fail(why);
      const skipStopped = d.type === 'retry' && args.skipStopped === true;
      // 1.3.134: the card says whose run it is when it isn't the user's (shared/run/ownership.ts).
      const owner = othersRunNote(run.createdBy, ctx.user, 'Changing it');
      if (!confirm) return confirmFirst([d.line(run), ...(d.type === 'retry' ? stoppedLine(run, skipStopped) : []), ...(owner ? [owner] : [])], { runId: run.id, ...(skipStopped ? { skipStopped } : {}) });
      const next = await issueCommand(deps(ctx), run, d.type, skipStopped ? { skipStopped } : {});
      return ok({ runId: run.id, applied: next ? 'now' : 'queued', status: next?.status }, next ? `Done. "${run.config.name}" is now ${next.status}.` : `Sent to the engine; it applies on its next pass (within a minute).`);
    },
  };
}
