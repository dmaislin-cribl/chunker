import { Button, defineColumns } from '@capra/core';
import type { Provisioning } from '../../../shared/api';
import type { ChunkUnit } from '../../../shared/run/chunking';

/** Events per search when sizing chunks by events (1.3.76: 50,000, Cribl's default results limit). */
export const DEFAULT_TARGET_EVENTS = 50_000;

export { nowSec } from '../../lib/format';
/** A range ending closer to now than this gets a late-data warning. */
export { SETTLE_SECONDS } from '../../lib/useAllTime';

/** Expresses a saved chunk size in the largest unit that divides it evenly. */
export function splitChunkSize(seconds: number): { amount: number; unit: ChunkUnit } {
  if (seconds % 86_400 === 0) return { amount: seconds / 86_400, unit: 'days' };
  if (seconds % 3600 === 0) return { amount: seconds / 3600, unit: 'hours' };
  return { amount: Math.max(1, Math.round(seconds / 60)), unit: 'minutes' };
}

export const UNITS = [
  { id: 'minutes', label: 'Minutes' },
  { id: 'hours', label: 'Hours' },
  { id: 'days', label: 'Days' },
];

export interface TestResult {
  state: 'running' | 'done' | 'error';
  /** An all-time test (1.3.61): up to testN events, unsorted. */
  all?: boolean;
  message?: string;
  rows?: Record<string, unknown>[];
  total?: number;
  ms?: number;
  /** The window searched and, with {{earliest}}/{{latest}}, the query as it ran. */
  window?: string;
  filled?: string;
  /** Generic HTTP: every event came back stamped with the window's end (no time of its own). */
  stamped?: boolean;
  /** 1.3.103: the Cribl Search test's window and the one dataset it read, for the event size check. */
  range?: { earliest: number; latest: number };
  dataset?: string;
  /** While running: Cribl Search is provisioning compute for the test. */
  provisioning?: Provisioning;
}

export type HistoryRow = { id: string; chunk: string; window: string; from: string; remove?: () => void };
export const HISTORY_COLUMNS = defineColumns<HistoryRow>([
  { id: 'chunk', label: 'Chunk' },
  { id: 'id', label: 'Search job', render: (v) => <code>{String(v)}</code> },
  { id: 'window', label: 'Window' },
  { id: 'from', label: 'From' },
  { id: 'remove', label: '', render: (v) => (typeof v === 'function' ? <Button size="sm" variant="secondary" onClick={v as () => void}>Remove</Button> : null) },
]);
