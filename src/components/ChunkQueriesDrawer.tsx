import { Button, Drawer, Text, Toast } from '@capra/core';
import { useMemo, useState } from 'react';
import { chunkQueries, TAG_PLACEHOLDER } from '../../shared/run/report';
import type { Chunk, RunConfig, TimeZoneMode } from '../../shared/types';
import { fmtTime, fmtNum } from '../lib/format';
import { writeClipboard } from '../lib/clipboard';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  config: RunConfig;
  runId: string;
  chunks: Pick<Chunk, 'id' | 'earliest' | 'latest' | 'cacheTag'>[];
  tz: TimeZoneMode;
}

const PAGE = 50;

/** Read-only: the exact query and time range each chunk sends to Cribl Search. */
export default function ChunkQueriesDrawer({ isOpen, onClose, config, runId, chunks, tz }: Props) {
  const [shown, setShown] = useState(PAGE);
  const rows = useMemo(() => (isOpen ? chunkQueries(config, runId, chunks, shown) : []), [isOpen, config, runId, chunks, shown]);
  const same = rows.length > 1 && rows.every((r) => r.query === rows[0].query);
  const copy = (t: string) => writeClipboard(t).then(() => Toast.success('Copied.'), () => Toast.error('Could not copy.'));
  return (
    <Drawer isOpen={isOpen} onClose={onClose} width={760} mode="overlay" title={`Chunk queries (${fmtNum(chunks.length)})`}>
      <div className="stack-md">
        <Text variant="body-sm-normal" color="subtle">
          {`Exactly what each chunk sends to Cribl Search, with its own time range (earliest and latest are set on the search job, not in the query).${rows.some((r) => r.query.includes(TAG_PLACEHOLDER)) ? ` ${TAG_PLACEHOLDER} is filled in when the chunk starts, with a new value for each attempt.` : ''}${same ? ' Every chunk runs the same query; only the time range differs.' : ''}`}
        </Text>
        {same && (
          <div className="stack-sm">
            <pre className="billy-code">{rows[0].query}</pre>
            <div><Button size="sm" variant="tertiary" onClick={() => void copy(rows[0].query)}>Copy query</Button></div>
          </div>
        )}
        <div className="stack-sm">
          {rows.map((r) => (
            <div key={r.id} className="stack-xs">
              <Text variant="body-sm-semibold">{`${r.id}: ${fmtTime(r.earliest, tz)} → ${fmtTime(r.latest, tz)}`}</Text>
              {!same && <pre className="billy-code">{r.query}</pre>}
            </div>
          ))}
        </div>
        {shown < chunks.length && <div><Button size="sm" variant="secondary" onClick={() => setShown(shown + PAGE)}>{`Show ${Math.min(PAGE, chunks.length - shown)} more`}</Button></div>}
      </div>
    </Drawer>
  );
}
