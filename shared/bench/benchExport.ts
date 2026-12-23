// Exports: CSV, Markdown and the self-contained HTML report.
// Split out of shared/bench/benchmark.ts (1.3.145), which re-exports every module.
import { csvCell, htmlEscape, mdCell } from '../report/escape.js';
import { chartData, glanceMarkdown, speedupChartSvg, timeChartSvg, totalChartSvg } from './benchCharts.js';
import { fmtBytes, numText } from '../text.js';
import { type Benchmark, noteByline } from './benchModel.js';
import { benchTargets } from './benchNames.js';
import { benchQuery, testOf } from './benchTests.js';
import { answersAgree } from './benchScore.js';
import { fmtMs, fmtTimes, speedWords } from './benchWords.js';
import { aboutBytes, label, reportModel, type ReportModel, SAMPLE_CAVEAT } from './benchReport.js';

// ---- Exports -------------------------------------------------------------------------------------

const csv = csvCell;

export const CSV_HEADER = ['test', 'title', 'dataset', 'dataset_id', 'stored', 'round', 'status', 'search_ms', 'wait_ms', 'total_ms', 'bytes_read', 'events_read', 'results', 'answer', 'other_searches', 'earliest', 'latest', 'job_id', 'error', 'query'];

/** One row per search execution. */
export function benchCsv(b: Benchmark): string {
  const targets = benchTargets(b);
  const lines = [CSV_HEADER.join(',')];
  for (const e of b.execs) {
    const t = targets.find((x) => x.key === e.target);
    let q = '';
    try { q = benchQuery(b, e.test, e.target); } catch { /* a copy left out */ }
    lines.push([e.test, testOf(e.test, b.spec).title, t?.label ?? e.target, t?.datasetId, t?.stored, e.round + 1, e.status, e.runMs, e.waitMs, e.totalMs, e.bytes, e.events, e.results, e.answer, e.others, new Date(e.earliest * 1000).toISOString(), new Date(e.latest * 1000).toISOString(), e.jobId, e.error, q].map(csv).join(','));
  }
  return `${lines.join('\n')}\n`;
}


/** 1.3.139: the datasets compared, one row each (Markdown). */
function datasetsMd(m: ReportModel): string[] {
  return ['| Dataset | Kind | Holds | Events in the window | Stored | One event |', '|---|---|---|---|---|---|',
    ...m.datasets.map((f) => `| ${mdCell(f.label)} | ${mdCell(f.kind ?? '—')} | ${mdCell(f.shape)} | ${numText(f.events)} | ${f.storedBytes ? fmtBytes(f.storedBytes) : '—'} | ${f.bytesPerEvent ? aboutBytes(f) : '—'} |`)];
}

/** The whole report (three levels) as Markdown. */
export function benchMarkdown(b: Benchmark, m = reportModel(b)): string {
  const targets = m.targets.map((r) => r.target);
  const out: string[] = [`# ${m.title}`, '', `Benchmark ${b.id}. ${m.window}.`, ''];
  const sc = m.scorecard;
  // 1.3.139: the executive summary first, with the datasets compared.
  out.push('## Executive summary', '');
  if (m.note) out.push(...m.note.text.trim().split(/\n+/), '', `*Written${m.note.by ? ` by ${m.note.by}` : ''}, ${new Date(m.note.at).toISOString().slice(0, 10)}.*`, '');
  if (m.headline) out.push(`**${m.headline}**`, '');
  for (const h of m.heroes) out.push(`- **${h.label}:** ${h.value} (${h.detail})`);
  out.push('', ...m.executive.map((x) => `${x}`), '');
  out.push('### Datasets compared', '', m.datasetsText, '', ...datasetsMd(m), '');
  if (m.sizes.length) out.push('### One event with an array against unrolled events', '', ...m.sizes.map((x) => `- ${x}`), '');
  out.push(...m.caveats.map((x) => `> ${x}`), '');
  out.push('## Verdict', '');
  if (sc.verdict) out.push(`**${sc.verdict}**`, '');
  if (sc.ranking.length) out.push(...sc.ranking.map((r) => `${r.rank}. ${r.label}: ${r.key === 'source' ? 'baseline' : speedWords(r.speedup)}, fastest on ${r.wins} of ${sc.rows.length}`), '');
  out.push('## Comparison', '', `| Test | ${sc.columns.map((c) => mdCell(`${c.label} (${c.kind})`)).join(' | ')} |`, `|---|${sc.columns.map(() => '---').join('|')}|`);
  for (const r of sc.rows) out.push(`| ${mdCell(r.title)}${r.records ? ' (records)' : ''} | ${r.cells.map((c) => `${c.best ? '**' : ''}${mdCell(c.text)}${c.best ? '** (fastest)' : ''}${c.sub && c.sub !== 'baseline' ? `, ${c.sub}` : ''}`).join(' | ')} |`);
  for (const x of sc.summary) out.push(`| *${mdCell(x.label)}* | ${x.cells.map(mdCell).join(' | ')} |`);
  out.push('');
  const glance = chartData(m);
  if (glance.series.length > 1 && glance.tests.length) out.push('## Performance at a glance', '', ...glanceMarkdown(glance));
  out.push('## Test by test', '');
  for (const t of m.tests) {
    out.push(`### ${t.test.title}${t.test.records ? ' (record question)' : ''}`, '', t.test.what, '', `*Why:* ${t.test.why}`, '');
    out.push(`| Dataset | Search time | Speedup vs source | Wait for compute |`, '|---|---|---|---|');
    for (const c of t.row.cells) out.push(`| ${mdCell(label(targets, c.target))} | ${c.runMs !== undefined ? fmtMs(c.runMs) : mdCell(c.error ?? '—')} | ${c.target === 'source' ? 'baseline' : fmtTimes(c.speedup)} | ${fmtMs(c.waitMs)} |`);
    out.push('', t.sentence, '');
    if (t.comment) out.push(`> **Comment:** ${t.comment.text.trim().split(/\n+/).join(' ')}`, `> *${noteByline(t.comment)}*`, '');
  }
  if (m.copies.length) out.push('## Copies', '', '| Copy | Dataset | Events | Copy time | Stored | Check |', '|---|---|---|---|---|---|');
  for (const c of m.copies) out.push(`| ${mdCell(c.label)} | ${c.datasetId} | ${numText(c.events)} | ${fmtMs(c.copyMs)} | ${c.bytes ? fmtBytes(c.bytes) : '—'} | ${c.check?.ok === undefined ? '—' : c.check.ok ? 'matches the source' : 'differs'} |`);
  out.push('', '## Expert detail', '', '### Method', '', ...m.method.map((x) => `- ${x}`), '', '### Environment', '', ...m.env.map((x) => `- ${x}`), '', '### Every search', '');
  out.push('| Test | Dataset | Round | Status | Search | Wait | Bytes read | Events read | Results | Answer |', '|---|---|---|---|---|---|---|---|---|---|');
  for (const e of b.execs) out.push(`| ${testOf(e.test, b.spec).title} | ${mdCell(label(targets, e.target))} | ${e.round + 1} | ${e.status}${e.error ? `: ${mdCell(e.error.slice(0, 120))}` : ''} | ${fmtMs(e.runMs)} | ${fmtMs(e.waitMs)} | ${e.bytes !== undefined ? fmtBytes(e.bytes) : '—'} | ${numText(e.events)} | ${numText(e.results)} | ${mdCell(e.answer ?? '—')} |`);
  out.push('', '### Queries', '');
  for (const t of m.tests) for (const x of targets) {
    try { out.push(`- ${t.test.title}, ${x.label}: \`${benchQuery(b, t.test.id, x.key).replace(/`/g, "'")}\``); } catch { /* left out */ }
  }
  const checks = answersAgree(b);
  if (checks.length) {
    out.push('', '### Answer checks', '');
    for (const a of checks) out.push(`- ${testOf(a.test, b.spec).title}: ${a.agree ? 'the same on every dataset compared' : 'answers differ'} (${a.answers.map((x) => `${label(targets, x.target)} ${x.answer ?? '—'}`).join('; ')})${a.note ? `. ${a.note}` : ''}`);
  }
  return `${out.join('\n')}\n`;
}

const esc = htmlEscape;

/** Fixed colours per dataset role for the HTML report (light page, validated with the dataviz checker). */
/**
 * One fixed colour per dataset key (the source grey, each copy its own hue), the same on the page and in
 * the exports. Categorical slots 1-4 of the dataviz reference palette, in this order: checked with its
 * validator in light and dark (lightness, chroma, colour-blind and normal-vision separation). Three are
 * under 3:1 on white, so every bar carries its value as text too.
 */
export const BENCH_COLORS: Record<'light' | 'dark', Record<string, string>> = {
  light: { source: '#8a8a8a', lk_whole: '#257de0', lk_split: '#f47230', lh_whole: '#00b894', lh_split: '#f2a600' },
  dark: { source: '#8a8a8a', lk_whole: '#338ced', lk_split: '#e76624', lh_whole: '#00a888', lh_split: '#d28e05' },
};
/** The palette's slots in order (the copies keep theirs); the datasets searched as they are take the free ones. */
const BENCH_SLOTS: Record<'light' | 'dark', string[]> = {
  light: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'],
  dark: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'],
};
export const benchColor = (key: string, dark = false) => BENCH_COLORS[dark ? 'dark' : 'light'][key] ?? '#8a8a8a';
/** Each dataset's fixed colour in this benchmark: copies by their key, others in the free slots in order. */
export function benchColors(b: Pick<Benchmark, 'spec' | 'copies'>, dark = false): Record<string, string> {
  const mode = dark ? 'dark' : 'light';
  const fixed = BENCH_COLORS[mode];
  const used = new Set(b.copies.map((c) => fixed[c.key]));
  const free = BENCH_SLOTS[mode].filter((c) => !used.has(c));
  const out: Record<string, string> = { source: fixed.source! };
  for (const c of b.copies) out[c.key] = fixed[c.key] ?? '#8a8a8a';
  // The others and every Records-as-arrays variant take the free slots, in the order they are listed.
  let i = 0;
  for (const t of benchTargets(b)) if (!out[t.key]) out[t.key] = free[i++] ?? '#8a8a8a';
  return out;
}

function htmlBars(cells: Array<{ name: string; ms?: number; color: string; note?: string }>): string {
  const max = Math.max(1, ...cells.map((c) => c.ms ?? 0));
  return `<table class="bars">${cells.map((c) => `<tr><th>${esc(c.name)}</th><td><div class="track">${c.ms !== undefined ? `<div class="bar" style="width:${Math.max(1, (c.ms / max) * 100).toFixed(1)}%;background:${c.color}"></div>` : ''}</div></td><td class="v">${c.ms !== undefined ? esc(fmtMs(c.ms)) : esc(c.note ?? '—')}</td></tr>`).join('')}</table>`;
}

/** Bars for any value (events, bytes), each with its value as text. */
function htmlValueBars(cells: Array<{ name: string; value?: number; text: string; color: string }>): string {
  const max = Math.max(1, ...cells.map((c) => c.value ?? 0));
  return `<table class="bars">${cells.map((c) => `<tr><th>${esc(c.name)}</th><td><div class="track">${c.value ? `<div class="bar" style="width:${Math.max(1, (c.value / max) * 100).toFixed(1)}%;background:${c.color}"></div>` : ''}</div></td><td class="v">${esc(c.text)}</td></tr>`).join('')}</table>`;
}

/** A self-contained HTML report (all three levels), to open and print to PDF. */
export function benchHtml(b: Benchmark, m = reportModel(b)): string {
  const targets = m.targets.map((r) => r.target);
  const colors = benchColors(b);
  const color = (key: string) => colors[key] ?? benchColor(key);
  const p = (s: string) => `<p>${esc(s)}</p>`;
  const body: string[] = [];
  const sc = m.scorecard;
  body.push(`<header class="cover"><div class="kicker">Search performance review</div><h1>${esc(m.title)}</h1><p class="sub">${esc(m.window)} · ${sc.columns.length} datasets · ${sc.rows.length} tests${b.spec.repeats > 1 ? ` · ${b.spec.repeats} rounds` : ''}</p></header>`);
  if (b.sample) body.push(`<div class="sample"><b>Sample report.</b> ${esc(SAMPLE_CAVEAT.replace(/^Sample report: the/, 'The'))}</div>`);
  body.push('<h2>Executive summary</h2>');
  if (m.note) body.push(`<div class="mynote">${m.note.text.trim().split(/\n+/).map(p).join('')}<div class="cap">Written${m.note.by ? ` by ${esc(m.note.by)}` : ''}, ${esc(new Date(m.note.at).toISOString().slice(0, 10))}.</div></div>`);
  if (m.headline) body.push(`<p class="headline">${esc(m.headline)}</p>`);
  body.push(`<div class="heroes">${m.heroes.map((h) => `<div class="hero"><div class="hl">${esc(h.label)}</div><div class="hv">${esc(h.value)}</div><div class="hd">${esc(h.detail)}</div></div>`).join('')}</div>`);
  body.push(...m.executive.map(p));
  body.push('<h3>Datasets compared</h3>', p(m.datasetsText));
  body.push(`<table class="grid"><tr><th>Dataset</th><th>Kind</th><th>Holds</th><th>Events in the window</th><th>Stored</th><th>One event</th></tr>${m.datasets.map((f) => `<tr><td><span class="sw" style="background:${color(f.key)}"></span>${esc(f.label)}</td><td>${esc(f.kind ?? '—')}</td><td>${esc(f.shape)}</td><td>${numText(f.events)}</td><td>${f.storedBytes ? esc(fmtBytes(f.storedBytes)) : '—'}</td><td>${f.bytesPerEvent ? esc(aboutBytes(f)) : '—'}</td></tr>`).join('')}</table>`);
  if (m.datasets.some((f) => f.events !== undefined)) {
    body.push('<p class="cap">Events in the window, per dataset.</p>', htmlValueBars(m.datasets.map((f) => ({ name: f.label, value: f.events, text: f.events !== undefined ? numText(f.events) : '—', color: color(f.key) }))));
  }
  if (m.datasets.filter((f) => f.bytesPerEvent).length > 1) {
    body.push('<p class="cap">Average size of one event, per dataset (about: from what the searches read).</p>', htmlValueBars(m.datasets.map((f) => ({ name: f.label, value: f.bytesPerEvent, text: f.bytesPerEvent ? aboutBytes(f) : '—', color: color(f.key) }))));
  }
  if (m.sizes.length) body.push('<h3>One event with an array against unrolled events</h3><ul>', ...m.sizes.map((x) => `<li>${esc(x)}</li>`), '</ul>');
  if (m.targets.some((r) => r.totalMs !== undefined)) {
    body.push('<p class="cap">Sum of the median search time of every test, per dataset. Shorter is faster.</p>', htmlBars(m.targets.map((r) => ({ name: r.target.label, ms: r.totalMs, color: color(r.target.key) }))));
  }
  body.push(...m.caveats.map((c) => `<p class="note">${esc(c)}</p>`));
  if (sc.verdict) body.push(`<div class="verdict"><div class="vl">Verdict</div><p>${esc(sc.verdict)}</p>${sc.ranking.length ? `<ol class="rank">${sc.ranking.map((r) => `<li><span class="sw" style="background:${colors[r.key] ?? '#8a8a8a'}"></span><b>${esc(r.label)}</b> <span class="muted">${r.key === 'source' ? 'baseline' : esc(speedWords(r.speedup))} · fastest on ${r.wins} of ${sc.rows.length}</span></li>`).join('')}</ol>` : ''}</div>`);
  body.push('<h2>Comparison</h2><p class="cap">Median search time per test (Cribl\'s own job time, spin-up never counted). Fastest per test in bold and marked. Below each time: against the baseline.</p>');
  body.push(`<div class="scroll"><table class="score"><thead><tr><th>Test</th>${sc.columns.map((c) => `<th><span class="sw" style="background:${colors[c.key] ?? '#8a8a8a'}"></span>${esc(c.label)}<div class="kind">${esc(c.kind)}</div></th>`).join('')}</tr></thead><tbody>`);
  for (const r of sc.rows) body.push(`<tr><th>${esc(r.title)}${r.records ? ' <span class="tag">records</span>' : ''}</th>${r.cells.map((c) => `<td class="${c.best ? 'best' : c.na ? 'na' : c.failed ? 'fail' : ''}">${c.best ? '<b>' : ''}${esc(c.text)}${c.best ? '</b> <span class="mark">fastest</span>' : ''}${c.sub ? `<div class="s">${esc(c.sub)}</div>` : ''}</td>`).join('')}</tr>`);
  body.push(`</tbody><tfoot>${sc.summary.map((x) => `<tr><th>${esc(x.label)}</th>${x.cells.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tfoot></table></div>`);
  const cd = chartData(m);
  if (cd.series.length > 1 && cd.tests.length) {
    body.push('<h2>Performance at a glance</h2><p class="cap">Each dataset keeps its colour throughout the report.</p>');
    body.push('<h3>Search time</h3><p class="cap">Median search time for each test, one bar per dataset. Shorter is faster.</p>', timeChartSvg(cd, color));
    const speed = speedupChartSvg(cd, color);
    if (speed) body.push('<h3>Times faster</h3><p class="cap">How many times faster than the baseline each test ran. Past the dashed line is faster; short of it, slower.</p>', speed);
    const total = totalChartSvg(cd, color);
    if (total) body.push(`<h3>All tests in a row</h3><p class="cap">Every test run one after another (the sum of the medians, over the ${cd.totalTests} tests every dataset finished). Shorter is faster.</p>`, total, `<p class="small">${cd.totals.map((t) => `${esc(t.label)}: ${esc(fmtMs(t.ms))}`).join(' · ')}</p>`);
  }
  body.push('<h2>Test by test</h2>');
  for (const t of m.tests) {
    body.push(`<section class="test"><h3>${esc(t.test.title)}${t.test.records ? ' <span class="tag">record question</span>' : ''}</h3>${p(t.test.what)}<p class="why">${esc(t.test.why)}</p>`);
    body.push(htmlBars(t.row.cells.map((c) => ({ name: label(targets, c.target), ms: c.runMs, color: color(c.target), note: c.error }))));
    body.push(`${p(t.sentence)}${t.comment ? `<div class="mynote"><div class="vl">Comment</div>${t.comment.text.trim().split(/\n+/).map(p).join('')}<div class="cap">${esc(noteByline(t.comment))}</div></div>` : ''}</section>`);
  }
  if (m.copies.length) {
    body.push('<h2>Copies</h2><table class="grid"><tr><th>Copy</th><th>Dataset</th><th>Events</th><th>Copy time</th><th>Stored</th><th>Check</th></tr>');
    for (const c of m.copies) body.push(`<tr><td>${esc(c.label)}</td><td><code>${esc(c.datasetId)}</code></td><td>${numText(c.events)}</td><td>${esc(fmtMs(c.copyMs))}</td><td>${c.bytes ? esc(fmtBytes(c.bytes)) : '—'}</td><td>${c.check?.ok === undefined ? '—' : c.check.ok ? 'matches the source' : 'differs'}</td></tr>`);
    body.push('</table>');
  }
  body.push('<h2>Expert detail</h2><h3>Method</h3><ul>', ...m.method.map((x) => `<li>${esc(x)}</li>`), '</ul><h3>Environment</h3><ul>', ...m.env.map((x) => `<li>${esc(x)}</li>`), '</ul>');
  body.push('<h3>Every search</h3><table class="grid small"><tr><th>Test</th><th>Dataset</th><th>Round</th><th>Status</th><th>Search</th><th>Wait</th><th>Bytes read</th><th>Events read</th><th>Results</th><th>Answer</th></tr>');
  for (const e of b.execs) body.push(`<tr><td>${esc(testOf(e.test, b.spec).title)}</td><td>${esc(label(targets, e.target))}</td><td>${e.round + 1}</td><td>${esc(e.status)}${e.error ? `: ${esc(e.error.slice(0, 120))}` : ''}</td><td>${esc(fmtMs(e.runMs))}</td><td>${esc(fmtMs(e.waitMs))}</td><td>${e.bytes !== undefined ? esc(fmtBytes(e.bytes)) : '—'}</td><td>${numText(e.events)}</td><td>${numText(e.results)}</td><td>${esc(e.answer ?? '—')}</td></tr>`);
  body.push('</table><h3>Queries</h3><ul class="q">');
  for (const t of m.tests) for (const x of targets) {
    try { body.push(`<li><b>${esc(t.test.title)}, ${esc(x.label)}:</b> <code>${esc(benchQuery(b, t.test.id, x.key))}</code></li>`); } catch { /* left out */ }
  }
  body.push('</ul>');
  const css = 'body{font:14px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;color:#1f2328;max-width:960px;margin:24px auto;padding:0 24px}h1{font-size:24px;margin:0}h2{font-size:19px;margin-top:32px;border-bottom:1px solid #d0d7de;padding-bottom:4px}h3{font-size:15px;margin:16px 0 4px}.sub,.cap{color:#59636e}.headline{font-size:16px;font-weight:600}.heroes{display:flex;gap:12px;margin:12px 0}.hero{flex:1;border:1px solid #d0d7de;border-radius:8px;padding:10px}.hl{color:#59636e;font-size:12px}.hv{font-size:20px;font-weight:600}.hd{font-size:12px;color:#59636e}.note{color:#59636e;font-size:13px;border-left:3px solid #d0d7de;padding-left:8px}.why{color:#59636e}.tag{font-size:11px;font-weight:400;border:1px solid #d0d7de;border-radius:10px;padding:0 6px}.bars{width:100%;border-collapse:collapse}.bars th{text-align:left;font-weight:400;width:32%;padding:2px 8px 2px 0}.bars .v{width:90px;text-align:right;font-variant-numeric:tabular-nums}.track{background:#f6f8fa;height:14px;border-radius:0 4px 4px 0}.bar{height:14px;border-radius:0 4px 4px 0}.grid{border-collapse:collapse;width:100%}.grid th,.grid td{border:1px solid #d0d7de;padding:4px 6px;text-align:left;vertical-align:top}.small{font-size:12px}code{font-size:12px;word-break:break-all}.q li{margin-bottom:4px}section.test{break-inside:avoid}.cover{border-bottom:3px solid #1f2328;padding-bottom:12px;margin-bottom:16px}.kicker{text-transform:uppercase;letter-spacing:.08em;font-size:11px;color:#59636e;font-weight:600}.verdict{border:1px solid #d0d7de;border-left:4px solid #1f2328;border-radius:6px;padding:12px 16px;margin:16px 0;background:#f6f8fa}.verdict p{font-size:16px;font-weight:600;margin:4px 0 8px}.vl{text-transform:uppercase;letter-spacing:.08em;font-size:11px;color:#59636e;font-weight:600}.rank{margin:0;padding-left:20px}.mynote{border-left:4px solid #1f2328;padding:4px 12px;margin:8px 0 12px}.mynote p{margin:4px 0}.sample{border:1px solid #d4a72c;background:#fff8c5;border-radius:6px;padding:10px 14px;margin:12px 0}svg.chart{display:block;margin:8px 0 16px;break-inside:avoid}.rank li{margin:2px 0}.muted{color:#59636e}.sw{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:6px;vertical-align:baseline}.scroll{overflow-x:auto}.score{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}.score th,.score td{border-bottom:1px solid #d0d7de;padding:6px 8px;text-align:right;vertical-align:top}.score thead th{text-align:right;font-size:12px;vertical-align:bottom;border-bottom:2px solid #1f2328}.score th:first-child{text-align:left;font-weight:400}.score thead th:first-child{font-weight:600}.kind{font-weight:400;color:#59636e;font-size:11px}.score .s{font-size:11px;color:#59636e}.score td.best{background:#eef1f4}.mark{font-size:10px;text-transform:uppercase;letter-spacing:.06em;border:1px solid #1f2328;border-radius:8px;padding:0 4px;margin-left:4px}.score td.na,.score td.fail{color:#59636e;font-style:italic}.score tfoot th,.score tfoot td{font-size:12px;border-top:2px solid #1f2328;border-bottom:none}@media print{body{margin:0}h2{break-after:avoid}}';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(m.title)}</title><style>${css}</style></head><body>${body.join('\n')}<p class="cap">Made with Chunker.</p></body></html>`;
}
