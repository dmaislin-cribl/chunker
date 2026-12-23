import { Alert, BooleanPillter, Breadcrumb, Breadcrumbs, Button, FilterToolbar, IconButton, Link, Menu, PageHeader, Pill, Table, Text, defineColumns, Spinner } from '@capra/core';
import type { Selection } from 'react-aria-components';
import { MAX_SUMMARY } from '../../shared/sources/datasetSummary';
import { fmtNum } from '../lib/format';
import { WithHelp } from '../components/HelpTip';
import { PageCrumbs } from '../components/ChunkMascot';
import PageIntro from '../components/PageIntro';
import { Bolt, Ellipsis, Lakehouse, PartitionOutlined, Reload, Table as TableIcon, Trash } from '@capra/icons';
import { MAX_ACCEL_DATASETS } from '../../shared/sources/acceleration';
import { partitionAdvice, partitionLabel } from '../../shared/sources/partitions';
import { datasetKind, kindCounts } from '../../shared/sources/datasetKinds';
import { repartitionState } from '../lib/templates';
import { useDatasetDelete } from '../components/DeleteDatasetModal';
import DuplicateDatasetModal from '../components/dataset/DuplicateDatasetModal';
import { editability } from '../../shared/sources/datasets';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { SearchDataset } from '../../shared/api';
import { kqlString } from '../../shared/plan/query';

import { listedDataset } from '../../shared/ids';
import { usePolled } from '../lib/hooks';
import type { NewRunState } from './NewRunPage';
import { useTableView } from '../lib/tableView';
import HelpTip from '../components/HelpTip';
import CreateEngineModal from '../components/CreateEngineModal';
import { shownInPreview } from '../lib/preview';
import { reads } from '../lib/criblData';
import Empty from '../components/Empty';

type Row = {
  id: string;
  kind: string;
  type: string;
  provider: string;
  description: string;
  migratable: boolean;
  partitions: string;
  coarse: boolean;
};

/** Where a dataset lives or what it calls (shared/sources/datasetKinds.ts). */
export const kindOf = (d: SearchDataset): string => datasetKind(d);

/** Navigation state that opens New run as a migration of `datasetId` into a Lakehouse dataset. */
export function migrateState(datasetId: string): NewRunState {
  return {
    name: `Migrate ${datasetId} to Lakehouse`,
    query: `dataset=${kqlString(datasetId)}`,
    exportTo: { kind: 'search', datasetId: '' },
  };
}

const columns = defineColumns<Row>([
  { id: 'id', label: 'Dataset', allowsHiding: false, allowsSorting: true, render: (v) => <Link href={`/explore/${encodeURIComponent(String(v))}`}>{String(v)}</Link> },
  { id: 'kind', label: 'Kind', allowsSorting: true, render: (v, r) => (r.provider ? <div className="stack-xs"><span>{String(v)}</span><Text variant="body-sm-normal" color="subtle">provider {r.provider}</Text></div> : String(v)) },
  { id: 'type', label: 'Type', allowsSorting: true },
  { id: 'partitions', label: 'Partitions', allowsSorting: true, render: (v, r) => (r.coarse ? <Pill appearance="warning">{String(v)}</Pill> : String(v)) },
  { id: 'description', label: 'Description', allowsSorting: true },
]);

const duplicable = (ds: SearchDataset) => {
  const e = editability(ds);
  return e.ok && e.duplicable;
};

export default function ExplorePage() {
  const navigate = useNavigate();
  const { data, error, loading, refresh } = usePolled(() => reads.searchDatasets(true), 60_000);
  const del = useDatasetDelete(() => void refresh());
  const [duplicate, setDuplicate] = useState<string>();

  const rows: Row[] = useMemo(
    () =>
      (data ?? [])
        .filter((d) => listedDataset(d.id) && shownInPreview(d.id))
        .map((d) => ({
          id: d.id,
          kind: kindOf(d),
          provider: d.type === 'api_http' && d.provider ? d.provider : '',
          type: d.view ? 'view' : d.type ?? '—',
          // A Dataset view without a description shows its query, as Cribl Search's Dataset Views list does.
          description: d.description || (d.view && d.query ? d.query : '—'),
          migratable: d.migratable,
          ...(() => { const a = partitionAdvice(d); return { partitions: partitionLabel(a) || '—', coarse: a.coarse }; })(),
        })),
    [data],
  );
  const [kind, setKind] = useState('all');
  const [engineOpen, setEngineOpen] = useState(false);
  // 1.3.137: select datasets, then Summarize (Dataset summary page).
  const [selected, setSelected] = useState<Selection>(new Set());
  const kindRows = useMemo(() => (kind === 'all' ? rows : rows.filter((r) => r.kind === kind)), [rows, kind]);
  const view = useTableView(kindRows, {
    text: (r) => `${r.id} ${r.kind} ${r.type} ${r.provider} ${r.description}`,
    initialSort: { column: 'id', direction: 'ascending' },
  });
  const picked = (): string[] => (selected === 'all' ? view.items.map((r) => r.id) : rows.filter((r) => selected.has(r.id)).map((r) => r.id));
  const pills = [{ id: 'all', label: 'All', count: rows.length }, ...kindCounts(data ?? []).map(({ kind: k }) => ({ id: k, label: k, count: rows.filter((r) => r.kind === k).length })).filter((p) => p.count > 0)];

  return (
    <>
      <PageHeader
        breadcrumbs={<PageCrumbs><Breadcrumbs><Breadcrumb>Datasets</Breadcrumb></Breadcrumbs></PageCrumbs>}
        actions={<div className="row-tight"><HelpTip placement="bottom" label="Datasets" text="Every Search dataset and Dataset view you can read. Open one to see its fields, summarize or search it, or set up Dataset Intelligence. Lake and S3 datasets can be migrated to Lakehouse. Sources partitioned by day can be re-partitioned by hour into a Lake dataset." /><Button size="sm" variant="secondary" leadingIcon={Lakehouse} onClick={() => setEngineOpen(true)}>New engine</Button><IconButton icon={Reload} aria-label="Refresh" variant="tertiary" onClick={() => void refresh()} /></div>}
      />
      <CreateEngineModal isOpen={engineOpen} onClose={() => setEngineOpen(false)} />
      {del.modal}
      {duplicate && <DuplicateDatasetModal id={duplicate} existing={(data ?? []).map((d) => d.id)} onClose={() => setDuplicate(undefined)} />}
      <div className="content">
        {error && <div className="span-12"><Alert appearance="danger" title="Could not list Search datasets">{error}</Alert></div>}
        <PageIntro id="datasets" />
        <div className="span-12">
          {!loading && !error && rows.length === 0 ? (
            <Empty illustration="EmptyFolder" title="No datasets" description="You don't have read access to any Search datasets." />
          ) : loading && !data ? (
            <Spinner title="Loading" />
          ) : (
            <div className="stack-sm">
              <FilterToolbar
                selectedKeys={selected}
                renderBulkEditText={() => <Text>{`${fmtNum(picked().length)} of ${fmtNum(rows.length)} datasets selected`}</Text>}
                renderBulkEditActions={() => (
                  <div className="row-tight">
                    <WithHelp label="Summarize" help={`First and last event, events, objects, size as stored, per object and per day, newest file written, retention and location for each selected dataset (up to ${MAX_SUMMARY}), with totals and a CSV. It lists files without reading events; an exact count is a separate choice there.`}>
                      <Button size="sm" variant="secondary" leadingIcon={TableIcon} disabled={!picked().length || picked().length > MAX_SUMMARY}
                        onClick={() => navigate(`/explore/summary?ids=${encodeURIComponent(picked().join(','))}`)}>
                        {picked().length > MAX_SUMMARY ? `Summarize (up to ${MAX_SUMMARY})` : 'Summarize'}
                      </Button>
                    </WithHelp>
                    {(() => {
                      // 1.3.141: Lakehouse datasets and views among the selected: rank their fields to accelerate.
                      const lh = picked().filter((id) => { const d = data?.find((x) => x.id === id); return !!d && (d.lakehouse || !!d.view); });
                      return (
                        <WithHelp label="Fields to accelerate" help={`Ranks the fields of the selected Lakehouse datasets and Dataset views over them (up to ${MAX_ACCEL_DATASETS}) from the best candidate to accelerate to the worst, from a sample and Search history. Nothing changes until you choose Accelerate these… and confirm.`}>
                          <Button size="sm" variant="secondary" leadingIcon={Bolt} disabled={!lh.length || lh.length > MAX_ACCEL_DATASETS} data-accelerate-bulk
                            onClick={() => navigate(`/explore/accelerate?ids=${encodeURIComponent(lh.join(','))}`)}>
                            {lh.length > MAX_ACCEL_DATASETS ? `Fields to accelerate (up to ${MAX_ACCEL_DATASETS})` : 'Fields to accelerate'}
                          </Button>
                        </WithHelp>
                      );
                    })()}
                    <Button size="sm" variant="tertiary" onClick={() => setSelected(new Set())}>Cancel</Button>
                  </div>
                )}
                filterInputProps={{ label: 'Filter datasets', placeholder: 'Filter datasets', value: view.filter, onChange: view.setFilter }}
                renderActions={() => (
                  <div className="row-tight">
                    {pills.filter((p) => p.id === 'all' || p.count > 0).map((p) => (
                      <BooleanPillter key={p.id} label={`${p.label} (${fmtNum(p.count)})`} checked={kind === p.id} onPress={() => setKind(p.id)} />
                    ))}
                  </div>
                )}
              />
              {view.items.length === 0 ? (
                <Empty illustration="EmptyFolder" title="No datasets match" description="Change the filter or choose All." />
              ) : (
              <div className="table-scroll">
                <Table
                  aria-label="Search datasets"
                  columns={columns}
                  items={view.items}
                  sortDescriptor={view.sortDescriptor}
                  onSortChange={view.onSortChange}
                  visibleColumns={['id', 'kind', 'type', 'partitions', 'description']}
                  density="compact"
                  selectionMode="multiple"
                  selectedKeys={selected}
                  onSelectionChange={setSelected}
                  renderActionColumn={(r) => {
                    const ds = data?.find((d) => d.id === r.id);
                    const can = ds ? del.check(ds) : undefined;
                    return (
                      // Two fixed slots on one line, so every row's buttons line up whichever ones it has.
                      <div className="table-actions">
                        <span className="table-actions-main">
                          {r.coarse ? (
                            <Button size="sm" variant="tertiary" leadingIcon={PartitionOutlined} onClick={() => navigate('/runs/new', { state: repartitionState(r.id) })}>
                              Re-partition by hour
                            </Button>
                          ) : r.migratable && (
                            <Button size="sm" variant="tertiary" leadingIcon={Lakehouse} onClick={() => navigate('/runs/new', { state: migrateState(r.id) })}>
                              Migrate to Lakehouse
                            </Button>
                          )}
                        </span>
                        <span className="table-actions-icon">
                          {ds && !ds.view && (
                            // The row takes pointer presses for selection; keep them for the menu's button.
                            <span onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
                            <Menu trigger={<IconButton icon={Ellipsis} size="sm" variant="tertiary" aria-label={`More for ${r.id}`} />}>
                              {[
                                <Menu.Item key="settings" label="Settings" onPress={() => navigate(`/explore/${encodeURIComponent(r.id)}/settings`)} />,
                                ...(duplicable(ds) ? [<Menu.Item key="duplicate" label="Duplicate as…" onPress={() => setDuplicate(r.id)} />] : []),
                              ]}
                            </Menu>
                            </span>
                          )}
                          {ds && can?.ok && (
                            <IconButton icon={Trash} size="sm" variant="tertiary" aria-label={`Delete dataset ${r.id}`} onClick={() => void del.ask(ds)} />
                          )}
                          {can && !can.ok && can.inUse && (
                            <span title={can.reason}><Pill variant="muted" appearance="warning" inline>In use</Pill></span>
                          )}
                        </span>
                      </div>
                    );
                  }}
                />
              </div>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
