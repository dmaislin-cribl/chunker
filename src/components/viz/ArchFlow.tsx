// Architecture flows (1.3.112): a run's path through Cribl (shared/run/runViz.ts architecture), or every run
// at once (systemFlow), drawn with React Flow (MIT) and laid out left to right by ELK (EPL-2.0, the
// bundled build: no web worker). Edges are animated while data moves along them.
import { Background, Controls, Handle, MarkerType, Position, ReactFlow, type Edge, type Node, type NodeProps } from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import ELK from 'elkjs/lib/elk.bundled.js';
import { Collector, Database, Destinations, Lake, Lakehouse, Routes, Search, Stream } from '@capra/icons';
import { Text } from '@capra/core';
import { useEffect, useMemo, useState, type ComponentType } from 'react';
import type { ArchEdge, ArchKind, ArchNode } from '../../../shared/run/runViz';
import { useReducedMotion, useVizColors } from './vizTheme';

const ICON: Record<ArchKind, ComponentType> = { source: Database, search: Search, cache: Lake, stream: Stream, route: Routes, destination: Destinations, dataset: Lakehouse };
const KIND_LABEL: Record<ArchKind, string> = { source: 'Source', search: 'Search', cache: 'Lake cache', stream: 'Stream', route: 'Routing', destination: 'Destination', dataset: 'Dataset' };

type ArchData = { n: ArchNode; active: boolean; onOpen?: (id: string) => void };

function ArchNodeView({ data }: NodeProps<Node<ArchData>>) {
  const I = data.n.kind === 'source' && /collector|bucket/i.test(data.n.label) ? Collector : ICON[data.n.kind];
  return (
    <div className={`viz-node${data.active ? ' active' : ''}`} title={data.n.detail}>
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <span className="viz-node-icon" aria-hidden="true"><I /></span>
      <span className="viz-node-text">
        <Text variant="body-xs-normal" color="subtle">{KIND_LABEL[data.n.kind]}</Text>
        <Text variant="body-sm-semibold">{data.n.label}</Text>
        {data.n.detail && <Text variant="body-xs-normal" color="subtle">{data.n.detail}</Text>}
      </span>
      <Handle type="source" position={Position.Right} isConnectable={false} />
    </div>
  );
}

const nodeTypes = { arch: ArchNodeView };
const elk = new ELK();
const NODE_W = 230;
const NODE_H = 76;

async function layout(nodes: ArchNode[], edges: ArchEdge[]): Promise<Map<string, { x: number; y: number }>> {
  const g = await elk.layout({
    id: 'root',
    layoutOptions: { 'elk.algorithm': 'layered', 'elk.direction': 'RIGHT', 'elk.layered.spacing.nodeNodeBetweenLayers': '70', 'elk.spacing.nodeNode': '28', 'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF' },
    children: nodes.map((n) => ({ id: n.id, width: NODE_W, height: NODE_H })),
    edges: edges.map((e) => ({ id: e.id, sources: [e.source], targets: [e.target] })),
  });
  return new Map((g.children ?? []).map((c) => [c.id, { x: c.x ?? 0, y: c.y ?? 0 }]));
}

interface Props {
  nodes: ArchNode[];
  edges: ArchEdge[];
  label: string;
  tall?: boolean;
  onOpen?: (nodeId: string) => void;
}

export default function ArchFlow({ nodes, edges, label, tall, onOpen }: Props) {
  const colors = useVizColors();
  const reduce = useReducedMotion();
  const [pos, setPos] = useState<Map<string, { x: number; y: number }>>();
  const shape = `${nodes.map((n) => n.id).join('|')}#${edges.map((e) => e.id).join('|')}`;
  useEffect(() => {
    let live = true;
    void layout(nodes, edges).then((p) => live && setPos(p), () => live && setPos(new Map(nodes.map((n, i) => [n.id, { x: i * (NODE_W + 60), y: 0 }]))));
    return () => {
      live = false;
    };
  }, [shape]); // eslint-disable-line react-hooks/exhaustive-deps
  const activeNodes = useMemo(() => new Set(edges.filter((e) => e.active).flatMap((e) => [e.source, e.target])), [edges]);
  const rfNodes = useMemo<Node<ArchData>[]>(
    () => nodes.map((n) => ({ id: n.id, type: 'arch', position: pos?.get(n.id) ?? { x: 0, y: 0 }, data: { n, active: activeNodes.has(n.id), onOpen }, draggable: false, connectable: false })),
    [nodes, pos, activeNodes, onOpen],
  );
  const rfEdges = useMemo<Edge[]>(
    () => edges.map((e) => ({
      id: e.id, source: e.source, target: e.target, label: e.label, animated: e.active && !reduce, type: 'smoothstep',
      style: { stroke: e.active ? colors.running : colors.waiting, strokeWidth: e.active ? 2.5 : 1.5 },
      labelStyle: { fill: colors.text, fontSize: 11 }, labelBgStyle: { fill: colors.surface }, labelBgPadding: [6, 3] as [number, number], labelBgBorderRadius: 4,
      markerEnd: { type: MarkerType.ArrowClosed, color: e.active ? colors.running : colors.waiting },
    })),
    [edges, colors, reduce],
  );
  return (
    <div className={`viz-stage viz-arch${tall ? ' tall' : ''}`} role="img" aria-label={label}>
      {pos && (
        <ReactFlow
          nodes={rfNodes}
          edges={rfEdges}
          nodeTypes={nodeTypes}
          fitView
          fitViewOptions={{ padding: 0.15 }}
          minZoom={0.2}
          maxZoom={1.6}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable={!!onOpen}
          onNodeClick={onOpen ? (_e, n) => onOpen(n.id) : undefined}
          forceColorMode={colors.dark ? 'dark' : 'light'}
        >
          <Background gap={22} size={1} color={colors.line} />
          <Controls showInteractive={false} position="bottom-right" />
        </ReactFlow>
      )}
    </div>
  );
}
