import { Alert, Breadcrumb, Breadcrumbs, Button, ButtonLink, IconButton, Link, PageHeader, Pill, Spinner, Table, Text, defineColumns } from '@capra/core';
import { Plus, Reload } from '@capra/icons';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DEST_LABEL, PHASE_TEXT, SHAPE_LABEL, type BenchPhase, type BenchSummary } from '../../shared/benchmark';
import { errMsg } from '../../shared/text';
import { ChunkEmpty, PageCrumbs } from '../components/ChunkMascot';
import HelpTip from '../components/HelpTip';
import PageIntro from '../components/PageIntro';
import { benches } from '../lib/benchmarks';
import { fmtTime } from '../lib/format';

type Row = { id: string; name: string; source: string; window: string; copies: string; status: string; progress: string; result: string; s: BenchSummary };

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
    window: `${t(s.earliest)} to ${t(s.latest)}`,
    copies: s.copies.map((c) => `${DEST_LABEL[c.dest]}${shapes ? ` (${SHAPE_LABEL[c.shape]})` : ''}`).join(', '),
    status: s.hold ? 'Waiting for you' : PHASE_TEXT[s.phase],
    progress: s.total ? `${s.done} of ${s.total} searches` : '—',
    result: s.headline ?? '—',
    s,
  };
}

/** Benchmarks (1.3.117): every comparison of a source with its Lake and Lakehouse copies. */
export default function BenchmarksPage() {
  const navigate = useNavigate();
  const [rows, setRows] = useState<Row[]>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);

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

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 15_000);
    return () => clearInterval(t);
  }, [load]);

  const columns = defineColumns<Row>([
    { id: 'name', label: 'Benchmark', allowsHiding: false, render: (v, r) => <Link href={`/benchmarks/${r.id}`}>{String(v)}</Link> },
    { id: 'source', label: 'Source', render: (v) => <span className="mono">{String(v)}</span> },
    { id: 'window', label: 'Window' },
    { id: 'copies', label: 'Copies' },
    { id: 'status', label: 'Status', render: (v, r) => <Pill appearance={r.s.hold ? 'warning' : APPEARANCE[r.s.phase]}>{String(v)}</Pill> },
    { id: 'progress', label: 'Searches' },
    { id: 'result', label: 'Result', render: (v) => <Text variant="body-sm-normal">{String(v)}</Text> },
  ]);

  return (
    <>
      <PageHeader
        breadcrumbs={<PageCrumbs><Breadcrumbs><Breadcrumb>Benchmarks</Breadcrumb></Breadcrumbs></PageCrumbs>}
        actions={
          <div className="row-tight">
            <HelpTip placement="bottom" label="Benchmarks" text="A benchmark copies one time window of a source into Lake, Lakehouse or both, checks the copies hold the same data, then times the same searches on the source and every copy over exactly that window. The report reads at three levels and exports to PDF, CSV, Markdown and JSON." />
            <IconButton icon={Reload} aria-label="Refresh" variant="tertiary" onClick={() => void load()} />
            <Button variant="primary" leadingIcon={Plus} onClick={() => navigate('/benchmarks/new')}>New benchmark</Button>
          </div>
        }
      />
      <div className="content">
        <PageIntro id="benchmarks" />
        {error && <div className="span-12"><Alert appearance="danger" title="Could not list benchmarks">{error}</Alert></div>}
        <div className="span-12 stack-sm">
          {!rows && loading ? (
            <Spinner />
          ) : rows && rows.length === 0 ? (
            <ChunkEmpty title="No benchmarks yet" description="Pick a source and a time window, copy it into Lake and Lakehouse, and see how fast the same searches are on each.">
              <ButtonLink href="/benchmarks/new" variant="secondary">New benchmark</ButtonLink>
            </ChunkEmpty>
          ) : rows ? (
            <div className="table-scroll">
              <Table aria-label="Benchmarks" columns={columns} items={rows} visibleColumns={['name', 'source', 'window', 'copies', 'status', 'progress', 'result']} density="compact" />
            </div>
          ) : null}
        </div>
      </div>
    </>
  );
}
