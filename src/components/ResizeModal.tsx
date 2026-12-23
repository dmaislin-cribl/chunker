import { Alert, Button, Checkbox, Modal, NumberField, Radio, RadioGroup, SelectField, Text, type Key } from '@capra/core';
import { observedRate, sizeAdjective, sizeForEvents } from '../../shared/plan/suggest';
import { useEffect, useMemo, useState } from 'react';
import { chunkLabel, isUnstarted, leafChunks, replanUnstarted, toSeconds, type ChunkUnit } from '../../shared/run/chunking';
import type { Run } from '../../shared/types';
import { pauseAfterEach, waitsForEach } from '../../shared/plan/pacing';
import { fmtNum } from '../lib/format';

const UNITS = [
  { id: 'minutes', label: 'Minutes' },
  { id: 'hours', label: 'Hours' },
  { id: 'days', label: 'Days' },
];

function split(seconds: number): { amount: number; unit: ChunkUnit } {
  if (seconds % 86_400 === 0) return { amount: seconds / 86_400, unit: 'days' };
  if (seconds % 3600 === 0) return { amount: seconds / 3600, unit: 'hours' };
  return { amount: Math.max(1, Math.round(seconds / 60)), unit: 'minutes' };
}

interface Props {
  run: Run;
  isOpen: boolean;
  onClose: () => void;
  maxChunks: number;
  maxConcurrency: number;
  onApply: (c: PacingChange) => Promise<void>;
  /** Opened from a failure (1.3.73): start from smaller chunks and a longer pause. */
  suggest?: boolean;
}

export interface PacingChange {
  chunkSeconds?: number;
  chunkLabel?: string;
  concurrency?: number;
  targetEvents?: number;
  waitForEach?: boolean;
  pauseSeconds?: number;
}

/** What to start from after chunks failed: half the events (or time) per chunk, one at a time, a longer pause. */
export function pacingSuggestion(run: Pick<Run, 'config'>): { targetEvents?: number; seconds: number; pauseSeconds: number } {
  const c = run.config;
  return {
    ...(c.targetEvents ? { targetEvents: Math.max(1000, Math.round(c.targetEvents / 2)) } : {}),
    seconds: Math.max(c.minChunkSeconds || 60, Math.floor(c.chunkSeconds / 2)),
    pauseSeconds: Math.min(3600, Math.max(60, (c.pauseSeconds ?? 0) * 2)),
  };
}

/** Running or paused run (1.3.73: Pacing): the size of the chunks that have not started, how many
 * run at a time, and whether each waits for the last to finish, with a pause after each. */
export default function ResizeModal({ run, isOpen, onClose, maxChunks, maxConcurrency, onApply, suggest }: Props) {
  const init = split(run.config.chunkSeconds);
  const [amount, setAmount] = useState(init.amount);
  const [unit, setUnit] = useState<ChunkUnit>(init.unit);
  const [concurrency, setConcurrency] = useState(run.config.concurrency);
  const [saving, setSaving] = useState(false);
  const [by, setBy] = useState<'time' | 'events'>(run.config.targetEvents ? 'events' : 'time');
  const [target, setTarget] = useState(run.config.targetEvents ?? 100_000);
  const [wait, setWait] = useState(waitsForEach(run.config));
  const [pause, setPause] = useState(pauseAfterEach(run.config));
  useEffect(() => {
    if (!isOpen) return;
    const s = split(run.config.chunkSeconds);
    setAmount(s.amount);
    setUnit(s.unit);
    setConcurrency(run.config.concurrency);
    setWait(waitsForEach(run.config));
    setPause(pauseAfterEach(run.config));
    // 1.3.152: also size-by and target, so a cancelled suggestion doesn't come back next time.
    setBy(run.config.targetEvents ? 'events' : 'time');
    setTarget(run.config.targetEvents ?? 100_000);
    if (suggest) {
      const g = pacingSuggestion(run);
      if (g.targetEvents) {
        setBy('events');
        setTarget(g.targetEvents);
      } else {
        const h = split(g.seconds);
        setBy('time');
        setAmount(h.amount);
        setUnit(h.unit);
      }
      setWait(true);
      setPause(g.pauseSeconds);
    }
    // 1.3.152: only when the dialog opens: a config change while it is open (Scale up, another user) kept wiping edits.
  }, [isOpen, suggest]); // eslint-disable-line react-hooks/exhaustive-deps

  const leaves = leafChunks(run.chunks);
  // Sizing by events uses what the finished chunks actually returned, else New run's estimate.
  const seen = useMemo(() => observedRate(leaves), [run.chunks]); // eslint-disable-line react-hooks/exhaustive-deps
  const rangeLeft = leaves.filter(isUnstarted).reduce((a, c) => a + (c.latest - c.earliest), 0);
  const estRate = run.estimate?.events && run.config.latest > run.config.earliest ? run.estimate.events / (run.config.latest - run.config.earliest) : undefined;
  const rate = seen?.rate ?? estRate;
  const fit = by === 'events' && rate ? sizeForEvents(target, rate, Math.max(60, rangeLeft), seen?.busiest) : undefined;
  const seconds = by === 'events' ? (fit?.seconds ?? 0) : toSeconds(amount || 0, unit);
  const label = by === 'events' && fit ? chunkLabel(fit.amount, fit.unit) : chunkLabel(amount, unit);
  const unstarted = leaves.filter(isUnstarted).length;
  const preview = useMemo(() => (seconds > 0 ? replanUnstarted(run.chunks, seconds, 'p') : undefined), [run.chunks, seconds]);
  const total = preview ? leaves.length - preview.removed + preview.added : leaves.length;
  const sizeChanged = seconds !== run.config.chunkSeconds;
  const tooMany = total > maxChunks;
  const canSize = run.status === 'paused' || run.status === 'running';
  const pacingChanged = wait !== waitsForEach(run.config) || (wait && pause !== pauseAfterEach(run.config));

  async function apply() {
    setSaving(true);
    try {
      await onApply({
        chunkSeconds: sizeChanged && canSize ? seconds : undefined,
        chunkLabel: sizeChanged && canSize ? label : undefined,
        targetEvents: sizeChanged && canSize && by === 'events' ? target : undefined,
        concurrency: concurrency !== run.config.concurrency ? concurrency : undefined,
        waitForEach: wait !== waitsForEach(run.config) ? wait : undefined,
        pauseSeconds: wait && pause !== pauseAfterEach(run.config) ? pause : undefined,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      size="md"
      title="Pacing"
      onIsOpenChange={(o) => !o && onClose()}
      onClose={onClose}
      footer={
        <Modal.FooterActions>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="primary" pending={saving} disabled={tooMany || !(seconds > 0) || (!sizeChanged && !pacingChanged && concurrency === run.config.concurrency)} onClick={() => void apply()}>Apply</Button>
        </Modal.FooterActions>
      }
    >
      <div className="stack-md">
        <Text variant="body-sm-normal">
          {canSize && unstarted === 0
            ? `Every chunk has started, so a new chunk size changes nothing. Parallel searches, waiting for each chunk and the pause still apply${run.status === 'paused' ? ' after you Resume' : ' to retries and split chunks'}.`
            : canSize
            ? `Only the ${fmtNum(unstarted)} ${unstarted === 1 ? 'chunk that has' : 'chunks that have'} not started are re-planned, over exactly the same time. Finished, running and retried chunks keep their size, so nothing is searched twice or skipped.${run.status === 'paused' ? ' Choose Resume afterwards to carry on.' : ' The run keeps going; the next chunks to start use the new settings.'}`
            : 'The run has finished.'}
        </Text>
        {suggest && (
          <Alert appearance="info" layout="inline" title="Suggested after the failures">
            Smaller chunks, one at a time and a longer pause after each give Cribl Search room to finish each search. Change any of it before you apply.
          </Alert>
        )}
        {canSize && (
          <RadioGroup name="resize-by" aria-label="Size chunks by" layout="horizontal" value={by} onChange={(e) => setBy(e.target.value as 'time' | 'events')}>
            <Radio value="time">By time</Radio>
            <Radio value="events">By events per search</Radio>
          </RadioGroup>
        )}
        {canSize && by === 'events' && (
          <div className="stack-sm">
            <NumberField label="Events per search, about" min={1} value={target} onChange={(v) => setTarget(Number.isFinite(v) ? Math.max(1, Math.round(v)) : 100_000)} />
            <Text variant="body-sm-normal" color="subtle">
              {fit
                ? `${seen ? `The finished chunks returned about ${fmtNum(Math.round(seen.rate * 60))} events a minute` : 'From the estimate New run made'}, so ${sizeAdjective(fit)} chunks hold about ${fmtNum(fit.perChunk)} events${fit.busiestPerChunk > fit.perChunk * 1.2 ? ` (up to about ${fmtNum(fit.busiestPerChunk)} in the busiest period)` : ''}.`
                : 'No chunk has reported a count yet and the run has no estimate, so size it by time for now.'}
            </Text>
          </div>
        )}
        <div className="field-triple">
          <NumberField label="Chunk size" min={1} value={by === 'events' && fit ? fit.amount : amount} disabled={!canSize || by === 'events'} onChange={(v) => setAmount(Number.isFinite(v) ? v : 1)} />
          <SelectField label="Unit" items={UNITS} value={by === 'events' && fit ? fit.unit : unit} disabled={!canSize || by === 'events'} onChange={(k: Key | null) => k && setUnit(k as ChunkUnit)} />
          <NumberField label="Parallel searches at a time" min={1} max={maxConcurrency} value={concurrency} onChange={(v) => setConcurrency(Number.isFinite(v) ? Math.max(1, Math.min(maxConcurrency, Math.round(v))) : 1)} />
        </div>
        <div className="stack-sm">
          <Checkbox checked={wait} onChange={(e) => setWait(e.target.checked)}>Wait for each chunk to finish before starting the next</Checkbox>
          {wait && (
            <NumberField label="Pause after each chunk (seconds)" min={0} max={3600} value={pause} onChange={(v) => setPause(Number.isFinite(v) ? Math.max(0, Math.min(3600, Math.round(v))) : 0)} />
          )}
          <Text variant="body-sm-normal" color="subtle">
            {wait ? `One chunk at a time: the next starts only after the last search has finished${pause ? `, plus ${pause} seconds` : ''}. Parallel searches are ignored while this is on.` : 'Off: chunks start as soon as a parallel search is free.'}
          </Text>
        </div>
        {canSize && sizeChanged && preview && (
          <Alert appearance={tooMany ? 'danger' : 'info'} layout="inline" title={`${fmtNum(preview.removed)} unstarted chunks become ${fmtNum(preview.added)} of ${label}`}>
            {tooMany ? `That makes ${fmtNum(total)} chunks, more than the ${fmtNum(maxChunks)} allowed per run. Use a larger size.` : `The run will have ${fmtNum(total)} chunks in all.`}
          </Alert>
        )}
      </div>
    </Modal>
  );
}
