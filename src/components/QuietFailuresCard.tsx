// 1.3.134 Health: best-effort calls that failed without stopping anything (shared/app/bestEffort.ts), in this
// browser and in the engine on Cribl (its health record). A row that keeps growing is worth a look.
import { Card, Table, Text, defineColumns } from '@capra/core';
import { useState } from 'react';
import { quietFailures, type QuietFailure } from '../../shared/app/bestEffort';
import { fmtNum, fmtStamp } from '../lib/format';
import { useEvery } from '../lib/useEvery';
import { HelpHeading } from './HelpTip';

type Row = { id: string; where: string; label: string; times: string; when: string; last: string };

export default function QuietFailuresCard({ engine }: { engine?: QuietFailure[] }) {
  const [browser, setBrowser] = useState(() => quietFailures());
  useEvery(() => setBrowser(quietFailures()), 10_000);
  const row = (where: string) => (f: QuietFailure): Row => ({ id: `${where}:${f.label}`, where, label: f.label, times: fmtNum(f.count), when: fmtStamp(f.lastAt), last: f.last });
  const rows = [...(engine ?? []).map(row('Engine on Cribl')), ...browser.map(row('This browser'))];
  const columns = defineColumns<Row>([
    { id: 'where', label: 'Where' },
    { id: 'label', label: 'Part of the app' },
    { id: 'times', label: 'Times' },
    { id: 'when', label: 'Last' },
    { id: 'last', label: 'Last error', render: (_v, r) => <Text variant="body-sm-normal">{r.last}</Text> },
  ]);
  return (
    <Card>
      <Card.Header>
        <HelpHeading help="Some reads and writes are best effort: a summary refresh, a lineage record, a cleanup that is tried again later. When one fails the app carries on, and counts it here. Not found (404) and canceled calls are expected and not counted. The engine's list is since it last started; this browser's, since the page loaded.">
          Quiet failures
        </HelpHeading>
      </Card.Header>
      <Card.Content>
        {rows.length ? (
          <div className="table-scroll"><Table aria-label="Quiet failures" columns={columns} items={rows} visibleColumns={['where', 'label', 'times', 'when', 'last']} density="compact" /></div>
        ) : (
          <Text variant="body-sm-normal" color="subtle">None: every best-effort call worked.</Text>
        )}
      </Card.Content>
    </Card>
  );
}
