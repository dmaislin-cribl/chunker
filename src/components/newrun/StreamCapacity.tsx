// Stream Replay in New run: the Worker Group's size and load, whether this replay fits, and the
// Stream pressure check. Read-only: it changes nothing in Stream (shared/stream/streamLoad.ts).
import { Alert, Checkbox, Text } from '@capra/core';
import { useEffect, useState } from 'react';
import { FIT_TIGHT, fitText, fmtRate, ingestOf, sizeText, streamFit, type GroupLoad, type GroupSize } from '../../../shared/stream/streamLoad';
import { api } from '../../lib/clients';
import { errMsg } from '../../../shared/text';
import type { CollectConfig } from '../../../shared/types';
import GroupSlots from '../stream/GroupSlots';
import { useSectionMode } from '../../lib/mode';
import { quiet } from '../../../shared/app/bestEffort';
import ReplaySizing, { type ReplaySource } from './ReplaySizing';

interface Props {
  group: string;
  /** What Stream receives (the plan's streamBytes) and how long the run takes, when estimated. */
  bytes?: number;
  seconds?: number;
  /** Destinations each event goes to in Stream (route mode); 1 when Stream's own Routes decide. */
  destinations: number;
  concurrency: number;
  onUseConcurrency: (n: number) => void;
  pressure: boolean;
  onPressure: (on: boolean) => void;
  /** Stream Replay: a Collector reads inside Stream (no Cribl HTTP Source, no size estimate before it runs). */
  collector?: boolean;
  /** 1.3.127 Stream Replay: Scale up for this run (CollectConfig.scale). */
  scale?: CollectConfig['scale'];
  onScale?: (s: CollectConfig['scale']) => void;
  /** 1.3.134 Stream Replay: what the replay reads, for the size-for-a-finish-time estimate. */
  replay?: ReplaySource;
}

/** Looked up once per group per page: a group's size and load don't change while you fill in the form. */
const seen = new Map<string, Promise<{ size?: GroupSize; load?: GroupLoad; error?: string }>>();
function readGroup(group: string) {
  let p = seen.get(group);
  if (!p) {
    p = Promise.all([api.groupSize(group), api.streamGroupLoad(group, 900).catch(quiet('StreamCapacity'))])
      .then(([size, load]) => ({ size, load }))
      .catch((e: unknown) => ({ error: errMsg(e) }));
    seen.set(group, p);
  }
  return p;
}

export default function StreamCapacity({ group, bytes, seconds, destinations, concurrency, onUseConcurrency, pressure, onPressure, collector, scale, onScale, replay }: Props) {
  // 1.3.134: Easy shows the verdict, its one-line reason and the fix button; Expert adds the group's
  // size and load, Scale up, and Slow down when Stream backs up (on by default).
  const [mode] = useSectionMode(collector ? 'collectTarget' : 'target');
  const expert = mode === 'expert';
  const [info, setInfo] = useState<{ size?: GroupSize; load?: GroupLoad; error?: string }>();
  useEffect(() => {
    let live = true;
    setInfo(undefined);
    void readGroup(group).then((i) => live && setInfo(i));
    return () => {
      live = false;
    };
  }, [group]);

  const fit = streamFit(info?.size, info?.load, bytes, seconds, destinations, concurrency);
  const s = info?.size;
  const appearance = !info ? 'info' : info.error || fit.fit === 'over' ? 'warning' : fit.fit === 'tight' ? 'warning' : fit.fit === 'fits' ? 'success' : 'info';
  const title = !info
    ? `Stream capacity: checking ${group}…`
    : info.error
      ? `Stream capacity: couldn't read ${group}`
      : fit.fit === 'fits' ? 'Stream capacity: fits' : fit.fit === 'tight' ? 'Stream capacity: tight' : fit.fit === 'over' ? 'Stream capacity: Stream is the bottleneck' : 'Stream capacity';
  const busy = info?.load ? (s?.ingestLimit ? info.load.inRate : info.load.inRate + info.load.outRate) : undefined;
  const limit = s?.ingestLimit ?? s?.capacity;

  return (
    <div className="stack-sm">
      <Alert
        appearance={appearance}
        layout="inline"
        title={title}
        action={fit.suggested && fit.suggested < concurrency ? { label: `Use ${fit.suggested} at a time`, onClick: () => onUseConcurrency(fit.suggested!) } : undefined}
      >
        <div className="stack-xs">
          {info?.error && <Text variant="body-sm-normal">{`The app couldn't read Worker Group ${group}'s size (${info.error}). The run still sends; watch the group in Stream's Monitoring.`}</Text>}
          {s && expert && (
            <Text variant="body-sm-normal">
              {`${group}: ${s.workers} ${s.workers === 1 ? 'Worker' : 'Workers'}, ${s.processes} Worker ${s.processes === 1 ? 'Process' : 'Processes'}${s.workers ? (s.arm ? ' (ARM)' : ' (x86)') : ''}${s.managed ? ', Cribl-managed' : ''}. `
                + (s.capacity ? (s.ingestLimit ? `Its size handles about ${sizeText(s)}.` : `Handles about ${sizeText(s)}, by Cribl's rule of thumb.`) : '')}
            </Text>
          )}
          {expert && busy !== undefined && s?.capacity && limit ? <Text variant="body-sm-normal">{`Last 15 minutes: about ${fmtRate(busy)} ${s.ingestLimit ? 'of ingest' : 'in and out'} (${Math.round((busy / limit) * 100)}%).`}</Text> : null}
          {info && !info.error && (
            <Text variant="body-sm-normal">
              {collector && fit.fit === 'unknown' && s?.capacity
                ? `Stream Replay can't size the data before it runs: each Collector run reports what it read. Keep the group's load well under its size, and leave Slow down on.`
                : fitText(group, s, fit, concurrency)}
            </Text>
          )}
          {expert && (fit.fit === 'tight' || fit.fit === 'over') && (
            <Text variant="body-sm-normal" color="subtle">
              {`For more room without slowing the replay, give ${group} ${fit.nextRate ? `the ${fmtRate(ingestOf(fit.nextRate))} size` : 'a bigger size'}, or add a Worker Group just for the replay, in Cribl Stream under Worker Groups (Cribl.Cloud added a Worker for a bigger size in about 4 minutes on a test; Stream Replay can do it for the run with Scale up below). Above ${Math.round(FIT_TIGHT * 100)}% live data may slow.`}
            </Text>
          )}
        </div>
      </Alert>
      {collector && replay && onScale && info?.size && <ReplaySizing group={group} size={info.size} load={info.load} source={replay} scale={scale} onScale={onScale} />}
      {!expert && !pressure && <Text variant="body-sm-normal" color="subtle">Kept from Expert: the run doesn&apos;t slow down when Stream backs up.</Text>}
      {expert && collector && <GroupSlots group={group} concurrency={concurrency} onUseConcurrency={onUseConcurrency} scale={scale} onScale={onScale} />}
      {expert && <>
      <Checkbox checked={pressure} onChange={(e) => onPressure(e.target.checked)}>
        Slow down when Stream backs up (<span className="rec-tag">recommended</span>)
      </Checkbox>
      <Text variant="body-sm-normal" color="subtle">
        {collector
          ? `Every 2 minutes the run reads ${group}'s metrics. While a Destination it sends to backs up, it runs one fewer Collector at a time; after 6 minutes clear it adds one back. Destinations already red before the run are ignored.`
          : `Every 2 minutes the run reads ${group}'s metrics. While a Destination it sends to, or the Cribl HTTP Source, backs up, it runs one fewer search at a time; after 6 minutes clear it adds one back. Destinations already red before the run are ignored.`}
      </Text>
      </>}
    </div>
  );
}
