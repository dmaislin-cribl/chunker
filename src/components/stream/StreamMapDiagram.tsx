import { Text } from '@capra/core';
import type { KeyboardEvent } from 'react';
import { AWAITING_APPROVAL, MAP_COLUMNS, type GroupMap, type MapNode, type ObjItem } from '../../../shared/stream/streamObjects';

const COL_W = 190;
const GAP = 44;
const NODE_H = 46;
const ROW = NODE_H + 10;
const TOP = 40;

interface Props {
  map: GroupMap;
  /** The app's objects by "kind/id", for badges. */
  items: Map<string, ObjItem>;
  selected: Set<string>;
  /** The node open in the drawer. */
  open?: string;
  onOpen: (item: string) => void;
}

/** One badge for a node: what matters most first. */
function badge(i: ObjItem | undefined): { text: string; tone: string } | undefined {
  if (!i) return undefined;
  if (i.due && !i.approved) return { text: 'Needs approval', tone: 'warning' };
  if (i.hold && i.hold !== AWAITING_APPROVAL) return { text: 'On hold', tone: 'warning' };
  if (i.edited) return { text: 'Edited in Stream', tone: 'warning' };
  if (i.uncommitted) return { text: 'Uncommitted', tone: 'warning' };
  if (i.status === 'in_use') return { text: 'In use', tone: 'info' };
  if (i.due) return { text: 'Due for cleanup', tone: 'danger' };
  if (i.keep) return { text: 'Kept', tone: 'neutral' };
  return { text: 'Left over', tone: 'neutral' };
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * The Stream map of one Worker Group: Sources and Collectors → Event Breakers → Routes → Pipelines →
 * Destinations. The app's objects (chunker_*) are drawn in colour and open their details; everyone
 * else's are greyed context. Colours come from Capra tokens (App.css .smap-*), so both themes work.
 */
export default function StreamMapDiagram({ map, items, selected, open, onOpen }: Props) {
  const byCol = MAP_COLUMNS.map((c) => map.nodes.filter((n) => n.column === c.id));
  const rows = Math.max(1, ...byCol.map((c) => c.length + (map.hidden[MAP_COLUMNS[byCol.indexOf(c)].id] ? 1 : 0)));
  const width = MAP_COLUMNS.length * COL_W + (MAP_COLUMNS.length - 1) * GAP + 2;
  const height = TOP + rows * ROW + 8;
  const pos = new Map<string, { x: number; y: number }>();
  byCol.forEach((col, ci) => col.forEach((n, ri) => pos.set(n.key, { x: 1 + ci * (COL_W + GAP), y: TOP + ri * ROW })));
  const key = (e: KeyboardEvent, n: MapNode) => {
    if ((e.key === 'Enter' || e.key === ' ') && n.item) {
      e.preventDefault();
      onOpen(n.item);
    }
  };
  return (
    <div className="table-scroll">
      <svg className="smap" width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="group" aria-label="Stream map of the Worker Group">
        {MAP_COLUMNS.map((c, ci) => (
          <text key={c.id} className="smap-col" x={1 + ci * (COL_W + GAP)} y={20}>{c.title}</text>
        ))}
        {map.edges.map((e) => {
          const a = pos.get(e.from);
          const b = pos.get(e.to);
          if (!a || !b) return null;
          const x1 = a.x + COL_W;
          const y1 = a.y + NODE_H / 2;
          const x2 = b.x;
          const y2 = b.y + NODE_H / 2;
          const mid = (x1 + x2) / 2;
          return (
            <path key={`${e.from}>${e.to}`} className={`${e.mine ? 'smap-edge smap-edge-mine' : 'smap-edge'}${e.runs ? ' smap-edge-run' : ''}`} d={`M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}`}>
              {e.runs && <title>{`Only in ${e.runs.length === 1 ? 'run' : 'runs'} ${e.runs.join(', ')}: the run's own copy of the Collector uses this ruleset; the saved Collector doesn't.`}</title>}
            </path>
          );
        })}
        {map.nodes.map((n) => {
          const p = pos.get(n.key)!;
          const item = n.item ? items.get(n.item) : undefined;
          const b = badge(item);
          const isSel = !!item && selected.has(`${item.group}/${item.kind}/${item.id}`);
          const cls = ['smap-node', n.mine ? 'smap-mine' : 'smap-other', n.disabled ? 'smap-disabled' : '', n.item === open ? 'smap-open' : '', isSel ? 'smap-sel' : ''].join(' ');
          const label = `${n.label}${n.sub ? `, ${n.sub}` : ''}${b ? `, ${b.text}` : ''}${n.disabled ? ', disabled' : ''}${n.mine ? '' : ', not the app\'s'}`;
          return (
            <g
              key={n.key}
              className={cls}
              transform={`translate(${p.x},${p.y})`}
              {...(n.item ? { role: 'button', tabIndex: 0, onClick: () => onOpen(n.item!), onKeyDown: (e: KeyboardEvent) => key(e, n) } : { role: 'img' })}
            >
              {/* 1.3.147: the node's name comes from its <title> (the whole text); the drawn text is cut to fit. */}
              <title>{n.item ? `${label}. Open details` : label}</title>
              <rect className="smap-box" width={COL_W} height={NODE_H} rx={6} />
              {isSel && <rect className="smap-check" x={COL_W - 14} y={6} width={8} height={8} rx={2} />}
              <text className="smap-label" x={10} y={18} aria-hidden="true">{clip(n.label, 25)}</text>
              <text className="smap-sub" x={10} y={35} aria-hidden="true">{clip(b ? b.text : n.sub ?? '', b ? 27 : 31)}</text>
              {b && <circle className={`smap-dot smap-${b.tone}`} cx={COL_W - 10} cy={36} r={4} />}
            </g>
          );
        })}
        {MAP_COLUMNS.map((c, ci) => (map.hidden[c.id] ? (
          <text key={`more-${c.id}`} className="smap-sub" x={1 + ci * (COL_W + GAP) + 10} y={TOP + byCol[ci].length * ROW + 18}>{`+ ${map.hidden[c.id]} more not drawn`}</text>
        ) : null))}
      </svg>
      {!map.nodes.length && <Text variant="body-sm-normal" color="subtle">Nothing to draw in this Worker Group.</Text>}
    </div>
  );
}
