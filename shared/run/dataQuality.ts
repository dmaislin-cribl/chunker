// 1.3.134 Data quality on a run's destination (Validation > Check data quality): read-only searches over the
// run's own window and, for tagged datasets, only this run's events. Duplicates are events whose `_raw` is
// identical. A tagged export's superseded attempts are left out (exportCleanQuery), so what is left is
// what a clean read sees: duplicates there come from the source, not from a retry.
import { leafChunks } from './chunking.js';
import { chunkTags } from './resume.js';
import { exportCleanQuery, kqlString } from '../plan/query.js';
import type { Run } from '../types.js';
import { runDestination } from './examples.js';
import { numText } from '../text.js';

export interface QualityPlan {
  datasetId: string;
  label: string;
  earliest: number;
  latest: number;
  /** One row over the run's range (the search's own time filter): events, duplicated (distinct _raw seen more than once), extra (copies beyond the first). */
  query: string;
  /** Shows each duplicated _raw with how often (up to 20), for a look. */
  examples: string;
  /** Tagged export: the same, leaving out attempts that were superseded (what a clean read sees). */
  tagged: boolean;
}

export interface QualityResult {
  events: number;
  duplicated: number;
  extra: number;
}

export function qualityPlan(run: Run): QualityPlan | undefined {
  const d = runDestination(run);
  if (!d) return undefined;
  const { earliest, latest } = run.config;
  const done = leafChunks(run.chunks).filter((c) => c.status === 'completed');
  const base = d.tagged ? exportCleanQuery(d.datasetId, run.id, run.cache?.supersededTags ?? [], done.flatMap(chunkTags)) : `dataset=${kqlString(d.datasetId)}`;
  return {
    datasetId: d.datasetId,
    label: d.label,
    earliest,
    latest,
    tagged: d.tagged,
    query: `${base} | summarize n=count() by _raw | summarize events=sum(n), duplicated=countif(n > 1), extra=sum(n) - count()`,
    examples: `${base} | summarize n=count() by _raw | where n > 1 | sort by n desc | limit 20`,
  };
}

const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : 0) || 0;

export function readQuality(row: Record<string, unknown> | undefined): QualityResult | undefined {
  if (!row) return undefined;
  return { events: num(row.events), duplicated: num(row.duplicated), extra: num(row.extra) };
}

/** What the numbers mean, in sentences, worst first. */
export function qualityVerdict(r: QualityResult, p: Pick<QualityPlan, 'tagged'>, delivered?: number): { level: 'pass' | 'warn'; lines: string[] } {
  const n = (x: number) => numText(x);
  const lines: string[] = [];
  if (r.extra > 0) lines.push(`${n(r.extra)} extra ${r.extra === 1 ? 'copy' : 'copies'} of ${n(r.duplicated)} ${r.duplicated === 1 ? 'event' : 'events'} with the same _raw.${p.tagged ? ' Retried attempts are already left out, so the source holds them more than once (or they are truly identical events).' : ' They may come from the source, or from a chunk that ran twice.'}`);
  if (delivered !== undefined && delivered !== r.events) lines.push(`The dataset holds ${n(r.events)} events in the run's range; the run reported ${n(delivered)}.${r.events < delivered ? ' Lake can take a few minutes to make new files searchable.' : ' Other runs or sources may write to it too.'}`);
  if (!lines.length) lines.push(`${n(r.events)} events in the run's range, no duplicates.`);
  return { level: r.extra || (delivered !== undefined && delivered !== r.events) ? 'warn' : 'pass', lines };
}
