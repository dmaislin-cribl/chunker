import { Alert, Breadcrumb, Breadcrumbs, Button, ButtonLink, IconButton, Link, Menu, PageHeader, Pill, Spinner, Table, Text, Toast, defineColumns } from '@capra/core';
import HeaderActions from '../components/HeaderActions';
import { Ellipsis, Plus, Reload, Trash } from '@capra/icons';
import { useCallback, useState } from 'react';
import { useEvery } from '../lib/hooks';
import type { Selection } from 'react-aria-components';
import { useNavigate } from 'react-router-dom';
import { DEST_LABEL, PHASE_TEXT, SHAPE_LABEL, type BenchPhase, type BenchSummary } from '../../shared/bench/benchmark';
import { errMsg } from '../../shared/text';
import { ChunkEmpty, PageCrumbs } from '../components/ChunkMascot';
import HelpTip from '../components/HelpTip';
import PageIntro from '../components/PageIntro';
import { benches, deleteBenchmark, exportBenchmark, type ExportKind } from '../lib/benchmarks';
import { confirmDanger } from '../lib/confirm';
import { currentUser } from '../lib/env';
import { fmtTime } from '../lib/format';
import { quiet } from '../../shared/app/bestEffort';

type Row = { id: string; name: string; source: string; datasets: Array<{ id: string; note?: string }>; window: string; copies: string; status: string; progress: string; result: string; s: BenchSummary };

const ACTIVE: ReadonlySet<BenchPhase> = new Set(['copy', 'wait', 'verify', 'search']);

const APPEARANCE: Record<BenchPhase, 'success' | 'default' | 'info' | 'warning' | 'danger'> = {
  copy: 'info', wait: 'info', verify: 'info', search: 'info', done: 'success', stopped: 'default',
};

function toRow(s: BenchSummary): Row {
  const tz = s.timeZone ?? 'utc';
  const t = (x: number) => fmtTime(x, tz).slice(0, 16);
  const shapes = new Set(s.copies.map((c) => c.shape)).size > 1;
  return {
    id: s.id,
    name: s.name,
    source: s.source,
    // 1.3.128: every dataset searched, the baseline first, then the others, then the copies.
    datasets: [
      { id: s.source, note: 'baseline' },
      ...(s.others ?? []).filter((o) => o !== s.source).map((id) => ({ id })),
      ...s.copies.map((c) => ({ id: c.datasetId, note: `${DEST_LABEL[c.dest]} copy${shapes ? `, ${SHAPE_LABEL[c.shape].toLowerCase()}` : ''}` })),
    ],
    window: `${t(s.earliest)} to ${t(s.latest)}`,
    copies: s.copies.map((c) => `${DEST_LABEL[c.dest]}${shapes ? ` (${SHAPE_LABEL[c.shape]})` : ''}`).join(', '),
    status: s.hold ? 'Waiting for you' : PHASE_TEXT[s.phase],
    progress: s.total ? `${s.done} of ${s.total}` : '—',
    result: s.headline ?? '—',
    s,
  };
}

/** Benchmarks (1.3.117): every comparison of a source with its Lake and Lakehouse copies. */
/** 1.3.138: every export the benchmark page has, from the list too. */
const EXPORTS: Array<[ExportKind, string]> = [['pdf', 'PDF (print)'], ['html', 'HTML report'], ['csv', 'CSV (every search)'], ['md', 'Markdown'], ['json', 'JSON (everything)']];
async function exportOne(id: string, kind: ExportKind) {
  try {
    const b = await benches.get(id);
    if (!b) return Toast.error('That benchmark is gone.');
    // A pop-up opened after a read can be refused; the PDF then comes as an HTML file to print.
    const how = exportBenchmark(b, kind);
    if (kind === 'pdf' && how === 'downloaded') Toast.info('The report was downloaded: open it and print to PDF.');
  } catch (e) {
    Toast.error(errMsg(e));
  }
}

export default function BenchmarksPage() {
  const navigate = useNavigate();
  const [rows, setRows] = useState<Row[]>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<Selection>(new Set());
  const [busy, setBusy] = useState<string>();

  const load = useCallback(async () => {
    setLoading(true);
    setError(undefined);
    try {
      setRows((await benches.list()).map(toRow));
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEvery(load, 15_000, true, true);

  /** 1.3.128: delete benchmarks (a running or waiting one is stopped first); copies and datasets stay. */
  const remove = (list: Row[]) => {
    if (!list.length) return;
    const running = list.filter((r) => ACTIVE.has(r.s.phase)).length;
    const copies = list.reduce((a, r) => a + r.s.copies.length, 0);
    const one = list.length === 1 ? list[0]! : undefined;
    confirmDanger({
      title: one ? `Delete benchmark ${one.name}?` : `Delete ${list.length} benchmarks?`,
      content: (
        <div className="stack-sm">
          {!one && <ul className="plain-list">{list.map((r) => <li key={r.id}><Text variant="body-sm-normal">{r.name}</Text></li>)}</ul>}
          <Text>{`${running ? `${running === list.length && one ? 'It is' : `${running} of them ${running === 1 ? 'is' : 'are'}`} still running and will be stopped first. ` : ''}This deletes ${one ? 'the benchmark and its report' : 'the benchmarks and their reports'} from the app. ${copies ? `Their ${copies} copy ${copies === 1 ? 'dataset stays' : 'datasets stay'} until retention ends (Delete copies on a benchmark's page removes them now). ` : ''}The datasets searched are not touched. This can't be undone.`}</Text>
        </div>
      ),
      confirmButtonText: one ? 'Delete benchmark' : `Delete ${list.length} benchmarks`,
      onConfirm: async () => {
        const by = await currentUser().catch(quiet('BenchmarksPage'));
        let ok = 0;
        for (const r of list) {
          try {
            await deleteBenchmark(r.id, by, setBusy);
            ok++;
          } catch (e) {
            Toast.error(`Could not delete ${r.name}: ${errMsg(e)}`);
          }
        }
        setBusy(undefined);
        if (ok) Toast.success(ok === 1 ? 'Benchmark deleted.' : `${ok} benchmarks deleted.`);
        setSelected(new Set());
        void load();
      },
    });
  };
  const chosen = rows ? (selected === 'all' ? rows : rows.filter((r) => selected.has(r.id))) : [];

  const columns = defineColumns<Row>([
    { id: 'name', label: 'Benchmark', allowsHiding: false, resizing: { defaultWidth: 200, minWidth: 150 }, render: (v, r) => <Link href={`/benchmarks/${r.id}`}>{String(v)}</Link> },
    {
      id: 'datasets', label: 'Datasets', resizing: { defaultWidth: 320, minWidth: 220 },
      render: (_v, r) => (
        <ul className="plain-list bench-list-datasets">
          {r.datasets.map((d) => <li key={d.id}><Text as="span" variant="body-sm-normal"><span className="bench-ds-name">{d.id}</span></Text>{d.note && <Text as="span" variant="body-sm-normal" color="subtle">{` (${d.note})`}</Text>}</li>)}
        </ul>
      ),
    },
    { id: 'window', label: 'Window', resizing: { defaultWidth: 160, minWidth: 130 } },
    { id: 'copies', label: 'Copies' },
    { id: 'status', label: 'Status', render: (v, r) => <Pill appearance={r.s.hold ? 'warning' : APPEARANCE[r.s.phase]}>{String(v)}</Pill> },
    { id: 'progress', label: 'Searches' },
    { id: 'result', label: 'Result', resizing: { defaultWidth: 250, minWidth: 180 }, render: (v) => <span className="bench-result-clamp" title={String(v)}><Text variant="body-sm-normal">{String(v)}</Text></span> },
  ]);

  return (
    <>
      <PageHeader
        breadcrumbs={<PageCrumbs><Breadcrumbs><Breadcrumb>Benchmarks</Breadcrumb></Breadcrumbs></PageCrumbs>}
        actions={
          <HeaderActions tight>
            <HelpTip placement="bottom" label="Benchmarks" text="A benchmark times the same searches on several datasets over the same window (optionally copying a source into Lake or Lakehouse first). The report reads at three levels, with charts, and exports to PDF, HTML, CSV, Markdown and JSON. Sample report shows one (S3 federated search against Lakehouse); Search library keeps your own searches to add to any benchmark." />
            <IconButton icon={Reload} aria-label="Refresh" variant="tertiary" onClick={() => void load()} />
            <Button variant="secondary" onClick={() => navigate('/benchmarks/sample')}>Sample report</Button>
            <Button variant="secondary" onClick={() => navigate('/benchmarks/library')}>Search library</Button>
            <Button variant="primary" leadingIcon={Plus} onClick={() => navigate('/benchmarks/new')}>New benchmark</Button>
          </HeaderActions>
        }
      />
      <div className="content">
        <PageIntro id="benchmarks" />
        {error && <div className="span-12"><Alert appearance="danger" title="Could not list benchmarks">{error}</Alert></div>}
        <div className="span-12 stack-sm">
          {busy && <Alert appearance="info" layout="inline" title={busy}>{'Waiting for the engine to stop it before deleting.'}</Alert>}
          {rows && rows.length > 0 && (
            <div className="row-tight">
              <Button variant="secondary" appearance="danger" leadingIcon={Trash} disabled={!chosen.length || !!busy} onClick={() => remove(chosen)}>
                {chosen.length ? `Delete ${chosen.length === 1 ? 'benchmark' : `${chosen.length} benchmarks`}` : 'Delete'}
              </Button>
              <Text variant="body-sm-normal" color="subtle">{chosen.length ? `${chosen.length} selected` : 'Select benchmarks to delete them.'}</Text>
            </div>
          )}
          {!rows && loading ? (
            <Spinner />
          ) : rows && rows.length === 0 ? (
            <ChunkEmpty title="No benchmarks yet" description="Pick a source and a time window, copy it into Lake and Lakehouse, and see how fast the same searches are on each.">
              <div className="row-tight">
                <ButtonLink href="/benchmarks/new" variant="secondary">New benchmark</ButtonLink>
                <ButtonLink href="/benchmarks/sample" variant="tertiary">See a sample report</ButtonLink>
              </div>
            </ChunkEmpty>
          ) : rows ? (
            <div className="table-scroll">
              <Table aria-label="Benchmarks" enableColumnResize columns={columns} items={rows} visibleColumns={['name', 'datasets', 'window', 'status', 'progress', 'result']} density="compact"
                selectionMode="multiple" selectedKeys={selected} onSelectionChange={setSelected}
                renderActionColumn={(r: Row) => (
                  <Menu trigger={<IconButton icon={Ellipsis} aria-label={`Actions for ${r.name}`} variant="tertiary" size="sm" />}>
                    <Menu.Item label="Open" onPress={() => navigate(`/benchmarks/${r.id}`)} />
                    <Menu.Item label="Edit as new benchmark…" onPress={() => navigate(`/benchmarks/new?from=${encodeURIComponent(r.id)}`)} />
                    {EXPORTS.map(([kind, label]) => <Menu.Item key={kind} label={`Export: ${label}`} onPress={() => void exportOne(r.id, kind)} />)}
                    <Menu.Item label="Delete…" onPress={() => remove([r])} />
                  </Menu>
                )} />
            </div>
          ) : null}
        </div>
      </div>
    </>
  );
}
