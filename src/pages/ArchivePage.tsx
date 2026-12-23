// Run archive (1.3.111, shared/run/archive.ts): a copy of every run deleted in the app. Run it again, put it
// back on the Runs page, download its report, save it as a template, or export and import the archive.
import HeaderActions from '../components/HeaderActions';
import {
  Alert,
  Breadcrumb,
  Breadcrumbs,
  Button,
  EMPTY_CELL_PLACEHOLDER,
  FilterToolbar,
  IconButton,
  Menu,
  Modal,
  PageHeader,
  Spinner,
  Table,
  Text,
  Toast,
  defineColumns,
} from '@capra/core';
import { Copy, Download, Ellipsis, Reload, Upload } from '@capra/icons';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Selection } from 'react-aria-components';
import { useNavigate } from 'react-router-dom';
import { archiveSettings, exportArchive, parseArchiveFile, type ArchivedRun } from '../../shared/run/archive';
import { runReport } from '../../shared/run/report';
import { errMsg } from '../../shared/text';
import type { Run, RunConfig } from '../../shared/types';
import { PageCrumbs } from '../components/ChunkMascot';
import { RunStatusPill } from '../components/common';
import HelpTip from '../components/HelpTip';
import PageIntro from '../components/PageIntro';
import SaveTemplateModal from '../components/SaveTemplateModal';
import { store } from '../lib/clients';
import { confirmDanger } from '../lib/confirm';
import { currentUser } from '../lib/env';
import { fmtNum, fmtTime } from '../lib/format';
import { runAgainState } from '../lib/templates';
import { saveFile } from '../lib/download';
import { quiet } from '../../shared/app/bestEffort';
import Empty from '../components/Empty';

type Row = { id: string; name: string; status: string; range: string; events: string; chunks: string; deleted: string; r: ArchivedRun };

function toRow(r: ArchivedRun): Row {
  const t = (s: number) => fmtTime(s, r.timeZone).slice(0, 16);
  return {
    id: r.id,
    name: r.name,
    status: r.status,
    range: `${t(r.earliest)} to ${t(r.latest)}`,
    events: r.events !== undefined ? fmtNum(r.events) : EMPTY_CELL_PLACEHOLDER,
    chunks: fmtNum(r.chunks),
    deleted: `${fmtTime(Math.floor(r.archivedAt / 1000), r.timeZone).slice(0, 16)}${r.archivedBy ? ` by ${r.archivedBy}` : ''}${r.why === 'imported' ? ' (imported)' : ''}`,
    r,
  };
}

const download = (name: string, text: string, type: string) => saveFile(name, text, type);

const safeName = (s: string) => s.replace(/[^A-Za-z0-9_.-]+/g, '_').slice(0, 60) || 'run';

export default function ArchivePage() {
  const navigate = useNavigate();
  const [rows, setRows] = useState<Row[]>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [text, setText] = useState('');
  const [selected, setSelected] = useState<Selection>(new Set());
  const [busy, setBusy] = useState<string>();
  const [limits, setLimits] = useState<{ enabled: boolean; keep: number; days: number }>();
  const [template, setTemplate] = useState<RunConfig>();
  const [importing, setImporting] = useState<{ runs: Run[]; problems: string[]; name: string }>();
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(undefined);
    try {
      const [list, settings] = await Promise.all([store.archived(), store.settings()]);
      setRows(list.map(toRow));
      setLimits(archiveSettings(settings));
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const shown = useMemo(() => {
    const q = text.trim().toLowerCase();
    return (rows ?? []).filter((r) => !q || r.name.toLowerCase().includes(q) || r.id.includes(q) || (r.r.query ?? '').toLowerCase().includes(q));
  }, [rows, text]);
  const selectedIds = (): string[] => (selected === 'all' ? shown.map((r) => r.id) : [...selected].map(String));

  async function full(id: string): Promise<Run | undefined> {
    try {
      const run = await store.getArchived(id);
      if (!run) Toast.error('That run is no longer in the archive.');
      return run;
    } catch (e) {
      Toast.error(`Could not read the archived run: ${errMsg(e)}`);
      return undefined;
    }
  }

  async function runAgain(id: string) {
    const run = await full(id);
    if (run) navigate('/runs/new', { state: runAgainState(run) });
  }

  async function report(id: string) {
    const run = await full(id);
    if (run) download(`${safeName(run.config.name)}-report.md`, runReport(run), 'text/markdown');
  }

  async function saveTemplate(id: string) {
    const run = await full(id);
    if (run) setTemplate(run.config);
  }

  const restore = (r: ArchivedRun) =>
    confirmDanger({
      title: `Put "${r.name}" back on the Runs page?`,
      content: 'It comes back as it ended, and nothing starts by itself: no chunks, retries, cleanups or alerts. A run deleted while it was still going comes back as canceled, so Retry picks up its unfinished chunks. It leaves the archive; deleting it again archives it again.',
      confirmButtonText: 'Restore',
      onConfirm: async () => {
        try {
          const back = await store.restoreArchived(r.id, { by: (await currentUser()) ?? undefined });
          Toast.success(`Restored "${back.config.name}".`);
          navigate(`/runs/${back.id}`);
        } catch (e) {
          Toast.error(`Could not restore: ${errMsg(e)}`);
          await load();
        }
      },
    });

  const forget = (ids: string[]) =>
    confirmDanger({
      title: ids.length === 1 ? 'Delete this run from the archive?' : `Delete ${ids.length} runs from the archive?`,
      content: 'Only the archived copies are deleted. Export them first to keep a backup. This can\'t be undone.',
      confirmButtonText: ids.length === 1 ? 'Delete copy' : `Delete ${ids.length} copies`,
      onConfirm: async () => {
        let n = 0;
        for (const id of ids) {
          try {
            await store.deleteArchived(id);
            n++;
          } catch (e) {
            Toast.error(`Could not delete ${id}: ${errMsg(e)}`);
          }
        }
        if (n) Toast.success(`Deleted ${n} archived ${n === 1 ? 'run' : 'runs'}.`);
        setSelected(new Set());
        await load();
      },
    });

  async function doExport(ids: string[]) {
    setBusy('export');
    try {
      const runs: Run[] = [];
      for (const id of ids) {
        const run = await store.getArchived(id).catch(quiet('ArchivePage'));
        if (run) runs.push(run);
      }
      if (!runs.length) {
        Toast.error('Nothing to export.');
        return;
      }
      const day = new Date().toISOString().slice(0, 10);
      download(`chunker-run-archive-${day}.json`, JSON.stringify(exportArchive(runs, Date.now())), 'application/json');
      Toast.success(`Exported ${runs.length} ${runs.length === 1 ? 'run' : 'runs'}${runs.length < ids.length ? ` (${ids.length - runs.length} could not be read)` : ''}.`);
    } finally {
      setBusy(undefined);
    }
  }

  async function pickFile(f: File | undefined) {
    if (!f) return;
    try {
      const parsed = parseArchiveFile(await f.text());
      if (!parsed.runs.length) Toast.error(parsed.problems[0] ?? 'Nothing to import.');
      else setImporting({ ...parsed, name: f.name });
    } catch (e) {
      Toast.error(`Could not read ${f.name}: ${errMsg(e)}`);
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function doImport() {
    if (!importing) return;
    setBusy('import');
    const by = (await currentUser()) ?? undefined;
    let n = 0;
    const failed: string[] = [];
    for (const run of importing.runs) {
      try {
        await store.archiveRun(run, { by, why: 'imported' });
        n++;
      } catch (e) {
        failed.push(`"${run.config.name}": ${errMsg(e)}`);
      }
    }
    await store.pruneArchive().catch(quiet('ArchivePage', 0));
    setBusy(undefined);
    setImporting(undefined);
    if (n) Toast.success(`Imported ${n} ${n === 1 ? 'run' : 'runs'} into the archive.`);
    if (failed.length) Toast.error(`Not imported: ${failed.join('; ')}`);
    await load();
  }

  const columns = defineColumns<Row>([
    { id: 'name', label: 'Run', allowsHiding: false },
    { id: 'status', label: 'Ended as', render: (_v, r) => <RunStatusPill status={r.r.status} /> },
    { id: 'range', label: 'Time range' },
    { id: 'events', label: 'Events' },
    { id: 'chunks', label: 'Chunks' },
    { id: 'deleted', label: 'Archived' },
  ]);

  const ids = selectedIds();
  const limitText = limits ? (limits.enabled ? `Keeps a copy of each run deleted in the app: the newest ${fmtNum(limits.keep)}, for ${limits.days} days (Settings > Run archive).` : 'Turned off in Settings > Run archive: deleted runs are not kept. Copies already here stay.') : '';

  return (
    <>
      <PageHeader
        breadcrumbs={<PageCrumbs><Breadcrumbs><Breadcrumb href="/">Runs</Breadcrumb><Breadcrumb>Archive</Breadcrumb></Breadcrumbs></PageCrumbs>}
        actions={
          <HeaderActions tight>
            <HelpTip placement="bottom" label="Run archive" text="A copy of every run deleted in the app: its settings, time range, chunks, counts, errors, Stream setup and activity (no events). Run it again, restore it, download its report, or save it as a template. Export writes a file you can keep outside Cribl or import in another organization." />
            <IconButton icon={Reload} aria-label="Refresh" variant="tertiary" onClick={() => void load()} />
            <Button variant="secondary" leadingIcon={Upload} onClick={() => fileRef.current?.click()}>Import</Button>
            <Button variant="secondary" leadingIcon={Download} pending={busy === 'export'} disabled={!rows?.length} onClick={() => void doExport(shown.map((r) => r.id))}>Export</Button>
            <input ref={fileRef} type="file" accept=".json,application/json" hidden aria-hidden="true" tabIndex={-1} onChange={(e) => void pickFile(e.target.files?.[0])} />
          </HeaderActions>
        }
      />
      <div className="content">
        <PageIntro id="archive" />
        {error && <div className="span-12"><Alert appearance="danger" title="Could not list the archive">{error}</Alert></div>}
        {limits && !limits.enabled && <div className="span-12"><Alert appearance="warning" layout="inline" title="The run archive is off">{limitText}</Alert></div>}
        <div className="span-12 stack-sm">
          {!rows && loading ? (
            <Spinner title="Loading the archive" />
          ) : rows && rows.length === 0 ? (
            <Empty illustration="EmptyFolder" title="No archived runs yet" description="When you delete a run, a copy is kept here so you can run it again or put it back. Import adds runs from an archive file." />
          ) : rows ? (
            <>
              <FilterToolbar
                selectedKeys={selected}
                renderBulkEditText={() => <Text>{`${fmtNum(ids.length)} of ${fmtNum(shown.length)} archived runs selected`}</Text>}
                renderBulkEditActions={() => (
                  <div className="row-tight">
                    <Button size="sm" variant="secondary" leadingIcon={Download} pending={busy === 'export'} onClick={() => void doExport(ids)}>Export</Button>
                    <Button size="sm" appearance="danger" onClick={() => forget(ids)}>Delete from archive</Button>
                    <Button size="sm" variant="tertiary" onClick={() => setSelected(new Set())}>Cancel</Button>
                  </div>
                )}
                filterInputProps={{ label: 'Filter archived runs', placeholder: 'Filter by name, id or query', value: text, onChange: setText }}
              />
              <div className="table-scroll">
                <Table
                  aria-label="Archived runs"
                  columns={columns}
                  items={shown}
                  visibleColumns={['name', 'status', 'range', 'events', 'chunks', 'deleted']}
                  selectionMode="multiple"
                  selectedKeys={selected}
                  onSelectionChange={setSelected}
                  density="compact"
                  renderActionColumn={(r) => (
                    <div className="row-tight">
                      <Button size="sm" variant="tertiary" leadingIcon={Copy} onClick={() => void runAgain(r.id)}>Run again</Button>
                      <Menu trigger={<IconButton size="sm" variant="tertiary" icon={Ellipsis} aria-label={`More for ${r.name}`} />}>
                        <Menu.Item label="Restore to Runs" onPress={() => restore(r.r)} />
                        <Menu.Item label="Download report (Markdown)" onPress={() => void report(r.id)} />
                        <Menu.Item label="Save as template" onPress={() => void saveTemplate(r.id)} />
                        <Menu.Item label="Export" onPress={() => void doExport([r.id])} />
                        <Menu.Item label="Delete from archive" onPress={() => forget([r.id])} />
                      </Menu>
                    </div>
                  )}
                />
              </div>
              {!shown.length && <Text color="subtle">No archived runs match this filter.</Text>}
              {limits?.enabled && <Text variant="body-sm-normal" color="subtle">{limitText} Runs a schedule or a continuous copy removes are not archived.</Text>}
            </>
          ) : null}
        </div>
      </div>
      {template && <SaveTemplateModal isOpen config={template} onClose={() => setTemplate(undefined)} />}
      <Modal
        isOpen={!!importing}
        size="md"
        title="Import into the archive"
        onIsOpenChange={(o) => !o && busy !== 'import' && setImporting(undefined)}
        onClose={() => setImporting(undefined)}
        footer={
          <Modal.FooterActions>
            <Button variant="tertiary" onClick={() => setImporting(undefined)} disabled={busy === 'import'}>Cancel</Button>
            <Button variant="primary" pending={busy === 'import'} onClick={() => void doImport()}>{`Import ${importing?.runs.length ?? 0}`}</Button>
          </Modal.FooterActions>
        }
      >
        <div className="stack-sm">
          <Text>{`${importing?.name}: ${fmtNum(importing?.runs.length ?? 0)} ${importing?.runs.length === 1 ? 'run' : 'runs'}. They go into the archive, not the Runs page, and nothing runs. An archived copy with the same id is replaced. Restore or Run again each one when you want it.`}</Text>
          {!!importing?.problems.length && <Alert appearance="warning" layout="inline" title={`Skipped ${importing.problems.length}`}>{importing.problems.slice(0, 5).join(' ')}</Alert>}
          <Text variant="body-sm-normal" color="subtle">Datasets, Destinations and Worker Groups the runs use must exist here before you run them again.</Text>
        </div>
      </Modal>
    </>
  );
}
