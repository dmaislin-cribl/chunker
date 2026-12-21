// 1.3.127: Copy time range, wherever a run (or a chunk, a benchmark) shows its range. The text is
// Cribl Search's own date-range format (rangeToClipboard), so every time picker in the app, and
// Cribl Search's, takes it with Paste date range.
import { IconButton, Toast, Tooltip } from '@capra/core';
import { CopyOutlined } from '@capra/icons';
import type { TimeZoneMode } from '../../shared/types';
import { writeClipboard } from '../lib/clipboard';
import { rangeToClipboard } from '../lib/timeRange';

/** Copies the range; the toast says where it can be pasted. */
export async function copyRange(earliest: number | undefined, latest: number | 'now' | undefined, tz: TimeZoneMode): Promise<void> {
  if (earliest === undefined || latest === undefined) {
    Toast.error('Set a time range first.');
    return;
  }
  try {
    await writeClipboard(rangeToClipboard(earliest, latest, tz));
    Toast.success('Time range copied. Paste it with Paste date range in any time picker here (New run, New benchmark, a run\'s Results), or in Cribl Search.');
  } catch (e) {
    Toast.error(`Could not copy: ${(e as Error).message}`);
  }
}

export default function CopyRangeButton({ earliest, latest, tz, label = 'Copy time range' }: { earliest?: number; latest?: number | 'now'; tz: TimeZoneMode; label?: string }) {
  return (
    <Tooltip title={label}>
      <IconButton icon={CopyOutlined} aria-label={label} size="sm" variant="tertiary" onClick={() => void copyRange(earliest, latest, tz)} />
    </Tooltip>
  );
}
