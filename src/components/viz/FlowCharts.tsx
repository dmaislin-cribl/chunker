// The Flow tab's charts (1.3.112), ECharts with Capra's chart theme: the parallel search lanes over the
// run's wall clock, events per second, events across the time range, and where every event went.
import { useMemo } from 'react';
import type { Density, FlowLink, FlowNode, Throughput, VizChunk } from '../../../shared/run/runViz';
import { stateAt } from '../../../shared/run/runViz';
import EChart, { type EChartsOption } from './EChart';
import { useVizColors, type VizColors } from './vizTheme';
import { fmtNum } from '../../lib/format';

const STATE_LABEL = { waiting: 'Waiting', running: 'Running', done: 'Done', failed: 'Failed', canceled: 'Canceled' } as const;
const stateColor = (s: keyof typeof STATE_LABEL, c: VizColors) => (s === 'done' ? c.ramp[5] ?? c.done : s === 'running' ? c.running : s === 'failed' ? c.failed : c.waiting);
const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const fmtN = (n: number) => fmtNum(Math.round(n));
const tipBox = (c: VizColors) => ({ backgroundColor: c.surface, borderColor: c.line, textStyle: { color: c.text } });

/** One bar per chunk on its search lane, from when it started to when it finished; the line is "now". */
export function LanesChart({ chunks, t, t0, t1, fmtTime }: { chunks: VizChunk[]; t: number; t0: number; t1: number; fmtTime: (s: number) => string }) {
  const c = useVizColors();
  const lanes = Math.max(1, ...chunks.map((x) => (x.lane ?? -1) + 1));
  const option = useMemo<EChartsOption>(() => {
    const data = chunks.filter((x) => x.lane !== undefined).map((x) => {
      const s = stateAt(x, t);
      // Not started at t: a faint ghost of the whole search (a replay knows it), so the lanes read ahead.
      const ghost = s === 'waiting' && x.end !== undefined;
      const stop = ghost ? x.end! : Math.min(x.end ?? t, Math.max(t, x.start!));
      // ECharts 6 dropped api.style(); renderItem reads each item's colour from here (1.3.135).
      return { value: [x.lane, x.start, stop, x.earliest, x.latest, x.events ?? -1, x.attempts], itemStyle: { color: ghost ? c.waiting : stateColor(s, c), opacity: ghost ? 0.22 : 1 }, state: s };
    });
    return {
      animation: false,
      grid: { left: 64, right: 16, top: 12, bottom: 40 },
      tooltip: {
        ...tipBox(c),
        formatter: (p: { data: { value: number[]; state: keyof typeof STATE_LABEL } }) => {
          const [, s, e, de, dl, ev, at] = p.data.value as number[];
          return `<b>${fmtTime(de!)} to ${fmtTime(dl!)}</b><br/>${STATE_LABEL[p.data.state]}${at! > 1 ? `, attempt ${at}` : ''}<br/>${ev! >= 0 ? `${fmtN(ev!)} events<br/>` : ''}${clock(s!)} to ${clock(e!)} (${Math.max(1, Math.round((e! - s!) / 1000))} s)`;
        },
      },
      xAxis: { type: 'time', min: t0, max: t1, axisLabel: { formatter: (v: number) => clock(v), hideOverlap: true } },
      yAxis: { type: 'value', min: -0.5, max: lanes - 0.5, interval: 1, inverse: true, axisLabel: { formatter: (v: number) => (Number.isInteger(v) ? `Lane ${v + 1}` : '') }, splitLine: { show: false } },
      dataZoom: [{ type: 'inside', xAxisIndex: 0 }],
      series: [
        {
          type: 'custom',
          renderItem: (p: { dataIndex: number }, api: { value: (i: number) => number; coord: (v: number[]) => number[]; size: (v: number[]) => number[] }) => {
            const lane = api.value(0);
            const a = api.coord([api.value(1), lane]);
            const b = api.coord([api.value(2), lane]);
            const h = Math.max(4, api.size([0, 1])[1]! * 0.62);
            return { type: 'rect', shape: { x: a[0], y: a[1]! - h / 2, width: Math.max(2, b[0]! - a[0]! - 2), height: h, r: 3 }, style: { fill: data[p.dataIndex]!.itemStyle.color, opacity: data[p.dataIndex]!.itemStyle.opacity } };
          },
          encode: { x: [1, 2], y: 0 },
          data,
          markLine: { silent: true, symbol: 'none', lineStyle: { color: c.text, type: 'dashed', width: 1 }, label: { show: false }, data: [{ xAxis: t }] },
        },
      ],
    };
  }, [chunks, t, t0, t1, c, lanes, fmtTime]);
  return <EChart option={option} label={`Search lanes: ${chunks.filter((x) => x.lane !== undefined).length} searches on ${lanes} lanes`} />;
}

/** Events per second over the run (each chunk's events spread over the time it ran). */
export function ThroughputChart({ tp, t }: { tp: Throughput; t: number }) {
  const c = useVizColors();
  const option = useMemo<EChartsOption>(() => ({
    animation: false,
    grid: { left: 64, right: 16, top: 12, bottom: 40 },
    tooltip: { ...tipBox(c), trigger: 'axis', axisPointer: { type: 'line' }, valueFormatter: (v: number) => `${fmtN(v)} events/s` },
    xAxis: { type: 'time', axisLabel: { formatter: (v: number) => clock(v), hideOverlap: true } },
    yAxis: { type: 'value', name: '', axisLabel: { formatter: (v: number) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v)) } },
    series: [{
      type: 'line', name: 'Events per second', showSymbol: false, smooth: 0.3, lineStyle: { width: 2, color: c.ramp[5] }, areaStyle: { color: c.ramp[2], opacity: 0.35 },
      data: tp.at.map((x, i) => [x, Math.round(tp.rate[i]!)]),
      markLine: { silent: true, symbol: 'none', lineStyle: { color: c.text, type: 'dashed', width: 1 }, label: { show: false }, data: [{ xAxis: t }] },
    }],
  }), [tp, t, c]);
  const peak = Math.max(0, ...tp.rate);
  return <EChart option={option} label={`Events per second; peak ${fmtN(peak)}`} />;
}

/** Events across the data's time range: one bar per slice; grey where nothing finished covers it. */
export function DensityChart({ d, fmtTime }: { d: Density; fmtTime: (s: number) => string }) {
  const c = useVizColors();
  const option = useMemo<EChartsOption>(() => {
    const known = d.values.filter((v): v is number => v !== null);
    const max = Math.max(1, ...known);
    return {
      animation: false,
      grid: { left: 64, right: 16, top: 12, bottom: 40 },
      tooltip: {
        ...tipBox(c),
        trigger: 'axis',
        formatter: (ps: { dataIndex: number }[]) => {
          const i = ps[0]?.dataIndex ?? 0;
          const v = d.values[i];
          return `<b>${fmtTime(d.earliest + i * d.stepSeconds)} to ${fmtTime(d.earliest + (i + 1) * d.stepSeconds)}</b><br/>${v === null || v === undefined ? 'Not searched yet, or its chunk did not finish' : `${fmtN(v)} events`}`;
        },
      },
      xAxis: { type: 'category', data: d.values.map((_, i) => fmtTime(d.earliest + i * d.stepSeconds)), axisLabel: { hideOverlap: true }, axisTick: { show: false } },
      yAxis: { type: 'value', axisLabel: { formatter: (v: number) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v)) } },
      visualMap: { show: false, min: 0, max, dimension: 1, seriesIndex: 0, inRange: { color: c.ramp.slice(2, 8) } },
      series: [
        { type: 'bar', name: 'Events', barCategoryGap: '12%', itemStyle: { borderRadius: [3, 3, 0, 0] }, data: d.values.map((v) => (v === null ? null : Math.round(v))) },
        // Slices no finished chunk covers yet: a low grey marker so a gap never reads as "no data".
        { type: 'bar', name: 'Not covered', barGap: '-100%', itemStyle: { color: c.waiting, opacity: 0.45, borderRadius: [3, 3, 0, 0] }, data: d.values.map((v) => (v === null ? max * 0.04 : null)), tooltip: { show: false } },
      ],
    };
  }, [d, c, fmtTime]);
  return <EChart option={option} label="Events across the time range" />;
}

const KIND_SERIES: Record<FlowNode['kind'], number> = { source: 1, search: 0, cache: 6, stream: 10, destination: 2, kept: 8, dropped: -1 };

/** Where every event went: source → Cribl Search → cache or Stream → destinations (and dropped). */
export function EventFlowChart({ nodes, links }: { nodes: FlowNode[]; links: FlowLink[] }) {
  const c = useVizColors();
  const option = useMemo<EChartsOption>(() => ({
    animation: true,
    tooltip: { ...tipBox(c), trigger: 'item', formatter: (p: { dataType: string; data: { source?: string; target?: string; value?: number; name?: string } }) => (p.dataType === 'edge' ? `${p.data.source} → ${p.data.target}<br/><b>${fmtN(p.data.value ?? 0)} events</b>` : p.data.name ?? '') },
    series: [{
      type: 'sankey',
      left: 8, right: 160, top: 16, bottom: 16,
      nodeGap: 18, nodeWidth: 14, draggable: false, layoutIterations: 32,
      emphasis: { focus: 'adjacency' },
      label: { color: c.text, fontSize: 12, formatter: (p: { name: string; value: number }) => `${p.name}\n${fmtN(p.value)}` },
      lineStyle: { color: 'gradient', opacity: 0.38, curveness: 0.5 },
      itemStyle: { borderWidth: 0, borderRadius: 3 },
      data: nodes.map((n) => ({ name: n.name, itemStyle: { color: KIND_SERIES[n.kind] < 0 ? c.failed : c.series[KIND_SERIES[n.kind]] ?? c.series[0] } })),
      links,
    }],
  }), [nodes, links, c]);
  return <EChart option={option} className="viz-chart tall" label={`Event flow: ${links.map((l) => `${l.source} to ${l.target}, ${fmtN(l.value)} events`).join('; ')}`} />;
}
