// 1.3.127 Stream Replay: the Worker Group's Collector task slots, how many are busy, how many
// Collector runs at a time fill them, every managed size with its slots, and (New run) Scale up for
// this run. Read-only here; the engine makes the one write (shared/engine/scale.ts).
import { Alert, Button, Checkbox, NumberField, Pill, SelectField, Table, Text, defineColumns, type Key } from '@capra/core';
import { useEffect, useState } from 'react';
import { JOB_LIMIT_DEFAULTS, SCALE_MAX_HOURS, biggerSizes, mbpsOf, processesFor, saturationOf, saturationText, sizeOptions, type JobLimits } from '../../../shared/stream/groupScale';
import type { GroupSize } from '../../../shared/stream/streamLoad';
import type { CollectConfig } from '../../../shared/types';
import { fmtDuration } from '../../lib/format';
import { api } from '../../lib/clients';
import { appInterval, appVisible } from '../../lib/popout';
import { errMsg } from '../../../shared/text';
import { quiet } from '../../../shared/app/bestEffort';

interface Info {
  size?: GroupSize;
  limits: JobLimits;
  inFlight?: number;
  jobs?: Record<string, number>;
  error?: string;
}

type Row = { id: string; size: string; processes: number; slots: number; fill: number; speed: string; time: string; pick: string; [key: string]: unknown };

const columns = defineColumns<Row>([
  { id: 'size', label: 'Size (MB/s)', allowsHiding: false },
  { id: 'processes', label: 'Worker Processes' },
  { id: 'slots', label: 'Task slots' },
  { id: 'fill', label: 'Runs at a time to fill' },
  { id: 'speed', label: 'vs now' },
  { id: 'time', label: 'Time left' },
  { id: 'pick', label: '', render: (v) => (v ? <Pill variant="muted" appearance={v === 'Now' ? 'info' : 'success'}>{String(v)}</Pill> : <span />) },
]);

export async function readSlots(group: string): Promise<Info> {
  try {
    const [size, limits, busy] = await Promise.all([
      api.groupSize(group),
      api.jobLimits(group).catch(quiet('GroupSlots', JOB_LIMIT_DEFAULTS)),
      api.groupTasksInFlight(group).catch(quiet('GroupSlots')),
    ]);
    return { size, limits, inFlight: busy?.total, jobs: busy?.jobs };
  } catch (e) {
    return { limits: JOB_LIMIT_DEFAULTS, error: errMsg(e) };
  }
}

export default function GroupSlots(p: {
  group: string;
  concurrency: number;
  onUseConcurrency?: (n: number) => void;
  /** New run: the run's Scale up choice. */
  scale?: CollectConfig['scale'];
  onScale?: (s: CollectConfig['scale']) => void;
  /** Run page: what the run moved so far and what is left, for the per-size estimate; its own job ids. */
  live?: { bytesDone: number; seconds: number; bytesLeft?: number; jobIds: string[] };
  /** Read again this often (run page); New run reads once. */
  refreshMs?: number;
}) {
  const [info, setInfo] = useState<Info>();
  const [showSizes, setShowSizes] = useState(false);
  useEffect(() => {
    let live = true;
    const read = () => void readSlots(p.group).then((i) => live && setInfo(i));
    read();
    const stop = p.refreshMs ? appInterval(() => appVisible() && read(), p.refreshMs) : undefined;
    return () => {
      live = false;
      stop?.();
    };
  }, [p.group, p.refreshMs]);

  if (!info) return <Text variant="body-sm-normal" color="subtle">{`Reading ${p.group}'s Collector task slots…`}</Text>;
  if (info.error || !info.size) return <Text variant="body-sm-normal" color="subtle">{`Couldn't read ${p.group}'s Collector task slots${info.error ? ` (${info.error})` : ''}.`}</Text>;
  const s = info.size;
  const own = p.live ? p.live.jobIds.reduce((n, id) => n + (info.jobs?.[id] ?? 0), 0) : undefined;
  const sat = saturationOf(s.processes, info.limits, p.concurrency, info.inFlight, own);
  const busyNow = own && own > 0 ? own : Math.min(sat.slots, p.concurrency * sat.perJob);
  const perSlot = p.live && p.live.bytesDone > 0 && p.live.seconds > 0 && busyNow > 0 ? p.live.bytesDone / p.live.seconds / busyNow : undefined;
  const nowSlots = sat.slots || 1;
  const rows: Row[] = sizeOptions(s.estimatedIngestRate, info.limits, p.live?.bytesLeft, perSlot).map((o) => ({
    id: String(o.rate),
    size: String(o.mbps),
    processes: o.processes,
    slots: o.slots,
    fill: o.jobsToFill,
    speed: o.current ? '1×' : `${(o.slots / nowSlots).toFixed(1)}×`,
    time: o.seconds !== undefined ? `about ${fmtDuration(o.seconds * 1000)}` : '—',
    pick: o.current ? 'Now' : p.scale?.to === o.rate ? 'This run' : '',
  }));
  const bigger = s.managed ? biggerSizes(s.estimatedIngestRate) : [];
  const appearance = !sat.slots ? 'warning' : sat.canFill ? 'success' : 'info';

  return (
    <div className="stack-sm">
      <Alert
        appearance={appearance}
        layout="inline"
        title={sat.canFill ? 'Collector task slots: the run can fill them' : 'Collector task slots: room for more'}
        action={!sat.canFill && p.onUseConcurrency && sat.jobsToFill > p.concurrency ? { label: `Use ${sat.jobsToFill} at a time`, onClick: () => p.onUseConcurrency!(sat.jobsToFill) } : undefined}
      >
        <div className="stack-xs">
          <Text variant="body-sm-normal">{saturationText(p.group, s.processes, sat)}</Text>
          {own !== undefined && <Text variant="body-sm-normal" color="subtle">{`This run's Collector runs use ${own} of them.`}</Text>}
          <Text variant="body-sm-normal" color="subtle">
            {`From ${p.group}'s job limits: ${info.limits.taskLimit} tasks per Worker Process, one job up to ${Math.round(info.limits.maxTaskPerc * 100)}% of the slots, ${info.limits.jobLimit} jobs at once (Worker Group Settings > Limits > Jobs). A Collector run uses one task per file, so a chunk with few files uses fewer.`}
          </Text>
        </div>
      </Alert>
      <div>
        <Button size="sm" variant="secondary" onClick={() => setShowSizes((v) => !v)}>{showSizes ? 'Hide sizes' : 'Compare sizes'}</Button>
      </div>
      {showSizes && (
        <div className="stack-xs">
          <div className="table-scroll"><Table aria-label="Worker Group sizes" columns={columns} items={rows} visibleColumns={p.live ? ['size', 'processes', 'slots', 'fill', 'speed', 'time', 'pick'] : ['size', 'processes', 'slots', 'fill', 'speed', 'pick']} density="compact" /></div>
          <Text variant="body-sm-normal" color="subtle">
            {perSlot
              ? 'Time left is a best case: it assumes the run fills the slots at the speed each slot has managed so far, and that the source keeps up.'
              : `"vs now" is the task slots compared with today's size; the speed-up is real only while every slot has work and the source and Destination keep up.${p.live ? ' Time left shows once the run has moved data.' : ''}`}
          </Text>
        </div>
      )}
      {p.onScale && (
        <ScaleChoice group={p.group} managed={s.managed} current={s.estimatedIngestRate} bigger={bigger} value={p.scale} onChange={p.onScale} />
      )}
    </div>
  );
}

function ScaleChoice(p: { group: string; managed: boolean; current?: number; bigger: number[]; value?: CollectConfig['scale']; onChange: (s: CollectConfig['scale']) => void }) {
  if (!p.managed || !p.current) {
    return <Text variant="body-sm-normal" color="subtle">{`Scale up for this run needs a Cribl-managed Worker Group; ${p.group} is sized in its own hosts.`}</Text>;
  }
  if (!p.bigger.length) return <Text variant="body-sm-normal" color="subtle">{`${p.group} already has the largest size.`}</Text>;
  const on = !!p.value;
  const to = p.value?.to ?? p.bigger[0];
  const items = p.bigger.map((r) => ({ id: String(r), label: `${mbpsOf(r)} MB/s (${processesFor(r)} Worker Processes)` }));
  return (
    <div className="stack-xs">
      <Checkbox checked={on} onChange={(e) => p.onChange(e.target.checked ? { to, fill: true, maxHours: SCALE_MAX_HOURS } : undefined)}>
        {`Scale ${p.group} up for this run`}
      </Checkbox>
      {on && (
        <div className="stack-xs">
          <div className="field-pair">
            <SelectField label="Size while the run runs" items={items} value={String(to)} onChange={(k: Key | null) => k && p.onChange({ ...p.value!, to: Number(k) })}
              helperText={`Now ${mbpsOf(p.current)} MB/s (${processesFor(p.current) ?? '?'} Worker Processes).`} />
            <NumberField label="Put it back by (hours)" min={1} max={48} value={p.value?.maxHours ?? SCALE_MAX_HOURS}
              onChange={(v) => p.onChange({ ...p.value!, maxHours: Number.isFinite(v) ? Math.min(48, Math.max(1, Math.round(v))) : SCALE_MAX_HOURS })}
              helperText="A safety limit: the original size comes back by then even if the run is still running." />
          </div>
          <Checkbox checked={p.value?.fill !== false} onChange={(e) => p.onChange({ ...p.value!, fill: e.target.checked })}>
            Run enough Collector runs at a time to fill the new slots
          </Checkbox>
          <Alert appearance="warning" layout="inline" title="This changes your Worker Group and its cost">
            <Text variant="body-sm-normal">
              {`Before the first chunk the app sets ${p.group}'s size to ${mbpsOf(to)} MB/s and waits until the new Workers are healthy and settled (a few minutes; about 4 on a test). Cribl.Cloud bills the bigger size while it is set. When the run ends (finished, failed or stopped) the app puts ${mbpsOf(p.current)} MB/s back, unless someone changed the size in the meantime. Live data in ${p.group} keeps flowing throughout.`}
            </Text>
          </Alert>
        </div>
      )}
    </div>
  );
}
