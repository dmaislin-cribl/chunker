// 1.3.146: the benchmark report's views (comparison, datasets, the three levels), split out of src/pages/BenchmarkPage.tsx.
import { Alert, Button, Card, Pill, Table, Text, defineColumns } from '@capra/core';
import { benchQuery, benchTargets, fmtMs, speedWords, type BenchTestId, type Benchmark, type DatasetFact, type ReportModel, type ScoreCell, type Scorecard } from '../../../shared/bench/benchmark';
import { fmtBytes } from '../../../shared/text';
import { HelpHeading } from '../HelpTip';
import TestComment from './TestComment';
import SummaryEditor, { type SaveHow } from './SummaryEditor';
import { type DraftedSummary } from '../../../shared/bench/benchSummaryAi';
import EChart from '../viz/EChart';
import { type VizColors } from '../viz/vizTheme';
import { fmtNum } from '../../lib/format';

/** Fixed colour per dataset in this benchmark (benchColors: the copies' own, the others in the free palette slots). */
export type ColorMap = Record<string, string>;
export const colorOf = (key: string, cmap: ColorMap) => cmap[key] ?? '#8a8a8a';

// Each dataset's cell is a field of its own: Table renders a column from the item's field of that id.
type ScoreRow = { id: string; title: string; records?: boolean; summary?: boolean } & Record<string, unknown>;

export function Comparison({ sc, cmap, onRun, onRename }: { sc: Scorecard; cmap: ColorMap; onRun?: (test: BenchTestId, target: string) => void; onRename?: () => void }) {
  const items: ScoreRow[] = [
    ...sc.rows.map((r): ScoreRow => ({ id: r.test, title: r.title, ...(r.records ? { records: true } : {}), ...Object.fromEntries(r.cells.map((c) => [`d_${c.target}`, c])) })),
    ...sc.summary.map((x, i): ScoreRow => ({ id: `sum${i}`, title: x.label, summary: true, ...Object.fromEntries(sc.columns.map((c, j) => [`d_${c.key}`, x.cells[j] ?? '—'])) })),
  ];
  const columns = defineColumns<ScoreRow>([
    { id: 'title', label: 'Test', allowsHiding: false, resizing: { defaultWidth: 220, minWidth: 160 }, render: (_v: unknown, r: ScoreRow) => <Text variant={r.summary ? 'body-sm-semibold' : 'body-sm-normal'}>{`${r.title}${r.records ? ' (records)' : ''}`}</Text> },
    ...sc.columns.map((c) => ({
      id: `d_${c.key}`,
      label: c.label,
      // 1.3.130: wide enough for the dataset's whole name (up to 360 px); drag a header's edge to resize.
      resizing: { defaultWidth: Math.min(360, Math.max(190, 40 + c.label.length * 7.5)), minWidth: 140 },
      render: (v: unknown, r: ScoreRow) => {
        const x = v as ScoreCell | string | undefined;
        if (typeof x === 'string' || !x) return <Text variant="body-sm-semibold">{x ?? '—'}</Text>;
        return (
          <span className={`bench-score${x.best ? ' is-best' : ''}`}>
            <Text variant={x.best ? 'body-sm-semibold' : 'body-sm-normal'} color={x.na || x.failed ? 'subtle' : undefined}>{x.text}</Text>
            {x.best && <Pill appearance="success">Fastest</Pill>}
            {x.sub && <Text variant="body-sm-normal" color="subtle">{x.sub}</Text>}
            {x.note && <Text variant="body-sm-normal" color="subtle">{x.note}</Text>}
            {x.missing && onRun && <span className="bench-cell-run"><Button variant="tertiary" size="sm" onClick={() => onRun(r.id as BenchTestId, c.key)}>Run it</Button></span>}
          </span>
        );
      },
    })),
  ] as never);
  return (
    <div className="panel stack-sm" data-bench-comparison>
      <div className="row-between">
        <HelpHeading as="h2" help="Median search time per test: Cribl's own job time, from starting to completing. A search that had to spin up compute was stopped and run again, so spin-up is never in a time. Fastest per test is marked. Drag the edge of a column's header to make it wider or narrower.">Comparison</HelpHeading>
        {onRename && <Button variant="tertiary" size="sm" onClick={onRename}>Rename datasets…</Button>}
      </div>
      {sc.verdict && <Text variant="heading-xs">{sc.verdict}</Text>}
      {sc.ranking.length > 1 && (
        <ol className="bench-rank">
          {sc.ranking.map((r) => (
            <li key={r.key}>
              <span className="bench-swatch" style={{ background: colorOf(r.key, cmap) }} />
              <Text variant="body-sm-semibold">{r.label}</Text>
              <Text variant="body-sm-normal" color="subtle">{` ${r.key === 'source' ? 'baseline' : speedWords(r.speedup)} · fastest on ${r.wins} of ${sc.rows.length}`}</Text>
            </li>
          ))}
        </ol>
      )}
      <div className="table-scroll">
        <Table aria-label="Every dataset against every test" enableColumnResize columns={columns} items={items} visibleColumns={['title', ...sc.columns.map((c) => `d_${c.key}`)] as never} density="compact" />
      </div>
      <Text variant="body-sm-normal" color="subtle">{sc.columns.map((c) => `${c.label}: ${c.kind}`).join(' · ')}</Text>
    </div>
  );
}

type FactRow = { id: string; label: string; kind: string; shape: string; events: string; stored: string; size: string };

/** 1.3.139: the datasets compared, with their events, size and the size of one event, and two bar charts. */
export function DatasetsCompared({ m, cmap }: { m: ReportModel; cmap: ColorMap }) {
  const rows: FactRow[] = m.datasets.map((f) => ({ id: f.key, label: f.label, kind: f.kind ?? '—', shape: f.shape, events: f.events !== undefined ? fmtNum(f.events) : '—', stored: f.storedBytes ? fmtBytes(f.storedBytes) : '—', size: f.bytesPerEvent ? `${f.bytesFrom === 'read' ? 'about ' : ''}${fmtBytes(Math.round(f.bytesPerEvent))}` : '—' }));
  const columns = defineColumns<FactRow>([
    { id: 'label', label: 'Dataset', render: (v, r) => <span className="row-tight"><span className="bench-swatch" style={{ background: colorOf(r.id, cmap) }} /><Text variant="body-sm-normal">{String(v)}</Text></span> },
    { id: 'kind', label: 'Kind' },
    { id: 'shape', label: 'Holds' },
    { id: 'events', label: 'Events in the window' },
    { id: 'stored', label: 'Stored' },
    { id: 'size', label: 'One event' },
  ]);
  const bars = (title: string, value: (f: DatasetFact) => number | undefined, text: (f: DatasetFact) => string) => {
    const max = Math.max(1, ...m.datasets.map((f) => value(f) ?? 0));
    return (
      <div className="stack-xs">
        <Text variant="body-sm-semibold">{title}</Text>
        <div className="bench-bars" role="table" aria-label={title}>
          {m.datasets.map((f) => (
            <div key={f.key} className="bench-bar-row" role="row">
              <span className="bench-bar-label" role="rowheader">{f.label}</span>
              <span className="bench-bar-track" role="cell">{value(f) ? <span className="bench-bar" style={{ inlineSize: `${Math.max(2, (value(f)! / max) * 100)}%`, background: colorOf(f.key, cmap) }} /> : <span className="bench-bar-none">not known</span>}</span>
              <span className="bench-bar-value" role="cell">{text(f)}</span>
            </div>
          ))}
        </div>
      </div>
    );
  };
  return (
    <div className="stack-sm" data-bench-datasets>
      <Text variant="body-md-semibold">Datasets compared</Text>
      <Text>{m.datasetsText}</Text>
      <div className="table-scroll"><Table aria-label="Datasets compared" columns={columns} items={rows} visibleColumns={['label', 'kind', 'shape', 'events', 'stored', 'size']} density="compact" /></div>
      {m.datasets.some((f) => f.events !== undefined) && bars('Events in the window', (f) => f.events, (f) => (f.events !== undefined ? fmtNum(f.events) : '—'))}
      {m.datasets.filter((f) => f.bytesPerEvent).length > 1 && bars('Size of one event (about: from what the searches read)', (f) => f.bytesPerEvent, (f) => (f.bytesPerEvent ? `${f.bytesFrom === 'read' ? 'about ' : ''}${fmtBytes(Math.round(f.bytesPerEvent))}` : '—'))}
      {m.sizes.length > 0 && (
        <div className="stack-xs" data-bench-sizes>
          <Text variant="body-sm-semibold">One event with an array against unrolled events</Text>
          {m.sizes.map((x) => <Text key={x} variant="body-sm-normal">{x}</Text>)}
        </div>
      )}
    </div>
  );
}

export function Executive({ m, colors, cmap, onNote, onDraft, ask, basis }: { m: ReportModel; colors: VizColors; cmap: ColorMap; onNote?: (text: string, how: SaveHow) => Promise<boolean>; onDraft?: () => Promise<DraftedSummary>; ask?: number; basis: string }) {
  const bars = m.targets.filter((t) => t.speedup !== undefined);
  const option = {
    grid: { left: 8, right: 56, top: 8, bottom: 8, containLabel: true },
    xAxis: { type: 'value', axisLabel: { formatter: (v: number) => `${v}×` }, splitLine: { lineStyle: { opacity: 0.4 } } },
    yAxis: { type: 'category', inverse: true, data: bars.map((t) => t.target.label), axisTick: { show: false } },
    tooltip: { trigger: 'item', formatter: (p: { name: string; value: number }) => `${p.name}: ${/^(Source|Baseline)/.test(p.name) ? 'the baseline' : speedWords(p.value)}` },
    series: [{
      type: 'bar', barMaxWidth: 22,
      data: bars.map((t) => ({ value: +(t.speedup ?? 0).toFixed(2), itemStyle: { color: colorOf(t.target.key, cmap), borderRadius: [0, 4, 4, 0] } })),
      label: { show: true, position: 'right', formatter: (p: { value: number }) => `${p.value}×`, color: colors.text },
    }],
  };
  return (
    <div className="stack-md" data-level="executive">
      <SummaryEditor basis={basis} {...(m.note ? { note: m.note } : {})} {...(ask ? { ask } : {})} {...(onNote ? { onSave: onNote } : {})} {...(onDraft ? { onDraft } : {})} />
      {m.headline && <Text variant="heading-sm">{m.headline}</Text>}
      <div className="bench-heroes">
        {m.heroes.map((h) => (
          <Card key={h.label}><div className="stack-xs"><Text variant="body-sm-normal" color="subtle">{h.label}</Text><Text variant="heading-md">{h.value}</Text><Text variant="body-sm-normal">{h.detail}</Text></div></Card>
        ))}
      </div>
      {bars.length > 1 && (
        <div className="stack-xs">
          <Text variant="body-md-semibold">How much faster than the baseline, typical search</Text>
          <EChart option={option} label="How much faster each dataset is than the baseline" className="viz-chart bench-chart" />
          <Text variant="body-sm-normal" color="subtle">{bars.map((t) => `${t.target.label}: ${t.target.key === 'source' ? 'baseline (1×)' : speedWords(t.speedup)}`).join('. ')}.</Text>
        </div>
      )}
      <div className="stack-xs">
        <Text variant="body-md-semibold">What it means</Text>
        {m.executive.map((p) => <Text key={p}>{p}</Text>)}
      </div>
      <DatasetsCompared m={m} cmap={cmap} />
      <Alert appearance="info" layout="inline" title="Keep in mind">{m.caveats[0]}</Alert>
    </div>
  );
}

export function Intermediate({ m, cmap, labelOf, onComment }: { m: ReportModel; cmap: ColorMap; labelOf: (k: string) => string; onComment?: (test: BenchTestId, text: string) => Promise<boolean> }) {
  return (
    <div className="stack-md" data-level="intermediate">
      {m.tests.map(({ test, row, sentence, agree, comment }) => {
        const max = Math.max(1, ...row.cells.map((c) => c.runMs ?? 0));
        return (
          <Card key={test.id}>
            <div className="stack-sm">
              <Text variant="heading-xs">{test.title}</Text>
              <Text variant="body-sm-normal">{test.what}</Text>
              <div className="bench-bars" role="table" aria-label={`${test.title}: search time per dataset`}>
                {row.cells.map((c) => (
                  <div key={c.target} className="bench-bar-row" role="row">
                    <span className="bench-bar-label" role="rowheader">{labelOf(c.target)}</span>
                    <span className="bench-bar-track" role="cell">
                      {c.runMs !== undefined
                        ? <span className="bench-bar" style={{ inlineSize: `${Math.max(2, (c.runMs / max) * 100)}%`, background: colorOf(c.target, cmap) }} />
                        : <span className="bench-bar-none">{c.na ? (c.missing ? 'not run yet' : 'left out') : c.error ?? (c.done ? '' : 'not run yet')}</span>}
                    </span>
                    <span className="bench-bar-value" role="cell">{c.runMs !== undefined ? `${fmtMs(c.runMs)}${c.target !== 'source' && c.speedup ? ` · ${speedWords(c.speedup)}` : ''}` : '—'}</span>
                  </div>
                ))}
              </div>
              <Text variant="body-sm-normal">{sentence}</Text>
              <Text variant="body-sm-normal" color="subtle">{`Why: ${test.why}`}</Text>
              {agree && !agree.agree && <Alert appearance="warning" layout="inline" title="The answers differed">{agree.note ?? agree.answers.map((a) => `${labelOf(a.target)}: ${a.answer ?? '—'}`).join('; ')}</Alert>}
              <TestComment title={test.title} {...(comment ? { comment } : {})} {...(onComment ? { onSave: (text: string) => onComment(test.id, text) } : {})} />
            </div>
          </Card>
        );
      })}
      {m.copies.length > 0 && <div className="stack-xs">
        <Text variant="body-md-semibold">The copies</Text>
        <ul className="plain-list">
          {m.copies.map((c) => <li key={c.datasetId}>{`${c.label}: ${c.events !== undefined ? `${fmtNum(c.events)} events` : 'not finished'}${c.copyMs ? ` in ${fmtMs(c.copyMs)}` : ''}${c.bytes ? `, ${fmtBytes(c.bytes)} stored` : ''}.`}</li>)}
        </ul>
      </div>}
    </div>
  );
}

export function Expert({ b, m, labelOf, onComment }: { b: Benchmark; m: ReportModel; labelOf: (k: string) => string; onComment?: (test: BenchTestId, text: string) => Promise<boolean> }) {
  const targets = benchTargets(b);
  return (
    <div className="stack-md" data-level="expert">
      <div className="stack-xs"><Text variant="body-md-semibold">Method</Text><ul className="plain-list">{m.method.map((x) => <li key={x}>{x}</li>)}</ul></div>
      <div className="stack-xs"><Text variant="body-md-semibold">Environment</Text><ul className="plain-list">{m.env.map((x) => <li key={x}>{x}</li>)}</ul></div>
      <div className="stack-xs"><Text variant="body-md-semibold">Caveats</Text><ul className="plain-list">{m.caveats.map((x) => <li key={x}>{x}</li>)}</ul></div>
      {m.tests.map(({ test, row, agree, comment }) => (
        <div key={test.id} className="stack-xs bench-expert-test">
          <Text variant="body-md-semibold">{test.title}</Text>
          <TestComment title={test.title} {...(comment ? { comment } : {})} {...(onComment ? { onSave: (text: string) => onComment(test.id, text) } : {})} />
          <div className="table-scroll">
            <table className="bench-table">
              <thead><tr><th>Dataset</th><th>Median</th><th>First round</th><th>Later rounds</th><th>Wait for compute</th><th>Events read</th><th>Speedup</th><th>Answer</th></tr></thead>
              <tbody>
                {row.cells.map((c) => (
                  <tr key={c.target}>
                    <td>{labelOf(c.target)}</td>
                    <td>{c.runMs !== undefined ? fmtMs(c.runMs) : c.error ?? '—'}</td>
                    <td>{fmtMs(c.coldMs)}</td>
                    <td>{fmtMs(c.warmMs)}</td>
                    <td>{fmtMs(c.waitMs)}</td>
                    <td>{c.events !== undefined ? fmtNum(c.events) : '—'}</td>
                    <td>{c.target === 'source' ? 'baseline' : c.speedup ? speedWords(c.speedup) : '—'}</td>
                    <td className="mono">{agree?.answers.find((a) => a.target === c.target)?.answer ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {targets.map((t) => {
            let q = '';
            try { q = benchQuery(b, test.id, t.key); } catch { q = ''; }
            return q ? <pre key={t.key} className="mono trial-query" title={t.label}>{`${t.label}:\n${q}`}</pre> : null;
          })}
        </div>
      ))}
    </div>
  );
}
