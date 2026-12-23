// 1.3.127 Stream Replay: the run page's card for Scale up for this run (shared/engine/scale.ts), and
// the group's Collector task slots with an estimate per size from what the run moved so far.
import { Alert, Text } from '@capra/core';
import { leafChunks } from '../../../shared/run/chunking';
import { mbpsOf, restoreOwed } from '../../../shared/stream/groupScale';
import type { Run } from '../../../shared/types';
import { fmtStamp } from '../../lib/format';
import GroupSlots from '../stream/GroupSlots';

const size = (rate: number) => `${mbpsOf(rate)} MB/s`;

export function scaleTitle(run: Run): string | undefined {
  const s = run.scale;
  if (!s) return run.config.collect?.scale ? 'Scale up: starting' : undefined;
  switch (s.state) {
    case 'pending': return `Scaling ${s.group} up to ${size(s.to)}`;
    case 'waiting': return `Waiting for ${s.group}'s new Workers`;
    case 'ready': return s.timedOut ? `${s.group} at ${size(s.to)} (started before every Worker was ready)` : `${s.group} scaled up to ${size(s.to)} for this run`;
    case 'restoring': return `Putting ${s.group} back to ${size(s.from)}`;
    case 'restored': return `${s.group} is back to ${size(s.from)}`;
    case 'kept': return s.handedTo?.length ? `${s.group} stays scaled up for ${s.handedTo.length === 1 ? 'another run' : 'other runs'}` : `${s.group}'s size was changed by someone else`;
    case 'skipped': return 'Scale up not needed';
    case 'failed': return s.applied ? `Couldn't put ${s.group} back to ${size(s.from)}` : `Couldn't scale ${s.group} up`;
  }
}

export default function ScaleCard({ run, onSkip, onRestore }: { run: Run; onSkip: () => void; onRestore: () => void }) {
  const s = run.scale;
  const title = scaleTitle(run);
  if (!title) return null;
  const running = run.status === 'running' || run.status === 'paused';
  const owed = restoreOwed(s) || (s?.state === 'failed' && s.applied);
  const appearance = s?.state === 'failed' ? (s.applied ? 'danger' : 'warning') : (s?.state === 'kept' && !s.handedTo?.length) || s?.timedOut ? 'warning' : s?.state === 'restored' || s?.state === 'ready' ? 'success' : 'info';
  const action = s?.state === 'waiting' ? { label: 'Start now', onClick: onSkip } : owed && s?.state !== 'pending' ? { label: 'Put size back', onClick: onRestore } : undefined;
  const lines: string[] = [];
  if (s?.state === 'waiting') lines.push(`${s.workers ?? '?'} healthy Workers, ${s.processes ?? '?'} Worker Processes${s.target ? ` of ${s.target}` : ''}. The first chunk starts once they are all healthy and settled (asked ${s.requestedAt ? fmtStamp(s.requestedAt) : ''}). Start now runs at what is there; more Workers keep joining.`);
  if (s?.readyAt && s.requestedAt && s.state !== 'waiting') lines.push(`Ready after ${Math.round((s.readyAt - s.requestedAt) / 1000)} seconds${s.processes ? ` with ${s.processes} Worker Processes` : ''}.`);
  if (s?.concurrencyFrom !== undefined) lines.push(`${run.config.concurrency} Collector runs at a time (was ${s.concurrencyFrom}) to fill the slots.`);
  if (owed && s?.restoreBy && running) lines.push(`${size(s.from)} comes back when the run ends, or by ${fmtStamp(s.restoreBy)} at the latest.`);
  if (s?.state === 'restored' && s.restoredAt) lines.push(`Put back ${fmtStamp(s.restoredAt)}. Cribl.Cloud removes the extra Workers over the next few minutes (about 5 on a test).`);
  if (s?.note) lines.push(s.note);
  if (s?.error && s.state !== 'restored') lines.push(`Last error: ${s.error}`);
  if (s?.state === 'failed' && s.applied) lines.push(`Set ${s.group} back in Stream (Worker Group Settings), or try Put size back.`);

  const leaves = leafChunks(run.chunks);
  const done = leaves.filter((c) => c.status === 'completed' && c.bytesRead);
  const bytesDone = done.reduce((n, c) => n + (c.bytesRead ?? 0), 0);
  const left = leaves.filter((c) => c.status !== 'completed').length;
  const start = s?.readyAt ?? run.startedAt;
  const seconds = start ? Math.max(1, ((run.finishedAt ?? Date.now()) - start) / 1000) : 0;

  return (
    <div className="stack-sm">
      <Alert appearance={appearance} layout="inline" title={title} action={action}>
        <div className="stack-xs">{lines.map((l) => <Text key={l} variant="body-sm-normal">{l}</Text>)}</div>
      </Alert>
      {running && run.config.collect?.group && (
        <GroupSlots group={run.config.collect.group} concurrency={run.config.concurrency} refreshMs={60_000}
          live={{ bytesDone, seconds, bytesLeft: done.length && left ? (bytesDone / done.length) * left : undefined, jobIds: leaves.filter((c) => c.status === 'running' && c.jobId).map((c) => c.jobId!) }} />
      )}
    </div>
  );
}
