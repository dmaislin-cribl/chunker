// One ECharts chart (Apache ECharts, Apache-2.0), themed with Capra's chart theme for the current mode.
// Only the chart types and parts the app uses are loaded (tree-shaken), and only on pages that show one.
import { BarChart, CustomChart, HeatmapChart, LineChart, SankeyChart } from 'echarts/charts';
import { DataZoomComponent, GridComponent, LegendComponent, MarkLineComponent, TooltipComponent, VisualMapComponent } from 'echarts/components';
import * as echarts from 'echarts/core';
import { CanvasRenderer } from 'echarts/renderers';
import { useEffect, useRef } from 'react';
import { echartsTheme, useDark } from './vizTheme';

echarts.use([BarChart, CustomChart, HeatmapChart, LineChart, SankeyChart, DataZoomComponent, GridComponent, LegendComponent, MarkLineComponent, TooltipComponent, VisualMapComponent, CanvasRenderer]);
echarts.registerTheme('capra-light', echartsTheme(false));
echarts.registerTheme('capra-dark', echartsTheme(true));

export type EChartsOption = echarts.EChartsCoreOption;

interface Props {
  option: EChartsOption;
  /** Accessible name; the chart's numbers are also given as text next to it. */
  label: string;
  className?: string;
  onClick?: (params: { dataIndex: number; data: unknown; name?: string }) => void;
}

export default function EChart({ option, label, className = 'viz-chart', onClick }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const chart = useRef<echarts.ECharts | null>(null);
  const dark = useDark();
  const click = useRef(onClick);
  click.current = onClick;

  useEffect(() => {
    if (!el.current) return;
    const c = echarts.init(el.current, dark ? 'capra-dark' : 'capra-light', { renderer: 'canvas' });
    chart.current = c;
    c.on('click', (p) => click.current?.(p as never));
    // 1.3.152: resize on the next frame (resizing inside the observer was a ResizeObserver loop warning).
    let frame = 0;
    const ro = new ResizeObserver(() => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => { if (!c.isDisposed()) c.resize(); }); });
    ro.observe(el.current);
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      c.dispose();
      chart.current = null;
    };
  }, [dark]);

  useEffect(() => {
    chart.current?.setOption(option, { notMerge: true, lazyUpdate: true });
  }, [option, dark]);

  return <div ref={el} className={className} role="img" aria-label={label} />;
}
