// 1.3.137 Dataset summary (/explore/summary?ids=a,b): what the selected datasets hold, side by side.
// Tables page template. Free facts from the dataset list, one `.show objects` listing (reads no events),
// and, only when asked, an exact count per dataset (reads every event). Pure parts:
// shared/sources/datasetSummary.ts.
import { Alert, Breadcrumb, Breadcrumbs, Button, Link, PageHeader, Spinner, Table, Text, defineColumns } from '@capra/core';
import { Download, Reload, Search } from '@capra/icons';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { SearchDataset } from '../../shared/api';
import { quiet } from '../../shared/app/bestEffort';
import { fileStamp } from '../../shared/run/resultsExport';
import {
  baseSummary, countQuery, figures, MAX_SUMMARY, summaryCsv, summaryObjectsQuery, TIME_FROM_SHORT, TIME_FROM_TEXT, totals, withCount, withObjects, type DatasetSummary,
} from '../../shared/sources/datasetSummary';
import { durationText, errMsg, fmtBytes } from '../../shared/text';
import type { TimeZoneMode } from '../../shared/types';
import { PageCrumbs } from '../components/ChunkMascot';
import { Metric } from '../components/common';
import HeaderActions from '../components/HeaderActions';
import HelpTip from '../components/HelpTip';
import PageIntro from '../components/PageIntro';
import { api } from '../lib/clients';
import { confirmWarning } from '../lib/confirm';
import { reads } from '../lib/criblData';
import { saveFile } from '../lib/download';
import { fmtNum, fmtTime } from '../lib/format';
import { useAppState } from '../lib/hooks';
import { TimeZoneToggle } from '../lib/useAllTime';

/** A listing of millions of objects takes minutes (about 2 per million). */
const LIST_TIMEOUT_MS = 15 * 60_000;
const COUNT_TIMEOUT_MS = 15 * 60_000;

type Row = { id: string; s: DatasetSummary; first: string; last: string; events: string; objects: string; bytes: string; avg: string; day: string; fresh: string };
type Phase = { listing?: boolean; listedMs?: number; listError?: string; counting?: string; countError?: string };

const nowSec = () => Math.floor(Date.now() / 1000);

export default function DatasetSummaryPage() {
  const [params] = useSearchParams();
  const ids = useMemo(() => [...new Set((params.get('ids') ?? '').split(',').map((x) => x.trim()).filter(Boolean))].slice(0, MAX_SUMMARY), [params]);
  const { settings } = useAppState();
  const [tz, setTz] = useState<TimeZoneMode>(settings.defaultTimeZone ?? 'utc');
  const [datasets, setDatasets] = useState<SearchDataset[] | string>();
  const [list, setList] = useState<DatasetSummary[]>([]);
  const [phase, setPhase] = useState<Phase>({});
  const ctl = useRef<AbortController | undefined>(undefined);
  const [gen, setGen] = useState(0);

  useEffect(() => {
    reads.searchDatasets().then(setDatasets, (e: unknown) => setDatasets(errMsg(e)));
    return () => ctl.current?.abort();
  }, []);

  const found = useMemo(() => (Array.isArray(datasets) ? ids.map((id) => datasets.find((d) => d.id === id)).filter((d): d is SearchDataset => !!d) : []), [datasets, ids]);
  const missing = Array.isArray(datasets) ? ids.filter((id) => !found.some((d) => d.id === id)) : [];

  // The free facts, then one listing for every dataset that keeps files.
  useEffect(() => {
    if (!found.length) return;
    ctl.current?.abort();
    const c = new AbortController();
    ctl.current = c;
    let live = true;
    void (async () => {
      const lakeRetention: Record<string, number | undefined> = {};
      if (found.some((d) => d.type === 'cribl_lake')) {
        const lake = await reads.lakeDatasets(settings.lakeId).catch(quiet('DatasetSummaryPage', []));
        for (const d of lake) lakeRetention[d.id] = d.retentionDays;
      }
      let base = found.map((d) => baseSummary(d, lakeRetention));
      if (!live) return;
      setList(base);
      const listable = base.filter((s) => s.listable).map((s) => s.id);
      if (!listable.length) { setPhase({}); return; }
      setPhase({ listing: true });
      const t0 = Date.now();
      try {
        const r = await api.runAndWait(summaryObjectsQuery(listable), 0, nowSec(), MAX_SUMMARY * 2, LIST_TIMEOUT_MS, undefined, c.signal);
        if (!live) return;
        base = withObjects(base, r.rows, listable);
        setList(base);
        setPhase({ listedMs: Date.now() - t0 });
      } catch (e) {
        if (!live || c.signal.aborted) return;
        setPhase({ listError: errMsg(e) });
      }
    })();
    return () => { live = false; c.abort(); };
  }, [found, gen, settings.lakeId]);

  const stop = () => { ctl.current?.abort(); setPhase((p) => ({ ...p, listing: false, counting: undefined, listError: p.listing ? 'Stopped. The listing was canceled in Cribl Search.' : p.listError })); };

  const countable = list.filter((s) => s.countable && s.eventsFrom !== 'search');
  const countAll = () => {
    if (!countable.length) return;
    confirmWarning({
      title: `Count every event in ${countable.length === 1 ? countable[0]!.id : `${countable.length} datasets`}?`,
      content: (
        <div className="stack-sm">
          <Alert appearance="warning" layout="inline">
            {`This reads every event the dataset${countable.length === 1 ? ' holds' : 's hold'}, over all time, one dataset at a time: on a big S3 bucket it can take many minutes and a lot of Search compute (credits). The listing above reads none. It finds the exact first and last event and the event count.`}
          </Alert>
          <Text variant="body-sm-normal">{countable.map((s) => s.id).join(', ')}</Text>
        </div>
      ),
      confirmButtonText: 'Count them',
      onConfirm: () => void runCounts(countable.map((s) => s.id)),
    });
  };
  const runCounts = async (targets: string[]) => {
    const c = new AbortController();
    ctl.current = c;
    for (const id of targets) {
      setPhase((p) => ({ ...p, counting: id, countError: undefined }));
      try {
        const r = await api.runAndWait(countQuery(id), 0, nowSec(), 1, COUNT_TIMEOUT_MS, undefined, c.signal);
        setList((l) => l.map((s) => (s.id === id ? withCount(s, r.rows[0]) : s)));
      } catch (e) {
        if (c.signal.aborted) return;
        setPhase((p) => ({ ...p, countError: `${id}: ${errMsg(e)}` }));
      }
    }
    setPhase((p) => ({ ...p, counting: undefined }));
  };

  const t = totals(list);
  const now = nowSec();
  const day = (x?: number) => (x === undefined ? '—' : fmtTime(x, tz).slice(0, 10));
  const clock = (x?: number) => (x === undefined ? undefined : fmtTime(x, tz).slice(11));
  // Every column has a value (Capra skips the render of an empty cell), so the text is worked out here.
  const items: Row[] = list.map((r) => {
    const f = figures(r, now);
    return {
      id: r.id, s: r,
      first: r.empty ? 'Empty' : day(r.first),
      last: r.empty ? '—' : day(r.last),
      events: r.events === undefined ? '—' : fmtNum(r.events),
      objects: r.objects === undefined ? '—' : fmtNum(r.objects),
      bytes: r.bytes === undefined ? '—' : fmtBytes(r.bytes),
      avg: f.avgObject ? fmtBytes(f.avgObject) : '—',
      day: [f.bytesPerDay ? fmtBytes(f.bytesPerDay) : '', f.eventsPerDay ? `${fmtNum(Math.round(f.eventsPerDay))} events` : ''].filter(Boolean).join('\n') || '—',
      fresh: r.lastWrite !== undefined ? day(r.lastWrite) : '—',
    };
  });
  const sub = (t?: string) => (t ? <Text variant="body-sm-normal" color="subtle">{t}</Text> : null);
  const cell = (v: unknown, extra?: string) => <div className="stack-xs"><span className="summary-nowrap">{String(v)}</span>{sub(extra)}</div>;
  const columns = defineColumns<Row>([
    { id: 'id', label: 'Dataset', allowsHiding: false, render: (_v, r) => (
      <div className="stack-xs summary-dataset">
        <Link href={`/explore/${encodeURIComponent(r.id)}`}>{r.id}</Link>
        {sub([r.s.kind, r.s.searchVersion && `Search ${r.s.searchVersion}`, r.s.partitions && `partitions ${r.s.partitions}`, r.s.retentionDays !== undefined && `kept ${fmtNum(r.s.retentionDays)} days`].filter(Boolean).join(' · '))}
        {r.s.location && <span className="summary-where" title={r.s.location}>{r.s.location}</span>}
      </div>
    ) },
    { id: 'first', label: 'First event', render: (v, r) => <div title={r.s.timeFrom && !r.s.empty ? `Found from ${TIME_FROM_TEXT[r.s.timeFrom]}` : undefined}>{cell(v, [clock(r.s.first), r.s.timeFrom && !r.s.empty ? TIME_FROM_SHORT[r.s.timeFrom] : ''].filter(Boolean).join(' · '))}</div> },
    { id: 'last', label: 'Last event', render: (v, r) => cell(v, clock(r.s.last)) },
    { id: 'events', label: 'Events', render: (v, r) => cell(v, r.s.eventsFrom === 'stats' ? 'Lakehouse stats' : r.s.eventsFrom === 'search' ? 'counted' : undefined) },
    { id: 'objects', label: 'Objects', render: (v) => cell(v) },
    { id: 'bytes', label: 'Size as stored', render: (v, r) => cell(v, r.s.largest ? `largest ${fmtBytes(r.s.largest)}` : undefined) },
    { id: 'avg', label: 'Per object', render: (v) => cell(v) },
    { id: 'day', label: 'Per day', render: (v) => <div className="stack-xs">{String(v).split('\n').map((x) => <span key={x} className="summary-nowrap">{x}</span>)}</div> },
    { id: 'fresh', label: 'Newest written', render: (v, r) => { const f = figures(r.s, now); return cell(v, f.ageSeconds !== undefined && r.s.lastWrite !== undefined ? `${durationText(f.ageSeconds * 1000, 'words')} ago` : undefined); } },
  ]);
  const notes = list.filter((s) => s.notes.length);

  const download = () => saveFile(`dataset-summary-${fileStamp(now)}.csv`, summaryCsv(list, now), 'text/csv');

  return (
    <>
      <PageHeader
        breadcrumbs={<PageCrumbs><Breadcrumbs><Breadcrumb href="/explore">Datasets</Breadcrumb><Breadcrumb>Summary</Breadcrumb></Breadcrumbs></PageCrumbs>}
        actions={(
          <HeaderActions>
            <HelpTip placement="bottom" label="Count events" text="Reads every event over all time, one dataset at a time, for the exact first and last event and the count. It asks first. Lakehouse already reports these, and Generic HTTP API datasets are never counted." />
            <Button size="sm" variant="secondary" leadingIcon={Search} disabled={!countable.length || !!phase.counting || phase.listing} onClick={countAll}>Count events…</Button>
            <Button size="sm" variant="secondary" leadingIcon={Download} disabled={!list.length} onClick={download}>Download CSV</Button>
            <Button size="sm" variant="tertiary" leadingIcon={Reload} disabled={phase.listing || !!phase.counting} onClick={() => setGen((g) => g + 1)}>List again</Button>
          </HeaderActions>
        )}
      />
      <div className="content">
        <PageIntro id="datasetSummary" />
        {list.length > 0 && (
          <>
            <div className="span-2"><Metric label="Datasets" value={fmtNum(t.datasets)} hint={t.empty ? `${t.empty} empty` : undefined} /></div>
            <div className="span-2"><Metric label="First event" value={day(t.first)} hint={clock(t.first) && `${clock(t.first)} ${tz === 'utc' ? 'UTC' : 'local'}`} help="The earliest first event of the datasets shown. A bucket's is its oldest object written, so it is about." /></div>
            <div className="span-2"><Metric label="Last event" value={day(t.last)} hint={clock(t.last) && `${clock(t.last)} ${tz === 'utc' ? 'UTC' : 'local'}`} /></div>
            <div className="span-2"><Metric label="Objects" value={t.objects === undefined ? '—' : fmtNum(t.objects)} /></div>
            <div className="span-2"><Metric label="Size as stored" value={t.bytes === undefined ? '—' : fmtBytes(t.bytes)} help="Files as stored, usually compressed. Lakehouse doesn't list files, so its datasets add nothing here." /></div>
            <div className="span-2"><Metric label="Events" value={t.events === undefined ? '—' : fmtNum(t.events)} help="Shown when every dataset's count is known: Lakehouse reports its own, Count events finds the others." /></div>
          </>
        )}
        <div className="span-12 stack-md" data-dataset-summary>
          {!ids.length && <Alert appearance="info" layout="inline" title="Pick datasets to summarize">On Datasets, select them and choose Summarize.</Alert>}
          {typeof datasets === 'string' && <Alert appearance="danger" layout="inline" title="Could not list Search datasets">{datasets}</Alert>}
          {datasets === undefined && ids.length > 0 && <Spinner title="Reading the datasets" />}
          {missing.length > 0 && <Alert appearance="warning" layout="inline" title={`Not in Cribl Search's dataset list: ${missing.join(', ')}`}>They may have been deleted, or you can't read them.</Alert>}
          {list.length > 0 && (
            <>
              <div className="row-between">
                <div className="row-tight">
                  {phase.listing && <><Spinner size="sm" title="Listing" /><Text variant="body-sm-normal">Listing the files (no events are read; about 2 minutes per million objects)…</Text><Button size="sm" variant="tertiary" onClick={stop}>Stop</Button></>}
                  {phase.counting && <><Spinner size="sm" title="Counting" /><Text variant="body-sm-normal">{`Counting every event in ${phase.counting}…`}</Text><Button size="sm" variant="tertiary" onClick={stop}>Stop</Button></>}
                  {!phase.listing && !phase.counting && phase.listedMs !== undefined && <Text variant="body-sm-normal" color="subtle">{`Files listed in ${durationText(phase.listedMs, 'precise')}, without reading any events.`}</Text>}
                </div>
                <TimeZoneToggle tz={tz} onChange={setTz} />
              </div>
              {phase.listError && <Alert appearance="danger" layout="inline" title="Could not list the files">{phase.listError}</Alert>}
              {phase.countError && <Alert appearance="danger" layout="inline" title="A count failed">{phase.countError}</Alert>}
              <div className="table-scroll">
                <Table aria-label="Datasets summarized" columns={columns} items={items} density="compact"
                  visibleColumns={['id', 'first', 'last', 'events', 'objects', 'bytes', 'avg', 'day', 'fresh']} />
              </div>
              {notes.length > 0 && (
                <div className="stack-xs">
                  <Text as="h3" variant="heading-xs">About these numbers</Text>
                  {notes.map((s) => <Text key={s.id} variant="body-sm-normal" color="subtle">{`${s.id}: ${s.notes.join(' ')}`}</Text>)}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}
