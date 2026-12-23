// 1.3.128: the report's comparison charts as data (the page draws them with ECharts) and as plain SVG
// (the HTML and PDF exports, which carry no script). Pure. One axis per chart, a fixed colour per
// dataset (benchColors), a legend naming each colour, and the values written beside the bars.
import { fmtMs, fmtTimes, type ReportModel } from './benchmark.js';

export interface ChartSeries {
  key: string;
  label: string;
}

export interface ChartData {
  /** Test titles, top to bottom. */
  tests: string[];
  series: ChartSeries[];
  /** Median search time (ms) per test, per series (undefined: no time). */
  ms: Array<Array<number | undefined>>;
  /** Speedup against the baseline per test, for every series but the baseline. */
  speedup: Array<Array<number | undefined>>;
  /** The series the speedups are for (everything but the baseline). */
  compared: ChartSeries[];
  /** Total of the medians per series, over the tests every series finished (a fair sum). */
  totals: Array<{ key: string; label: string; ms: number }>;
  /** How many tests the totals cover. */
  totalTests: number;
}

export function chartData(m: Pick<ReportModel, 'tests' | 'targets'>): ChartData {
  const series = m.targets.map((r) => ({ key: r.target.key, label: r.target.label }));
  const tests = m.tests.map((t) => t.test.title);
  const ms = m.tests.map((t) => series.map((s) => t.row.cells.find((c) => c.target === s.key)?.runMs));
  const compared = series.filter((s) => s.key !== 'source');
  const speedup = m.tests.map((t) => compared.map((s) => t.row.cells.find((c) => c.target === s.key)?.speedup));
  const full = ms.filter((row) => row.every((x) => x !== undefined));
  const totals = series.map((s, i) => ({ key: s.key, label: s.label, ms: full.reduce((a, row) => a + row[i]!, 0) }));
  return { tests, series, ms, speedup, compared, totals, totalTests: full.length };
}

/** A round axis end at or above x (1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6 or 8 × a power of ten). */
function niceMax(x: number): number {
  if (x <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(x));
  const f = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((k) => k * p >= x) ?? 10;
  return f * p;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

interface BarGroup {
  title: string;
  bars: Array<{ key: string; value?: number; text: string }>;
}

/** Horizontal grouped bars on one linear axis, with a legend and a value at each bar's end. */
function groupedBars(groups: BarGroup[], series: ChartSeries[], color: (key: string) => string, opts: { max: number; tick: (v: number) => string; ref?: { at: number; label: string }; title: string }): string {
  const W = 900;
  const L = 250;
  const R = 90;
  const bar = 12;
  const gap = 2;
  const pad = 12;
  const legendH = Math.ceil(series.length / 3) * 20 + 8;
  const top = legendH + 8;
  const plotW = W - L - R;
  const groupH = (n: number) => n * (bar + gap) - gap + pad * 2;
  const H = top + groups.reduce((a, g) => a + groupH(g.bars.length), 0) + 28;
  const x = (v: number) => L + (Math.min(v, opts.max) / opts.max) * plotW;
  const out: string[] = [`<svg class="chart" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${esc(opts.title)}" xmlns="http://www.w3.org/2000/svg" font-family="system-ui,-apple-system,Segoe UI,sans-serif" font-size="12">`];
  series.forEach((s, i) => {
    const lx = (i % 3) * 300;
    const ly = Math.floor(i / 3) * 20 + 12;
    out.push(`<rect x="${lx}" y="${ly - 9}" width="10" height="10" rx="2" fill="${color(s.key)}"/><text x="${lx + 16}" y="${ly}" fill="#1f2328">${esc(s.label.length > 40 ? `${s.label.slice(0, 39)}…` : s.label)}</text>`);
  });
  for (let k = 0; k <= 4; k++) {
    const v = (opts.max / 4) * k;
    const gx = x(v);
    out.push(`<line x1="${gx}" x2="${gx}" y1="${top}" y2="${H - 24}" stroke="#d0d7de" stroke-width="1"/><text x="${gx}" y="${H - 8}" text-anchor="middle" fill="#59636e">${esc(opts.tick(v))}</text>`);
  }
  let y = top;
  groups.forEach((g, gi) => {
    const h = groupH(g.bars.length);
    if (gi % 2 === 1) out.push(`<rect x="0" y="${y}" width="${W}" height="${h}" fill="#f6f8fa"/>`);
    out.push(`<text x="${L - 10}" y="${y + h / 2 + 4}" text-anchor="end" fill="#1f2328">${esc(g.title.length > 38 ? `${g.title.slice(0, 37)}…` : g.title)}</text>`);
    g.bars.forEach((b, i) => {
      const by = y + pad + i * (bar + gap);
      if (b.value === undefined) {
        out.push(`<text x="${L + 4}" y="${by + bar - 2}" fill="#59636e" font-style="italic">${esc(b.text)}</text>`);
        return;
      }
      const w = Math.max(2, x(b.value) - L);
      out.push(`<path d="M${L},${by}h${w - 4}a4,4 0 0 1 4,4v${bar - 8}a4,4 0 0 1 -4,4h${-(w - 4)}z" fill="${color(b.key)}"/><text x="${L + w + 6}" y="${by + bar - 2}" fill="#1f2328">${esc(b.text)}</text>`);
    });
    y += h;
  });
  if (opts.ref) {
    const rx = x(opts.ref.at);
    out.push(`<line x1="${rx}" x2="${rx}" y1="${top}" y2="${H - 24}" stroke="#1f2328" stroke-width="1.5" stroke-dasharray="4 3"/><text x="${rx + 4}" y="${top - 2}" fill="#1f2328">${esc(opts.ref.label)}</text>`);
  }
  out.push('</svg>');
  return out.join('');
}

/** The search-time chart: every test, one bar per dataset. */
export function timeChartSvg(d: ChartData, color: (key: string) => string): string {
  const max = niceMax(Math.max(1, ...d.ms.flat().map((v) => v ?? 0)) / 1000) * 1000;
  return groupedBars(
    d.tests.map((title, i) => ({ title, bars: d.series.map((s, j) => ({ key: s.key, value: d.ms[i]![j], text: d.ms[i]![j] === undefined ? 'no time' : fmtMs(d.ms[i]![j]) })) })),
    d.series, color, { max, tick: (v) => `${Math.round(v / 1000)} s`, title: 'Median search time per test and dataset (shorter is faster)' },
  );
}

/** The speedup chart: how many times faster than the baseline, per test, with the 1× line. */
export function speedupChartSvg(d: ChartData, color: (key: string) => string): string {
  if (!d.compared.length) return '';
  const max = niceMax(Math.max(1.5, ...d.speedup.flat().map((v) => v ?? 0)));
  return groupedBars(
    d.tests.map((title, i) => ({ title, bars: d.compared.map((s, j) => ({ key: s.key, value: d.speedup[i]![j], text: d.speedup[i]![j] === undefined ? 'not compared' : `${fmtTimes(d.speedup[i]![j])}` })) })),
    d.compared, color, { max, tick: (v) => `${+v.toFixed(1)}×`, ref: { at: 1, label: 'baseline (1×)' }, title: 'How many times faster than the baseline, per test (longer is faster)' },
  );
}

/** 1.3.143: All tests in a row: every test one after another (the sum of the medians), one bar per dataset. */
export function totalChartSvg(d: ChartData, color: (key: string) => string): string {
  if (!d.totalTests) return '';
  const top = Math.max(1, ...d.totals.map((t) => t.ms));
  // Whole minutes past two minutes, else whole seconds, so the axis reads 0, 5 min, 10 min….
  const unit = top > 120_000 ? 60_000 : 1000;
  const max = niceMax(top / unit) * unit;
  return groupedBars(
    d.totals.map((t) => ({ title: t.label, bars: [{ key: t.key, value: t.ms, text: fmtMs(t.ms) }] })),
    [], color, { max, tick: (v) => `${+(v / unit).toFixed(1)} ${unit === 60_000 ? 'min' : 's'}`, title: `Every test run one after another, per dataset (shorter is faster)` },
  );
}

/** 1.3.143: the three Performance at a glance views as Markdown tables, for the Markdown export. */
export function glanceMarkdown(d: ChartData): string[] {
  const cell = (s: string) => s.replace(/\|/g, '\\|');
  const out: string[] = [];
  out.push('### Search time', '', 'Median search time for each test, one column per dataset. Shorter is faster.', '');
  out.push(`| Test | ${d.series.map((s) => cell(s.label)).join(' | ')} |`, `|---|${d.series.map(() => '---').join('|')}|`);
  d.tests.forEach((t, i) => out.push(`| ${cell(t)} | ${d.series.map((_, j) => (d.ms[i]![j] === undefined ? 'no time' : fmtMs(d.ms[i]![j]))).join(' | ')} |`));
  if (d.compared.length) {
    out.push('', '### Times faster', '', 'How many times faster than the baseline each test ran. Above 1× is faster; below it, slower.', '');
    out.push(`| Test | ${d.compared.map((s) => cell(s.label)).join(' | ')} |`, `|---|${d.compared.map(() => '---').join('|')}|`);
    d.tests.forEach((t, i) => out.push(`| ${cell(t)} | ${d.compared.map((_, j) => (d.speedup[i]![j] === undefined ? 'not compared' : fmtTimes(d.speedup[i]![j]))).join(' | ')} |`));
  }
  if (d.totalTests) {
    out.push('', '### All tests in a row', '', `Every test run one after another (the sum of the medians, over the ${d.totalTests} tests every dataset finished). Shorter is faster.`, '');
    out.push('| Dataset | All tests |', '|---|---|', ...d.totals.map((t) => `| ${cell(t.label)} | ${fmtMs(t.ms)} |`));
  }
  out.push('');
  return out;
}
