// Flow tab (1.3.112): the run as pictures. The River of time (3D) and every chart share one clock: live
// for a run that is going, or a replay of a finished run (play, scrub, speed). Everything drawn comes from
// the run document (shared/run/runViz.ts), and the numbers are given as text under the pictures too.
import { collectDestination } from '../../../shared/stream/landing';
import { Button, Card, Text, ToggleButtonGroup } from '@capra/core';
import { Pause, Play, Reload } from '@capra/icons';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { architecture, density, destinationLabels, eventFlow, runClock, sourceLabel, stateAt, throughput, vizChunks, type VizScene } from '../../../shared/run/runViz';
import { VIZ_STYLES, type VizStyleId } from '../../../shared/app/vizStyles';
import { useVizStyle } from '../../lib/vizStyle';
import VizView from '../viz/VizStyles';
import VizStyleMenu from '../viz/VizStyleMenu';
import type { Run } from '../../../shared/types';
import { describeDestination, runDestinations } from '../../../shared/plan/deliver';
import { fmtDuration, fmtNum, fmtTime } from '../../lib/format';
import { HelpHeading } from '../HelpTip';
import { useReducedMotion, useVizColors } from '../viz/vizTheme';

const RiverOfTime = lazy(() => import('../viz/RiverOfTime'));
const ArchFlow = lazy(() => import('../viz/ArchFlow'));
const charts = () => import('../viz/FlowCharts');
const LanesChart = lazy(() => charts().then((m) => ({ default: m.LanesChart })));
const ThroughputChart = lazy(() => charts().then((m) => ({ default: m.ThroughputChart })));
const DensityChart = lazy(() => charts().then((m) => ({ default: m.DensityChart })));
const EventFlowChart = lazy(() => charts().then((m) => ({ default: m.EventFlowChart })));

/** Replay lengths: the whole run in this many seconds. */
const SPEEDS = [{ key: '20', text: '20 s' }, { key: '60', text: '1 min' }, { key: '180', text: '3 min' }, { key: 'real', text: 'Real time' }];
const RIVER_HELP = "The run as a scene. Each block along the ribbon is one chunk of the time range, as tall as the events it found (log scale), lit by its state at the moment shown. While a chunk searches, particles rise from it into Cribl Search and stream on to the destination; how many follows the chunk's events per second. Orange particles circling a chunk are retries; a red burst is a failure. Drag to turn it, scroll to zoom, hover a chunk for its numbers. A finished run plays back as a time-lapse; a running one shows now.";
const HERO_HELP: Record<Exclude<VizStyleId, 'classic'>, string> = {
  river: RIVER_HELP,
  metro: 'The run as a metro line. The source is the first station and Cribl Search (or the Collector) the second; each parallel search is a track between them, and each running chunk a train on its track, placed by how long it has run against a typical chunk. Lines on to the destinations carry the events. A dashed outline is a retry. Hover any station, track or train for its numbers.',
  sankey: 'Where the events went, as the run recorded them, in bands as wide as their events: from the source through Cribl Search (or the Collector) to each destination, with any dropped in red. While data flows, particles move along the bands. Before any events are counted the path is drawn as dashed lines. Hover a band for its count.',
  calendar: 'The whole time range as a calendar: one row per hour, day or week, one cell per chunk (small chunks share a cell and show the worst state). Done cells are shaded by their events (darker is more), running cells are blue, retries amber with a dashed outline and failed cells red with a cross. Hover a cell for its window.',
  conveyor: 'The run as a conveyor. Waiting chunks queue on the left, each parallel search is a row on the belt, and each running chunk rides it toward the destination bins, which fill as chunks finish. Failed chunks drop into the red tray. Hover anything for its numbers.',
};
const first = (k: Set<unknown> | 'all', fallback: string) => (k === 'all' ? fallback : String([...k][0] ?? fallback));

function destinationText(run: Run): string {
  const c = run.config;
  if (c.delivery === 'search') return 'Search history';
  if (c.delivery === 'export' && c.export) return `${c.export.kind === 'search' ? 'Lakehouse' : 'Lake'} ${c.export.datasetId}`;
  if (c.delivery === 'collect') return collectDestination(c.collect) ?? `Routes in ${c.collect?.group ?? 'Stream'}`;
  const d = runDestinations(c);
  if (c.delivery === 'lake') return d.length ? d.map(describeDestination).join(', ') : `Lake cache ${c.lake?.datasetId ?? ''}`;
  return d.length ? d.map(describeDestination).join(', ') : 'Stream';
}

export default function FlowTab({ run }: { run: Run }) {
  const going = run.status === 'running' || run.status === 'paused';
  const reduce = useReducedMotion();
  const colors = useVizColors();
  const [now, setNow] = useState(() => Date.now());
  const chunks = useMemo(() => vizChunks(run, now), [run, now]);
  const { t0, t1 } = useMemo(() => runClock(run, chunks, now), [run, chunks, now]);
  const [mode, setMode] = useState<'live' | 'replay'>(going ? 'live' : 'replay');
  const [playing, setPlaying] = useState(!reduce);
  const [speed, setSpeed] = useState('20');
  const [t, setT] = useState(() => (going || reduce ? now : t0));
  const tRef = useRef(t);
  tRef.current = t;

  // Live: the clock is now. Replay: advance t so the whole run plays in the chosen time.
  useEffect(() => {
    if (mode === 'live') {
      const id = setInterval(() => {
        setNow(Date.now());
        setT(Date.now());
      }, 1000);
      return () => clearInterval(id);
    }
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const step = (ts: number) => {
      const dt = ts - last;
      last = ts;
      const per = speed === 'real' ? 1 : (t1 - t0) / (Number(speed) * 1000);
      const next = tRef.current + dt * per;
      if (next >= t1) {
        setT(t1);
        setPlaying(false);
        return;
      }
      setT(next);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [mode, playing, speed, t0, t1]);

  const tz = run.config.timeZone;
  const fmt = useMemo(() => (s: number) => fmtTime(s, tz).slice(0, 16), [tz]);
  const tp = useMemo(() => throughput(run, chunks, 120, now), [run, chunks, now]);
  const dens = useMemo(() => density(run, chunks, 96), [run, chunks]);
  const flow = useMemo(() => eventFlow(run, chunks), [run, chunks]);
  const arch = useMemo(() => architecture(run, chunks), [run, chunks]);
  const src = sourceLabel(run.config);
  const dest = destinationText(run);
  const [chosen, setStyle] = useVizStyle('flowtab');
  const style = (chosen === 'classic' ? 'metro' : chosen) as Exclude<VizStyleId, 'classic'>;
  const hub = run.config.delivery === 'collect' ? `Collector in ${run.config.collect?.group ?? 'Stream'}` : 'Cribl Search';
  const scene = useMemo<VizScene>(() => ({
    chunks, t0, t1, source: src.label, hub, destinations: destinationLabels(run), flow,
    lanes: Math.max(1, run.config.concurrency, ...chunks.map((c) => (c.lane ?? -1) + 1)), going,
  }), [chunks, t0, t1, src.label, hub, run, flow, going]);
  const counts = useMemo(() => {
    const n = { waiting: 0, running: 0, done: 0, failed: 0, canceled: 0 };
    for (const c of chunks) n[stateAt(c, t)]++;
    return n;
  }, [chunks, t]);
  const evSoFar = useMemo(() => chunks.reduce((s, c) => s + (c.events && stateAt(c, t) === 'done' ? c.events : 0), 0), [chunks, t]);
  const lanes = Math.max(0, ...chunks.map((c) => (c.lane ?? -1) + 1));
  const peak = Math.max(0, ...tp.rate);

  const restart = () => {
    setMode('replay');
    setT(t0);
    setPlaying(!reduce);
  };
  const key = (label: string, color: string, n: number) => (
    <span className="viz-key"><span className="viz-dot" style={{ background: color }} aria-hidden="true" /><Text variant="body-sm-normal">{`${label} ${fmtNum(n)}`}</Text></span>
  );

  return (
    <div className="span-12 stack-md">
      <Card>
        <Card.Header>
          <div className="row-between">
            <HelpHeading help={HERO_HELP[style]}>{style === 'river' ? 'River of time' : VIZ_STYLES[style].label}</HelpHeading>
            <VizStyleMenu panel="flowtab" style={style} onChange={setStyle} />
          </div>
        </Card.Header>
        <Card.Content>
          <div className="stack-sm">
            <div className="viz-controls">
              {!going ? null : <ToggleButtonGroup aria-label="Clock" size="sm" disallowEmptySelection selectedKeys={new Set([mode])} onSelectionChange={(k) => { const m = first(k, mode) as 'live' | 'replay'; setMode(m); if (m === 'replay') { setT(t0); setPlaying(!reduce); } }} items={[{ key: 'live', text: 'Live' }, { key: 'replay', text: 'Replay' }]} />}
              {mode === 'replay' && (
                <>
                  <Button size="sm" variant="secondary" leadingIcon={playing ? Pause : Play} onClick={() => { if (!playing && t >= t1) setT(t0); setPlaying(!playing); }}>{playing ? 'Pause' : 'Play'}</Button>
                  <Button size="sm" variant="tertiary" leadingIcon={Reload} onClick={restart}>From the start</Button>
                  <input type="range" aria-label="Replay time" min={t0} max={t1} step={Math.max(1, (t1 - t0) / 1000)} value={t} onChange={(e) => { setPlaying(false); setT(Number(e.target.value)); }} />
                  <ToggleButtonGroup aria-label="Replay length" size="sm" disallowEmptySelection selectedKeys={new Set([speed])} onSelectionChange={(k) => setSpeed(first(k, speed))} items={SPEEDS} />
                </>
              )}
              <Text variant="body-sm-normal" color="subtle">{`${new Date(t).toLocaleString()} · ${fmtDuration(Math.max(0, t - t0))} into the run`}</Text>
            </div>
            {style !== 'river' ? <VizView style={style} scene={scene} t={t} fmtTime={fmt} playing={mode === 'live' || playing} /> : (<>
            <Suspense fallback={<div className="viz-stage viz-river viz-river-dark" />}>
              <RiverOfTime chunks={chunks} t={t} source={src.label} hub={run.config.delivery === 'collect' ? `Collector in ${run.config.collect?.group ?? 'Stream'}` : 'Cribl Search'} destination={dest} fmtTime={fmt} playing={mode === 'live' || playing} />
            </Suspense>
            <div className="viz-legend" aria-label="At this moment">
              {key('Waiting', colors.waiting, counts.waiting)}
              {key('Running', colors.ramp[1] ?? colors.running, counts.running)}
              {key('Done', colors.ramp[4] ?? colors.done, counts.done)}
              {counts.failed > 0 && key('Failed', colors.failed, counts.failed)}
              {counts.canceled > 0 && key('Canceled', colors.subtle, counts.canceled)}
              <Text variant="body-sm-normal" color="subtle">{`${fmtNum(Math.round(evSoFar))} events done so far · ${lanes} parallel ${lanes === 1 ? 'lane' : 'lanes'} · peak ${fmtNum(Math.round(peak))} events/s`}</Text>
            </div>
            </>)}
          </div>
        </Card.Content>
      </Card>

      <div className="grid-2">
        <Card>
          <Card.Header><HelpHeading help="Each bar is one search, from when it started to when it finished, on the lane it ran in: the number of lanes is the most that ran at once. Long bars are slow chunks; gaps are pauses (sharing, pacing or a wait to send). The dashed line is the moment shown above. Scroll on the chart to zoom.">Search lanes</HelpHeading></Card.Header>
          <Card.Content><Suspense fallback={<div className="viz-chart" />}><LanesChart chunks={chunks} t={t} t0={t0} t1={t1} fmtTime={fmt} /></Suspense></Card.Content>
        </Card>
        <Card>
          <Card.Header><HelpHeading help="Events per second over the run, with each chunk's events spread evenly over the time its search ran. The dashed line is the moment shown above.">Events per second</HelpHeading></Card.Header>
          <Card.Content><Suspense fallback={<div className="viz-chart" />}><ThroughputChart tp={tp} t={t} /></Suspense></Card.Content>
        </Card>
        <Card>
          <Card.Header><HelpHeading help="How many events are in each slice of the time range, from the chunks that finished (each chunk's events spread evenly over its window). Grey slices are not covered yet: not searched, still running or failed.">Events across the time range</HelpHeading></Card.Header>
          <Card.Content><Suspense fallback={<div className="viz-chart" />}><DensityChart d={dens} fmtTime={fmt} /></Suspense></Card.Content>
        </Card>
        <Card>
          <Card.Header><HelpHeading help="Where every event went: from the source, through Cribl Search (or the Collector), to the cache, Stream and each destination, with any dropped. Widths are event counts the run recorded.">Event flow</HelpHeading></Card.Header>
          <Card.Content>
            {flow.links.length ? <Suspense fallback={<div className="viz-chart tall" />}><EventFlowChart nodes={flow.nodes} links={flow.links} /></Suspense> : <Text color="subtle">No events counted yet.</Text>}
          </Card.Content>
        </Card>
      </div>

      <Card>
        <Card.Header><HelpHeading help="The path this run takes through Cribl, from the source to every destination. Edges move while data flows along them.">Architecture</HelpHeading></Card.Header>
        <Card.Content><Suspense fallback={<div className="viz-stage viz-arch" />}><ArchFlow nodes={arch.nodes} edges={arch.edges} label={`Architecture: ${arch.nodes.map((n) => n.label).join(' → ')}`} /></Suspense></Card.Content>
      </Card>
    </div>
  );
}
