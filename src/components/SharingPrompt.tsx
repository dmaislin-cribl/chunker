import { Button, Modal, Text, Toast } from '@capra/core';
import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import type { SharingAnswer } from '../../shared/sharing';
import type { RunSummary } from '../../shared/types';
import { sendCommand } from '../lib/actions';
import { store } from '../lib/clients';
import { useRuns } from '../lib/hooks';
import { errMsg } from '../../shared/text';

/** Ask for one run: Apply now, or Not now; Keep full speed on the run page. */
export async function answerSharing(id: string, a: SharingAnswer): Promise<void> {
  const run = await store.getRun(id);
  if (!run) throw new Error('The run was not found.');
  await sendCommand(run, 'sharing', { sharing: a });
}

/**
 * App-wide (1.3.90): a run asks to make room for other searches (Settings, Search sharing: Ask
 * first). The change applies by itself when the countdown ends unless someone chooses Not now.
 * Closing the dialog only hides it here.
 *
 * 1.3.108: not over the asking run's own page, which shows the same question inline, and only once
 * the page has settled (SETTLE_MS). Opened while a page mounts, the modal made the page inert under
 * controls still mounting, and React Aria warned "<Pressable> child must be focusable" (seen in the
 * browser console on the run page).
 */
const SETTLE_MS = 1_500;

export default function SharingPrompt() {
  const { data } = useRuns(10_000);
  const [hidden, setHidden] = useState<string[]>([]);
  // Re-render every second for the countdown; the time itself is read fresh each render.
  const [, setTick] = useState(0);
  const now = Date.now();
  const [busy, setBusy] = useState(false);
  const { pathname } = useLocation();
  const asking = (data ?? []).filter((r): r is RunSummary & { sharing: { ask: NonNullable<NonNullable<RunSummary['sharing']>['ask']> } } => !!r.sharing?.ask && !hidden.includes(`${r.id}:${r.sharing.ask.at}`) && r.sharing.ask.deadline > now - 5_000 && !pathname.startsWith(`/runs/${r.id}`));
  const r = asking[0];
  const key = r ? `${r.id}:${r.sharing.ask.at}` : '';
  // The question that has waited SETTLE_MS since it appeared, so the dialog may open.
  const [settled, setSettled] = useState('');
  const wait = key;
  useEffect(() => {
    if (!wait) return;
    const t = setTimeout(() => setSettled(wait), SETTLE_MS);
    return () => clearTimeout(t);
  }, [wait]);
  useEffect(() => {
    if (!key) return;
    const t = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [key]);
  if (!r || settled !== wait) return null;
  const left = Math.max(0, Math.ceil((r.sharing.ask.deadline - now) / 1000));
  const hide = () => setHidden((h) => [...h, key]);
  const reply = async (a: SharingAnswer) => {
    setBusy(true);
    try {
      await answerSharing(r.id, a);
      Toast.success(a === 'apply' ? `"${r.name}" makes room now.` : `"${r.name}" keeps its speed for an hour.`);
      hide();
    } catch (e) {
      Toast.error(`Could not answer for "${r.name}": ${errMsg(e)}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      isOpen
      title="Make room for other searches?"
      onIsOpenChange={(o) => !o && hide()}
      onClose={hide}
      footer={
        <Modal.FooterActions>
          <Button variant="secondary" disabled={busy} onClick={() => void reply('decline')}>Not now</Button>
          <Button variant="primary" pending={busy} onClick={() => void reply('apply')}>{left > 0 ? `Apply now (${left} s)` : 'Apply now'}</Button>
        </Modal.FooterActions>
      }
    >
      <div className="stack-sm">
        <Text variant="body-md-semibold">{r.name}</Text>
        <Text variant="body-sm-normal">{r.sharing.ask.why}</Text>
        <Text variant="body-sm-normal" color="subtle">
          {left > 0 ? `This applies by itself in ${left} seconds unless you choose Not now.` : 'The time to answer is up, so the engine applies it on its next pass.'}
          {' Nothing is lost: running chunks finish, and the run carries on where it stopped. It goes back to full speed after the other searches have been quiet for a few minutes. Not now keeps its speed for an hour.'}
        </Text>
        {asking.length > 1 && <Text variant="body-sm-normal" color="subtle">{`${asking.length - 1} more ${asking.length === 2 ? 'run asks' : 'runs ask'} the same after this one.`}</Text>}
      </div>
    </Modal>
  );
}
