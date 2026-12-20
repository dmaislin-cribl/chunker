// Small helpers of the Cribl REST client (1.3.109: moved out of shared/api.ts, which re-exports them).

import { type SendMetrics } from './core.js';

/** Reads the export statistics event. Field names vary by version, so match the common spellings. */
export function parseExportStats(rows: Record<string, unknown>[]): SendMetrics | undefined {
  const num = (r: Record<string, unknown>, re: RegExp): number | undefined => {
    for (const [k, v] of Object.entries(r)) {
      if (re.test(k) && typeof v === 'number' && Number.isFinite(v)) return v;
      if (re.test(k) && typeof v === 'string' && /^\d+$/.test(v)) return Number(v);
    }
    return undefined;
  };
  // Each worker process running the export emits its own statistics events: "Begin exporting",
  // periodic "Exporting" previews, and a final "Exporting complete". eventsOut is the delta since
  // that worker's previous event and totalEventsOut its running total, so the job's total is the
  // sum of every delta (equal to the sum of each worker's last total).
  let sum = 0;
  let dropped: number | undefined;
  let seen = false;
  let deltas = false;
  let totals = 0;
  for (const r of rows) {
    const delta = num(r, /^eventsOut$/);
    const total = num(r, /^totalEventsOut$/);
    if (delta === undefined && total === undefined) continue;
    seen = true;
    if (delta !== undefined) {
      sum += delta;
      deltas = true;
    } else if (/complete|stopped/i.test(String(r.status ?? ''))) totals += total!;
    const d = num(r, /^(events_?dropped|dropped(_?events)?|totalEventsDropped)$/i);
    if (d !== undefined) dropped = Math.max(dropped ?? 0, d);
  }
  if (seen) return { sent: deltas ? sum : totals, dropped };
  // Older or other shapes: a single statistics event.
  for (const r of rows) {
    const sent = num(r, /^(events_?sent|events_?out|sent|events_?written|written)$/i);
    if (sent === undefined) continue;
    return { sent, dropped: num(r, /^(events_?dropped|dropped(_?events)?)$/i) };
  }
  return undefined;
}

/** RFC 4122 v4 id; crypto.randomUUID where available. */
export function newUuid(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    return (ch === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/** How many of a group's newest commits the undeployed-changes check reads. */
export const CHANGED_LOG_WINDOW = 100;
/** At most this many undeployed commits are opened to list their files. */
export const MAX_CHANGED_COMMITS = 25;

/**
 * Cribl's diffJson as plain diff lines. It is diff2html's shape ([{oldName, newName, blocks: [{header,
 * lines: [{type: 'insert' | 'delete' | 'context', content}]}]}]); a string (raw diff) is split as is.
 */
export function diffLines(diffJson: unknown): string[] | undefined {
  if (typeof diffJson === 'string') return diffJson.split('\n');
  if (!Array.isArray(diffJson)) return undefined;
  const out: string[] = [];
  for (const f of diffJson as Array<{ blocks?: Array<{ header?: string; lines?: Array<{ type?: string; content?: string }> }> }>) {
    for (const b of f?.blocks ?? []) {
      if (b.header) out.push(b.header);
      for (const l of b.lines ?? []) {
        const c = String(l.content ?? '');
        // diff2html keeps the +/- prefix in content; add one when it doesn't.
        out.push(/^[+\- ]/.test(c) ? c : `${l.type === 'insert' ? '+' : l.type === 'delete' ? '-' : ' '}${c}`);
      }
    }
  }
  return out;
}

/** Full or abbreviated hashes of the same commit. */
export function sameCommit(a: string, b: string): boolean {
  return !!a && !!b && (a.startsWith(b) || b.startsWith(a));
}

/** Git log dates ("2026-08-19 19:31:44 +0000") as epoch ms. */
export function gitDate(d: string | undefined): number | undefined {
  if (!d) return undefined;
  const iso = d.trim().replace(/^(\d{4}-\d{2}-\d{2}) /, '$1T').replace(/ ?([+-]\d{2})(\d{2})$/, '$1:$2');
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : undefined;
}

/**
 * File paths from a /version/files listing: Cribl returns a tree of path segments
 * ([{name:'groups', children:[{name:'default', children:[…]}]}]); plain strings or nodes whose name
 * is already a full path are accepted too.
 */
export function filePaths(nodes: unknown, prefix = ''): string[] {
  if (!Array.isArray(nodes)) return [];
  return nodes.flatMap((n) => {
    if (typeof n === 'string') return [prefix ? `${prefix}/${n}` : n];
    const name = (n as { name?: unknown })?.name;
    if (typeof name !== 'string' || !name) return [];
    const path = prefix ? `${prefix}/${name}` : name;
    const kids = (n as { children?: unknown }).children;
    return Array.isArray(kids) && kids.length ? filePaths(kids, path) : [path];
  });
}
