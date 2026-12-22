// 1.3.123: a Stream Replay chunk's Collector job, opened from the Chunks tab: what Stream reports for it
// (files, tasks, events and bytes, live while it runs; proven live on demo 2026-12-21), its errors, a Live capture of the events it is
// reading now, and a search of the dataset the run landed in over the chunk's own window.
// Read-only: a capture copies events and changes nothing in Stream.
import { Alert, Button, Card, Link, Modal, Pill, Spinner, Text } from '@capra/core';
import { useEffect, useMemo, useState } from 'react';
import { collectLive, collectLiveText } from '../../../shared/run/liveCounts';
import { CAPTURE_EVENTS, CAPTURE_SECONDS, captureFilter, capturedEvent, collectSearchDataset } from '../../../shared/stream/liveCapture';
import { exampleSearches } from '../../../shared/run/examples';
import type { CollectJobInfo } from '../../../shared/stream/collect';
import type { Chunk, Run } from '../../../shared/types';
import { fmtBytes, errMsg } from '../../../shared/text';
import { api } from '../../lib/clients';
import { fmtNum, fmtTime } from '../../lib/format';
import { EventList } from '../EventList';
import QueryPanel from '../QueryPanel';
import { quiet } from '../../../shared/app/bestEffort';

const POLL_MS = 4_000;
const ENDED = ['finished', 'failed', 'cancelled', 'orphaned'];

/** The job id as a link that opens the viewer. */
export function CollectJobLink({ jobId, onOpen }: { jobId: string; onOpen: (id: string) => void }) {
  return (
    <Link as="button" type="button" onClick={() => onOpen(jobId)} aria-label={`Open Collector job ${jobId}`}>
      <code>{jobId}</code>
    </Link>
  );
}

export default function CollectJobViewer({ run, jobId, onClose }: { run: Run; jobId: string; onClose: () => void }) {
  const group = run.config.collect?.group ?? 'default';
  const chunk: Chunk | undefined = run.chunks.find((c) => c.jobId === jobId || c.lastJobId === jobId);
  const [info, setInfo] = useState<CollectJobInfo>();
  const [infoError, setInfoError] = useState<string>();
  const [errors, setErrors] = useState<string>();
  const [capture, setCapture] = useState<{ events: Record<string, unknown>[]; at: number }>();
  const [capturing, setCapturing] = useState(false);
  const [captureError, setCaptureError] = useState<string>();
  const [searching, setSearching] = useState(false);
  const running = !!info && !ENDED.includes(info.state);
  const ds = collectSearchDataset(run.config.collect);
  const tz = run.config.timeZone;

  useEffect(() => {
    let live = true;
    let t: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      try {
        const i = await api.collectJob(group, jobId);
        if (!live) return;
        setInfo(i);
        setInfoError(undefined);
        if (ENDED.includes(i.state)) {
          if ((i.tasks?.failed ?? 0) > 0 || i.state !== 'finished') setErrors(await api.collectJobErrors(group, jobId).catch(quiet('CollectJobViewer')));
          return;
        }
      } catch (e) {
        if (live) setInfoError(errMsg(e));
      }
      if (live) t = setTimeout(() => void read(), POLL_MS);
    };
    void read();
    return () => {
      live = false;
      if (t) clearTimeout(t);
    };
  }, [group, jobId]);

  const doCapture = async () => {
    setCapturing(true);
    setCaptureError(undefined);
    try {
      const got = await api.captureEvents(group, { filter: captureFilter([jobId]), level: 0, duration: CAPTURE_SECONDS, maxEvents: CAPTURE_EVENTS });
      setCapture({ events: got.map(capturedEvent), at: Date.now() });
    } catch (e) {
      setCaptureError(errMsg(e));
    } finally {
      setCapturing(false);
    }
  };

  const ranges = useMemo(() => {
    const out = chunk ? [{ id: 'chunk', label: `This chunk's window (${chunk.id})`, earliest: chunk.earliest, latest: chunk.latest }] : [];
    return [...out, { id: 'run', label: "The run's time range", earliest: run.config.earliest, latest: run.config.latest }];
  }, [chunk, run.config.earliest, run.config.latest]);

  const l = info ? collectLive(info) : undefined;
  const stats: Array<[string, string]> = info
    ? [
      ['Files found', fmtNum(info.discovered)],
      ['Tasks done', l?.tasks !== undefined ? `${fmtNum(l.tasksDone)} of ${fmtNum(l.tasks)}` : '—'],
      ['Events read', fmtNum(info.events)],
      ['Bytes read', info.bytes !== undefined ? fmtBytes(info.bytes) : '—'],
      ['Outside the chunk\'s time', fmtNum(info.filtered)],
    ]
    : [];

  return (
    <Modal isOpen size="xl" onClose={onClose} onIsOpenChange={(o) => !o && onClose()}
      title={
        <div className="row-tight">
          <Modal.Heading>{`Collector job ${jobId}`}</Modal.Heading>
          {info && <Pill appearance={info.state === 'finished' ? 'success' : running ? 'info' : 'danger'}>{info.state}</Pill>}
        </div>
      }
      footer={<Modal.FooterActions><Button variant="secondary" onClick={onClose}>Close</Button></Modal.FooterActions>}>
      <div className="stack-md">
        <Text variant="body-sm-normal" color="subtle">
          {`${chunk ? `Chunk ${chunk.id}: ${fmtTime(chunk.earliest, tz)} → ${fmtTime(chunk.latest, tz)}. ` : ''}Worker Group ${group}. Stream's Job Inspector lists it by this id.${running ? ' The numbers update every few seconds while it runs.' : ''}`}
        </Text>
        {infoError && <Alert appearance="warning" layout="inline" title="Could not read the job">{`${infoError} Stream keeps finished jobs for a while only.`}</Alert>}
        {!info && !infoError && <Spinner title="Reading the job" />}
        {info && (
          <>
            <div className="status-kpis">
              {stats.map(([k, v]) => (
                <div key={k} className="status-kpi">
                  <Text variant="body-sm-normal" color="subtle">{k}</Text>
                  <Text variant="metric-sm">{v}</Text>
                </div>
              ))}
            </div>
            {running && <Text variant="body-sm-normal">{collectLiveText(l, fmtNum)}</Text>}
            {info.reason && <Alert appearance="danger" layout="inline">{info.reason}</Alert>}
            {errors && <Alert appearance="danger" layout="inline" title="Task errors">{errors}</Alert>}
          </>
        )}

        <Card>
          <Card.Content>
            <div className="stack-sm">
              <div className="row-between">
                <Text variant="body-md-semibold">Live capture</Text>
                <Button size="sm" variant={running ? 'primary' : 'secondary'} pending={capturing} disabled={!running} onClick={() => void doCapture()}>
                  {capture ? 'Capture again' : 'Capture events'}
                </Button>
              </div>
              <Text variant="body-sm-normal" color="subtle">
                {running
                  ? `Copies up to ${CAPTURE_EVENTS} of the events this job reads in the next ${CAPTURE_SECONDS} seconds, as they come out of the Collector (before any pipeline). It changes nothing and sends nothing.`
                  : 'Live capture works while the job runs. Once it has ended, search where the events went below.'}
              </Text>
              {captureError && <Alert appearance="warning" layout="inline">{captureError}</Alert>}
              {capturing && <Spinner title={`Capturing for up to ${CAPTURE_SECONDS} seconds`} />}
              {capture && !capturing && (capture.events.length
                ? <EventList rows={capture.events} tz={tz} label="Captured events" />
                : <Text color="subtle">{`No events in ${CAPTURE_SECONDS} seconds: the job may be listing files, or between tasks. Try again.`}</Text>)}
            </div>
          </Card.Content>
        </Card>

        <Card>
          <Card.Content>
            <div className="stack-sm">
              <div className="row-between">
                <Text variant="body-md-semibold">Where the events went</Text>
                {ds && !searching && <Button size="sm" variant="secondary" onClick={() => setSearching(true)}>{`Search ${ds.datasetId}`}</Button>}
              </div>
              <Text variant="body-sm-normal" color="subtle">
                {ds
                  ? `This run lands in ${ds.label}. ${run.config.collect?.land?.kind === 'lake' ? 'Lake writes each file when it closes, so events show up there about 5 minutes after they are read.' : 'Lakehouse makes events searchable within a minute or so.'}`
                  : `Stream sent the events to Destination ${run.config.collect?.output || '(by its Routes)'}, which Cribl Search can't read by itself. Search them with a dataset over the same place, or land a run in a Lake or Lakehouse dataset to search it from here.`}
              </Text>
              {ds && searching && (
                <QueryPanel source={`Run ${run.config.name} · Collector job ${jobId}`} initialQuery={exampleSearches({ datasetId: ds.datasetId })[0].query} ranges={ranges} defaultRange={chunk ? 'chunk' : 'run'} examples={exampleSearches({ datasetId: ds.datasetId })}
                  tz={run.config.timeZone ?? 'utc'} allTimeIds={[ds.datasetId]} />
              )}
            </div>
          </Card.Content>
        </Card>
      </div>
    </Modal>
  );
}
