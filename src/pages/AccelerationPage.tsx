// 1.3.141 Fields to accelerate (/explore/accelerate?ids=a,b): for Lakehouse datasets and Dataset views over
// them, every field ranked from the best candidate to accelerate to the worst, with the reasons. Tables page
// template. Reads only: a sample of each dataset, the Search history and, when asked, one exact measure.
// Pure parts: shared/sources/acceleration.ts.
import { Alert, Breadcrumb, Breadcrumbs, Button, Link, PageHeader, Pill, Spinner, Table, Text, Toast, defineColumns } from '@capra/core';
import { Bolt, Copy, Download, Reload } from '@capra/icons';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { SearchDataset } from '../../shared/api';
import { fileStamp } from '../../shared/run/resultsExport';
import {
  GRADE_TEXT, MAX_ACCEL_DATASETS, MAX_MEASURED, MAX_RECOMMENDED, accelCsv, accelTarget, historyUse, isLakehouseLogs, measureQuery, rankSample, readMeasure,
  recommended, worthRemoving, type AccelCandidate, type AccelGrade, type AccelTarget, type Measured,
} from '../../shared/sources/acceleration';
import { accelHistory, scanAcceleration } from '../../shared/sources/accelerationScan';
import AccelerateModal, { type AccelerateAsk } from '../components/AccelerateModal';
import { datasetKind } from '../../shared/sources/datasetKinds';
import { errMsg } from '../../shared/text';
import { PageCrumbs } from '../components/ChunkMascot';
import { Metric } from '../components/common';
import DatasetPicker from '../components/DatasetPicker';
import HeaderActions from '../components/HeaderActions';
import HelpTip from '../components/HelpTip';
import PageIntro from '../components/PageIntro';
import { api } from '../lib/clients';
import { writeClipboard } from '../lib/clipboard';
import { confirmWarning } from '../lib/confirm';
import { reads } from '../lib/criblData';
import { saveFile } from '../lib/download';
import { fmtNum } from '../lib/format';

const DAY = 86_400;
const MEASURE_TIMEOUT_MS = 10 * 60_000;

const nowSec = () => Math.floor(Date.now() / 1000);
const APPEARANCE: Record<AccelGrade, 'success' | 'info' | 'warning' | 'default' | 'danger'> = { best: 'success', good: 'info', fair: 'warning', poor: 'default', no: 'danger' };

interface Scan {
  t: AccelTarget;
  rows?: Record<string, unknown>[];
  stored?: Set<string>;
  storedBy?: Record<string, string[]>;
  fields?: AccelCandidate[];
  measured?: Record<string, Measured>;
  window?: string;
  busy?: string;
  error?: string;
}
type Row = { id: string; c: AccelCandidate; rank: string; name: string; grade: string; score: string; coverage: string; distinct: string; used: string; why: string };

/** Can this dataset be picked for a scan? A Lakehouse log dataset, or a view (its query is checked when scanned). */
export const scannable = (d: { lakehouse?: boolean; provider?: string; view?: boolean }) => isLakehouseLogs(d) || !!d.view;

export default function AccelerationPage() {
  const [params, setParams] = useSearchParams();
  const ids = useMemo(() => [...new Set((params.get('ids') ?? '').split(',').map((x) => x.trim()).filter(Boolean))].slice(0, MAX_ACCEL_DATASETS), [params]);
  const [datasets, setDatasets] = useState<SearchDataset[] | string>();
  const [scans, setScans] = useState<Scan[]>([]);
  const [history, setHistory] = useState<{ queries?: string[]; error?: string; reading?: boolean }>({});
  const [picked, setPicked] = useState<string[]>([]);
  const [gen, setGen] = useState(0);
  const [applying, setApplying] = useState<AccelerateAsk>();
  // Accelerated fields changed here (Accelerate these), by dataset: applied over the list without re-scanning.
  const [changed, setChanged] = useState<Record<string, string[]>>({});
  const changedRef = useRef(changed);
  changedRef.current = changed;
  const ctl = useRef<AbortController | undefined>(undefined);

  useEffect(() => {
    reads.searchDatasets().then(setDatasets, (e: unknown) => setDatasets(errMsg(e)));
    return () => ctl.current?.abort();
  }, []);

  const all = Array.isArray(datasets) ? datasets : undefined;
  const allNow = useMemo(() => all?.map((d) => (changed[d.id] ? { ...d, acceleratedFields: changed[d.id] } : d)), [all, changed]);
  const update = (id: string, f: (s: Scan) => Scan) => setScans((xs) => xs.map((s) => (s.t.id === id ? f(s) : s)));

  // Scan: the history once, then each dataset one at a time (a sample, and for a view its datasets' fields).
  useEffect(() => {
    if (!all || !ids.length) return;
    ctl.current?.abort();
    const c = new AbortController();
    ctl.current = c;
    // Scan again keeps fields changed here; a change alone doesn't start a scan.
    const list = all.map((d) => (changedRef.current[d.id] ? { ...d, acceleratedFields: changedRef.current[d.id] } : d));
    const targets = ids.map((id) => accelTarget(id, list));
    setScans(targets.map((t) => ({ t, ...(t.why ? {} : { busy: 'Waiting' }) })));
    void (async () => {
      setHistory({ reading: true });
      let queries: string[] | undefined;
      try {
        queries = await accelHistory(api, c.signal);
        setHistory({ queries });
      } catch (e) {
        if (c.signal.aborted) return;
        setHistory({ error: errMsg(e) });
      }
      for (const t of targets) {
        if (c.signal.aborted) return;
        if (t.why) continue;
        try {
          const r = await scanAcceleration(api, t.id, list, { ...(queries ? { history: queries } : {}), signal: c.signal, onStep: (busy) => update(t.id, (s) => ({ ...s, busy })) });
          if ('fields' in r) update(t.id, (s) => ({ ...s, rows: r.rows, stored: r.stored, storedBy: r.storedBy, window: r.window, fields: r.fields, busy: undefined }));
        } catch (e) {
          if (c.signal.aborted) return;
          update(t.id, (s) => ({ ...s, busy: undefined, error: errMsg(e) }));
        }
      }
    })();
    return () => c.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, ids.join(','), gen]);

  const measure = (s: Scan) => {
    const fields = (s.fields ?? []).filter((f) => f.grade !== 'no').slice(0, MAX_MEASURED).map((f) => f.name);
    if (!fields.length) return;
    confirmWarning({
      title: `Measure ${s.t.id} exactly?`,
      content: <Text>{`Runs one search over the last 24 hours that reads every event in ${s.t.id}, for the exact share of events holding each of the top ${fields.length} fields, their distinct values and their longest value. It only reads. On a large dataset it can take minutes and uses the engine's compute.`}</Text>,
      confirmButtonText: 'Measure',
      onConfirm: async () => {
        update(s.t.id, (x) => ({ ...x, busy: 'Measuring every event in the last 24 hours', error: undefined }));
        try {
          const now = nowSec();
          const r = await api.runAndWait(measureQuery(s.t.id, fields), now - DAY, now, 1, MEASURE_TIMEOUT_MS);
          const measured = readMeasure(r.rows[0], fields);
          update(s.t.id, (x) => ({
            ...x, measured, busy: undefined,
            fields: rankSample(x.rows ?? [], { accelerated: x.t.accelerated, ...(history.queries ? { history: historyUse(history.queries, [x.t.id, ...x.t.stores]) } : {}), ...(x.stored ? { stored: x.stored } : {}), measured }),
          }));
          Toast.success(`${s.t.id} measured over the last 24 hours.`);
        } catch (e) {
          update(s.t.id, (x) => ({ ...x, busy: undefined, error: errMsg(e) }));
        }
      },
    });
  };

  // After Accelerate these: the new fields on each changed dataset, and every scan re-ranked with them.
  const applied = (after: Record<string, string[]>) => {
    const next = { ...changed, ...after };
    setChanged(next);
    const list = (all ?? []).map((d) => (next[d.id] ? { ...d, acceleratedFields: next[d.id] } : d));
    setScans((xs) => xs.map((x) => {
      if (!x.fields || !x.t.stores.some((st) => st in after)) return x;
      const t = { ...x.t, accelerated: accelTarget(x.t.id, list).accelerated };
      return { ...x, t, fields: rankSample(x.rows ?? [], { accelerated: t.accelerated, ...(history.queries ? { history: historyUse(history.queries, [t.id, ...t.stores]) } : {}), ...(x.stored ? { stored: x.stored } : {}), ...(x.measured ? { measured: x.measured } : {}) }) };
    }));
    setApplying(undefined);
    const n = Object.keys(after);
    Toast.success(`Accelerated fields changed on ${n.join(', ')}.`);
  };

  const copyList = async (names: string[]) => {
    try {
      await writeClipboard(names.join('\n'));
      Toast.success(`${names.length} field ${names.length === 1 ? 'name' : 'names'} copied.`);
    } catch {
      Toast.error('Could not copy. Select the names and copy them by hand.');
    }
  };

  const done = scans.filter((s) => s.fields);
  const fieldsFound = done.reduce((a, s) => a + (s.fields?.length ?? 0), 0);
  const best = done.reduce((a, s) => a + recommended(s.fields ?? []).length, 0);
  const download = () => saveFile(`fields-to-accelerate-${fileStamp(nowSec())}.csv`, accelCsv(done.map((s) => ({ id: s.t.id, stores: s.t.stores, fields: s.fields! }))), 'text/csv');
  const scanning = scans.some((s) => s.busy) || history.reading;

  return (
    <>
      <PageHeader
        breadcrumbs={<PageCrumbs><Breadcrumbs><Breadcrumb href="/explore">Datasets</Breadcrumb><Breadcrumb>Fields to accelerate</Breadcrumb></Breadcrumbs></PageCrumbs>}
        actions={(
          <HeaderActions>
            <HelpTip placement="bottom" label="the ranking" text="Ranked by how often recent searches filter (counted three times) or group on the field, how many events have it, whether its values tell events apart, and how long its values are. Fields Cribl can't accelerate are listed last, with the reason." />
            <Button size="sm" variant="secondary" leadingIcon={Download} disabled={!done.length} onClick={download}>Download CSV</Button>
            <Button size="sm" variant="tertiary" leadingIcon={Reload} disabled={!ids.length || scanning} onClick={() => setGen((g) => g + 1)}>Scan again</Button>
          </HeaderActions>
        )}
      />
      <div className="content">
        <PageIntro id="accelerate" />
        {done.length > 0 && (
          <>
            <div className="span-3"><Metric label="Datasets scanned" value={fmtNum(done.length)} /></div>
            <div className="span-3"><Metric label="Fields found" value={fmtNum(fieldsFound)} /></div>
            <div className="span-3"><Metric label="Worth accelerating" value={fmtNum(best)} help={`Fields ranked Best or Good, at most ${MAX_RECOMMENDED} per dataset (Cribl recommends no more than ${MAX_RECOMMENDED}).`} /></div>
            <div className="span-3"><Metric label="Searches read" value={history.queries ? fmtNum(history.queries.length) : '—'} help="Recent searches people ran, from Search history (up to 1,000; searches started by apps are left out). Only the ones that read a scanned dataset count toward its fields." /></div>
          </>
        )}
        <div className="span-12 stack-md" data-accelerate>
          {typeof datasets === 'string' && <Alert appearance="danger" layout="inline" title="Could not list Search datasets">{datasets}</Alert>}
          {datasets === undefined && <Spinner title="Reading the datasets" />}
          {all && (
            <div className="row-tight row-end" data-accelerate-pick>
              <div className="grow">
                <DatasetPicker multiple label="Lakehouse datasets and views" datasets={all} only={scannable} value={picked.length ? picked : ids}
                  onChange={(v) => setPicked(v.slice(0, MAX_ACCEL_DATASETS))}
                  helperText={`Up to ${MAX_ACCEL_DATASETS}. Views are checked for the Lakehouse datasets their query reads.`} />
              </div>
              <Button variant="primary" disabled={!picked.length || picked.join(',') === ids.join(',')} onClick={() => { setParams({ ids: picked.join(',') }); setPicked([]); }}>Scan</Button>
            </div>
          )}
          {history.error && <Alert appearance="warning" layout="inline" title="Could not read Search history">{`${history.error} The fields are ranked on the data alone.`}</Alert>}
          {scans.map((s) => <ScanCard key={s.t.id} s={s} all={allNow ?? []} onMeasure={() => measure(s)} onCopy={(n) => void copyList(n)}
            onApply={() => s.fields && setApplying({ id: s.t.id, stores: s.t.stores, ...(s.storedBy ? { storedBy: s.storedBy } : {}), fields: s.fields })} />)}
          {applying && allNow && <AccelerateModal ask={applying} all={allNow} onClose={() => setApplying(undefined)} onDone={applied} />}
        </div>
      </div>
    </>
  );
}

function ScanCard({ s, all, onMeasure, onCopy, onApply }: { s: Scan; all: SearchDataset[]; onMeasure: () => void; onCopy: (names: string[]) => void; onApply: () => void }) {
  const d = all.find((x) => x.id === s.t.id);
  const rec = recommended(s.fields ?? []);
  const remove = worthRemoving(s.fields ?? []);
  const where = s.t.kind === 'view' ? (s.t.stores.length ? `Accelerate on ${s.t.stores.join(', ')}` : 'The view\'s query is hidden from you, so the datasets it reads are unknown') : undefined;
  const items: Row[] = (s.fields ?? []).map((c, i) => ({
    id: c.name, c, rank: c.grade === 'no' ? '—' : String(i + 1), name: c.name, grade: GRADE_TEXT[c.grade], score: c.grade === 'no' ? '—' : String(c.score),
    coverage: c.grade === 'no' && c.type === 'null' ? '—' : `${Math.round(c.coverage * 100)}%`,
    distinct: c.distinctMore ? `${fmtNum(c.distinct)}+` : fmtNum(c.distinct),
    used: c.use.filters || c.use.groups ? `${fmtNum(c.use.filters)} / ${fmtNum(c.use.groups)}` : '—',
    why: c.blocker ?? c.reasons.join(' '),
  }));
  const columns = defineColumns<Row>([
    { id: 'rank', label: '#', render: (v) => <span className="summary-nowrap">{String(v)}</span> },
    { id: 'name', label: 'Field', allowsHiding: false, render: (v, r) => (
      <div className="row-tight">
        <span className="summary-nowrap">{String(v)}</span>
        {r.c.accelerated && <Pill variant="muted" appearance="info" inline>Accelerated</Pill>}
      </div>
    ) },
    { id: 'grade', label: 'Candidate', render: (v, r) => <Pill variant="muted" appearance={APPEARANCE[r.c.grade]} inline>{String(v)}</Pill> },
    { id: 'score', label: 'Score', render: (v) => String(v) },
    { id: 'coverage', label: 'In events', render: (v) => String(v) },
    { id: 'distinct', label: 'Distinct values', render: (v) => String(v) },
    { id: 'used', label: 'Filters / group-bys', render: (v) => String(v) },
    { id: 'why', label: 'Why', render: (v) => <Text variant="body-sm-normal">{String(v)}</Text> },
  ]);
  return (
    <div className="stack-sm accel-scan" data-accelerate-scan={s.t.id}>
      <div className="row-between">
        <div className="stack-xs">
          <Text as="h2" variant="heading-sm"><Link href={`/explore/${encodeURIComponent(s.t.id)}`}>{s.t.id}</Link></Text>
          <Text variant="body-sm-normal" color="subtle">{[d ? datasetKind(d) : undefined, where, s.window && `sampled from ${s.rows?.length ? fmtNum(s.rows.length) : 'no'} events in ${s.window}`, s.measured && 'top fields measured exactly over the last 24 hours', d?.searchCount30d !== undefined && `${fmtNum(d.searchCount30d)} searches in 30 days (Cribl's count)`].filter(Boolean).join(' · ')}</Text>
        </div>
        {s.fields && !s.busy && (
          <div className="row-tight">
            <Button size="sm" variant="secondary" onClick={onMeasure} disabled={!s.fields.some((f) => f.grade !== 'no')}>Measure exactly…</Button>
            {s.t.stores.length > 0 && <Button size="sm" variant="primary" leadingIcon={Bolt} onClick={onApply} disabled={!s.fields.some((f) => f.grade !== 'no') && !s.t.accelerated.length} data-accelerate-open>Accelerate these…</Button>}
          </div>
        )}
      </div>
      {s.t.why && <Alert appearance="info" layout="inline" title="Nothing to accelerate here">{s.t.why}</Alert>}
      {s.busy && <div className="row-tight"><Spinner size="sm" title="Scanning" /><Text variant="body-sm-normal">{`${s.busy}…`}</Text></div>}
      {s.error && <Alert appearance="danger" layout="inline" title="The scan failed">{s.error}</Alert>}
      {s.fields && s.rows?.length === 0 && <Alert appearance="info" layout="inline" title="No events">The dataset returned no events, so it has no fields to rank yet.</Alert>}
      {s.fields && rec.length > 0 && (
        <div className="row-tight" data-accelerate-recommended>
          <Text variant="body-sm-semibold">{`Accelerate${s.t.kind === 'view' && s.t.stores.length ? ` on ${s.t.stores.join(', ')}` : ''}, best first:`}</Text>
          {rec.map((c) => <Pill key={c.name} variant="muted" appearance={c.accelerated ? 'info' : 'success'} inline>{c.accelerated ? `${c.name} (already)` : c.name}</Pill>)}
          <Button size="sm" variant="tertiary" leadingIcon={Copy} onClick={() => onCopy(rec.map((c) => c.name))}>Copy names</Button>
        </div>
      )}
      {s.fields && !rec.length && s.rows?.length !== 0 && <Text variant="body-sm-normal" color="subtle">No field is a Good or Best candidate yet: few searches filter on any of them. Fair ones are listed first below.</Text>}
      {remove.length > 0 && <Alert appearance="warning" layout="inline" title={`Accelerated today but earning little: ${remove.map((c) => c.name).join(', ')}`}>Each accelerated field costs ingest and storage. If nothing filters on it, removing it in Cribl saves both.</Alert>}
      {s.fields && s.fields.length > 0 && (
        <div className="table-scroll">
          <Table aria-label={`Fields of ${s.t.id}, best candidate first`} columns={columns} items={items} density="compact"
            visibleColumns={['rank', 'name', 'grade', 'score', 'coverage', 'distinct', 'used', 'why']} />
        </div>
      )}
      {s.fields && rec.length > 0 && <Text variant="body-sm-normal" color="subtle">{`Accelerate these… changes ${s.t.stores.join(', ') || s.t.id} after you confirm. In Cribl Search it is Data > Datasets > ${s.t.stores[0] ?? s.t.id} > Performance.`}</Text>}
    </div>
  );
}
