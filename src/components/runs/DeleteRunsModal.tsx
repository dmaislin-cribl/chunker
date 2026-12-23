// 1.3.147: Runs > Delete: the confirmation and the delete (archived copies, Stream leftovers kept, optional
// search jobs). Split out of src/pages/RunsPage.tsx.
import { createdJobIds } from '../../../shared/run/runJobs';
import { Alert, Button, Checkbox, Modal, Text, Toast } from '@capra/core';
import { useState } from 'react';
import type { RunSummary } from '../../../shared/types';
import { streamLeftoverText } from '../../lib/actions';
import { streamLeftovers } from '../../../shared/stream/streamRouting';
import { api, store } from '../../lib/clients';
import { currentUser } from '../../lib/env';
import { useCurrentUser } from '../../lib/hooks';
import { othersRunsNote } from '../../../shared/run/ownership';
import { errMsg } from '../../../shared/text';
import { noteQuiet } from '../../../shared/app/bestEffort';

/** No save for this long while it should be running: the engine can't drive it (1.3.82). */
export const ENGINE_GONE_MS = 10 * 60_000;

export default function DeleteRunsModal({ runs, onClose, onDone }: { runs: RunSummary[]; onClose: () => void; onDone: () => void }) {
  const othersNote = othersRunsNote(runs.map((r) => r.createdBy), useCurrentUser(), 'Deleting them');
  const [alsoJobs, setAlsoJobs] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string>();
  const names = runs.slice(0, 8).map((r) => `"${r.name}"`).join(', ') + (runs.length > 8 ? ` and ${runs.length - 8} more` : '');

  async function go() {
    setBusy(true);
    let deleted = 0;
    let archived = 0;
    let jobs = 0;
    const by = (await currentUser()) ?? undefined;
    const failures: string[] = [];
    for (const [i, r] of runs.entries()) {
      setProgress(`Deleting ${i + 1} of ${runs.length}…`);
      try {
        const full = await store.getRun(r.id);
        // Re-check: a run may have been retried since the list was loaded.
        if (full && (full.status === 'running' || full.status === 'waiting_to_send') && Date.now() - Math.max(full.updatedAt, full.heartbeat?.at ?? 0) <= ENGINE_GONE_MS) {
          failures.push(`"${r.name}" is still running (stop it first)`);
          continue;
        }
        // 1.3.76: never delete a run whose Stream cleanup isn't done (it would leave its Route in Stream).
        const left = full ? streamLeftovers(full) : [];
        if (left.length) {
          failures.push(`"${r.name}": ${streamLeftoverText(left)}`);
          continue;
        }
        if (alsoJobs && full) {
          for (const id of createdJobIds(full)) {
            try {
              await api.deleteJob(id);
              jobs++;
            } catch (quietErr) {
              noteQuiet('RunsPage', quietErr);
              /* search history may already have expired it */
            }
          }
        }
        if ((await store.deleteRun(r.id, { by })).archived) archived++;
        deleted++;
      } catch (e) {
        failures.push(`"${r.name}": ${errMsg(e)}`);
      }
    }
    setBusy(false);
    if (deleted) Toast.success(`Deleted ${deleted} ${deleted === 1 ? 'run' : 'runs'}${alsoJobs ? ` and ${jobs} search ${jobs === 1 ? 'job' : 'jobs'}` : ''}.${archived ? ` ${archived === deleted ? (deleted === 1 ? 'A copy is' : 'Copies are') : `Copies of ${archived} are`} in the run archive.` : ''}`);
    if (failures.length) Toast.error(`Not deleted: ${failures.join('; ')}`);
    onDone();
  }

  return (
    <Modal
      isOpen
      size="md"
      title={runs.length === 1 ? 'Delete this run?' : `Delete ${runs.length} runs?`}
      onClose={onClose}
      onIsOpenChange={(o) => !o && !busy && onClose()}
      footer={
        <Modal.FooterActions>
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button appearance="danger" onClick={() => void go()} pending={busy}>{runs.length === 1 ? 'Delete run' : `Delete ${runs.length} runs`}</Button>
        </Modal.FooterActions>
      }
    >
      <div className="stack-md">
        <Text>{`${names} will be removed from the app: their chunks, activity and results summary. Data they already wrote to Lake, Lakehouse or Stream is not touched, and Lake cache datasets stay listed under Cache datasets. A copy of each is kept in the run archive (Archive, at the top of Runs) unless Settings turn it off, so you can restore it or run it again.`}</Text>
        {othersNote && <Alert appearance="warning" layout="inline" title="Not all of these are yours">{othersNote}</Alert>}
        <Checkbox checked={alsoJobs} onChange={(e) => setAlsoJobs(e.target.checked)}>
          Also delete their search jobs from Cribl Search history (the last attempt of each chunk)
        </Checkbox>
        {progress && <Text variant="body-sm-normal" color="subtle">{progress}</Text>}
      </div>
    </Modal>
  );
}
