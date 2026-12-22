// 1.3.134 Compare runs (/runs/compare?ids=a,b): two to four runs side by side, outcome, speed and the
// settings that differ (shared/run/compareRuns.ts). Read-only. Tables page template.
import { Alert, Breadcrumb, Breadcrumbs, Checkbox, Link, PageHeader, Spinner, Table, Text, defineColumns } from '@capra/core';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { compareHeadline, compareRuns, MAX_COMPARE, type CompareRow } from '../../shared/run/compareRuns';
import type { Run } from '../../shared/types';
import { PageCrumbs } from '../components/ChunkMascot';
import PageIntro from '../components/PageIntro';
import { store } from '../lib/clients';
import { usePolled } from '../lib/hooks';
import { quiet } from '../../shared/app/bestEffort';

type RunKey = 'r0' | 'r1' | 'r2' | 'r3';
type Row = { id: string; section: string; label: string; differs: string; row: CompareRow; r0?: string; r1?: string; r2?: string; r3?: string };

export default function CompareRunsPage() {
  const [params] = useSearchParams();
  const ids = useMemo(() => [...new Set((params.get('ids') ?? '').split(',').map((x) => x.trim()).filter(Boolean))].slice(0, MAX_COMPARE), [params]);
  const [onlyDiff, setOnlyDiff] = useState(false);
  const { data, error, loading } = usePolled(async () => (await Promise.all(ids.map((id) => store.getRun(id).catch(quiet('CompareRunsPage'))))).filter((r): r is Run => !!r), 30_000, [ids.join(',')]);
  const runs = data ?? [];
  const now = Date.now();
  const rows = useMemo(() => (runs.length ? compareRuns(runs, now) : []), [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = rows.filter((r) => !onlyDiff || r.differs || r.section !== 'Settings');

  const columns = defineColumns<Row>([
    { id: 'section', label: 'Part' },
    { id: 'label', label: 'What', allowsHiding: false },
    ...runs.map((r, i) => ({ id: `r${i}` as RunKey, label: r.config.name, render: (_v: unknown, row: Row) => <Text variant={row.row.best === i ? 'body-sm-semibold' : 'body-sm-normal'}>{`${row.row.values[i]}${row.row.best === i ? ' (best)' : ''}`}</Text> })),
    { id: 'differs', label: 'Differs' },
  ]);
  const items: Row[] = shown.map((r) => ({ id: `${r.section}:${r.label}`, section: r.section, label: r.label, differs: r.differs ? 'Yes' : '', row: r, ...Object.fromEntries(r.values.map((v, i) => [`r${i}`, v])) }));

  return (
    <>
      <PageHeader breadcrumbs={<PageCrumbs><Breadcrumbs><Breadcrumb href="/">Runs</Breadcrumb><Breadcrumb>Compare runs</Breadcrumb></Breadcrumbs></PageCrumbs>} />
      <div className="content">
        <PageIntro id="compareRuns" />
        <div className="span-12 stack-md">
          {ids.length < 2 && <Alert appearance="info" layout="inline" title="Pick two to four runs to compare">On Runs, select them and choose Compare.</Alert>}
          {error && <Alert appearance="danger" layout="inline" title="Could not read the runs">{error}</Alert>}
          {loading && !data ? <Spinner title="Reading the runs" /> : null}
          {data && runs.length < ids.length && <Alert appearance="warning" layout="inline" title={`${ids.length - runs.length} of the runs no longer exist`}>Deleted runs are on the Runs page's Archive.</Alert>}
          {runs.length >= 2 && (
            <>
              <Text>{compareHeadline(runs, rows, now)}</Text>
              <div className="row-tight">
                {runs.map((r) => <Link key={r.id} href={`/runs/${r.id}`}>{`Open ${r.config.name}`}</Link>)}
              </div>
              <Checkbox checked={onlyDiff} onChange={(e) => setOnlyDiff(e.target.checked)}>Only settings that differ</Checkbox>
              <div className="table-scroll">
                <Table aria-label="Runs compared" columns={columns} items={items} visibleColumns={['section', 'label', ...runs.map((_, i) => `r${i}` as RunKey), 'differs']} density="compact" />
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}
