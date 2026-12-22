import { Alert, Button, Modal, NumberField, Text } from '@capra/core';
import { useEffect, useState } from 'react';
import type { Run } from '../../shared/types';
import { capacityText, type SearchCapacity } from '../../shared/plan/searchCapacity';
import { fmtNum } from '../lib/format';

interface Props {
  run: Run;
  isOpen: boolean;
  onClose: () => void;
  maxConcurrency: number;
  /** What Cribl Search allows and what is free now; null when it couldn't be read. */
  capacity?: SearchCapacity | null;
  onApply: (concurrency: number) => Promise<void>;
}

/** A running or paused run: change how many searches run at a time, without touching the ones running (1.3.25). */
export default function ParallelModal({ run, isOpen, onClose, maxConcurrency, capacity, onApply }: Props) {
  const [n, setN] = useState(run.config.concurrency);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (isOpen) setN(run.config.concurrency);
  }, [isOpen, run.config.concurrency]);
  const running = run.chunks.filter((c) => c.status === 'running' || c.status === 'launching').length;
  const was = run.config.concurrency;

  async function apply() {
    setSaving(true);
    try {
      await onApply(n);
      onClose();
    } finally {
      setSaving(false);
    }
  }

  const effect = n === was
    ? undefined
    : n < was
      ? running > n
        ? `The ${running} searches running now are not interrupted. As they finish, no new search starts until fewer than ${n} are running, then the run keeps ${n} at a time.`
        : `New searches start only while fewer than ${n} are running.`
      : run.status === 'paused'
        ? `When you resume, up to ${n} searches run at a time.`
        : `Up to ${n - Math.min(was, n)} more ${n - was === 1 ? 'search starts' : 'searches start'} within about a minute (searches start 10 seconds apart at most), next to the ${running} running now.`;

  // This run's searches already hold slots; only the extra ones need free ones.
  const extra = Math.max(0, n - running);
  const short = capacity?.available !== undefined && extra > capacity.available
    ? `${extra} more ${extra === 1 ? 'search needs' : 'searches need'} a free slot and ${capacity.available} ${capacity.available === 1 ? 'is' : 'are'} free now: Cribl Search queues the rest until searches finish${capacity.dynamic && capacity.ceiling > capacity.now ? ' or the dynamic cap grows' : ''}, and the run slows to match.`
    : undefined;

  return (
    <Modal
      isOpen={isOpen}
      size="sm"
      title="Change parallel searches at a time"
      onIsOpenChange={(o) => !o && onClose()}
      onClose={onClose}
      footer={
        <Modal.FooterActions>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="primary" pending={saving} disabled={n === was} onClick={() => void apply()}>Apply</Button>
        </Modal.FooterActions>
      }
    >
      <div className="stack-md">
        <Text variant="body-sm-normal">
          {`The run is set to ${was} at a time and has ${running} ${running === 1 ? 'search' : 'searches'} running now. A change applies to the searches that start next; running searches always finish.`}
        </Text>
        <NumberField label="Parallel searches at a time" min={1} max={maxConcurrency} value={n}
          onChange={(v) => setN(Number.isFinite(v) ? Math.max(1, Math.min(maxConcurrency, Math.round(v))) : 1)}
          helperText={`Up to ${fmtNum(maxConcurrency)}.${capacity ? ` ${capacityText(capacity)}` : capacity === null ? " The app could not read Cribl Search's limits." : ''}`} />
        {short && <Alert appearance="warning" layout="inline">{short}</Alert>}
        {run.config.tuneConcurrency && <Text variant="body-sm-normal" color="subtle">Throughput tuning is on: the run goes to your new number and measures again from there, and still steps down if Cribl Search is saturated.</Text>}
        {effect && <Alert appearance="info" layout="inline">{effect}</Alert>}
      </div>
    </Modal>
  );
}
