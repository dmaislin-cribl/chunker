// 1.3.128: Performance at a glance: the benchmark's comparison charts (shared/bench/benchCharts.ts chartData).
// Search time per test with one bar per dataset, how many times faster than the baseline per test, and
// the time every test took one after another. Each dataset keeps its benchmark colour (benchColors);
// the legend on the chart names them (1.3.130; it was a line above) and every bar carries its value, so nothing is told by colour alone.
import { Text, ToggleButtonGroup } from '@capra/core';
import { useMemo, useState } from 'react';
import { chartData } from '../../../shared/bench/benchCharts';
import { fmtMs, fmtTimes, type ReportModel } from '../../../shared/bench/benchmark';
import { HelpHeading } from '../HelpTip';
import EChart from '../viz/EChart';
import type { VizColors } from '../viz/vizTheme';

const BASELINE = 'Baseline (1×)';
type View = 'time' | 'speedup' | 'total';
const VIEWS: Array<{ key: View; text: string }> = [
  { key: 'time', text: 'Search time' },
  { key: 'speedup', text: 'Times faster' },
  { key: 'total', text: 'All tests in a row' },
];

interface Props {
  m: Pick<ReportModel, 'tests' | 'targets'>;
  colors: VizColors;
  colorOf: (key: string) => string;
}

export default function PerformanceCharts({ m, colors, colorOf }: Props) {
  const d = useMemo(() => chartData(m), [m]);
  const [view, setView] = useState<View>('time');
  const shown = view === 'speedup' ? d.compared : d.series;
  const rows = d.tests.length;
  const many = shown.length > 4;
  // 1.3.130: the legend is drawn on the chart, at the top, with large keys. Rows are estimated from the
  // names (ECharts wraps a plain legend) so the plot starts below it.
  const legendNames = useMemo(() => (view === 'total' ? [] : [...shown.map((s) => s.label), ...(view === 'speedup' ? [BASELINE] : [])]), [view, shown]);
  const legendRows = legendNames.length ? Math.max(1, Math.ceil(legendNames.reduce((n, t) => n + 46 + t.length * 7.4, 0) / 900)) : 0;

  const option = useMemo(() => {
    const label = { show: !many, position: 'right', color: colors.text, fontSize: 11 } as const;
    const axisText = { color: colors.subtle };
    const grid = { left: 8, right: 72, top: legendRows ? 16 + legendRows * 28 : 8, bottom: 24, containLabel: true };
    const legend = {
      top: 4, left: 8, right: 8, selectedMode: false, itemWidth: 22, itemHeight: 14, itemGap: 22,
      textStyle: { color: colors.text, fontSize: 13, fontWeight: 600 },
      data: legendNames.map((name) => (name === BASELINE ? { name, icon: 'path://M0,6h5v2h-5z M8,6h5v2h-5z M16,6h5v2h-5z', itemStyle: { color: colors.text } } : { name, icon: 'roundRect' })),
    };
    const yAxis = { type: 'category', inverse: true, data: d.tests, axisTick: { show: false }, axisLabel: { color: colors.text, width: 210, overflow: 'truncate' } };
    if (view === 'total') {
      return {
        grid,
        xAxis: { type: 'value', axisLabel: { ...axisText, formatter: (v: number) => fmtMs(v * 1000) }, splitLine: { lineStyle: { color: colors.line, opacity: 0.6 } } },
        yAxis: { ...yAxis, data: d.totals.map((t) => t.label) },
        tooltip: { trigger: 'item', formatter: (p: { name: string; value: number }) => `${p.name}: ${fmtMs(p.value * 1000)} for ${d.totalTests} tests` },
        series: [{
          type: 'bar', barMaxWidth: 22,
          data: d.totals.map((t) => ({ value: +(t.ms / 1000).toFixed(2), itemStyle: { color: colorOf(t.key), borderRadius: [0, 4, 4, 0] } })),
          label: { ...label, show: true, formatter: (p: { value: number }) => fmtMs(p.value * 1000) },
        }],
      };
    }
    const speed = view === 'speedup';
    return {
      grid,
      legend,
      xAxis: speed
        ? { type: 'value', min: 0, axisLabel: { ...axisText, formatter: (v: number) => `${v}×` }, splitLine: { lineStyle: { color: colors.line, opacity: 0.6 } } }
        : { type: 'value', axisLabel: { ...axisText, formatter: (v: number) => `${v} s` }, splitLine: { lineStyle: { color: colors.line, opacity: 0.6 } } },
      yAxis,
      tooltip: {
        trigger: 'axis', axisPointer: { type: 'shadow' },
        formatter: (ps: Array<{ seriesName: string; value: number | null; name: string }>) => [
          `<b>${ps[0]?.name ?? ''}</b>`,
          ...ps.map((p) => `${p.seriesName}: ${p.value === null || p.value === undefined ? '—' : speed ? `${fmtTimes(p.value)} faster` : fmtMs(p.value * 1000)}`),
        ].join('<br/>'),
      },
      series: shown.map((s, j) => ({
        type: 'bar', name: s.label, barMaxWidth: 12, barGap: '20%', barCategoryGap: '30%',
        data: (speed ? d.speedup : d.ms).map((row) => {
          const v = speed ? row[j] : row[d.series.indexOf(s)];
          return v === undefined ? null : +(speed ? v : v / 1000).toFixed(2);
        }),
        itemStyle: { color: colorOf(s.key), borderRadius: [0, 4, 4, 0], borderColor: colors.surface, borderWidth: 1 },
        label: { ...label, formatter: (p: { value: number }) => (speed ? fmtTimes(p.value) : fmtMs(p.value * 1000)) },
        ...(speed && j === 0 ? { markLine: { silent: true, symbol: 'none', label: { show: false }, lineStyle: { color: colors.text, type: 'dashed', width: 1.5 }, data: [{ xAxis: 1 }] } } : {}),
      })).concat(speed ? [{ type: 'line', name: BASELINE, data: [], itemStyle: { color: colors.text }, lineStyle: { color: colors.text, type: 'dashed' } } as never] : []),
    };
  }, [d, view, shown, colors, colorOf, many, legendRows, legendNames]);

  if (d.series.length < 2 || !rows) return null;
  const height = view === 'total' ? Math.max(8, d.totals.length * 3) : Math.max(14, rows * (shown.length * 1.1 + 0.9)) + legendRows * 1.75;
  const what = view === 'time'
    ? 'Median search time for each test, one bar per dataset. Shorter is faster.'
    : view === 'speedup'
      ? 'How many times faster than the baseline each test ran. Past the dashed line is faster; short of it, slower.'
      : `Every test run one after another (the sum of the medians, over the ${d.totalTests} tests every dataset finished). Shorter is faster.`;
  return (
    <div className="panel stack-sm" data-bench-charts>
      <div className="row-between">
        <HelpHeading as="h2" help="Charts of the comparison table above. Each dataset keeps its colour everywhere in the report.">Performance at a glance</HelpHeading>
        <ToggleButtonGroup aria-label="Chart" size="sm" disallowEmptySelection selectedKeys={new Set([view])} onSelectionChange={(k) => setView(([...k][0] as View) ?? view)} items={VIEWS} />
      </div>
      <Text variant="body-sm-normal" color="subtle">{what}</Text>
      <div className="bench-chart-box" style={{ blockSize: `${height}rem` }}>
        <EChart option={option} label={`${VIEWS.find((v) => v.key === view)!.text}: ${what}${legendNames.length ? ` Datasets: ${legendNames.join(', ')}.` : ''}`} className="viz-chart bench-chart-fill" />
      </div>
      {view === 'total' && (
        <Text variant="body-sm-normal">{d.totals.map((t) => `${t.label}: ${fmtMs(t.ms)}`).join(' · ')}</Text>
      )}
    </div>
  );
}
