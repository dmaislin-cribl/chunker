// 1.3.134 New run's Start review: what the app would clean up in Stream after the run. Nothing is
// cleaned up without approval: tick the box to approve it now, or approve each task on the run page.
import { Alert, Checkbox, Text } from '@capra/core';
import { plannedCleanup } from '../../../shared/stream/cleanupPlan';
import type { RunConfig } from '../../../shared/types';

export default function CleanupPreview({ config, approved, onApproved }: { config: RunConfig; approved: boolean; onApproved: (on: boolean) => void }) {
  const tasks = plannedCleanup(config);
  if (!tasks.length) return null;
  return (
    <Alert appearance="info" layout="inline" title="Cleanup in Stream after the run" data-cleanup-preview>
      <div className="stack-xs">
        <ul className="tight-list">
          {tasks.map((t) => <li key={`${t.kind}:${t.group}`}><Text variant="body-sm-semibold">{t.title}</Text>{` ${t.lines.join(' ')}`}</li>)}
        </ul>
        <Checkbox checked={approved} onChange={(e) => onApproved(e.target.checked)}>Approve this cleanup now</Checkbox>
        <Text variant="body-sm-normal" color="subtle">
          {approved
            ? 'The app does it when the run ends. You can still keep any of it on the run page before then.'
            : 'Nothing is cleaned up until you approve it: the run page lists each task when the run ends, with Approve and Keep.'}
        </Text>
      </div>
    </Alert>
  );
}
