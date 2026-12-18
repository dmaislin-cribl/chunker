// Chunk, the app's mascot (1.3.71): a rounded block of data with a bite out of its corner. Four poses,
// one per chunk state: hello (waiting / welcome), done, running (munching a data chunk) and failed.
// 1.3.80 adds wait (a stopwatch counting down the pause before the next chunk) and sleep (paused).
// Transparent background. The outline and the shadow follow the theme (App.css .chunk-*: a dark outline
// on light pages, a light one on dark pages) and each pose has a small loop animation that stops with
// prefers-reduced-motion or `still`. Usable inside another SVG (`asGroup`) or on its own.
import { Text } from '@capra/core';
import { useId, type CSSProperties, type ReactNode } from 'react';

export type ChunkPose = 'hello' | 'done' | 'running' | 'failed' | 'wait' | 'sleep';

interface Props {
  pose: ChunkPose;
  /** Width in pixels (height follows, 260 × 230). */
  size?: number;
  /** No animation (icons in lists, the favicon). */
  still?: boolean;
  /** Read out by screen readers; without it the drawing is decorative. */
  label?: string;
  /** Render a <g> to place inside another SVG at x, y (top-left), with the given width. */
  asGroup?: { x: number; y: number };
  className?: string;
  /** Starts the loop later, so several Chunks side by side don't move in step. */
  delay?: number;
  /** wait pose (1.3.80): the stopwatch's digits, e.g. "0:07". */
  clock?: string;
}

const VB = { x: -130, y: -110, w: 260, h: 230 };

/** One arm: a dark (theme) stroke under a body-coloured one, with a round hand. */
function Arm({ d, hand, fill = 'var(--chunk-body-2)' }: { d: string; hand: [number, number]; fill?: string }) {
  return (
    <>
      <path d={d} className="chunk-edge-stroke" fill="none" strokeWidth={16} strokeLinecap="round" />
      <path d={d} fill="none" stroke={fill} strokeWidth={9} strokeLinecap="round" />
      <circle cx={hand[0]} cy={hand[1]} r={11} fill="var(--chunk-body-1)" className="chunk-edge" strokeWidth={4.5} />
    </>
  );
}

function Body({ grad }: { grad: string }) {
  return (
    <>
      <ellipse className="chunk-shadow" cx={0} cy={104} rx={70} ry={10} />
      {/* legs */}
      <rect x={-40} y={66} width={22} height={24} rx={10} fill="#4C6FFF" className="chunk-edge" strokeWidth={4.5} />
      <rect x={18} y={66} width={22} height={24} rx={10} fill="#4C6FFF" className="chunk-edge" strokeWidth={4.5} />
      <rect x={-46} y={84} width={32} height={12} rx={6} fill="#FFFFFF" className="chunk-edge" strokeWidth={4} />
      <rect x={14} y={84} width={32} height={12} rx={6} fill="#FFFFFF" className="chunk-edge" strokeWidth={4} />
      {/* the block, with a bite out of the top-right corner */}
      <path d="M -62 -70 H 22 A 22 22 0 0 0 44 -48 A 20 20 0 0 0 70 -30 V 52 A 18 18 0 0 1 52 70 H -52 A 18 18 0 0 1 -70 52 V -52 A 18 18 0 0 1 -62 -70 Z"
        fill={`url(#${grad})`} className="chunk-edge" strokeWidth={5} strokeLinejoin="round" />
      <path d="M -66 22 H 66 M -66 46 H 66" stroke="#D97A0C" strokeWidth={3} strokeLinecap="round" opacity={0.55} />
      <rect x={50} y={-76} width={8} height={8} rx={2} fill="#F59A1B" className="chunk-edge" strokeWidth={2.5} transform="rotate(18 54 -72)" />
      <rect x={66} y={-60} width={6} height={6} rx={1.5} fill="#FFC24D" className="chunk-edge" strokeWidth={2.5} transform="rotate(-12 69 -57)" />
      <ellipse cx={-42} cy={-4} rx={11} ry={7} fill="#FF6B6B" opacity={0.45} />
      <ellipse cx={42} cy={-4} rx={11} ry={7} fill="#FF6B6B" opacity={0.45} />
    </>
  );
}

const INK = '#2B1A0E'; // face details sit on the orange body, so they stay dark in both themes

function Pose({ pose, grad, clock }: { pose: ChunkPose; grad: string; clock?: string }) {
  switch (pose) {
    case 'wait':
      // 1.3.80: holding a digital stopwatch that counts down the pause before the next chunk.
      return (
        <>
          <Arm d="M -66 10 Q -88 30 -70 52" hand={[-68, 54]} />
          <Body grad={grad} />
          <ellipse cx={-24} cy={-26} rx={14} ry={16} fill="#fff" stroke={INK} strokeWidth={4} />
          <ellipse cx={24} cy={-26} rx={14} ry={16} fill="#fff" stroke={INK} strokeWidth={4} />
          <circle cx={-17} cy={-22} r={7} fill={INK} /><circle cx={31} cy={-22} r={7} fill={INK} />
          <ellipse cx={0} cy={14} rx={8} ry={9} fill="#7A1F1F" stroke={INK} strokeWidth={4} />
          <g className="chunk-tick">
            <rect x={72} y={-26} width={14} height={12} rx={3} fill="#9AA4B2" stroke={INK} strokeWidth={4} />
            <rect x={98} y={-16} width={10} height={9} rx={2} fill="#9AA4B2" stroke={INK} strokeWidth={3.5} transform="rotate(40 103 -12)" />
            <circle cx={79} cy={22} r={36} fill="#E8ECF2" stroke={INK} strokeWidth={5} />
            <rect x={53} y={8} width={52} height={28} rx={6} fill="#1E2A3A" stroke={INK} strokeWidth={3} />
            <text x={79} y={30} textAnchor="middle" fontSize={20} fontWeight={700} fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace" fill="#5CF2A6">{clock ?? '0:10'}</text>
          </g>
          <Arm d="M 66 26 Q 56 50 56 44" hand={[50, 46]} />
        </>
      );
    case 'sleep':
      // 1.3.80: asleep while the run is paused, until Resume.
      return (
        <>
          <g className="chunk-breathe">
            <Arm d="M -66 14 Q -84 40 -62 58" hand={[-58, 60]} />
            <Arm d="M 66 14 Q 84 40 62 58" hand={[58, 60]} />
            <Body grad={grad} />
            <path d="M -36 -24 Q -24 -14 -12 -24" fill="none" stroke={INK} strokeWidth={5} strokeLinecap="round" />
            <path d="M 12 -24 Q 24 -14 36 -24" fill="none" stroke={INK} strokeWidth={5} strokeLinecap="round" />
            <ellipse cx={0} cy={14} rx={7} ry={5} fill="#7A1F1F" stroke={INK} strokeWidth={3.5} />
            <path d="M -60 -66 L -14 -108 L 10 -70 Z" fill="#4C6FFF" className="chunk-edge" strokeWidth={4.5} strokeLinejoin="round" />
            <circle cx={-14} cy={-108} r={8} fill="#FFFFFF" className="chunk-edge" strokeWidth={3.5} />
          </g>
          <g fill="none" stroke="#4C9BFF" strokeWidth={5} strokeLinecap="round" strokeLinejoin="round">
            <path className="chunk-z" d="M 70 -60 h 16 l -16 16 h 16" />
            <path className="chunk-z chunk-delay" d="M 94 -86 h 12 l -12 12 h 12" />
            <path className="chunk-z chunk-delay-2" d="M 112 -106 h 9 l -9 9 h 9" />
          </g>
        </>
      );
    case 'hello':
      return (
        <g className="chunk-bob">
          <g className="chunk-wave"><Arm d="M -66 4 Q -96 -14 -100 -44" hand={[-101, -48]} /></g>
          <Arm d="M 66 10 Q 90 22 92 44" hand={[92, 48]} />
          <Body grad={grad} />
          <g className="chunk-blink">
            <ellipse cx={-24} cy={-26} rx={14} ry={17} fill="#fff" stroke={INK} strokeWidth={4} />
            <ellipse cx={24} cy={-26} rx={14} ry={17} fill="#fff" stroke={INK} strokeWidth={4} />
            <circle cx={-21} cy={-23} r={7} fill={INK} /><circle cx={27} cy={-23} r={7} fill={INK} />
            <circle cx={-18} cy={-27} r={2.5} fill="#fff" /><circle cx={30} cy={-27} r={2.5} fill="#fff" />
          </g>
          <path d="M -26 4 Q 0 34 26 4 Z" fill="#7A1F1F" stroke={INK} strokeWidth={4} strokeLinejoin="round" />
          <path d="M -14 16 Q 0 26 14 16 Q 0 12 -14 16 Z" fill="#FF7A8A" />
        </g>
      );
    case 'done':
      return (
        <>
          <g className="chunk-jump">
            <Arm d="M -66 0 Q -92 -30 -86 -62" hand={[-85, -66]} />
            <Arm d="M 66 0 Q 92 -30 86 -62" hand={[85, -66]} />
            <Body grad={grad} />
            <path d="M -36 -24 Q -24 -38 -12 -24" fill="none" stroke={INK} strokeWidth={5} strokeLinecap="round" />
            <path d="M 12 -24 Q 24 -38 36 -24" fill="none" stroke={INK} strokeWidth={5} strokeLinecap="round" />
            <path d="M -28 2 Q 0 38 28 2 Z" fill="#7A1F1F" stroke={INK} strokeWidth={4} strokeLinejoin="round" />
            <path d="M -15 16 Q 0 28 15 16 Q 0 11 -15 16 Z" fill="#FF7A8A" />
          </g>
          <path className="chunk-twinkle" d="M -118 -90 l 5 12 l 12 5 l -12 5 l -5 12 l -5 -12 l -12 -5 l 12 -5 Z" fill="#2EBD85" />
          <path className="chunk-twinkle chunk-delay" d="M 116 -96 l 4 9 l 9 4 l -9 4 l -4 9 l -4 -9 l -9 -4 l 9 -4 Z" fill="#2EBD85" />
        </>
      );
    case 'running':
      return (
        <>
          <Body grad={grad} />
          <ellipse cx={-24} cy={-28} rx={14} ry={15} fill="#fff" stroke={INK} strokeWidth={4} />
          <ellipse cx={24} cy={-28} rx={14} ry={15} fill="#fff" stroke={INK} strokeWidth={4} />
          <circle cx={-22} cy={-21} r={7} fill={INK} /><circle cx={26} cy={-21} r={7} fill={INK} />
          <g className="chunk-chew">
            <ellipse cx={-44} cy={2} rx={12} ry={10} fill="#FFB347" stroke={INK} strokeWidth={3} />
            <ellipse cx={44} cy={2} rx={12} ry={10} fill="#FFB347" stroke={INK} strokeWidth={3} />
            <path d="M -14 8 Q -7 2 0 8 Q 7 2 14 8" fill="none" stroke={INK} strokeWidth={4.5} strokeLinecap="round" />
          </g>
          <Arm d="M -70 18 Q -60 44 -24 38" hand={[-22, 38]} fill="#FFB347" />
          <Arm d="M 70 18 Q 60 44 24 38" hand={[22, 38]} fill="#FFB347" />
          <g className="chunk-snack">
            <g transform="translate(0 30) rotate(-8)">
              <rect x={-18} y={-12} width={36} height={24} rx={5} fill="#4C9BFF" stroke={INK} strokeWidth={4} />
              <path d="M -12 -2 H 12 M -12 5 H 6" stroke="#fff" strokeWidth={3} strokeLinecap="round" />
            </g>
          </g>
          <circle cx={-22} cy={38} r={10} fill="#FFC24D" stroke={INK} strokeWidth={4.5} />
          <circle cx={22} cy={38} r={10} fill="#FFC24D" stroke={INK} strokeWidth={4.5} />
          <path className="chunk-motion" d="M -100 -10 h -16 M -102 6 h -12 M 100 -10 h 16 M 102 6 h 12" stroke="#4C9BFF" strokeWidth={4} strokeLinecap="round" />
        </>
      );
    case 'failed':
      return (
        <g className="chunk-wobble">
          <Arm d="M 66 -6 Q 96 -30 74 -64" hand={[70, -68]} />
          <Arm d="M -66 12 Q -88 30 -86 54" hand={[-86, 58]} />
          <Body grad={grad} />
          <path d="M -38 -42 L -12 -52 M 38 -42 L 12 -52" stroke={INK} strokeWidth={4.5} strokeLinecap="round" />
          <ellipse cx={-24} cy={-24} rx={13} ry={14} fill="#fff" stroke={INK} strokeWidth={4} />
          <ellipse cx={24} cy={-24} rx={13} ry={14} fill="#fff" stroke={INK} strokeWidth={4} />
          <circle cx={-30} cy={-22} r={6} fill={INK} /><circle cx={18} cy={-22} r={6} fill={INK} />
          <path d="M -18 14 q 6 -6 12 0 q 6 6 12 0 q 6 -6 12 0" fill="none" stroke={INK} strokeWidth={4.5} strokeLinecap="round" />
          <path className="chunk-sweat" d="M -58 -52 q 8 12 0 18 q -8 -6 0 -18 Z" fill="#7CC6FF" stroke={INK} strokeWidth={2.5} />
        </g>
      );
  }
}

export const CHUNK_POSE_LABEL: Record<ChunkPose, string> = {
  hello: 'Chunk, waving',
  done: 'Chunk, done: arms up',
  running: 'Chunk, running: munching a chunk of data',
  failed: 'Chunk, failed: a sheepish look',
  wait: 'Chunk, holding a stopwatch: the next chunk starts soon',
  sleep: 'Chunk, asleep: the run is paused until you resume it',
};

export default function ChunkMascot({ pose, size = 64, still, label, asGroup, className, delay, clock }: Props) {
  const id = useId().replace(/:/g, '');
  const grad = `chunk-body-${id}`;
  const h = (size * VB.h) / VB.w;
  const cls = `chunk chunk-${pose}${still ? ' is-still' : ''}${className ? ` ${className}` : ''}`;
  const defs = (
    <defs>
      <linearGradient id={grad} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#FFC24D" />
        <stop offset="1" stopColor="#F59A1B" />
      </linearGradient>
    </defs>
  );
  const style = delay ? ({ '--chunk-delay': `${delay}s` } as CSSProperties) : undefined;
  const a11y = label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true as const };
  if (asGroup) {
    const k = size / VB.w;
    return (
      <g className={cls} transform={`translate(${asGroup.x} ${asGroup.y}) scale(${k}) translate(${-VB.x} ${-VB.y})`} style={style} {...a11y}>
        {label && <title>{label}</title>}
        {defs}
        <Pose pose={pose} grad={grad} clock={clock} />
      </g>
    );
  }
  return (
    <svg className={cls} width={size} height={h} viewBox={`${VB.x} ${VB.y} ${VB.w} ${VB.h}`} style={style} {...a11y}>
      {label && <title>{label}</title>}
      {defs}
      <Pose pose={pose} grad={grad} clock={clock} />
    </svg>
  );
}

/** The pose for a chunk or run state: done, running (or retrying), failed (or stopped, cut off), else waving. */
export function poseOf(status: string | undefined): ChunkPose {
  switch (status) {
    case 'completed': case 'done': return 'done';
    case 'running': case 'retry': case 'retrying': return 'running';
    case 'failed': case 'canceled': case 'truncated': case 'error': return 'failed';
    default: return 'hello';
  }
}

/** An empty list with Chunk waving (1.3.72): a title, a line and, optionally, the action that fills it. */
export function ChunkEmpty({ title, description, children, pose = 'hello' }: { title: string; description?: string; children?: ReactNode; pose?: ChunkPose }) {
  return (
    <div className="chunk-empty" role="status">
      <ChunkMascot pose={pose} size={120} />
      <div className="stack-sm chunk-empty-text">
        <Text as="h2" variant="heading-sm">{title}</Text>
        {description && <Text as="p" color="subtle" FORCE__className="chunk-empty-desc">{description}</Text>}
        {children && <div className="row-tight chunk-empty-actions">{children}</div>}
      </div>
    </div>
  );
}

/** Billy's drawer title (1.3.72): Chunk as his avatar, munching while he works. */
export function BillyTitle({ busy }: { busy: boolean }) {
  return (
    <span className="chunk-inline">
      <ChunkMascot pose={busy ? 'running' : 'hello'} size={28} still={!busy} label={busy ? 'Chunker is working' : undefined} />
      <span>Ask Chunker</span>
    </span>
  );
}

/** Every page's title (1.3.82): the happy, waving Chunk beside the breadcrumbs, still and decorative. */
export function PageCrumbs({ children }: { children: ReactNode }) {
  return (
    <span className="page-crumbs">
      <ChunkMascot pose="hello" size={30} still />
      {children}
    </span>
  );
}
