// The run page's Activity tab (1.3.108: moved out of src/pages/RunDetailPage.tsx, unchanged).
import { Button, Text } from '@capra/core';
import { Play } from '@capra/icons';
import type { Run } from '../../../shared/types';
import { browserEngine } from '../../lib/browserEngine';
import { fmtStamp } from '../../lib/format';
import { HelpHeading } from '../HelpTip';

export function ActivityTab({ run }: { run: Run }) {
  const lines = [...run.log].reverse();
  return (
    <div className="span-12 panel stack-sm">
      <div className="row-between">
        <HelpHeading help="The run's log: launches, retries, splits, commands and errors.">Activity</HelpHeading>
        <Text variant="body-sm-normal" color="subtle">Newest first · last {run.log.length} entries</Text>
      </div>
      {lines.map((l, i) => (
        <div key={i} className="log-line">
          <Text variant="body-sm-normal" color="subtle">{fmtStamp(l.at)}:{String(new Date(l.at).getSeconds()).padStart(2, '0')}</Text>
          <Text variant="body-sm-semibold" color={l.level === 'error' ? 'attention' : l.level === 'warn' ? 'warning' : 'subtle'}>{l.level}</Text>
          <Text variant="body-sm-normal">{l.chunkId ? `[${l.chunkId}] ` : ''}{l.message}</Text>
        </div>
      ))}
      {!lines.length && <Text color="subtle">No activity yet.</Text>}
      <div><Button size="sm" leadingIcon={Play} variant="tertiary" onClick={() => browserEngine.wake()}>Refresh</Button></div>
    </div>
  );
}
