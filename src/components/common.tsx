import { WithHelp } from './HelpTip';
import { Card, Pill, Progress, Text } from '@capra/core';
import type { ReactNode } from 'react';
import type { ChunkStatus, RunStatus, StepStatus } from '../../shared/types';

type Appearance = 'default' | 'info' | 'danger' | 'warning' | 'success' | 'highlight';

const RUN: Record<RunStatus, [string, Appearance]> = {
  running: ['Running', 'info'],
  paused: ['Paused', 'warning'],
  waiting_to_send: ['Ready to send', 'warning'],
  completed: ['Completed', 'success'],
  completed_with_errors: ['Needs attention', 'warning'],
  failed: ['Failed', 'danger'],
  canceled: ['Stopped', 'default'],
};

const CHUNK: Record<ChunkStatus, [string, Appearance]> = {
  pending: ['Waiting', 'default'],
  launching: ['Starting', 'info'],
  running: ['Running', 'info'],
  completed: ['Done', 'success'],
  failed: ['Failed', 'danger'],
  canceled: ['Stopped', 'default'],
  split: ['Split', 'highlight'],
};

const STEP: Record<StepStatus, [string, Appearance]> = {
  pending: ['Waiting', 'default'],
  running: ['Running', 'info'],
  completed: ['Done', 'success'],
  failed: ['Failed', 'danger'],
  skipped: ['Skipped', 'default'],
};

export function RunStatusPill({ status }: { status: RunStatus }) {
  const [label, appearance] = RUN[status];
  return <Pill variant="muted" appearance={appearance}>{label}</Pill>;
}

export function ChunkStatusPill({ status, throttled, provisioning }: { status: ChunkStatus; throttled?: boolean; provisioning?: boolean }) {
  const [label, appearance] = throttled && status === 'pending' ? ['Throttled', 'warning' as Appearance] : provisioning && status === 'running' ? ['Provisioning', 'info' as Appearance] : CHUNK[status];
  return <Pill variant="muted" appearance={appearance}>{label}</Pill>;
}

export function StepPill({ status }: { status: StepStatus }) {
  const [label, appearance] = STEP[status];
  return <Pill variant="muted" appearance={appearance}>{label}</Pill>;
}

/** 1.3.146: a Cribl Search job's status (or a benchmark search's), one colour per state everywhere. */
const JOB: Record<string, Appearance> = {
  completed: 'success', done: 'success',
  failed: 'danger', timeout: 'danger',
  canceled: 'warning', cancelled: 'warning',
  running: 'info', queued: 'info', new: 'info',
};
/** The colour of a job status; text after a colon ("failed: …") is ignored. */
export const jobAppearance = (status: string): Appearance => JOB[status.split(':')[0]!.trim()] ?? 'default';

/** A job status as Cribl writes it (`label` to word it differently, e.g. "timed out"). */
export function JobStatusPill({ status, label }: { status: string; label?: string }) {
  return <Pill appearance={jobAppearance(status)}>{label ?? status}</Pill>;
}

export function EnginePill({ engine }: { engine: 'backend' | 'browser' }) {
  return engine === 'backend' ? (
    <Pill variant="outline" appearance="success">Server-side</Pill>
  ) : (
    <Pill variant="outline" appearance="warning">In browser</Pill>
  );
}

/** What a metric's number means: a thin top edge in that color (none for neutral numbers). */
export type MetricTone = 'success' | 'warning' | 'danger' | 'info';

export function Metric({ label, value, hint, action, help, tone }: { label: string; value: ReactNode; hint?: string; action?: ReactNode; help?: string; tone?: MetricTone }) {
  const card = (
    // 1.3.79: compact (smaller title, value and padding), so a row of cards doesn't fill the screen.
    <Card className="metric-card">
      <Card.Header>
        <div className="row-between">
          {help ? <WithHelp help={help} label={label}><Card.Title variant="body-sm-semibold">{label}</Card.Title></WithHelp> : <Card.Title variant="body-sm-semibold">{label}</Card.Title>}
          {action}
        </div>
      </Card.Header>
      <Card.Content>
        <div className="stack-xs">
          <Text variant="metric-md">{value}</Text>
          {hint && <div className="metric-hint"><Text variant="body-sm-normal" color="subtle">{hint}</Text></div>}
        </div>
      </Card.Content>
    </Card>
  );
  return tone ? <div className={`metric-tone tone-${tone}`}>{card}</div> : card;
}

export function RunProgress({ done, total, failed }: { done: number; total: number; failed: number }) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <Progress
      aria-label="Chunks completed"
      value={pct}
      appearance={total > 0 && done === total ? 'success' : failed ? 'error' : 'default'}
    />
  );
}
