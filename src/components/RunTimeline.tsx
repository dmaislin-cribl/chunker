import { Text } from '@capra/core';
import { useMemo, useState } from 'react';
import ChunkMascot, { poseOf } from './ChunkMascot';
import { leafChunks } from '../../shared/run/chunking';
import { timeline, timelineStatus, type Segment, type TimelineStatus } from '../../shared/run/stats';
import type { Run } from '../../shared/types';
import { fmtNum, fmtTime } from '../lib/format';

const LABEL: Record<TimelineStatus, string> = {
  completed: 'Done',
  running: 'Running',
  pending: 'Waiting',
  failed: 'Failed',
  canceled: 'Stopped',
  truncated: 'Hit the row limit',
};

const ORDER: TimelineStatus[] = ['completed', 'running', 'pending', 'truncated', 'failed', 'canceled'];

/**
 * The run's time range as one strip: every chunk (or group of chunks, for big runs) is a segment
 * coloured by status, sized by its share of the range. Selecting a segment filters the chunk table.
 */
export default function RunTimeline({
  run,
  selected,
  onSelect,
}: {
  run: Run;
  selected?: Segment;
  onSelect?: (segment: Segment | undefined) => void;
}) {
  const segments = useMemo(() => timeline(run), [run]);
  const counts = useMemo(() => {
    const m = new Map<TimelineStatus, number>();
    for (const c of leafChunks(run.chunks)) m.set(timelineStatus(c), (m.get(timelineStatus(c)) ?? 0) + 1);
    return m;
  }, [run]);
  const tz = run.config.timeZone;
  const grouped = segments.some((s) => s.chunks > 1);
  // The hover card (1.3.72): Chunk in the segment's pose beside its window and state, on hover or focus.
  const [hover, setHover] = useState<{ s: Segment; x: number }>();
  const show = (s: Segment, el: HTMLElement) => {
    const strip = el.parentElement!.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    setHover({ s, x: Math.min(Math.max(r.left + r.width / 2 - strip.left, 120), strip.width - 120) });
  };
  // The live segment under the pointer: its status changes while the run goes on.
  const hovered = hover && (segments.find((x) => x.from === hover.s.from && x.to === hover.s.to) ?? hover.s);

  return (
    <div className="timeline-wrap">
      <div className="timeline" role="group" aria-label="Chunks across the time range">
        {segments.map((s) => {
          const label = `${fmtTime(s.from, tz)} → ${fmtTime(s.to, tz)} · ${s.chunks === 1 ? LABEL[s.status] : `${s.chunks} chunks, ${LABEL[s.status].toLowerCase()} at worst`}`;
          const isSel = selected && selected.from === s.from && selected.to === s.to;
          return (
            <button
              key={`${s.from}-${s.to}`}
              type="button"
              className={`seg seg-${s.status}${isSel ? ' seg-selected' : ''}`}
              style={{ flexGrow: Math.max(1, s.to - s.from) }}
              aria-label={label}
              onMouseEnter={(e) => show(s, e.currentTarget)}
              onMouseLeave={() => setHover(undefined)}
              onFocus={(e) => show(s, e.currentTarget)}
              onBlur={() => setHover(undefined)}
              aria-pressed={!!isSel}
              onClick={() => onSelect?.(isSel ? undefined : s)}
            />
          );
        })}
      </div>
      {hover && hovered && (
        <div className="timeline-card" style={{ insetInlineStart: hover.x }} aria-hidden="true">
          <ChunkMascot pose={poseOf(hovered.status)} size={48} />
          <div className="stack-xs">
            <Text variant="body-sm-semibold">{hovered.chunks === 1 ? LABEL[hovered.status] : `${fmtNum(hovered.chunks)} chunks, ${LABEL[hovered.status].toLowerCase()} at worst`}</Text>
            <Text variant="body-xs-normal" color="subtle">{`${fmtTime(hovered.from, tz)} → ${fmtTime(hovered.to, tz)}`}</Text>
          </div>
        </div>
      )}
      <div className="row-between">
        <Text variant="body-sm-normal" color="subtle">{fmtTime(run.config.earliest, tz)}</Text>
        <div className="legend">
          {ORDER.filter((st) => counts.get(st)).map((st) => (
            <span key={st} className="legend-item">
              <span className={`swatch seg-${st}`} aria-hidden="true" />
              <Text variant="body-sm-normal">{`${LABEL[st]} ${fmtNum(counts.get(st))}`}</Text>
            </span>
          ))}
          {grouped && <Text variant="body-sm-normal" color="subtle">Each segment groups several chunks.</Text>}
        </div>
        <Text variant="body-sm-normal" color="subtle">{fmtTime(run.config.latest, tz)}</Text>
      </div>
    </div>
  );
}
