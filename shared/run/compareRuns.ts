// 1.3.134 Compare runs (Runs > select 2 to 4 > Compare): one row per measure and per setting, a column per
// run, and which rows differ. Pure; the page (src/pages/CompareRunsPage.tsx) reads the runs and renders it.
import { runStats } from './stats.js';
import { summaryStats } from './runStats.js';
import { durationText, fmtBytes, numText } from '../text.js';
import type { Run, RunConfig } from '../types.js';

export const MAX_COMPARE = 4;

export interface CompareRow {
  section: 'Outcome' | 'Speed' | 'Settings';
  label: string;
  values: string[];
  /** The values aren't all the same. */
  differs: boolean;
  /** For speed rows: the run with the best value (lowest time, highest rate). */
  best?: number;
}

const num = (n: number | undefined) => (n === undefined ? '—' : numText(Math.round(n)));

/** The settings worth comparing, in words (not every field: ids and filled-in values would always differ). */
const SETTINGS: Array<[string, (c: RunConfig) => string]> = [
  ['Delivery', (c) => (c.delivery === 'export' ? `Export to ${c.export?.kind === 'search' ? 'Lakehouse' : 'Lake'}` : c.delivery === 'collect' ? 'Stream Replay' : c.delivery === 'lake' ? 'Lake cache' : c.delivery === 'direct' ? 'Direct to Stream' : 'Search only')],
  ['Query', (c) => c.query],
  ['Time range', (c) => durationText((c.latest - c.earliest) * 1000, 'words')],
  ['Chunk size', (c) => c.chunkLabel],
  ['Parallel searches', (c) => String(c.concurrency)],
  ['Control', (c) => (c.control === 'manual' ? 'Manual' : 'Auto')],
  ['Retries', (c) => String(c.retries)],
  ['Timeout per chunk', (c) => `${c.jobTimeoutMinutes} minutes`],
  ['Row limit', (c) => num(c.rowLimit)],
  ['Split at the limit', (c) => (c.autoSplit ? 'Yes' : 'No')],
  ['Order', (c) => c.order],
  ['Verify counts', (c) => (c.verifyCounts ? 'Yes' : 'No')],
  ['Destination', (c) => c.export?.datasetId ?? c.lake?.datasetId ?? c.collect?.land?.dataset ?? c.collect?.output ?? c.send?.group ?? '—'],
  ['Results per search', (c) => (c.maxResults ? num(c.maxResults) : 'Usage Group default')],
];

export function compareRuns(runs: Run[], now: number): CompareRow[] {
  const s = runs.map((r) => runStats(r, now));
  const t = runs.map((r) => summaryStats(r));
  const row = (section: CompareRow['section'], label: string, values: string[], score?: Array<number | undefined>, lowIsBest = true): CompareRow => {
    const differs = new Set(values).size > 1;
    let best: number | undefined;
    if (score && differs) {
      const known = score.map((v, i) => [v, i] as const).filter((x): x is readonly [number, number] => x[0] !== undefined);
      if (known.length > 1) best = known.reduce((a, b) => ((lowIsBest ? b[0] < a[0] : b[0] > a[0]) ? b : a))[1];
    }
    return { section, label, values, differs, ...(best !== undefined ? { best } : {}) };
  };
  const rows: CompareRow[] = [
    row('Outcome', 'Status', runs.map((r) => r.status.replaceAll('_', ' '))),
    row('Outcome', 'Chunks', s.map((x) => `${num(x.completed)} of ${num(x.total)} done${x.failed ? `, ${num(x.failed)} failed` : ''}`)),
    row('Outcome', 'Events found', s.map((x) => num(x.events))),
    row('Outcome', 'Events delivered', t.map((x) => num(x.delivered))),
    row('Outcome', 'Retried chunks', s.map((x) => num(x.retried)), s.map((x) => x.retried)),
    row('Outcome', 'Validation', t.map((x) => x.verdict ?? '—')),
    row('Speed', 'Took', s.map((x) => durationText(x.totalMs ?? x.elapsedMs)), s.map((x) => x.totalMs ?? x.elapsedMs)),
    row('Speed', 'Typical chunk', s.map((x) => durationText(x.typicalChunkMs)), s.map((x) => x.typicalChunkMs)),
    row('Speed', 'Events per minute', s.map((x) => num(x.eventsPerMinute)), s.map((x) => x.eventsPerMinute), false),
    row('Speed', 'Search time, all chunks', t.map((x) => durationText(x.searchMs)), t.map((x) => x.searchMs || undefined)),
    row('Speed', 'Bytes read', t.map((x) => (x.bytes !== undefined ? fmtBytes(x.bytes) : '—')), t.map((x) => x.bytes)),
    ...SETTINGS.map(([label, f]) => row('Settings', label, runs.map((r) => f(r.config)))),
  ];
  return rows;
}

/** One sentence for the top of the page: which run was fastest and by how much. */
export function compareHeadline(runs: Run[], rows: CompareRow[], now: number): string {
  const took = rows.find((r) => r.label === 'Took');
  if (!took || took.best === undefined || runs.length < 2) return 'These runs took the same time.';
  const s = runs.map((r) => runStats(r, now));
  const times = s.map((x) => x.totalMs ?? x.elapsedMs);
  const fast = times[took.best]!;
  const slow = Math.max(...times);
  const ratio = fast > 0 ? slow / fast : undefined;
  const differ = rows.filter((r) => r.section === 'Settings' && r.differs).map((r) => r.label.toLowerCase());
  return `"${runs[took.best]!.config.name}" was fastest${ratio && ratio >= 1.1 ? `, ${ratio.toFixed(1)}× faster than the slowest` : ''}. ${differ.length ? `Settings that differ: ${differ.join(', ')}.` : 'Their settings match.'}`;
}
