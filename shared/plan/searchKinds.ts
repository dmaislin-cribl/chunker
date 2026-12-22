// Other searches by kind (1.3.98), for the run's Controls panel: what else is searching in Cribl Search
// and whether it is running or queued. From one Search history read (GET search/jobs, output=full).
//
// Live (demo, 2026-12-19, 1,044 jobs read): Cribl sets `type` on every job (standard, scheduled,
// dashboard, notebook, agentic, command); `userDetails.type` is `apiCredential` for an API client (an
// MCP server's searches show this way, displayUsername `<clientId>@clients`; a script on the same
// credentials can't be told apart), and `appId` names the app that ran it (`chunker` for this app,
// its alert searches included). Scheduled jobs carry `savedQueryName`.
import { isTerminalJobStatus, type SearchJobInfo } from '../api.js';
import { numText } from '../text.js';

export type SearchKind = 'this' | 'chunker' | 'adhoc' | 'scheduled' | 'dashboard' | 'notebook' | 'agentic' | 'api' | 'app';

export const KIND_LABEL: Record<SearchKind, string> = {
  this: 'This run',
  chunker: 'Other Chunker runs',
  adhoc: 'Ad hoc (people)',
  scheduled: 'Scheduled searches',
  dashboard: 'Dashboards',
  notebook: 'Notebooks',
  agentic: 'Agentic (Copilot, agents)',
  api: 'API and MCP clients',
  app: 'Other apps',
};

/** The order the panel lists them in. */
export const KIND_ORDER: SearchKind[] = ['this', 'chunker', 'adhoc', 'scheduled', 'dashboard', 'notebook', 'agentic', 'api', 'app'];

/** A search older than this that still says running is a leftover, not load. */
export const STALE_MS = 6 * 60 * 60_000;
const QUEUED = new Set(['queued', 'pending', 'waiting']);

export function kindOf(j: SearchJobInfo, apps: Set<string>, mine: Set<string>): SearchKind {
  if (mine.has(j.id)) return 'this';
  if (j.appId && apps.has(j.appId)) return 'chunker';
  if (j.appId) return 'app';
  const t = String(j.raw?.type ?? '').toLowerCase();
  if (t === 'scheduled') return 'scheduled';
  if (t === 'dashboard') return 'dashboard';
  if (t === 'notebook') return 'notebook';
  if (t === 'agentic') return 'agentic';
  const ud = j.raw?.userDetails as { type?: unknown } | undefined;
  const name = typeof j.raw?.displayUsername === 'string' ? j.raw.displayUsername : '';
  if (ud?.type === 'apiCredential' || name.endsWith('@clients')) return 'api';
  return 'adhoc';
}

export interface KindCount {
  kind: SearchKind;
  running: number;
  queued: number;
  /** Who ran them, or for scheduled searches their names (up to 3). */
  who: string[];
}

export interface SearchMix {
  at: number;
  kinds: KindCount[];
  /** Not this run, not finished. */
  others: number;
  othersQueued: number;
}

function whoOf(j: SearchJobInfo, k: SearchKind): string | undefined {
  // This app's own searches run as the app ("chunker"), which says nothing.
  if (k === 'this' || k === 'chunker') return undefined;
  if (k === 'scheduled') {
    // savedQueryName with output=full; the short listing has only correlationId (the same name, live).
    const n = j.raw?.savedQueryName ?? j.raw?.correlationId;
    if (typeof n === 'string' && n) return n;
  }
  if (k === 'api') {
    const n = typeof j.raw?.displayUsername === 'string' ? j.raw.displayUsername : j.user;
    return n ? `${n.replace(/@clients$/, '').slice(0, 8)}… (API client)` : undefined;
  }
  return j.displayUser ?? (j.user && !/^auth0\|/.test(j.user) ? j.user : undefined);
}

/** Unfinished searches by kind. `appIds`: this app's ids; `mine`: this run's job ids. */
export function searchMix(jobs: SearchJobInfo[], appIds: string[], mine: Set<string>, now: number): SearchMix {
  const apps = new Set(appIds.flatMap((a) => [a, a.replace(/^__dev__/, '')]));
  const by = new Map<SearchKind, KindCount>();
  let others = 0;
  let othersQueued = 0;
  for (const j of jobs) {
    if (!j.id || isTerminalJobStatus(j.status)) continue;
    if (j.created && now - j.created > STALE_MS) continue;
    const k = kindOf(j, apps, mine);
    const s = j.status.toLowerCase();
    const queued = QUEUED.has(s) || (s === 'new' && !j.started);
    const c = by.get(k) ?? { kind: k, running: 0, queued: 0, who: [] };
    if (queued) c.queued++;
    else c.running++;
    const w = whoOf(j, k);
    if (w && !c.who.includes(w) && c.who.length < 3) c.who.push(w);
    by.set(k, c);
    if (k !== 'this') {
      others++;
      if (queued) othersQueued++;
    }
  }
  return { at: now, kinds: KIND_ORDER.flatMap((k) => (by.has(k) ? [by.get(k)!] : [])), others, othersQueued };
}

/** "4 scheduled searches, a dashboard and 1 API client": the others, largest first, in words. */
export function mixWords(m: SearchMix): string {
  const parts = m.kinds.filter((k) => k.kind !== 'this').sort((a, b) => b.running + b.queued - (a.running + a.queued)).map((k) => {
    const n = k.running + k.queued;
    const noun: Record<SearchKind, [string, string]> = {
      this: ['search', 'searches'], chunker: ['other Chunker search', 'other Chunker searches'], adhoc: ['ad hoc search', 'ad hoc searches'],
      scheduled: ['scheduled search', 'scheduled searches'], dashboard: ['dashboard search', 'dashboard searches'], notebook: ['notebook search', 'notebook searches'],
      agentic: ['agent search', 'agent searches'], api: ['API or MCP search', 'API or MCP searches'], app: ['search from another app', 'searches from other apps'],
    };
    return `${numText(n)} ${noun[k.kind][n === 1 ? 0 : 1]}`;
  });
  if (!parts.length) return 'nothing else';
  return parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}
