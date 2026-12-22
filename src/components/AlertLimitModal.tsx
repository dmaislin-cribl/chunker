import { Button, Modal, Text, Toast } from '@capra/core';
import { useState } from 'react';
import { AlertLimitFields } from './RunAlertPanel';
import { alertEvents, alertLimitText, alertLimit, validateAlertLimit } from '../../shared/alerts/notify';
import type { Run, RunAlert } from '../../shared/types';
import { sendCommand } from '../lib/actions';
import { errMsg } from '../../shared/text';

/**
 * Alert limit on the run page (… menu, and the held-back notice): at most this many alerts in any
 * time frame, from now on. Works on running and finished runs (the alertLimit command).
 */
export default function AlertLimitModal({ run, onClose, onSaved }: { run: Run; onClose: () => void; onSaved?: () => void }) {
  const [limit, setLimit] = useState<RunAlert['limit']>(() => run.config.alert?.limit ?? alertLimit(undefined));
  const [saving, setSaving] = useState(false);
  const problems = validateAlertLimit(limit);
  const save = async (value: RunAlert['limit'] | null) => {
    setSaving(true);
    try {
      await sendCommand(run, 'alertLimit', { alertLimit: value });
      Toast.success(value ? `Alert limit set: ${alertLimitText(alertLimit({ limit: value }))}.` : 'Alert limit back to the default.');
      onSaved?.();
      onClose();
    } catch (e) {
      Toast.error(`Could not change the alert limit: ${errMsg(e)}`);
    } finally {
      setSaving(false);
    }
  };
  const held = run.alertsHeld?.count ?? 0;
  return (
    <Modal
      isOpen
      title={`Alert limit for "${run.config.name}"`}
      onIsOpenChange={(o) => !o && onClose()}
      onClose={onClose}
      footer={
        <Modal.FooterActions>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          {run.config.alert?.limit && <Button variant="tertiary" disabled={saving} onClick={() => void save(null)}>Use the default</Button>}
          <Button variant="primary" pending={saving} disabled={problems.length > 0} onClick={() => void save(limit)}>Save</Button>
        </Modal.FooterActions>
      }
    >
      <div className="stack-md">
        <Text variant="body-sm-normal" color="subtle">
          {`Applies from now on, also while the run goes. Alerts it already sent count toward it.${held ? ` So far the limit held back ${held} ${held === 1 ? 'alert' : 'alerts'}.` : ''}`}
        </Text>
        <AlertLimitFields limit={limit} setLimit={setLimit} digests={alertEvents(run.config.alert).includes('progress')} />
        {problems.length > 0 && <Text variant="body-sm-normal" color="attention">{problems.join(' ')}</Text>}
      </div>
    </Modal>
  );
}
