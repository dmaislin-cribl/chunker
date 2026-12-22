import { Alert, BooleanPillter, Button, Table, Text, TextArea, Toast, ToggleButtonGroup, defineColumns } from '@capra/core';
import { EventList } from './EventList';
import { aggregated, leadKeys } from '../lib/events';
import { Copy, Play } from '@capra/icons';
import { useBackgroundSearch } from '../lib/backgroundSearch';
import { JobLink } from './JobViewer';
import { useMemo, useState } from 'react';
import type { SearchDataset } from '../../shared/api';
import type { ExampleSearch } from '../../shared/run/examples';
import type { TimeZoneMode } from '../../shared/types';
import { fmtDuration, fmtNum, nowSec, quickRange } from '../lib/format';
import { rangeText } from '../lib/timeRange';
import { datasetsSource, settledQuickRange, TimeZoneToggle } from '../lib/useAllTime';
import { useSourceRange } from '../lib/useSourceRange';
import { TimeRangePicker } from './TimeRangePicker';
import { writeClipboard } from '../lib/clipboard';
import { noteQuiet } from '../../shared/app/bestEffort';
import { useSearchDatasets } from '../lib/criblData';

export interface QueryRange {
  id: string;
  label: string;
  earliest: number;
  latest: number;
}

const MAX_ROWS = 200;
const MAX_COLUMNS = 14;

/**
 * Runs a KQL query against Cribl Search and shows the rows. Example searches load into the editor
 * and run with one click. Read-only: the query cannot contain export or send (checked here).
 * 1.3.127: the time range is the shared TimeRangePicker (Copy and Paste, quick selections, the
 * page's own ranges under Suggested) with the Local / UTC switch, and All time over `allTimeIds`.
 */
export default function QueryPanel({
  initialQuery,
  ranges,
  defaultRange,
  examples,
  note,
  source,
  tz: tzStart = 'utc',
  allTimeIds,
  datasets,
  settle,
}: {
  /** Shown on the Search jobs page, e.g. "Dataset firewall · Search". */
  source: string;
  initialQuery: string;
  /** The page's own ranges (a run's range, a chunk's window), shown under Suggested. */
  ranges: QueryRange[];
  defaultRange?: string;
  examples: ExampleSearch[];
  note?: string;
  /** The zone to start in (a run's own). */
  tz?: TimeZoneMode;
  /** The Search datasets All time finds the first event of (left out: no All time). */
  allTimeIds?: string[];
  /** The dataset list, when the page has it (else read once for All time). */
  datasets?: SearchDataset[];
  /** Data still arriving (a source): quick ranges end 5 minutes ago, as New run's do. */
  settle?: boolean;
}) {
  const [query, setQuery] = useState(initialQuery);
  const first = ranges.find((r) => r.id === defaultRange) ?? ranges[0];
  const [tz, setTz] = useState<TimeZoneMode>(tzStart);
  const [presetId, setPresetId] = useState<string | undefined>(first?.id);
  const wantList = !!allTimeIds?.length && !datasets;
  const listedQ = useSearchDatasets(wantList);
  const listed: SearchDataset[] | undefined = listedQ.data ?? (listedQ.error ? [] : undefined);
  // No page range: the last 24 hours, as a quick range.
  const { range: span, pick, allTime, picker } = useSourceRange(
    allTimeIds?.length ? datasetsSource(allTimeIds, datasets ?? listed) : { sets: [], why: 'No dataset to find the first event of.' },
    {
      tz, setTz, settle: !!settle, allTime: !!allTimeIds?.length, onPick: () => setPresetId(undefined),
      initial: () => first ? { earliest: first.earliest, latest: first.latest } : settle ? settledQuickRange(86_400, tzStart) : quickRange(86_400, nowSec(), tzStart),
      ...(first ? {} : { initialQuick: '24h' }),
    },
  );
  const preset = ranges.find((r) => r.id === presetId);
  const [localError, setLocalError] = useState<string>();
  const [picked, setPicked] = useState<string>();
  // Events, as in Cribl Search, unless the query summarizes; the choice sticks once made (1.3.64).
  const [ran, setRan] = useState('');
  const [shownAs, setShownAs] = useState<'events' | 'table'>();
  const { state, start, background, cancel } = useBackgroundSearch(source, MAX_ROWS);
  const running = state.running;
  const error = localError ?? state.error;

  const writes = /\|\s*(export|send)\b/i.test(query);

  function run(q = query) {
    if (!q.trim()) return;
    if (/\|\s*(export|send)\b/i.test(q)) {
      setLocalError('This panel only reads data. Remove export or send from the query.');
      return;
    }
    setLocalError(undefined);
    setRan(q);
    void start(q, span.earliest, span.latest);
  }

  const applyExample = (e: ExampleSearch) => {
    setPicked(e.title);
    setQuery(e.query);
    run(e.query);
  };

  const copy = async () => {
    try {
      await writeClipboard(query);
      Toast.success('Query copied.');
    } catch (quietErr) {
      noteQuiet('QueryPanel', quietErr);
      Toast.info('Select the query and copy it.');
    }
  };

  return (
    <div className="stack-md">
      {examples.length > 0 && (
        <div className="stack-sm">
          <Text variant="body-sm-semibold">Example searches</Text>
          <div className="row-tight">
            {examples.map((e) => (
              <BooleanPillter key={e.title} label={e.title} checked={picked === e.title} onPress={() => applyExample(e)} />
            ))}
          </div>
          {picked && <Text variant="body-sm-normal" color="subtle">{examples.find((e) => e.title === picked)?.description}</Text>}
        </div>
      )}
      <TextArea
        label="Query"
        autoSize={{ minRows: 3, maxRows: 10 }}
        value={query}
        onChange={(v) => { setQuery(v); setPicked(undefined); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            run();
          }
        }}
        appearance={writes ? 'danger' : 'default'}
        helperText={writes ? 'This panel only reads data. Remove export or send.' : (note ?? 'Ctrl+Enter (Cmd+Enter) runs the query. Results show up to 200 rows.')}
      />
      <div className="stack-sm">
        <div className="row-between">
          <Text variant="body-sm-semibold">Time range</Text>
          <TimeZoneToggle tz={tz} onChange={setTz} />
        </div>
        <TimeRangePicker {...picker}
          label={picker.label ?? (preset ? `${preset.label}: ${rangeText(span.earliest, span.latest, false, tz)}` : undefined)}
          presets={ranges}
          onPreset={(id) => {
            const r = ranges.find((x) => x.id === id);
            if (!r) return;
            pick({ earliest: r.earliest, latest: r.latest });
            setPresetId(id);
          }} />
        {allTime.status}
      </div>
      <div className="row align-end">
        <Button variant="primary" leadingIcon={Play} onClick={() => run()} pending={running} disabled={!query.trim() || writes}>Run query</Button>
        {running && state.jobId && <Button variant="secondary" onClick={background}>Run in background</Button>}
        {running && state.jobId && <Button variant="tertiary" appearance="danger" onClick={() => void cancel()}>Cancel</Button>}
        <Button variant="secondary" leadingIcon={Copy} onClick={() => void copy()} disabled={!query.trim()}>Copy</Button>
      </div>
      {state.jobId && (running || state.backgrounded || state.rows) && (
        <Text variant="body-sm-normal" color="subtle">
          <span className="row-tight">
            {running ? `Running (${state.status ?? 'queued'}) as job` : state.backgrounded ? 'Running in the background as job' : 'Job'}
            <JobLink jobId={state.jobId} />
            {state.backgrounded && '· it keeps running if you leave. Find it under Search jobs.'}
          </span>
        </Text>
      )}
      {error && <Alert appearance={state.status === 'canceled' ? 'info' : 'danger'} title={state.status === 'canceled' ? 'Canceled' : 'The query failed'}>{error}</Alert>}
      {state.rows && !running && (() => {
        const as = shownAs ?? (aggregated(ran) ? 'table' : 'events');
        const rows = state.rows;
        return (
          <div className="stack-sm">
            <div className="row-between">
              <Text variant="body-sm-normal" color="subtle">
                {`${fmtNum(rows.length)} ${rows.length === 1 ? 'result' : 'results'}${state.total !== undefined && state.total > rows.length ? ` of ${fmtNum(state.total)}` : ''}${state.ms !== undefined ? ` · ${fmtDuration(state.ms)}` : ''}`}
              </Text>
              {rows.length > 0 && (
                <ToggleButtonGroup aria-label="Show results as" size="sm" disallowEmptySelection selectedKeys={new Set([as])}
                  onSelectionChange={(k) => setShownAs(([...k][0] as 'events' | 'table') ?? as)}
                  items={[{ key: 'events', text: 'Events' }, { key: 'table', text: 'Table' }]} />
              )}
            </div>
            {rows.length === 0 ? <Text color="subtle">No rows. Try a wider time range.</Text>
              : as === 'events' ? <EventList rows={rows} label="Query results" />
              : <ResultsTable rows={rows} hideSummary />}
          </div>
        );
      })()}
    </div>
  );
}

/** Field names in the rows: _time first, internal double-underscore fields hidden. */
export function resultKeys(rows: Record<string, unknown>[]): string[] {
  const all = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  return leadKeys(all.filter((k) => !k.startsWith('__')));
}

export const cellText = (v: unknown) => (v === undefined || v === null ? '—' : typeof v === 'string' ? v : JSON.stringify(v));

export function ResultsTable({ rows, total, ms, columns, hideSummary }: { rows: Record<string, unknown>[]; total?: number; ms?: number; columns?: string[]; hideSummary?: boolean }) {
  const keys = useMemo(() => (columns?.length ? columns : resultKeys(rows).slice(0, MAX_COLUMNS)), [rows, columns]);
  type R = { id: string } & Record<string, string>;
  // Field names can be anything (including "id"), so columns get positional IDs.
  const cols = useMemo(() => defineColumns<R>(keys.map((k, i) => ({ id: `c${i}`, label: k })) as never), [keys]);
  const items: R[] = rows.map((r, n) => ({
    id: String(n),
    ...Object.fromEntries(keys.map((k, i) => [`c${i}`, cellText(r[k])])),
  }));
  const hiddenCols = new Set(rows.flatMap((r) => Object.keys(r))).size - keys.length;
  return (
    <div className="stack-sm">
      {!hideSummary && <Text variant="body-sm-normal" color="subtle">
        {`${fmtNum(rows.length)} ${rows.length === 1 ? 'row' : 'rows'}${total !== undefined && total > rows.length ? ` of ${fmtNum(total)}` : ''}${ms !== undefined ? ` · ${fmtDuration(ms)}` : ''}${hiddenCols > 0 ? ` · ${hiddenCols} more columns not shown` : ''}`}
      </Text>}
      {rows.length === 0 ? (
        <Text color="subtle">No rows. Try a wider time range.</Text>
      ) : (
        <div className="table-scroll"><Table aria-label="Query results" columns={cols} items={items} visibleColumns={keys.map((_, i) => `c${i}`) as never} density="compact" /></div>
      )}
    </div>
  );
}
