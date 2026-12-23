import { isTerminalJobStatus } from '../api.js';
/** Helpers for looking at Cribl Search jobs in the app (job viewer). */
import type { SearchJobInfo } from '../api.js';
import type { Run } from '../types.js';
import { splitStages } from '../sources/schema.js';
import { leadingStatementsEnd } from '../plan/query.js';

const WRITE_STAGE = /^\s*(export|send)\b/i;

/** The query with its string literals blanked out, so a stage named inside a string is not seen as a stage. */
function withoutStrings(query: string): string {
  return query.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, (m) => ' '.repeat(m.length));
}

/**
 * 1.3.152: export/send stages that are not top-level stages: inside a subquery `(…)`, `[…]`, `{…}` or a
 * `let` statement, which `readOnlyQuery` can't remove. A read-only search refuses a query that has any.
 */
export function nestedWrites(query: string): string[] {
  const at = leadingStatementsEnd(query);
  const writes = (q: string) => [...withoutStrings(q).matchAll(/\|\s*(export|send)\b/gi)].map((m) => m[1]!.toLowerCase());
  const body = query.slice(at);
  const top = splitStages(body).filter((s, i) => i > 0 && WRITE_STAGE.test(s)).length;
  return [...writes(query.slice(0, at)), ...writes(body).slice(top)];
}

/** True when the query writes somewhere (`| export …` or `| send …`), also inside a subquery. */
export function writesData(query: string): boolean {
  return splitStages(query.slice(leadingStatementsEnd(query))).some((s, i) => i > 0 && WRITE_STAGE.test(s)) || nestedWrites(query).length > 0;
}

/** Why a read-only search refuses this query, when it writes from inside a subquery or let statement. */
export const NESTED_WRITE_TEXT = 'This query writes data from inside a subquery or let statement (export or send), which can\'t be removed to make it read-only. Remove that stage first.';

/**
 * The query without its export/send stages, so it can be rerun to look at the events without
 * writing them again. Returns the stages that were removed.
 */
export function readOnlyQuery(query: string): { query: string; removed: string[]; nested: string[] } {
  // Leading let/set statements are kept as they are (a write inside one is `nested`).
  const at = leadingStatementsEnd(query);
  const head = query.slice(0, at);
  const stages = splitStages(query.slice(at));
  const removed = stages.filter((s, i) => i > 0 && WRITE_STAGE.test(s)).map((s) => s.trim());
  const kept = stages.filter((s, i) => i === 0 || !WRITE_STAGE.test(s)).map((s) => s.trim());
  const out = `${head}${head && !/\s$/.test(head) ? ' ' : ''}${kept.join(' | ')}`;
  return { query: out, removed, nested: nestedWrites(out) };
}

/** The dataset a job's `| export to lake|search <name>` wrote to (the name bare or quoted), if it has one (1.3.80). */
export function exportedDataset(query: string): { kind: 'lake' | 'search'; dataset: string } | undefined {
  for (const s of splitStages(query).slice(1)) {
    const m = s.trim().match(/^export\s+to\s+(lake|search)\s+(?:"((?:[^"\\]|\\.)*)"|([A-Za-z0-9_-]+))/i);
    if (m) return { kind: m[1].toLowerCase() as 'lake' | 'search', dataset: m[2] !== undefined ? m[2].replace(/\\(.)/g, '$1') : m[3] };
  }
  return undefined;
}

/** Searches the dataset an export job wrote to (1.3.80). */
export const destinationQuery = (dataset: string, rest = 'limit 1000'): string => `dataset=${JSON.stringify(dataset)}${rest ? ` | ${rest}` : ''}`;

/** Reads a finished job's stored results without rerunning it. */
export function vtResultsQuery(jobId: string, rest = 'limit 1000'): string {
  return `dataset="$vt_results" jobId="${jobId.replace(/"/g, '')}"${rest ? ` | ${rest}` : ''}`;
}

/** How many of the newest history jobs "Started in this app" scans for the app's own (100 per call). */
export const APP_JOBS_SCAN = 600;
export const APP_JOBS_SCAN_PAGE = 100;

/**
 * Jobs this app started, from a scan of history plus the searches it recorded in KV. Cribl tags every
 * job started through the app with `appId` (seen live: the server-side engine's chunks, owned by the
 * app, and the searches it runs as you, like New run's estimates; your own searches have none).
 * `trackedFound` resolves recorded jobs older than the scan; a recorded job Cribl no longer has is
 * returned as expired. Newest first.
 */
export function appJobs(
  scanned: SearchJobInfo[],
  tracked: Array<{ id: string; query: string; at: number }>,
  trackedFound: SearchJobInfo[],
  appId: string | string[],
): SearchJobInfo[] {
  const ids = new Set(Array.isArray(appId) ? appId : [appId]);
  const byId = new Map<string, SearchJobInfo>();
  for (const j of scanned) if (j.appId && ids.has(j.appId)) byId.set(j.id, j);
  const found = new Map([...scanned, ...trackedFound].map((j) => [j.id, j]));
  for (const t of tracked) {
    if (byId.has(t.id)) continue;
    byId.set(t.id, found.get(t.id) ?? { id: t.id, query: t.query, status: 'expired', appOwned: false, created: t.at, raw: {} });
  }
  return [...byId.values()].sort((a, b) => (b.created ?? b.started ?? 0) - (a.created ?? a.started ?? 0));
}

/** Where a job came from, for the Search jobs table. */
/** The app ids a job of this app can carry: the platform's (`__dev__chunker` in dev) and the bare id. */
export function appIdsOf(platformId: string | undefined, fallback = 'chunker'): string[] {
  return [...new Set([platformId ?? fallback, (platformId ?? fallback).replace(/^__dev__/, ''), fallback])];
}

export function jobSource(j: Pick<SearchJobInfo, 'appOwned' | 'appId' | 'query'>, appId: string | string[], trackedSource?: string): string {
  if (trackedSource) return trackedSource;
  if (j.appOwned) return 'A run (server-side engine)';
  if (/\bsc_run\b|sc_try/.test(j.query)) return 'A run';
  if (j.appId && (Array.isArray(appId) ? appId : [appId]).includes(j.appId)) return /^\s*\.show objects|summarize events=count\(\), bytes=sum/.test(j.query) ? 'New run estimate' : 'This app';
  return '—';
}

/** The run a chunk job belongs to, with who created it. */
export interface JobRunInfo {
  runId: string;
  runName: string;
  /** The run's creator (Cribl's display name), when the run recorded one. */
  owner?: string;
}

/**
 * Maps every chunk job (current and earlier attempts) to its run. The server-side engine searches
 * as the app, so Cribl's history shows no person for those jobs; the run knows who created it.
 */
export function jobRuns(runs: Array<Pick<Run, 'id' | 'createdBy' | 'chunks'> & { config: Pick<Run['config'], 'name'> }>): Map<string, JobRunInfo> {
  const out = new Map<string, JobRunInfo>();
  for (const r of runs) {
    const info: JobRunInfo = { runId: r.id, runName: r.config.name, ...(r.createdBy ? { owner: r.createdBy } : {}) };
    for (const c of r.chunks) {
      if (c.jobId) out.set(c.jobId, info);
      if (c.lastJobId) out.set(c.lastJobId, info);
    }
  }
  return out;
}

/** The Owner cell: the person, else the run's creator for an app-owned job, else the app. */
export function jobOwner(j: Pick<SearchJobInfo, 'appOwned' | 'displayUser' | 'user' | 'status'>, run?: JobRunInfo): string {
  if (j.status === 'expired' && !run) return '—';
  if (j.appOwned || !j.displayUser) {
    if (run?.owner) return run.owner;
    if (j.appOwned) return 'This app (server-side)';
  }
  return j.displayUser ?? j.user ?? '—';
}

/**
 * 1.3.101: what the job dialog says when it can't read a job. A 404 means Cribl Search no longer has it.
 * Anything else (live 2026-12-19: "The Config Helper service is not available … (HTTP 503)", "socket hang
 * up") means Cribl Search didn't answer: the job is still there, and what the dialog shows is only what
 * Cribl last reported, at `lastAt`, so the status must not read as live.
 */
export function jobReadProblem(message: string, status: number | undefined, lastStatus: string | undefined, lastAt: number | undefined, clock: (t: number) => string): { title: string; text: string; appearance: 'danger' | 'warning'; stale: boolean } {
  if (status === 404) return { title: 'This job is gone', text: `${message} Jobs are kept in Cribl Search history for a limited time; it may have expired or been deleted.`, appearance: 'danger', stale: false };
  const last = lastStatus && lastAt ? ` What this shows is what Cribl last reported, at ${clock(lastAt)}: ${lastStatus}. That may have changed since.` : '';
  return {
    title: "Couldn't reach Cribl Search",
    text: `Cribl Search didn't answer when asked about this job (${message}). That is usually Cribl Search being busy or restarting, not the job being gone.${last} ${lastStatus && !isTerminalJobStatus(lastStatus) ? 'It keeps asking every few seconds.' : 'Use Refresh to ask again.'}`,
    appearance: 'warning',
    stale: !!lastStatus,
  };
}
