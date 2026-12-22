import { Alert, Button, Table, Text } from '@capra/core';
import { HISTORY_LIMITS_TEXT, historyChunks, historySummary } from '../../../shared/sources/historySource';
import type { HistorySource, TimeZoneMode } from '../../../shared/types';
import { fmtNum, fmtTime } from '../../lib/format';
import { HISTORY_COLUMNS } from '../../pages/newRun/constants';
import { useSectionMode } from '../../lib/mode';
import SectionHead from './SectionHead';

interface Props {
  hist: HistorySource;
  tz: TimeZoneMode;
  /** A search was removed from the list. */
  onChange: (hist: HistorySource) => void;
  /** Search the data instead: drops these searches. */
  onSearchInstead: () => void;
}

/** New run, sending Search history results: the saved searches, one chunk each. */
export default function HistoryPanel({ hist, tz, onChange, onSearchInstead }: Props) {
  const [mode] = useSectionMode('history');
  const histJobs = historyChunks(hist);
  return (
    <div className="panel stack-md">
      <SectionHead id="history" help={`${HISTORY_LIMITS_TEXT} Users and Editors can only read searches they ran or that were shared with them; the server-side engine reads as the app. Expert adds the chunk and job id columns.`}>Searches from Search history</SectionHead>
      <Text variant="body-sm-normal">{historySummary(hist)}</Text>
      <div className="table-scroll">
        <Table
          aria-label="Saved searches to send"
          columns={HISTORY_COLUMNS}
          items={histJobs.slice(0, 200).map((c) => ({
            id: c.sourceJobId!,
            chunk: c.id,
            window: `${fmtTime(c.earliest, tz)} to ${fmtTime(c.latest, tz).slice(11)}`,
            from: hist.jobs.find((x) => x.jobId === c.sourceJobId)?.label ?? '—',
            remove: histJobs.length > 1 ? () => onChange({ ...hist, jobs: hist.jobs.filter((x) => x.jobId !== c.sourceJobId) }) : undefined,
          }))}
          visibleColumns={mode === 'expert' ? ['chunk', 'id', 'window', 'from', 'remove'] : ['from', 'window', 'remove']}
          density="compact"
        />
      </div>
      {histJobs.length > 200 && <Text variant="body-sm-normal" color="subtle">{`And ${fmtNum(histJobs.length - 200)} more.`}</Text>}
      <Alert appearance="info" layout="inline" title="Nothing is searched again">{HISTORY_LIMITS_TEXT}</Alert>
      <div className="row-tight">
        <Button size="sm" variant="secondary" onClick={onSearchInstead}>Search the data instead</Button>
        <Text variant="body-sm-normal" color="subtle">Drops these searches and lets you write a query and time range.</Text>
      </div>
    </div>
  );
}
