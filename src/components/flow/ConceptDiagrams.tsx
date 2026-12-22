import { Button } from '@capra/core';
import { Pause, Play } from '@capra/icons';
import { useRef, type ReactNode } from 'react';
import ChunkMascot, { type ChunkPose } from '../ChunkMascot';
import { useFlowClock } from './useFlowClock';

/**
 * Small animated diagrams for Help: why export funnels through the coordinator while send fans out,
 * how a chunk recovers (retry, stall restart, split), and how throughput tuning finds its level.
 * Colours come from the .flow-* and .cc-* token classes in App.css; animation follows the shared
 * clock (paused off screen and with reduced motion). Chunk (ChunkMascot) stands for each chunk and for
 * the app, as in every diagram (1.3.75).
 */

function Frame({ title, desc, children, clock }: { title: string; desc: string; children: ReactNode; clock: ReturnType<typeof useFlowClock> }) {
  return (
    <figure className="concept">
      <div className="row-between flow-caption">
        <span className="concept-title">{title}</span>
        <Button size="sm" variant="tertiary" leadingIcon={clock.playing ? Pause : Play} onClick={() => clock.setPlaying(!clock.playing)}>
          {clock.playing ? 'Pause' : 'Play'}
        </Button>
      </div>
      <div className="flow-scroll">{children}</div>
      <figcaption className="concept-desc">{desc}</figcaption>
    </figure>
  );
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * Math.min(1, Math.max(0, t));

/** Export: every executor's events queue at the coordinator. Send: each executor delivers itself. */
export function CoordinatorDiagram() {
  const ref = useRef<HTMLDivElement>(null);
  const clock = useFlowClock(ref, 4000, 0.5);
  const t = clock.t;
  const execs = [0, 1, 2, 3];
  const packet = (k: number, x1: number, y1: number, x2: number, y2: number, offset: number, cls: string) => {
    const p = (t + offset) % 1;
    return <circle key={k} className={cls} cx={lerp(x1, x2, p)} cy={lerp(y1, y2, p)} r={5} />;
  };
  return (
    <div ref={ref}>
      <Frame clock={clock} title="Why Direct to Stream scales: export funnels, send fans out"
        desc="Left: every export is written by the Search coordinator, so more parallel searches at a time queue behind one node. Right: send runs on every executor, and each delivers its own events to the Stream Worker Group in parallel. Throughput tuning and the Recommended approach card use this.">
        <svg viewBox="0 0 1000 260" className="flow-svg concept-svg" role="img" aria-label="Export goes through one coordinator; send goes from every executor in parallel">
          {/* Export side */}
          <text className="flow-head-text" x={20} y={24}>export to lake / search</text>
          {execs.map((i) => (
            <g key={i}>
              <rect className="cc-exec" x={20} y={44 + i * 50} width={120} height={36} rx={8} />
              <ChunkMascot pose="running" size={26} delay={i * 0.3} asGroup={{ x: 26, y: 50 + i * 50 }} />
              <text className="flow-small" x={92} y={67 + i * 50} textAnchor="middle">{`Executor ${i + 1}`}</text>
              <line className="flow-line" x1={140} y1={62 + i * 50} x2={260} y2={130} />
              {packet(i, 140, 62 + i * 50, 260, 130, i * 0.25, 'cc-packet')}
            </g>
          ))}
          <rect className="cc-coord" x={260} y={100} width={130} height={60} rx={10} />
          <text className="flow-small" x={325} y={126} textAnchor="middle">Coordinator</text>
          <text className="flow-small flow-subtle" x={325} y={144} textAnchor="middle">one node writes</text>
          {[0, 1, 2].map((q) => <rect key={q} className="cc-queue" x={270 + q * 14} y={168} width={10} height={10} rx={2} style={{ opacity: ((t * 3 + q) % 3) / 3 + 0.3 }} />)}
          <line className="flow-line" x1={390} y1={130} x2={440} y2={130} markerEnd="url(#cc-arrow)" />
          {packet(9, 390, 130, 436, 130, 0, 'cc-packet')}
          <rect className="cc-dest" x={440} y={110} width={60} height={40} rx={8} />
          <text className="flow-small" x={470} y={135} textAnchor="middle">Lake</text>

          {/* Send side */}
          <text className="flow-head-text" x={560} y={24}>send to a Stream Worker Group</text>
          {execs.map((i) => (
            <g key={i}>
              <rect className="cc-exec" x={560} y={44 + i * 50} width={120} height={36} rx={8} />
              <ChunkMascot pose="running" size={26} delay={i * 0.3} asGroup={{ x: 566, y: 50 + i * 50 }} />
              <text className="flow-small" x={632} y={67 + i * 50} textAnchor="middle">{`Executor ${i + 1}`}</text>
              <line className="flow-line" x1={680} y1={62 + i * 50} x2={830} y2={62 + i * 50} markerEnd="url(#cc-arrow)" />
              {packet(i + 4, 680, 62 + i * 50, 826, 62 + i * 50, i * 0.13, 'cc-packet-fast')}
              {packet(i + 8, 680, 62 + i * 50, 826, 62 + i * 50, i * 0.13 + 0.5, 'cc-packet-fast')}
            </g>
          ))}
          <rect className="cc-stream" x={830} y={44} width={150} height={186} rx={12} />
          <text className="flow-small" x={905} y={130} textAnchor="middle">Stream</text>
          <text className="flow-small flow-subtle" x={905} y={148} textAnchor="middle">routes to Lake, S3,</text>
          <text className="flow-small flow-subtle" x={905} y={164} textAnchor="middle">a SIEM, anywhere</text>
          <defs>
            <marker id="cc-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" className="flow-arrowhead" />
            </marker>
          </defs>
        </svg>
      </Frame>
    </div>
  );
}

/** A chunk fails and retries; one stalls and restarts; one hits the row limit and splits in two. */
export function RecoveryDiagram() {
  const ref = useRef<HTMLDivElement>(null);
  const clock = useFlowClock(ref, 9000, 0.7);
  const t = clock.t;
  const poseFor = (cls: string): ChunkPose => (cls === 'cc-bar-done' ? 'done' : cls === 'cc-bar-fail' ? 'failed' : 'running');
  const lane = (y: number, label: string, phases: Array<{ until: number; cls: string; text: string }>) => {
    const ph = phases.find((p) => t < p.until) ?? phases[phases.length - 1];
    const w = 520;
    const prog = Math.min(1, t / phases[phases.length - 1].until);
    return (
      <g>
        <ChunkMascot pose={poseFor(ph.cls)} size={34} still={ph.cls !== 'cc-bar-run' && ph.cls !== 'cc-bar-retry'} asGroup={{ x: 16, y: y + 3 }} />
        <text className="flow-small" x={58} y={y + 22}>{label}</text>
        <rect className="flow-track" x={200} y={y + 8} width={w} height={20} rx={6} />
        <rect className={ph.cls} x={200} y={y + 8} width={w * prog} height={20} rx={6} />
        <text className="flow-small" x={740} y={y + 23}>{ph.text}</text>
      </g>
    );
  };
  return (
    <div ref={ref}>
      <Frame clock={clock} title="How a chunk recovers"
        desc="A failed search is retried (up to the retries you set). A search whose progress counters stop moving is canceled and restarted, and split in half if it stalls again. A Search only chunk that reaches the row limit is split into two halves, down to one-minute chunks. Writing deliveries that may have sent part of their events are never rerun on their own.">
        <svg viewBox="0 0 1000 200" className="flow-svg concept-svg" role="img" aria-label="Retry, stall restart and split, shown as three chunks (Chunk) over time">
          {lane(10, 'Chunk fails', [{ until: 0.3, cls: 'cc-bar-run', text: 'running' }, { until: 0.38, cls: 'cc-bar-fail', text: 'failed: Cribl busy' }, { until: 0.8, cls: 'cc-bar-retry', text: 'retry 2 of 2' }, { until: 1.01, cls: 'cc-bar-done', text: '✓ done on retry' }])}
          {lane(70, 'Chunk stalls', [{ until: 0.25, cls: 'cc-bar-run', text: 'running' }, { until: 0.5, cls: 'cc-bar-fail', text: 'no progress for 15 min' }, { until: 0.85, cls: 'cc-bar-retry', text: 'canceled, restarted' }, { until: 1.01, cls: 'cc-bar-done', text: '✓ done' }])}
          {lane(130, 'Chunk too big', [{ until: 0.35, cls: 'cc-bar-run', text: 'running' }, { until: 0.45, cls: 'cc-bar-fail', text: 'hit the row limit' }, { until: 0.9, cls: 'cc-bar-retry', text: 'split into 2 halves' }, { until: 1.01, cls: 'cc-bar-done', text: '✓ both halves done' }])}
        </svg>
      </Frame>
    </div>
  );
}

/** Throughput tuning: events per minute as parallel searches at a time rise, then the step back. */
export function TuningDiagram() {
  const ref = useRef<HTMLDivElement>(null);
  const clock = useFlowClock(ref, 8000, 1);
  const levels = [{ n: 2, rate: 0.42 }, { n: 3, rate: 0.66 }, { n: 4, rate: 0.82 }, { n: 5, rate: 0.85 }, { n: 4, rate: 0.82 }];
  const shown = Math.min(levels.length, Math.floor(clock.t * levels.length) + 1);
  return (
    <div ref={ref}>
      <Frame clock={clock} title="Throughput tuning finds the right number of parallel searches at a time"
        desc="The run starts at about half your setting and adds about a quarter more after each measurement while events per minute rise by at least 10%. When a step stops helping, often because exports queue at the coordinator, it goes back to the last number that helped and holds for 15 minutes before trying again. It never runs more than your setting.">
        <svg viewBox="0 0 1000 224" className="flow-svg concept-svg" role="img" aria-label="Bars of events per minute at 2, 3, 4 and 5 parallel searches at a time; 5 adds less than 10%, so the run steps back to 4">
          <line className="flow-line" x1={60} y1={180} x2={940} y2={180} />
          <text className="flow-small flow-subtle" x={940} y={214} textAnchor="end">parallel searches at a time →</text>
          <text className="flow-small flow-subtle" x={20} y={30}>events a minute</text>
          {levels.slice(0, shown).map((l, i) => {
            const h = 140 * l.rate;
            const back = i === 4;
            return (
              <g key={i}>
                <rect className={back ? 'cc-bar-done' : i === 3 ? 'cc-bar-fail' : 'cc-bar-run'} x={100 + i * 170} y={180 - h} width={90} height={h} rx={6} />
                <text className="flow-pill-text" x={145 + i * 170} y={172 - h} textAnchor="middle">{`${l.n}${back ? ' (kept)' : ''}`}</text>
                <text className="flow-small flow-subtle" x={145 + i * 170} y={198} textAnchor="middle">
                  {i === 0 ? 'start at half' : i === 3 ? '+4%: step back' : back ? 'hold 15 min' : `+${Math.round((l.rate / levels[i - 1].rate - 1) * 100)}%: add one`}
                </text>
              </g>
            );
          })}
        </svg>
      </Frame>
    </div>
  );
}

/**
 * Stream to Lake, Lakehouse and a SIEM, and slowing down when a Destination backs up
 * (shared/stream/streamLoad.ts). `collector`: Stream Replay, where the app starts Collector runs in the
 * group and the Collector reads the archive; otherwise Send to Stream, where searches send to the
 * group's Cribl HTTP Source and a Route.
 */
export function StreamReplayDiagram({ collector = false }: { collector?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const clock = useFlowClock(ref, 12000, 0.1);
  const t = clock.t;
  const lanes = t < 0.25 ? 4 : t < 0.42 ? 3 : t < 0.65 ? 2 : t < 0.82 ? 3 : 4;
  const busy = t >= 0.18 && t < 0.6;
  const unit = collector ? 'Collector run' : 'search';
  const note = busy ? `SIEM backs up: one fewer ${unit}` : t >= 0.6 && lanes < 4 ? 'Stream caught up: one more after 6 min' : 'Stream has room: full speed';
  const packet = (k: number, x1: number, y1: number, x2: number, y2: number, offset: number, cls: string) => {
    const p = (t * 6 + offset) % 1;
    return <circle key={k} className={cls} cx={lerp(x1, x2, p)} cy={lerp(y1, y2, p)} r={5} />;
  };
  const dests = [{ n: 'Lake', y: 56 }, { n: 'Lakehouse', y: 116 }, { n: 'SIEM', y: 176 }];
  return (
    <div ref={ref}>
      <Frame clock={clock} title={collector ? 'Stream Replay: a Collector per chunk, slowing down when Stream backs up' : 'Send to Stream: check the room, then slow down when Stream backs up'}
        desc={collector
          ? "The app starts one Collector run in the Worker Group per chunk, each over its own window. The Collector reads the archive (S3, Cribl Lake or any saved Collector's source) and the group sends the events to the Destination you chose, or through its Routes. While the run goes, it reads the group's metrics every 2 minutes: when a Destination it sends to backs up, it runs one fewer Collector at a time; after 6 minutes clear it adds one back. Live data in the group keeps flowing."
          : "Before the run, New run compares the replay's rate with the Worker Group's size (a Cribl-managed group by its ingest a day; a hybrid group by 480 GB a day in and out per ARM Worker Process, 200 per x86) and its last 15 minutes of load, and offers fewer searches at a time when it won't fit. While the run sends, it reads the group's metrics every 2 minutes: when a Destination it sends to, or the Cribl HTTP Source, backs up, it runs one fewer search at a time; after 6 minutes clear it adds one back. Live data in the group keeps flowing."}>
        <svg viewBox="0 0 1000 284" className="flow-svg concept-svg" role="img" aria-label={collector
          ? `Chunker starts ${lanes} Collector runs at a time in a Stream Worker Group; the Collector reads the archive and the group sends to Lake, Lakehouse and a SIEM. ${note}.`
          : `Chunker sends ${lanes} searches at a time to a Stream Worker Group that routes to Lake, Lakehouse and a SIEM. ${note}.`}>
          <rect className="cc-exec" x={20} y={86} width={170} height={90} rx={10} />
          <ChunkMascot pose={busy ? 'hello' : 'running'} size={30} asGroup={{ x: 28, y: 94 }} />
          <text className="flow-small" x={115} y={114} textAnchor="middle">Chunker</text>
          <text className="flow-metric" x={105} y={148} textAnchor="middle">{lanes}</text>
          <text className="flow-small flow-subtle" x={105} y={166} textAnchor="middle">{collector ? 'Collector runs at a time' : 'searches at a time'}</text>
          {[0, 1, 2, 3].map((i) => {
            const y = 96 + i * 22;
            const on = i < lanes;
            return (
              <g key={i} style={{ opacity: on ? 1 : 0.2 }}>
                <line className="flow-line" x1={190} y1={y} x2={300} y2={131} />
                {on && !collector && packet(i, 190, y, 300, 131, i * 0.25, 'cc-packet-fast')}
              </g>
            );
          })}
          <rect className="cc-stream" x={300} y={30} width={300} height={200} rx={12} />
          <text className="flow-head-text" x={450} y={56} textAnchor="middle">Stream Worker Group</text>
          <rect className="flow-pill" x={320} y={110} width={120} height={42} rx={8} />
          <text className="flow-small" x={380} y={collector ? 136 : 130} textAnchor="middle">{collector ? 'Collector' : 'Cribl HTTP'}</text>
          {!collector && <text className="flow-small" x={380} y={145} textAnchor="middle">Source</text>}
          <line className="flow-line" x1={440} y1={131} x2={480} y2={131} markerEnd="url(#sr-arrow)" />
          <rect className="flow-pill" x={480} y={110} width={100} height={42} rx={8} />
          <text className="flow-small" x={530} y={collector ? 130 : 136} textAnchor="middle">{collector ? 'Destination' : 'Route'}</text>
          {collector && <text className="flow-small" x={530} y={145} textAnchor="middle">or Routes</text>}
          {collector ? (
            <>
              <rect className="cc-exec" x={320} y={176} width={120} height={40} rx={8} />
              <text className="flow-small" x={380} y={194} textAnchor="middle">Archive</text>
              <text className="flow-small flow-subtle" x={380} y={208} textAnchor="middle">S3, Cribl Lake…</text>
              <line className="flow-line" x1={380} y1={176} x2={380} y2={152} markerEnd="url(#sr-arrow)" />
              {packet(20, 380, 176, 380, 152, 0, 'cc-packet-fast')}
              <text className="flow-small flow-subtle" x={520} y={200} textAnchor="middle">one window per run</text>
            </>
          ) : (
            <text className="flow-small flow-subtle" x={450} y={196} textAnchor="middle">size and load checked before the run</text>
          )}
          {dests.map((d, i) => {
            const hot = busy && d.n === 'SIEM';
            return (
              <g key={d.n}>
                <line className="flow-line" x1={580} y1={131} x2={700} y2={d.y + 20} markerEnd="url(#sr-arrow)" />
                {packet(10 + i, 580, 131, 700, d.y + 20, i * 0.3, hot ? 'cc-packet' : 'cc-packet-fast')}
                <rect className={hot ? 'cc-coord' : 'cc-dest'} x={700} y={d.y} width={150} height={40} rx={8} />
                <text className="flow-small" x={775} y={d.y + 25} textAnchor="middle">{hot ? `${d.n}: backing up` : d.n}</text>
              </g>
            );
          })}
          <path className={busy ? 'cc-feedback is-busy' : 'cc-feedback'} d="M 775 216 L 775 252 L 105 252 L 105 180" markerEnd="url(#sr-arrow)" />
          <text className="flow-small" x={440} y={274} textAnchor="middle">{`every 2 minutes: ${note}`}</text>
          <defs>
            <marker id="sr-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" className="flow-arrowhead" />
            </marker>
          </defs>
        </svg>
      </Frame>
    </div>
  );
}
