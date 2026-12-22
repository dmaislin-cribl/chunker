// Try a short window first (1.3.116, Stream Replay's Destinations): send one short window, check where its
// events landed, then pause until the user presses Continue. shared/stream/trial.ts holds the rules.
import { Checkbox, NumberField, Radio, RadioGroup, Text } from '@capra/core';
import { useState } from 'react';

import { TRIAL_CHOICES, TRIAL_MIN_SECONDS } from '../../../shared/stream/trial';
import type { CollectConfig } from '../../../shared/types';

interface Props {
  value: CollectConfig;
  onChange: (c: CollectConfig) => void;
  /** The run's chunk length (seconds), to say what "First chunk" means. */
  chunkSeconds: number;
  chunkLabel: string;
  /** Easy (1.3.117): the checkbox and one line; Expert picks the window. */
  easy?: boolean;
}

const pickOf = (s: number | undefined) => TRIAL_CHOICES.find((c) => c.seconds === (s ?? 0))?.id ?? 'custom';

export default function TrialFields({ value, onChange, chunkSeconds, chunkLabel, easy }: Props) {
  const on = !!value.trial;
  const seconds = value.trial?.seconds ?? 0;
  const [custom, setCustom] = useState(pickOf(seconds) === 'custom');
  const choice = custom ? 'custom' : pickOf(seconds);
  const set = (s: number | undefined) => onChange({ ...value, trial: { ...(s ? { seconds: s } : {}) } });
  const window = seconds > 0 ? Math.min(seconds, chunkSeconds || seconds) : chunkSeconds;
  const words = (s: number) => {
    const n = s % 3600 === 0 ? s / 3600 : Math.round(s / 60);
    return `${n} ${s % 3600 === 0 ? 'hour' : 'minute'}${n === 1 ? '' : 's'}`;
  };
  const where = value.land?.dataset ? `in ${value.land.dataset}` : 'in the dataset';
  return (
    <div className="stack-sm">
      <Checkbox checked={on} onChange={(e) => onChange({ ...value, trial: e.target.checked ? { seconds: 900 } : undefined })}>Try a short window first</Checkbox>
      {on && easy && (
        <Text variant="body-sm-normal" color="subtle">
          {`The run sends ${words(window || 3600)} first, checks where its events landed (${where}) and pauses for you; Continue sends the rest, and nothing is sent twice. Expert picks another window.`}
        </Text>
      )}
      {on && !easy && (
        <>
          <RadioGroup name="trial-window" aria-label="Window to try first" layout="horizontal" value={choice}
            onChange={(e) => {
              const id = e.target.value;
              setCustom(id === 'custom');
              if (id !== 'custom') set(TRIAL_CHOICES.find((c) => c.id === id)?.seconds || undefined);
              else if (!seconds) set(1800);
            }}>
            {TRIAL_CHOICES.map((c) => <Radio key={c.id} value={c.id}>{c.id === 'chunk' ? `First chunk (${chunkLabel})` : c.label}</Radio>)}
          </RadioGroup>
          {choice === 'custom' && (
            <div className="field-pair">
              <NumberField label="Window (minutes)" min={TRIAL_MIN_SECONDS / 60} max={Math.max(1, Math.floor((chunkSeconds || 86_400) / 60))} value={Math.round(seconds / 60) || 30}
                onChange={(n) => set(Number.isFinite(n) ? Math.max(TRIAL_MIN_SECONDS, Math.round(n) * 60) : 1800)}
                helperText={`At most one chunk (${chunkLabel}).`} />
            </div>
          )}
          <Text variant="body-sm-normal" color="subtle">
            {`The run sends ${words(window || 3600)} first, from the end it starts at, checks where its events landed (${where}, with their own time or not) and pauses for you. Continue sends the rest. The window is part of the run, so nothing is sent twice.`}
          </Text>
        </>
      )}
    </div>
  );
}
