// 1.3.147: a group of runs on Runs (a Continuous copy's or a repeating schedule's, shared/run/runGroups.ts):
// its result strip, counts, Pause/Resume and its header. Split out of src/pages/RunsPage.tsx.
import { Button, ButtonLink, Pill, Text, Toast } from '@capra/core';
import { recentStatuses, type RunGroup } from '../../../shared/run/runGroups';
import { isCopy, windowLabel } from '../../../shared/schedule/copies';
import type { Schedule } from '../../../shared/schedule/schedules';
import type { RunStatus } from '../../../shared/types';
import { store } from '../../lib/clients';
import { fmtNum, fmtTime } from '../../lib/format';
import { errMsg } from '../../../shared/text';

const STRIP_CLASS: Partial<Record<RunStatus, string>> = { completed: 'ok', completed_with_errors: 'bad', failed: 'bad', canceled: 'off', running: 'run', paused: 'off' };

/** The newest runs of a group as small squares, oldest to newest: green done, red failed, blue running. */
export function ResultStrip({ group }: { group: RunGroup }) {
  const st = recentStatuses(group);
  return (
    <div className="run-strip" role="img" aria-label={`Last ${st.length} runs: ${group.counts.completed} completed, ${group.counts.failed} failed, ${group.counts.running} running`}>
      {st.map((x, i) => <span key={i} className={`run-strip-cell is-${STRIP_CLASS[x] ?? 'off'}`} title={x.replaceAll('_', ' ')} />)}
    </div>
  );
}

export function GroupCounts({ group }: { group: RunGroup }) {
  const c = group.counts;
  return (
    <div className="row-tight">
      {c.running > 0 && <Pill appearance="info" inline>{`${fmtNum(c.running)} running`}</Pill>}
      {c.completed > 0 && <Pill appearance="success" inline>{`${fmtNum(c.completed)} completed`}</Pill>}
      {c.failed > 0 && <Pill appearance="danger" inline>{`${fmtNum(c.failed)} failed`}</Pill>}
      {c.canceled > 0 && <Pill inline>{`${fmtNum(c.canceled)} stopped`}</Pill>}
      {c.other > 0 && <Pill appearance="warning" inline>{`${fmtNum(c.other)} other`}</Pill>}
    </div>
  );
}

export const groupHref = (g: RunGroup) => `/?group=${encodeURIComponent(g.key)}`;
export const groupKindText = (g: RunGroup) => (g.kind === 'copy' ? 'Continuous copy' : 'Schedule');

/** Pause or resume the copy or schedule behind a group, and open its runs. */
export function GroupActions({ group, onChanged }: { group: RunGroup; onChanged: () => void }) {
  const sch = group.schedule;
  const toggle = async () => {
    if (!sch) return;
    const next: Schedule = sch.enabled ? { ...sch, enabled: false } : { ...sch, enabled: true, lastError: undefined, nextAt: Math.max(sch.nextAt ?? 0, Math.floor(Date.now() / 1000)) };
    try {
      await store.saveSchedule({ ...next, updatedAt: Date.now() }, sch);
      Toast.success(sch.enabled ? `"${sch.name}" is paused. A run already going finishes; nothing new starts.` : `"${sch.name}" is on again.`);
    } catch (e) {
      Toast.error(`Could not update "${sch.name}": ${errMsg(e)}`);
    }
    onChanged();
  };
  return (
    <div className="row-tight">
      <ButtonLink size="sm" variant="tertiary" href={groupHref(group)}>{`${fmtNum(group.counts.total)} ${group.counts.total === 1 ? 'run' : 'runs'}`}</ButtonLink>
      {sch && <Button size="sm" variant="tertiary" onClick={() => void toggle()}>{sch.enabled ? 'Pause' : 'Resume'}</Button>}
    </div>
  );
}

/** The top of a group's own list: back, what it is, and its runs by status. */
export function GroupHeader({ group, onBack }: { group: RunGroup; onBack: () => void }) {
  const c = group.counts;
  const sch = group.schedule;
  const copy = sch && isCopy(sch) ? sch.copy : undefined;
  const tz = group.runs[0]?.timeZone;
  const facts = [
    copy ? `Copies every ${windowLabel(copy.windowSeconds)}` : undefined,
    copy && group.copiedUntil !== undefined ? `copied up to ${fmtTime(group.copiedUntil, tz)}` : undefined,
    copy && group.waiting ? `${fmtNum(group.waiting)} ${group.waiting === 1 ? 'window' : 'windows'} waiting` : undefined,
    group.events !== undefined ? `${fmtNum(group.events)} events` : undefined,
    sch ? (sch.enabled ? (sch.nextAt ? `next check ${fmtTime(sch.nextAt, tz)}` : 'on') : 'paused') : 'deleted; its runs are kept',
  ].filter(Boolean).join(' · ');
  return (
    <div className="span-12 stack-sm group-head">
      <div><Button size="sm" variant="tertiary" onClick={onBack}>← Back to all runs</Button></div>
      <div className="row-between">
        <div className="stack-xs">
          <div className="row-tight"><Text variant="body-lg-semibold">{group.name}</Text><Pill variant="muted" inline>{groupKindText(group)}</Pill></div>
          {group.query && <Text variant="body-sm-normal" color="subtle" FORCE__className="mono-line">{group.query}</Text>}
          <Text variant="body-sm-normal" color="subtle">{facts}</Text>
        </div>
        {copy && <ButtonLink size="sm" variant="secondary" href="/copies">Open in Continuous Copy</ButtonLink>}
        {sch && !copy && <ButtonLink size="sm" variant="secondary" href="/schedules">Open in Schedules</ButtonLink>}
      </div>
      <div className="group-counts" aria-label="Runs by status">
        {([['Failed', c.failed, 'bad'], ['Stopped', c.canceled, 'off'], ['Running', c.running, 'run'], ['Completed', c.completed, 'ok'], ['Total', c.total, '']] as const).map(([l, n, k]) => (
          <div key={l} className={`group-count${k ? ` is-${k}` : ''}`}><Text variant="body-lg-semibold">{fmtNum(n)}</Text><Text variant="body-sm-normal" color="subtle">{l}</Text></div>
        ))}
        <ResultStrip group={group} />
      </div>
    </div>
  );
}
