// 1.3.147: the Cribl Search jobs a run holds, in the two senses the app needs (were two functions both
// named runJobIds, in src/lib/actions.ts and src/pages/RunsPage.tsx).
import type { Run } from '../types.js';

/** Every search a run may still have running: chunks, cache counts and sends, deliveries, failed cancels (Force stop cancels these). */
export function runningJobIds(run: Pick<Run, 'chunks' | 'pendingCancels' | 'cache'>): string[] {
  const ids = [
    ...run.chunks.filter((c) => c.jobId && (c.status === 'running' || c.status === 'launching')).map((c) => c.jobId!),
    ...(run.pendingCancels ?? []),
    run.cache?.verifyJobId,
    run.cache?.send === 'running' ? run.cache.sendJobId : undefined,
    ...(run.cache?.deliveries ?? []).filter((b) => b.status === 'running').map((b) => b.jobId),
  ];
  return [...new Set(ids.filter((x): x is string => !!x))];
}

/** The search jobs a run created that Delete runs > also delete their search jobs removes: each chunk's latest attempts, and the Lake verify and send jobs. */
export function createdJobIds(run: { chunks: Array<{ jobId?: string; lastJobId?: string }>; cache?: { verifyJobId?: string; sendJobId?: string } }): string[] {
  return [...new Set([...run.chunks.flatMap((c) => [c.jobId, c.lastJobId]), run.cache?.verifyJobId, run.cache?.sendJobId].filter((x): x is string => !!x))];
}
