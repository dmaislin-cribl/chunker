import {
  Alert,
  Breadcrumb,
  Breadcrumbs,
  Button,
  ButtonLink,
  IconButton,
  Link,
  Modal,
  PageHeader,
  Pill,
  Spinner,
  Table,
  Text,
  Toast,
  defineColumns,
} from '@capra/core';
import { Plus, Reload, Trash } from '@capra/icons';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { canSkip, copyTarget, describeCopy, isCopy, skipWindow, windowLabel, type CopySpec, type CopyWindowRecord } from '../../shared/copies';
import { lastGoodEnd, type Schedule } from '../../shared/schedules';
import type { Run } from '../../shared/types';
import { leafChunks } from '../../shared/chunking';
import { ChunkEmpty, PageCrumbs } from '../components/ChunkMascot';
import CopyModal from '../components/CopyModal';
import HelpTip from '../components/HelpTip';
import { store } from '../lib/clients';
import { confirmDanger, confirmWarning } from '../lib/confirm';
import { currentUser } from '../lib/env';
import { fmtNum, fmtTime } from '../lib/format';
import { useAppState } from '../lib/hooks';

type Copy = Schedule & { copy: CopySpec };
type State = 'Copying' | 'Copying the past' | 'Starting' | 'Up to date' | 'Behind' | 'Paused' | 'Paused after an error';

type Row = {
  id: string;
  name: string;
  every: string;
  until: string;
  waiting: number;
  state: State;
  last: string;
  c: Copy;
  run?: Pick<Run, 'id' | 'status'> & { done?: number; total?: number };
};

const STATE_APPEARANCE: Record<State, 'success' | 'default' | 'info' | 'warning' | 'danger'> = {
  Copying: 'info',
  'Copying the past': 'info',
  Starting: 'default',
  'Up to date': 'success',
  Behind: 'warning',
  Paused: 'default',
  'Paused after an error': 'danger',
};

const RECORD_TEXT: Record<CopyWindowRecord['status'], string> = {
  running: 'Copying',
  paused: 'Paused',
  completed: 'Copied',
  completed_with_errors: 'Partly copied (copied again)',
  failed: 'Failed (copied again)',
  canceled: 'Stopped (copied again)',
  skipped: 'Skipped',
  waiting_to_send: 'Copying',
  sending: 'Copying',
} as Record<CopyWindowRecord['status'], string>;

const FINISHED = new Set(['completed', 'completed_with_errors', 'failed', 'canceled']);

/** The copy as its next check will see it: a run that finished since moves the mark now (display only). */
function seenNow(c: Copy, r: Run | undefined): Copy {
  if (!r || r.id !== c.copy.runId || !FINISHED.has(r.status)) return c;
  const until = Math.max(c.copy.copiedUntil, lastGoodEnd(r) ?? r.config.earliest);
  const history = c.copy.history.map((h) => (h.runId === r.id ? { ...h, status: r.status } : h));
  return { ...c, copy: { ...c.copy, copiedUntil: until, backfill: false, history } };
}

function toRow(c: Copy, run: Row['run'], nowSec: number): Row {
  const tz = c.config.timeZone;
  const waiting = Math.max(0, Math.round((copyTarget(c.copy, nowSec) - c.copy.copiedUntil) / c.copy.windowSeconds));
  const inFlight = !!run && run.id === c.copy.runId && ['running', 'paused', 'waiting_to_send', 'sending'].includes(run.status);
  // Behind only once it has kept up (as for the alert): a new copy copying its past isn't behind.
  const keptUp = c.copy.history.some((h) => !h.backfill && h.status === 'completed');
  const backfilling = c.copy.backfill || (inFlight && !!c.copy.history[0]?.backfill);
  const state: State = !c.enabled ? (c.lastError ? 'Paused after an error' : 'Paused')
    : backfilling ? 'Copying the past'
    : inFlight ? 'Copying'
    : !keptUp && waiting > 0 ? 'Starting'
    : waiting > c.copy.behindAlertWindows && c.copy.behindAlertWindows > 0 ? 'Behind' : 'Up to date';
  const lastRec = c.copy.history[0];
  return {
    id: c.id,
    name: c.name,
    every: windowLabel(c.copy.windowSeconds),
    until: fmtTime(c.copy.copiedUntil, tz).slice(0, 16),
    waiting,
    state,
    last: lastRec
      ? `${fmtTime(lastRec.earliest, tz).slice(0, 16)}: ${RECORD_TEXT[lastRec.status] ?? lastRec.status}${inFlight && run?.total ? ` (${fmtNum(run.done ?? 0)} of ${fmtNum(run.total)} chunks)` : ''}`
      : 'Nothing copied yet',
    c,
    run,
  };
}

/**
 * Copies page (1.3.88): every Keep a copy, how far it has copied, what is waiting, and its windows.
 * Pause, resume, skip a window, edit or delete (the copied data always stays).
 */
export default function CopiesPage() {
  const navigate = useNavigate();
  const { settings } = useAppState();
  const [rows, setRows] = useState<Row[]>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [edit, setEdit] = useState<Copy>();
  const [open, setOpen] = useState<string>();

  const load = useCallback(async () => {
    setLoading(true);
    setError(undefined);
    try {
      const copies = (await store.schedules()).filter(isCopy);
      const runs = await Promise.all(copies.map((c) => (c.copy.runId ? store.getRun(c.copy.runId).catch(() => undefined) : Promise.resolve(undefined))));
      const now = Date.now() / 1000;
      setRows(copies.map((c, i) => {
        const r = runs[i];
        const leaves = r ? leafChunks(r.chunks) : [];
        return toRow(seenNow(c, r), r ? { id: r.id, status: r.status, done: leaves.filter((x) => x.status === 'completed').length, total: leaves.length } : undefined, now);
      }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 30_000);
    return () => clearInterval(t);
  }, [load]);

  async function save(next: Copy, prev: Copy, message: string) {
    try {
      await store.saveSchedule({ ...next, updatedAt: Date.now() }, prev);
      Toast.success(message);
    } catch (e) {
      Toast.error(`Could not update "${prev.name}": ${e instanceof Error ? e.message : String(e)}`);
    }
    await load();
  }

  const pause = (c: Copy) => void save({ ...c, enabled: false }, c, `"${c.name}" is paused. A window being copied finishes; nothing new starts.`);
  const resume = (c: Copy) => void save({ ...c, enabled: true, lastError: undefined, nextAt: Math.floor(Date.now() / 1000) }, c, `"${c.name}" is on. It catches up from ${fmtTime(c.copy.copiedUntil, c.config.timeZone).slice(0, 16)} within a minute.`);

  const skip = (r: Row) => {
    const { c } = r;
    const tz = c.config.timeZone;
    confirmWarning({
      title: `Skip a window of "${c.name}"?`,
      content: `The window ${fmtTime(c.copy.copiedUntil, tz).slice(0, 16)} to ${fmtTime(c.copy.copiedUntil + c.copy.windowSeconds, tz).slice(0, 16)} is not copied, and copying goes on from its end. Use this only for a window that can't be copied (a query that fails on its data). It is recorded in the copy's history.`,
      confirmButtonText: 'Skip this window',
      onConfirm: async () => {
        const fresh = (await store.getSchedule(c.id)) as Copy | undefined;
        if (!fresh || !isCopy(fresh)) return;
        const last = fresh.copy.runId ? await store.getRun(fresh.copy.runId).catch(() => undefined) : undefined;
        if (!canSkip(fresh, last)) return void Toast.error('A window is being copied right now. Skip once it has finished.');
        await save(skipWindow(fresh, Date.now(), await currentUser()), fresh, `Skipped one window of "${c.name}".`);
      },
    });
  };

  const remove = (c: Copy) =>
    confirmDanger({
      title: `Delete copy "${c.name}"?`,
      content: `No more windows are copied. Everything it already copied stays in ${c.config.export?.datasetId ?? 'its dataset'}, and so do its runs. This can't be undone.`,
      confirmButtonText: 'Delete copy',
      onConfirm: async () => {
        try {
          await store.deleteSchedule(c.id);
          Toast.success(`Deleted copy "${c.name}". Its data stays.`);
        } catch (e) {
          Toast.error(`Could not delete "${c.name}": ${e instanceof Error ? e.message : String(e)}`);
        }
        await load();
      },
    });

  const columns = defineColumns<Row>([
    { id: 'name', label: 'Copy', allowsHiding: false, render: (v, r) => <Link as="button" type="button" onClick={() => setOpen(r.id)}>{String(v)}</Link> },
    { id: 'every', label: 'Window' },
    { id: 'state', label: 'Status', render: (v) => <Pill appearance={STATE_APPEARANCE[v as State]}>{String(v)}</Pill> },
    { id: 'until', label: 'Copied up to' },
    { id: 'waiting', label: 'Windows waiting', render: (v) => fmtNum(Number(v)) },
    { id: 'last', label: 'Last window', render: (v, r) => (r.c.copy.runId ? <Link href={`/runs/${r.c.copy.runId}`}>{String(v)}</Link> : String(v)) },
  ]);

  const shown = rows?.find((r) => r.id === open);
  const errored = rows?.filter((r) => r.c.lastError && !r.c.enabled) ?? [];

  return (
    <>
      <PageHeader
        breadcrumbs={<PageCrumbs><Breadcrumbs><Breadcrumb>Copies</Breadcrumb></Breadcrumbs></PageCrumbs>}
        actions={
          <div className="row-tight">
            <HelpTip placement="bottom" label="Copies" text="A copy keeps a Lake or Lakehouse dataset copied from another, one window (an hour by default) at a time, once each window is complete. The copied-up-to mark moves only past windows that were copied in full, so a failed window is copied again." />
            <IconButton icon={Reload} aria-label="Refresh" variant="tertiary" onClick={() => void load()} />
            <Button variant="primary" leadingIcon={Plus} onClick={() => navigate('/runs/new', { state: { template: 'copy' } })}>New copy</Button>
          </div>
        }
      />
      <div className="content">
        <div className="span-12">
          <Text variant="body-sm-normal" color="subtle">
            Cribl checks each copy every minute while windows are waiting, and once a window is complete otherwise. Each check starts one small run, one search per window; a copy keeps its newest 48 runs and deletes older finished ones (never the copied data).
          </Text>
        </div>
        {error && <div className="span-12"><Alert appearance="danger" title="Could not list copies">{error}</Alert></div>}
        {errored.map((r) => (
          <div className="span-12" key={r.id}>
            <Alert appearance="danger" layout="inline" title={`"${r.name}" was paused`} action={{ label: 'Resume', onClick: () => resume(r.c) }}>{r.c.lastError}</Alert>
          </div>
        ))}
        <div className="span-12 stack-sm">
          {!rows && loading ? (
            <Spinner />
          ) : rows && rows.length === 0 ? (
            <ChunkEmpty title="No copies yet" description="In New run, pick the goal Keep a copy, choose the source and the Lake or Lakehouse dataset to copy into, then Start copy….">
              <ButtonLink href="/runs/new" variant="secondary">New run</ButtonLink>
            </ChunkEmpty>
          ) : rows ? (
            <div className="table-scroll">
              <Table
                aria-label="Copies"
                columns={columns}
                items={rows}
                visibleColumns={['name', 'every', 'state', 'until', 'waiting', 'last']}
                density="compact"
                renderActionColumn={(r) => (
                  <div className="row-tight">
                    {r.c.enabled
                      ? <Button size="sm" variant="tertiary" onClick={() => pause(r.c)}>Pause</Button>
                      : <Button size="sm" variant="tertiary" onClick={() => resume(r.c)}>Resume</Button>}
                    <Button size="sm" variant="tertiary" onClick={() => skip(r)} disabled={!canSkip(r.c, r.run)}>Skip a window</Button>
                    <Button size="sm" variant="tertiary" onClick={() => setEdit(r.c)}>Edit</Button>
                    <IconButton icon={Trash} size="sm" variant="tertiary" aria-label={`Delete copy ${r.name}`} onClick={() => remove(r.c)} />
                  </div>
                )}
              />
            </div>
          ) : null}
        </div>
      </div>
      {edit && (
        <CopyModal isOpen onClose={() => setEdit(undefined)} config={edit.config} settings={settings} blockers={[]} existing={edit}
          onSaved={() => { setEdit(undefined); void load(); }} />
      )}
      <Modal
        isOpen={!!shown}
        size="lg"
        title={shown ? `Copy "${shown.name}"` : ''}
        onIsOpenChange={(o) => !o && setOpen(undefined)}
        onClose={() => setOpen(undefined)}
        footer={<Modal.FooterActions><Button variant="primary" onClick={() => setOpen(undefined)}>Close</Button></Modal.FooterActions>}
      >
        {shown && <CopyHistory c={shown.c} />}
      </Modal>
    </>
  );
}

type HistRow = { id: string; window: string; status: string; events: string; run?: string; by?: string };

function CopyHistory({ c }: { c: Copy }) {
  const tz = c.config.timeZone;
  const ex = c.config.export;
  const items: HistRow[] = c.copy.history.map((h, i) => ({
    id: `${h.earliest}-${i}`,
    window: `${fmtTime(h.earliest, tz).slice(0, 16)} to ${fmtTime(h.latest, tz).slice(0, 16)}${h.backfill ? ' (the past)' : ''}`,
    status: RECORD_TEXT[h.status] ?? h.status,
    events: h.events !== undefined ? fmtNum(h.events) : '—',
    run: h.runId,
    by: h.by,
  }));
  const columns = defineColumns<HistRow>([
    { id: 'window', label: 'Windows', allowsHiding: false },
    { id: 'status', label: 'Result' },
    { id: 'events', label: 'Events' },
    { id: 'run', label: 'Run', render: (v, r) => (v ? <Link href={`/runs/${String(v)}`}>Open</Link> : r.by ? `by ${r.by}` : '—') },
  ]);
  return (
    <div className="stack-md">
      <Text variant="body-sm-normal">{`${describeCopy(c.copy)}. Into ${ex?.kind === 'search' ? 'Lakehouse' : 'Lake'} dataset ${ex?.datasetId ?? '?'}; copying started from ${fmtTime(c.copy.startedFrom, tz).slice(0, 16)}.`}</Text>
      {c.copy.history.length === 0
        ? <Text color="subtle">No windows copied yet.</Text>
        : <div className="table-scroll"><Table aria-label="Windows" columns={columns} items={items} visibleColumns={['window', 'status', 'events', 'run']} density="compact" /></div>}
    </div>
  );
}
