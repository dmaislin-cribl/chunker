// 1.3.128: Benchmarks > Search library: your own performance searches, and edited copies of the
// built-in ones (shared/bench/benchLibrary.ts, KV bench/lib/<id>). New benchmark offers every one.
import HeaderActions from '../components/HeaderActions';
import { Alert, Breadcrumb, Breadcrumbs, Button, IconButton, Menu, PageHeader, Spinner, Table, Text, Toast, defineColumns } from '@capra/core';
import { Ellipsis, Plus, Reload } from '@capra/icons';
import { useCallback, useEffect, useState } from 'react';
import { BENCH_TESTS, type LibSearch } from '../../shared/bench/benchmark';
import { errMsg } from '../../shared/text';
import LibSearchModal, { type LibDraft } from '../components/bench/LibSearchModal';
import { ChunkEmpty, PageCrumbs } from '../components/ChunkMascot';
import PageIntro from '../components/PageIntro';
import { benchLibrary } from '../lib/benchmarks';
import { confirmDanger } from '../lib/confirm';
import { fmtTime } from '../lib/format';

type Row = { id: string; title: string; query: string; basedOn: string; updated: string; s: LibSearch };

export default function BenchLibraryPage() {
  const [list, setList] = useState<LibSearch[]>();
  const [error, setError] = useState<string>();
  const [open, setOpen] = useState<{ editing?: LibSearch; draft?: LibDraft }>();

  const load = useCallback(async () => {
    try {
      setList(await benchLibrary.list());
      setError(undefined);
    } catch (e) {
      setError(errMsg(e));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const remove = (s: LibSearch) => confirmDanger({
    title: `Delete ${s.title}?`,
    content: <Text>{`This removes "${s.title}" from the Search library. Benchmarks that already ran it keep their own copy and their results. This can't be undone.`}</Text>,
    confirmButtonText: 'Delete search',
    onConfirm: async () => {
      try {
        await benchLibrary.delete(s.id);
        Toast.success(`Deleted ${s.title}.`);
      } catch (e) {
        Toast.error(`Could not delete: ${errMsg(e)}`);
      }
      void load();
    },
  });

  const rows: Row[] = (list ?? []).map((s) => ({
    id: s.id,
    title: s.title,
    query: s.query,
    basedOn: s.basedOn ? BENCH_TESTS.find((t) => t.id === s.basedOn)?.title ?? s.basedOn : '—',
    updated: fmtTime(Math.floor(s.updatedAt / 1000), 'utc').slice(0, 16),
    s,
  }));
  const columns = defineColumns<Row>([
    {
      id: 'title', label: 'Search', allowsHiding: false, resizing: { defaultWidth: 280, minWidth: 180 },
      render: (_v, r) => <div className="stack-xs"><Text variant="body-sm-semibold">{r.title}</Text>{r.s.what && <Text variant="body-sm-normal" color="subtle">{r.s.what}</Text>}</div>,
    },
    { id: 'query', label: 'KQL', render: (v) => <span className="bench-lib-query">{String(v)}</span> },
    { id: 'basedOn', label: 'Copy of' },
    { id: 'updated', label: 'Changed (UTC)' },
  ]);

  return (
    <>
      <PageHeader
        breadcrumbs={<PageCrumbs><Breadcrumbs><Breadcrumb href="/benchmarks">Benchmarks</Breadcrumb><Breadcrumb>Search library</Breadcrumb></Breadcrumbs></PageCrumbs>}
        actions={
          <HeaderActions tight>
            <IconButton icon={Reload} aria-label="Refresh" variant="tertiary" onClick={() => void load()} />
            <Button variant="primary" leadingIcon={Plus} onClick={() => setOpen({})}>New search</Button>
          </HeaderActions>
        }
      />
      <div className="content">
        <PageIntro id="benchLibrary" />
        <div className="span-12 stack-sm">
          {error && <Alert appearance="danger" title="Could not read the library">{error}</Alert>}
          {!list && !error ? <Spinner /> : list && list.length === 0 ? (
            <ChunkEmpty title="No searches yet" description="Add the searches your team runs every day, then pick them in New benchmark beside the built-in ones.">
              <Button variant="secondary" onClick={() => setOpen({})}>New search</Button>
            </ChunkEmpty>
          ) : (
            <div className="table-scroll">
              <Table aria-label="Search library" enableColumnResize columns={columns} items={rows} visibleColumns={['title', 'query', 'basedOn', 'updated']} density="compact"
                renderActionColumn={(r: Row) => (
                  <Menu trigger={<IconButton icon={Ellipsis} aria-label={`Actions for ${r.title}`} variant="tertiary" size="sm" />}>
                    <Menu.Item label="Edit" onPress={() => setOpen({ editing: r.s })} />
                    <Menu.Item label="Duplicate" onPress={() => setOpen({ draft: { title: `${r.s.title} (copy)`, what: r.s.what, query: r.s.query, compare: r.s.compare, basedOn: r.s.basedOn } })} />
                    <Menu.Item label="Delete…" onPress={() => remove(r.s)} />
                  </Menu>
                )} />
            </div>
          )}
        </div>
      </div>
      {open && (
        <LibSearchModal {...(open.editing ? { editing: open.editing } : {})} {...(open.draft ? { draft: open.draft } : {})}
          taken={(list ?? []).map((s) => s.id)} onClose={() => setOpen(undefined)}
          onSaved={(s) => { Toast.success(`Saved ${s.title}.`); void load(); }} />
      )}
    </>
  );
}

