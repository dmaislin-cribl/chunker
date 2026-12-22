// The 2D styles of the visualization library (1.3.117): Metro map, Particle Sankey, Chunk calendar and
// Conveyor, plus VizView, which draws any style (the 3D River lazily) from one VizScene. Layouts are pure
// (shared/app/vizStyles.ts); this file only draws them. Every mark has a hover tooltip, every picture a
// screen-reader sentence (vizSummary), and with reduced motion nothing moves.
import { Text } from '@capra/core';
import { lazy, Suspense, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import type { VizScene } from '../../../shared/run/runViz';
import {
  calendarColLabel, calendarLayout, clip, LOOK_LABEL, lookColor, particlesFor, riders, sankeyLayout, shade, skeletonFlow, tallyAt, withPending,
  VIZ_COLORS, vizSummary, type CellLook, type VizPalette, type VizStyleId,
} from '../../../shared/app/vizStyles';
import { useDark, useReducedMotion } from './vizTheme';
import './viz.css';
import { fmtNum } from '../../lib/format';

const RiverOfTime = lazy(() => import('./RiverOfTime'));

const num = (n: number) => fmtNum(Math.round(n));
const isoMin = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 16).replace('T', ' ');

export function useVizPalette(): VizPalette {
  return VIZ_COLORS[useDark() ? 'dark' : 'light'];
}

interface Tip { x: number; y: number; lines: string[] }

/** One tooltip per picture: marks spread `hover(lines)` and the tip follows the pointer. */
function useTip() {
  const box = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<Tip | null>(null);
  const hover = (lines: string[]) => ({
    onMouseMove: (e: MouseEvent) => {
      const r = box.current?.getBoundingClientRect();
      if (!r) return;
      const x = e.clientX - r.left;
      setTip({ x: x > r.width - 240 ? Math.max(0, x - 236) : x + 14, y: e.clientY - r.top + 14, lines });
    },
    onMouseLeave: () => setTip(null),
  });
  const layer = tip ? (
    <div className="viz-tip" style={{ left: tip.x, top: tip.y }} role="presentation">
      {tip.lines.map((l, i) => <Text key={i} variant={i ? 'body-sm-normal' : 'body-sm-semibold'}>{l}</Text>)}
    </div>
  ) : null;
  return { box, hover, layer };
}

export interface StyleProps {
  scene: VizScene;
  /** The moment shown, epoch ms. */
  t: number;
  /** Seconds → a short date-time, in the run's time zone. */
  fmtTime?: (sec: number) => string;
  /** Data moving now (a live run, or a playing replay or preview). */
  playing?: boolean;
}

function Stage({ children, className, tip }: { label: string; children: ReactNode; className?: string; tip: ReturnType<typeof useTip> }) {
  return (
    <div ref={tip.box} className={`viz-stage vz-stage ${className ?? ''}`}>
      {children}
      {tip.layer}
    </div>
  );
}

/** The state keys under every 2D picture, with counts at this moment. */
export function VizLegend({ scene, t, extra }: { scene: VizScene; t: number; extra?: ReactNode }) {
  const p = useVizPalette();
  const n = tallyAt(scene.chunks, t);
  const key = (look: CellLook, count: number) => (
    <span className="viz-key" key={look}>
      <span className={`viz-dot vz-dot-${look}`} style={{ background: lookColor(look, p) }} aria-hidden="true" />
      <Text variant="body-sm-normal">{`${LOOK_LABEL[look]} ${num(count)}`}</Text>
    </span>
  );
  return (
    <div className="viz-legend" aria-hidden="true">
      {key('waiting', n.waiting)}
      {key('running', n.running)}
      {key('done', n.done)}
      {n.retried > 0 && key('retry', n.retried)}
      {n.failed > 0 && key('failed', n.failed)}
      {n.canceled > 0 && key('canceled', n.canceled)}
      <Text variant="body-sm-normal" color="subtle">{`${num(n.events)} events done so far`}</Text>
      {extra}
    </div>
  );
}

function Cross({ x, y, s = 4 }: { x: number; y: number; s?: number }) {
  return <path className="vz-cross" d={`M${x - s},${y - s}L${x + s},${y + s}M${x + s},${y - s}L${x - s},${y + s}`} />;
}

/**
 * Events into each destination as the run recorded them (0 until delivery starts, e.g. a Lake cache run
 * delivers after the searches), and the events the searches found, for how full the conveyor bins are.
 */
function destinationEvents(scene: VizScene): { each: number[]; found: number } {
  const into = (d: string) => scene.flow.links.filter((l) => l.target === d).reduce((s, l) => s + l.value, 0);
  const src = scene.flow.nodes.find((n) => n.kind === 'source')?.name;
  const found = scene.flow.links.filter((l) => l.source === src).reduce((s, l) => s + l.value, 0);
  return { each: scene.destinations.map(into), found };
}

// ------------------------------------------------------------------ Metro map

export function MetroMap({ scene, t, fmtTime = isoMin, playing }: StyleProps) {
  const p = useVizPalette();
  const reduce = useReducedMotion();
  const tip = useTip();
  const lanes = Math.min(12, Math.max(1, scene.lanes));
  const gap = lanes > 8 ? 16 : 22;
  const top = 64;
  const W = 960;
  const H = top + (lanes - 1) * gap + 84;
  const srcX = 120;
  const hubX = 560;
  const destX = 770;
  const mid = top + ((lanes - 1) * gap) / 2;
  const n = tallyAt(scene.chunks, t);
  const trains = riders(scene.chunks, t).filter((r) => r.lane < lanes);
  const byId = useMemo(() => new Map(scene.chunks.map((c) => [c.id, c])), [scene.chunks]);
  const dests = scene.destinations.length ? scene.destinations : ['Destination'];
  const destEv = destinationEvents(scene).each;
  const dy = (i: number) => (dests.length === 1 ? mid : top - 8 + (i * ((lanes - 1) * gap + 16)) / (dests.length - 1));
  const moving = !!playing && !reduce && n.running > 0;
  const trainW = 34;
  return (
    <Stage tip={tip} label={vizSummary(scene.chunks, t, scene.source, scene.destinations)}>
      <svg className="vz-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={vizSummary(scene.chunks, t, scene.source, scene.destinations)}>
        {Array.from({ length: lanes }, (_, i) => (
          <line key={i} className="vz-track" x1={srcX} x2={hubX} y1={top + i * gap} y2={top + i * gap} {...tip.hover([`Lane ${i + 1}`, 'One parallel search runs on each lane.'])} />
        ))}
        {dests.map((d, i) => {
          const y = dy(i);
          const path = `M${hubX},${mid}C${(hubX + destX) / 2},${mid} ${(hubX + destX) / 2},${y} ${destX},${y}`;
          const color = p.series[i % p.series.length]!;
          return (
            <g key={d}>
              <path d={path} className="vz-line" stroke={color} {...tip.hover([d, `${num(destEv[i] ?? 0)} events delivered so far`])} />
              {moving && (destEv[i] ?? 0) > 0 && [0, 1, 2].map((k) => (
                <circle key={k} r={3.5} fill={color}>
                  <animateMotion dur="2.4s" begin={`-${k * 0.8}s`} repeatCount="indefinite" path={path} />
                </circle>
              ))}
              <circle cx={destX} cy={y} r={9} className="vz-station" stroke={color} {...tip.hover([d, `${num(destEv[i] ?? 0)} events delivered so far`])} />
              <text x={destX + 16} y={y + 4} className="vz-label">{clip(d, 19)}</text>
            </g>
          );
        })}
        <rect x={srcX - 11} y={top - 15} width={22} height={(lanes - 1) * gap + 30} rx={11} className="vz-station" stroke={p.neutral}
          {...tip.hover([scene.source, `${num(n.waiting)} chunks waiting to start`])} />
        <rect x={hubX - 11} y={top - 15} width={22} height={(lanes - 1) * gap + 30} rx={11} className="vz-station" stroke={p.running}
          {...tip.hover([scene.hub, `${num(n.done)} chunks done, ${num(n.running)} running${n.failed ? `, ${num(n.failed)} failed` : ''}`])} />
        <text x={srcX} y={top - 26} className="vz-label" textAnchor="middle">{clip(scene.source, 30)}</text>
        <text x={hubX} y={top - 26} className="vz-label" textAnchor="middle">{clip(scene.hub, 30)}</text>
        <text x={srcX} y={H - 30} className="vz-note" textAnchor="middle">{`${num(n.waiting)} waiting`}</text>
        <text x={hubX} y={H - 30} className="vz-note" textAnchor="middle">{`${num(n.done)} done${n.failed ? ` · ${num(n.failed)} failed` : ''}`}</text>
        {n.failed > 0 && <g stroke={p.failed}><Cross x={hubX + 60} y={H - 34} /></g>}
        {trains.map((r) => {
          const c = byId.get(r.id);
          const x = srcX + 14 + r.at * (hubX - srcX - 28 - trainW);
          const y = top + r.lane * gap;
          return (
            <rect key={r.id} x={x} y={y - 6} width={trainW} height={12} rx={4} fill={r.retry ? p.retry : p.running}
              className={r.retry ? 'vz-retry' : undefined}
              {...tip.hover([`Chunk ${r.id}${r.retry ? ' (retry)' : ''}`, c ? `${fmtTime(c.earliest)} to ${fmtTime(c.latest)}` : '', `Lane ${r.lane + 1}`].filter(Boolean))} />
          );
        })}
      </svg>
    </Stage>
  );
}

// ------------------------------------------------------------------ Particle Sankey

export function ParticleSankey({ scene, t, playing }: StyleProps) {
  const p = useVizPalette();
  const reduce = useReducedMotion();
  const tip = useTip();
  const W = 960;
  const H = 300;
  const L = useMemo(() => sankeyLayout(withPending(scene.flow, scene.destinations), skeletonFlow(scene.source, scene.hub, scene.destinations), { width: W, height: H - 20, pad: 10, gap: 40 }), [scene]);
  const destIdx = (name: string) => Math.max(0, scene.destinations.indexOf(name));
  const color = (kind: string, target: string) => (kind === 'dropped' ? p.failed : kind === 'destination' || kind === 'kept' ? p.series[destIdx(target) % p.series.length]! : p.running);
  const moving = !!playing && !reduce && scene.going && tallyAt(scene.chunks, t).running > 0;
  return (
    <Stage tip={tip} label={vizSummary(scene.chunks, t, scene.source, scene.destinations)}>
      <svg className="vz-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={vizSummary(scene.chunks, t, scene.source, scene.destinations)}>
        <g transform="translate(0,10)">
          {L.links.map((l) => {
            const c = color(l.kind, l.target);
            const lines = [`${l.source} → ${l.target}`, l.hair ? 'No events yet' : `${num(l.value)} events`];
            return (
              <g key={`${l.source}>${l.target}`}>
                {l.hair
                  ? <path d={l.center} className="vz-hair" stroke={c} {...tip.hover(lines)} />
                  : <path d={l.path} className="vz-band" fill={c} {...tip.hover(lines)} />}
                {moving && !l.hair && Array.from({ length: particlesFor(l.value) }, (_, k) => (
                  <circle key={k} r={Math.min(4, Math.max(2, l.width / 6))} fill={c} className="vz-particle">
                    <animateMotion dur="3s" begin={`-${(k * 3) / particlesFor(l.value)}s`} repeatCount="indefinite" path={l.center} />
                  </circle>
                ))}
              </g>
            );
          })}
          {L.nodes.map((nd) => {
            const last = nd.col === L.cols - 1 && L.cols > 1;
            const first = nd.col === 0;
            const lx = first ? nd.x + 18 : last ? nd.x - 6 : nd.x + 6;
            const ly = first || last ? nd.y + nd.h / 2 : nd.y - 8;
            const anchor = first ? 'start' : last ? 'end' : 'middle';
            return (
              <g key={nd.name}>
                <rect x={nd.x} y={nd.y} width={12} height={nd.h} rx={2} className="vz-node" fill={nd.kind === 'dropped' ? p.failed : undefined}
                  {...tip.hover([nd.name, L.empty ? 'No events yet' : `${num(nd.value)} events`])} />
                <text x={lx} y={ly} className="vz-label vz-halo" textAnchor={anchor}>
                  <tspan x={lx} dy={first || last ? -2 : 0}>{clip(nd.name, 28)}</tspan>
                  {(first || last) && <tspan x={lx} dy={15} className="vz-note">{nd.value > 0 ? `${num(nd.value)} events` : 'no events yet'}</tspan>}
                </text>
              </g>
            );
          })}
        </g>
      </svg>
    </Stage>
  );
}

// ------------------------------------------------------------------ Chunk calendar

export function ChunkCalendar({ scene, t, fmtTime = isoMin }: StyleProps) {
  const p = useVizPalette();
  const tip = useTip();
  const L = useMemo(() => calendarLayout(scene.chunks, t), [scene.chunks, t]);
  const W = 960;
  const left = 132;
  const head = 22;
  const cw = L.cols ? (W - left - 8) / L.cols : 0;
  const ch = L.rows ? Math.max(4, Math.min(22, 360 / L.rows, cw)) : 0;
  const H = head + L.rows * ch + 6;
  const everyRow = Math.max(1, Math.ceil(16 / Math.max(1, ch)));
  const everyCol = Math.max(1, Math.ceil(44 / Math.max(1, cw)));
  const rowLabel = (r: number) => {
    const s = fmtTime(L.origin + r * L.rowSeconds);
    return L.rowSeconds <= 3600 ? s.slice(0, 16) : s.slice(0, 10);
  };
  if (!L.cells.length) return <div className="viz-stage vz-stage vz-empty"><Text variant="body-sm-normal" color="subtle">No chunks to show yet.</Text></div>;
  return (
    <Stage tip={tip} label={vizSummary(scene.chunks, t, scene.source, scene.destinations)}>
      <svg className="vz-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={vizSummary(scene.chunks, t, scene.source, scene.destinations)}>
        {Array.from({ length: L.cols }, (_, i) => (i % everyCol || !calendarColLabel(i, L.colSeconds, L.rowSeconds) ? null : (
          <text key={i} x={left + i * cw} y={14} className="vz-note">{calendarColLabel(i, L.colSeconds, L.rowSeconds)}</text>
        )))}
        {Array.from({ length: L.rows }, (_, r) => (r % everyRow ? null : (
          <text key={r} x={left - 8} y={head + r * ch + ch / 2 + 4} className="vz-note" textAnchor="end">{rowLabel(r)}</text>
        )))}
        {L.cells.map((c) => {
          const x = left + c.col * cw;
          const y = head + c.row * ch;
          const op = c.look === 'done' ? 0.3 + 0.7 * shade(c.events, L.peak) : c.look === 'waiting' || c.look === 'canceled' ? 0.35 : 1;
          const lines = [
            `${fmtTime(c.earliest)} to ${fmtTime(c.latest)}`,
            `${LOOK_LABEL[c.look]}${c.ids.length > 1 ? ` (worst of ${c.ids.length} chunks)` : ''}`,
            c.look === 'done' ? `${num(c.events)} events` : '',
          ].filter(Boolean);
          return (
            <g key={`${c.row}:${c.col}`} {...tip.hover(lines)}>
              <rect x={x + 0.5} y={y + 0.5} width={Math.max(1, cw - 1.5)} height={Math.max(1, ch - 1.5)} rx={Math.min(3, ch / 4)} fill={lookColor(c.look, p)} fillOpacity={op}
                className={c.look === 'retry' ? 'vz-retry' : undefined} />
              {c.look === 'failed' && ch >= 8 && <g stroke="#ffffff"><Cross x={x + cw / 2} y={y + ch / 2} s={Math.min(3, ch / 4)} /></g>}
            </g>
          );
        })}
      </svg>
    </Stage>
  );
}

// ------------------------------------------------------------------ Conveyor

export function Conveyor({ scene, t, fmtTime = isoMin, playing }: StyleProps) {
  const p = useVizPalette();
  const reduce = useReducedMotion();
  const tip = useTip();
  const lanes = Math.min(12, Math.max(1, scene.lanes));
  const row = lanes > 8 ? 14 : 20;
  const W = 960;
  const beltY = 56;
  const beltH = lanes * row + 16;
  const x0 = 190;
  const x1 = 720;
  const dests = scene.destinations.length ? scene.destinations : ['Destination'];
  const binH = Math.max(36, Math.min(64, (beltH + 40) / dests.length - 10));
  const H = Math.max(beltY + beltH + 70, 40 + dests.length * (binH + 10) + 24);
  const n = tallyAt(scene.chunks, t);
  const total = scene.chunks.length || 1;
  const { each: ev, found } = destinationEvents(scene);
  const boxes = Math.min(24, n.waiting);
  const byId = useMemo(() => new Map(scene.chunks.map((c) => [c.id, c])), [scene.chunks]);
  const moving = !!playing && !reduce && n.running > 0;
  return (
    <Stage tip={tip} label={vizSummary(scene.chunks, t, scene.source, scene.destinations)}>
      <svg className="vz-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={vizSummary(scene.chunks, t, scene.source, scene.destinations)}>
        <text x={20} y={30} className="vz-label">{clip(scene.source, 22)}</text>
        <g {...tip.hover([`Queue: ${num(n.waiting)} chunks waiting`, scene.source])}>
          <rect x={16} y={beltY - 6} width={150} height={beltH + 12} rx={8} className="vz-bin" />
          {Array.from({ length: boxes }, (_, i) => (
            <rect key={i} x={26 + (i % 6) * 23} y={beltY + beltH - 14 - Math.floor(i / 6) * 18} width={18} height={14} rx={3} fill={p.neutral} fillOpacity={0.6} />
          ))}
        </g>
        <text x={20} y={beltY + beltH + 26} className="vz-note">{`${num(n.waiting)} waiting${n.waiting > boxes ? ` (${boxes} shown)` : ''}`}</text>
        <text x={x0} y={30} className="vz-label">{clip(scene.hub, 34)}</text>
        <rect x={x0} y={beltY} width={x1 - x0} height={beltH} rx={beltH / 2 > 18 ? 18 : beltH / 2} className="vz-belt"
          {...tip.hover([scene.hub, `${num(n.running)} running at once, ${lanes} ${lanes === 1 ? 'lane' : 'lanes'}`])} />
        <line x1={x0 + 14} x2={x1 - 14} y1={beltY + beltH - 3} y2={beltY + beltH - 3} className={`vz-belt-tread${moving ? ' moving' : ''}`} />
        {Array.from({ length: 10 }, (_, i) => <circle key={i} cx={x0 + 26 + i * ((x1 - x0 - 52) / 9)} cy={beltY + beltH + 9} r={5} className="vz-roller" />)}
        {riders(scene.chunks, t).filter((r) => r.lane < lanes).map((r) => {
          const c = byId.get(r.id);
          const x = x0 + 14 + r.at * (x1 - x0 - 28 - 26);
          const y = beltY + 8 + r.lane * row;
          return (
            <rect key={r.id} x={x} y={y + 1} width={26} height={row - 4} rx={3} fill={r.retry ? p.retry : p.running} className={r.retry ? 'vz-retry' : undefined}
              {...tip.hover([`Chunk ${r.id}${r.retry ? ' (retry)' : ''}`, c ? `${fmtTime(c.earliest)} to ${fmtTime(c.latest)}` : '', `Lane ${r.lane + 1}`].filter(Boolean))} />
          );
        })}
        {n.failed > 0 && (
          <g {...tip.hover([`${num(n.failed)} chunks failed`, 'Open Chunks for the errors.'])}>
            <rect x={x1 - 120} y={beltY + beltH + 22} width={120} height={26} rx={6} fill={p.failed} fillOpacity={0.15} stroke={p.failed} />
            <g stroke={p.failed}><Cross x={x1 - 106} y={beltY + beltH + 35} /></g>
            <text x={x1 - 94} y={beltY + beltH + 39} className="vz-note">{`${num(n.failed)} failed`}</text>
          </g>
        )}
        {dests.map((d, i) => {
          const y = 40 + i * (binH + 10);
          const fill = Math.min(1, (ev[i] ?? 0) / Math.max(1, found)) * (binH - 4);
          const color = p.series[i % p.series.length]!;
          return (
            <g key={d} {...tip.hover([d, `${num(ev[i] ?? 0)} events delivered so far`, `${Math.round((n.done / total) * 100)}% of chunks searched`])}>
              <path d={`M${x1},${beltY + beltH / 2}L760,${y + binH / 2}`} className="vz-chute" stroke={color} />
              <rect x={760} y={y} width={44} height={binH} rx={6} className="vz-bin" stroke={color} />
              <rect x={762} y={y + binH - 2 - fill} width={40} height={fill} rx={4} fill={color} fillOpacity={0.85} />
              <text x={814} y={y + binH / 2 - 2} className="vz-label">{clip(d, 15)}</text>
              <text x={814} y={y + binH / 2 + 14} className="vz-note">{`${num(ev[i] ?? 0)} events`}</text>
            </g>
          );
        })}
      </svg>
    </Stage>
  );
}

// ------------------------------------------------------------------ any style

/** Draws `style` from the scene; classic (the step boxes) is drawn by the caller. */
export default function VizView({ style, scene, t, fmtTime, playing, legend = true }: StyleProps & { style: Exclude<VizStyleId, 'classic'>; legend?: boolean }) {
  const pic = style === 'metro' ? <MetroMap scene={scene} t={t} fmtTime={fmtTime} playing={playing} />
    : style === 'sankey' ? <ParticleSankey scene={scene} t={t} fmtTime={fmtTime} playing={playing} />
      : style === 'calendar' ? <ChunkCalendar scene={scene} t={t} fmtTime={fmtTime} playing={playing} />
        : style === 'conveyor' ? <Conveyor scene={scene} t={t} fmtTime={fmtTime} playing={playing} />
          : (
            <Suspense fallback={<div className="viz-stage viz-river viz-river-dark" />}>
              <RiverOfTime chunks={scene.chunks} t={t} source={scene.source} hub={scene.hub} destination={scene.destinations.join(', ') || 'Destination'}
                fmtTime={fmtTime ?? isoMin} playing={!!playing} />
            </Suspense>
          );
  return (
    <div className="stack-sm vz-view">
      {pic}
      {legend && <VizLegend scene={scene} t={t} extra={style === 'calendar' ? <Text variant="body-sm-normal" color="subtle">Darker done cells found more events.</Text> : undefined} />}
    </div>
  );
}
