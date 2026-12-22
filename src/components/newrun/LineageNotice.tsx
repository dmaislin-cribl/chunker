// 1.3.110: under the time range, the range earlier runs wrote into the source dataset
// (shared/run/lineage.ts), so a Lake to Lakehouse run copies what the Lake copy holds.
import { Alert, Button } from '@capra/core';
import { fmtDuration, fmtTime, tzLabel, fmtNum } from '../../lib/format';
import type { LineageSuggestion } from '../../../shared/run/lineage';
import type { TimeZoneMode } from '../../../shared/types';
import { plural } from '../../../shared/text';

interface Props {
  s: LineageSuggestion;
  tz: TimeZoneMode;
  earliest?: number;
  latest?: number;
  query: string;
  /** Puts back the range the page had before the record filled it in. */
  undo?: () => void;
  onUse: () => void;
  onQuery: (q: string) => void;
}

export function LineageNotice({ s, tz, earliest, latest, query, undo, onUse, onQuery }: Props) {
  const t = (x: number) => fmtTime(x, tz).slice(0, 16);
  const same = earliest === s.earliest && latest === s.latest;
  const last = s.entries[0]!;
  const who = s.entries.length === 1
    ? `Run "${last.runName}" (finished ${t(Math.floor(last.finishedAt / 1000))})`
    : `${s.entries.length} runs (newest "${last.runName}")`;
  const unfinished = s.missing ? `${plural(s.missing, 'chunk')} of ${s.entries.length === 1 ? 'that run' : 'those runs'} did not finish` : '';
  const gaps = s.gapSeconds > 0
    ? [`${fmtDuration(s.gapSeconds * 1000)} inside the range is not in ${s.datasetId}${unfinished ? ` (${unfinished})` : ''}. To copy those windows too, re-run the failed chunks of that run first`]
    : unfinished ? [unfinished] : [];
  const clean = s.cleanQuery && s.cleanQuery !== query.trim() ? s.cleanQuery : undefined;
  const actions = [
    !same ? { label: 'Use this time range', onClick: onUse } : undefined,
    same && undo ? { label: 'Undo', onClick: undo } : undefined,
  ].filter((a): a is { label: string; onClick: () => void } => !!a);
  return (
    <Alert appearance={gaps.length ? 'warning' : 'info'} layout="inline" title={`${s.datasetId} was filled by ${s.entries.length === 1 ? 'an earlier run' : 'earlier runs'}`}
      {...(actions[0] ? { action: actions[0] } : {})}>
      {`${who} wrote ${s.datasetId} from ${t(s.earliest)} to ${t(s.latest)} (${tzLabel(tz)}). `}
      {same ? 'The time range is set to it, so this run copies exactly what is there.' : 'Set the time range to it to copy exactly what is there.'}
      {gaps.length ? ` ${gaps.join('; ')}.` : ''}
      {last.retried ? ` ${fmtNum(last.retried)} events in it come from attempts that were retried.` : ''}
      {clean && (
        <div className="row-tight">
          <Button size="sm" variant="secondary" onClick={() => onQuery(clean)}>Leave out retried attempts</Button>
        </div>
      )}
    </Alert>
  );
}
