// The run page's summary (1.3.97): where the data comes from, the time range it covers and where it
// goes, in full, above the numbers. Built from the flow model, so it says what the diagram says.
import { flowLabels, methodOf, modelFromRun, type FlowDest, type FlowMethod } from '../app/flowModel.js';
import { leafChunks } from './chunking.js';
import { datasetsInQuery } from '../plan/query.js';
import type { Run } from '../types.js';
import { numText } from '../text.js';

export interface RunSummary {
  source: { names: string[]; note: string; query?: string };
  range: { from: string; to: string; tz: 'Local' | 'UTC'; span: string; chunks: string };
  destination: { items: Array<Pick<FlowDest, 'label' | 'kind'>>; note: string };
}

const HOW: Record<FlowMethod, string> = {
  collect: 'sent on by Stream as each Collector run finishes',
  direct: 'sent to Stream as each chunk finishes',
  lake: 'staged in a Lake cache, checked, then delivered',
  'export-lake': 'written to the Lake dataset as each chunk finishes',
  'export-search': 'written to the Lakehouse dataset as each chunk finishes',
  search: 'kept in Cribl Search history, one job per chunk',
};

/** How long a range is, in words: "252 days", "36 hours", "45 minutes". */
export function spanWords(seconds: number): string {
  const n = (v: number, w: string) => `${numText(v)} ${w}${v === 1 ? '' : 's'}`;
  if (seconds >= 2 * 86_400) {
    const d = Math.floor(seconds / 86_400);
    const h = Math.round((seconds - d * 86_400) / 3600);
    return h && d < 30 ? `${n(d, 'day')} ${n(h, 'hour')}` : n(Math.round(seconds / 86_400), 'day');
  }
  if (seconds >= 7200) return n(Math.round(seconds / 3600), 'hour');
  return n(Math.max(1, Math.round(seconds / 60)), 'minute');
}

/** `fmt` formats epoch seconds in the run's time zone (YYYY-MM-DD HH:mm:ss). */
export function runSummary(run: Run, fmt: (sec: number) => string): RunSummary {
  const cfg = run.config;
  const model = modelFromRun(run, flowLabels(cfg));
  const method = methodOf(cfg);
  const names = model.allSources?.length ? model.allSources : model.sources;
  // The query, when it does more than name the datasets (a filter, a parse, a projection).
  const q = cfg.query?.trim() ?? '';
  const bare = !q || /^(\s*(dataset\s*=\s*("[^"]*"|'[^']*'|[^\s()|]+)|\(|\)|or|and)\s*)+$/i.test(q);
  const fromTool = !!(cfg.splunk || cfg.vendor || cfg.delivery === 'collect');
  const n = leafChunks(run.chunks).length;
  const ds = datasetsInQuery(q);
  const kind = ds.length > 1 ? 'Cribl Search datasets, read together' : 'Cribl Search dataset';
  const note = model.sourceNote === 'one KQL query' || model.sourceNote === 'read together in one search'
    ? bare ? kind : `${kind}, with this query`
    : model.sourceNote;
  const dest = model.allDestinations?.length ? model.allDestinations : model.destinations;
  const lake = method === 'export-lake' && cfg.export?.lakeId ? ` (Lake ${cfg.export.lakeId})` : '';
  return {
    source: { names, note, ...(!bare && !fromTool ? { query: q } : {}) },
    range: {
      from: fmt(cfg.earliest),
      to: fmt(cfg.latest),
      tz: cfg.timeZone === 'utc' ? 'UTC' : 'Local',
      span: spanWords(cfg.latest - cfg.earliest),
      chunks: `${numText(n)} ${n === 1 ? 'chunk' : 'chunks'} of ${cfg.chunkLabel}`,
    },
    destination: { items: dest, note: `${HOW[method]}${lake}` },
  };
}
