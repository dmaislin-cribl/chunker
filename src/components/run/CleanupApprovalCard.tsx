// 1.3.134 The run's Stream cleanup tasks (shared/stream/cleanupPlan.ts): what the app would change in Stream
// after the run, and each one's approval. Nothing runs until approved here (or at Start).
import { Alert, Button, Pill, Text } from '@capra/core';
import { cleanupTasks, cleanupAsks, type CleanupTask } from '../../../shared/stream/cleanupPlan';
import type { Run } from '../../../shared/types';
import { confirmDanger, confirmWarning, type Owner } from '../../lib/confirm';
import { fmtAgo } from '../../lib/format';

const STATE: Record<CleanupTask['state'], [string, 'warning' | 'success' | 'info' | 'default']> = {
  proposed: ['Needs approval', 'warning'],
  approved: ['Approved', 'info'],
  kept: ['Kept', 'default'],
  done: ['Done', 'success'],
};

export default function CleanupApprovalCard({ run, terminal, owner, busy, onDecide }: {
  run: Run;
  terminal: boolean;
  owner: Owner;
  busy: boolean;
  onDecide: (approve: boolean, ids: string[]) => void;
}) {
  if (!cleanupAsks(run)) return null;
  const tasks = cleanupTasks(run);
  if (!tasks.length) return null;
  const open = tasks.filter((t) => t.state === 'proposed');
  const approve = (list: CleanupTask[]) => confirmDanger({
    owner,
    title: list.length === 1 ? `Approve: ${list[0]!.title}?` : `Approve ${list.length} cleanup tasks?`,
    content: <ul className="tight-list">{list.flatMap((t) => t.lines.map((l, i) => <li key={`${t.id}${i}`}>{l}</li>))}</ul>,
    confirmButtonText: 'Approve',
    onConfirm: () => onDecide(true, list.map((t) => t.id)),
  });
  const keep = (list: CleanupTask[]) => confirmWarning({
    owner,
    title: list.length === 1 ? `Keep it as it is: ${list[0]!.title.toLowerCase()}?` : `Keep ${list.length} things as they are?`,
    content: `The app changes nothing in Stream for ${list.length === 1 ? 'it' : 'them'}.${list.some((t) => t.kind === 'scale') ? ' The bigger Worker Group size stays, and Cribl.Cloud bills it until someone changes it in Worker Group Settings.' : ''} You can remove things later on Cleanup > Stream.`,
    confirmButtonText: 'Keep',
    onConfirm: () => onDecide(false, list.map((t) => t.id)),
  });
  const waiting = terminal && open.length > 0;
  return (
    <Alert appearance={waiting ? 'warning' : 'info'} layout="inline" data-cleanup-approval
      title={waiting ? `Stream cleanup: ${open.length} ${open.length === 1 ? 'task needs' : 'tasks need'} your approval` : open.length ? 'Stream cleanup after the run (needs approval)' : 'Stream cleanup'}
      action={open.length > 1 ? { label: `Approve all (${open.length})`, onClick: () => approve(open) } : undefined}>
      <div className="stack-sm">
        {tasks.map((t) => (
          <div key={t.id} className="stack-xs">
            <div className="row-tight">
              <Text variant="body-sm-semibold">{t.title}</Text>
              <Pill variant="muted" appearance={STATE[t.state][1]}>{STATE[t.state][0]}</Pill>
              {t.decision && <Text variant="body-sm-normal" color="subtle">{`${t.decision.approved ? 'Approved' : 'Kept'}${t.decision.by ? ` by ${t.decision.by}` : ''} ${t.decision.atStart ? 'at Start' : fmtAgo(t.decision.at)}`}</Text>}
              {!t.decision && t.state === 'approved' && <Text variant="body-sm-normal" color="subtle">Approved at Start</Text>}
            </div>
            <ul className="tight-list">{t.lines.map((l, i) => <li key={i}><Text variant="body-sm-normal">{l}</Text></li>)}</ul>
            {(t.state === 'proposed' || (t.state === 'approved' && terminal)) && (
              <div className="row-tight">
                {t.state === 'proposed' && <Button size="sm" variant="secondary" disabled={busy} onClick={() => approve([t])}>Approve</Button>}
                {terminal && <Button size="sm" variant="tertiary" disabled={busy} onClick={() => keep([t])}>Keep as it is</Button>}
              </div>
            )}
          </div>
        ))}
        {!terminal && open.length > 0 && <Text variant="body-sm-normal" color="subtle">The list is final when the run ends; approving now lets the app do it then.</Text>}
      </div>
    </Alert>
  );
}
