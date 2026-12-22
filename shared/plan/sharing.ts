// Search sharing (1.3.90): leave room in Cribl Search for everyone else. A big run can hold every
// search slot the workspace has, so a colleague's search, a dashboard or a scheduled search waits in
// the queue behind it. While a run has chunks to start, the engine reads Search history (once per
// engine pass at most every SHARING_CHECK_MS, shared by the runs of one tick) and counts the searches
// outside this app that haven't finished:
//
//   quiet    nothing else is searching          the run goes at its own speed
//   busy     `busyAt` or more searches running  the run starts half as many at once (at least 1)
//   crowded  another search waits in the queue  the run starts nothing new; running chunks finish
//
// A step down follows Settings: off (nothing), advise (the run page says so and offers it), ask (the
// app asks whoever has it open, and applies it after `askSeconds` unless someone says Not now),
// auto (applied at once). A step back up never asks: after `quietMinutes` without the reason, the
// run goes back. Not now (or Keep full speed) holds the run at its own speed for DECLINE_MS.
// Slowing or pausing happens only between chunks, so nothing is lost or searched twice. It is not
// the user's Pause: the run stays running. Fair share: with other runs of this app searching, each
// gets an equal part of what Cribl allows the app (at least 1). A run can opt out (noSharing).
// Pure, for tests; the engine part is shared/engine/sharing.ts.

import type { SearchJobInfo } from '../api.js';
import { isTerminalJobStatus } from '../api.js';
import { numText } from '../text.js';

export type SharingMode = 'off' | 'advise' | 'ask' | 'auto';
export type SharingState = 'normal' | 'lowered' | 'paused';

export interface SharingSettings {
  mode: SharingMode;
  /** Other searches running (outside the app) before a run slows down. */
  busyAt: number;
  /** Minutes without the reason before a run goes back up. */
  quietMinutes: number;
  /** Ask: seconds before the change applies by itself. */
  askSeconds: number;
  /** Split what Cribl allows the app between its runs that are searching. */
  fairShare: boolean;
}

export const DEFAULT_SHARING: SharingSettings = { mode: 'ask', busyAt: 1, quietMinutes: 5, askSeconds: 30, fairShare: true };

/** Search history is read at most this often for sharing. */
export const SHARING_CHECK_MS = 2 * 60_000;
/** Not now / Keep full speed: no new step down for this long. */
export const DECLINE_MS = 60 * 60_000;
/** Searches outside the app created longer ago than this are ignored (stale history entries). */
export const STALE_SEARCH_MS = 6 * 60 * 60_000;
/** How many recent searches one read looks at. */
export const SHARING_JOBS = 100;

/** What one Search history read found. */
export interface OtherSearches {
  at: number;
  /** Outside the app, not finished. */
  outside: number;
  /** …of them waiting in Cribl's queue. */
  queued: number;
  /** Who ran them (up to 5). */
  users: string[];
}

export interface SharingChange {
  state: SharingState;
  /** lowered: searches at once. */
  limit?: number;
  why: string;
}

export interface RunSharing {
  state: SharingState;
  limit?: number;
  /** Epoch ms of the last change of state. */
  since: number;
  /** Why the run is slowed or paused, in a sentence. */
  why?: string;
  /** Ask: the change waiting for an answer, applied at `deadline`. */
  ask?: SharingChange & { at: number; deadline: number };
  /** Advise: what the app suggests (nothing changes by itself). */
  advice?: SharingChange & { at: number };
  /** Not now: no step down before this. */
  declinedUntil?: number;
  /** Since when the reason for the current state has been gone. */
  relaxSince?: number;
  /** The last read. */
  others?: OtherSearches;
  /** Fair share: other runs of this app searching, and this run's part. */
  peers?: number;
  share?: number;
}

const QUEUED = new Set(['queued', 'pending', 'waiting']);

/** Searches outside the app that haven't finished, from one Search history read. */
export function countOthers(jobs: SearchJobInfo[], appIds: string[], mine: Set<string>, now: number): OtherSearches {
  const apps = new Set(appIds.flatMap((a) => [a, a.replace(/^__dev__/, '')]));
  let outside = 0;
  let queued = 0;
  const users = new Set<string>();
  for (const j of jobs) {
    if (!j.id || mine.has(j.id) || isTerminalJobStatus(j.status)) continue;
    if (j.appId && apps.has(j.appId)) continue;
    if (j.created && now - j.created > STALE_SEARCH_MS) continue;
    outside++;
    const s = j.status.toLowerCase();
    if (QUEUED.has(s) || (s === 'new' && !j.started)) queued++;
    const who = j.displayUser ?? j.user;
    if (who) users.add(who);
  }
  return { at: now, outside, queued, users: [...users].slice(0, 5) };
}

const RANK: Record<SharingState, number> = { normal: 0, lowered: 1, paused: 2 };
const n = (x: number, one: string, many: string) => `${numText(x)} ${x === 1 ? one : many}`;
const whose = (o: OtherSearches) => (o.users.length ? ` (${o.users.join(', ')})` : '');

/** Where the run should be for what is searching now, at its own speed `base`. */
export function wanted(o: OtherSearches, base: number, s: Pick<SharingSettings, 'busyAt'>): SharingChange {
  if (o.queued > 0) return { state: 'paused', why: `${n(o.queued, 'search', 'searches')} from outside this app ${o.queued === 1 ? 'is' : 'are'} waiting in the Cribl Search queue${whose(o)}, so the run starts nothing new until ${o.queued === 1 ? 'it starts' : 'they start'}. Running chunks finish.` };
  if (o.outside >= Math.max(1, s.busyAt) && base > 1) {
    const limit = Math.max(1, Math.floor(base / 2));
    return { state: 'lowered', limit, why: `${n(o.outside, 'other search is', 'other searches are')} running${whose(o)}, so the run starts ${limit} at a time instead of ${base} to leave them room.` };
  }
  return { state: 'normal', why: o.outside ? 'Other searches are running, but the run already starts one at a time.' : 'Nothing else is searching.' };
}

/** Fair share between this app's runs: an equal part of `cap` (at least 1). */
export function fairShare(cap: number, peers: number): number {
  return Math.max(1, Math.floor(cap / (1 + Math.max(0, peers))));
}

export interface Decision {
  sharing: RunSharing;
  /** A line for the run's log when something changed. */
  log?: { level: 'info' | 'warn'; message: string };
}

/**
 * The next sharing state from the last one and what is searching now. `base` is the run's own
 * speed (its parallel searches, Cribl's limit and fair share applied).
 */
export function decide(prev: RunSharing | undefined, o: OtherSearches, base: number, s: SharingSettings, now: number): Decision {
  const cur: RunSharing = prev ? { ...prev, others: o } : { state: 'normal', since: now, others: o };
  const want = wanted(o, base, s);
  const apply = (c: SharingChange, level: 'info' | 'warn', how: string): Decision => {
    const next: RunSharing = { state: c.state, since: now, others: o, ...(c.limit !== undefined ? { limit: c.limit } : {}), ...(c.state !== 'normal' ? { why: c.why } : {}), ...(cur.declinedUntil ? { declinedUntil: cur.declinedUntil } : {}) };
    if (cur.peers !== undefined) Object.assign(next, { peers: cur.peers, share: cur.share });
    return { sharing: next, log: { level, message: `${how}${c.state === 'normal' ? `back to ${base} at a time.` : c.why}` } };
  };
  // A step back up (less held back): after quietMinutes without the reason.
  if (RANK[want.state] < RANK[cur.state] || (want.state === cur.state && want.state === 'lowered' && (want.limit ?? 0) > (cur.limit ?? 0))) {
    delete cur.ask;
    delete cur.advice;
    if (cur.relaxSince === undefined) return { sharing: { ...cur, relaxSince: now } };
    if (now - cur.relaxSince < s.quietMinutes * 60_000) return { sharing: cur };
    return apply(want, 'info', want.state === 'normal' ? `Search sharing: other searches have quietened for ${s.quietMinutes} minutes, so ` : 'Search sharing: ');
  }
  delete cur.relaxSince;
  // Same place: keep it (and an ask or advice for a further step stays only while still wanted).
  if (want.state === cur.state && (want.limit ?? 0) >= (cur.limit ?? 0)) {
    delete cur.ask;
    delete cur.advice;
    return { sharing: cur };
  }
  // A step down.
  if (cur.declinedUntil && now < cur.declinedUntil) {
    delete cur.ask;
    return { sharing: { ...cur, advice: { ...want, at: cur.advice?.at ?? now } } };
  }
  if (s.mode === 'auto') return apply(want, 'info', 'Search sharing: ');
  if (s.mode === 'advise') {
    if (cur.advice?.state === want.state && cur.advice.limit === want.limit) return { sharing: cur };
    return { sharing: { ...cur, advice: { ...want, at: now } }, log: { level: 'info', message: `Search sharing suggests: ${want.why} Nothing changes unless you choose it on the run page.` } };
  }
  // ask
  if (cur.ask && cur.ask.state === want.state && cur.ask.limit === want.limit) {
    if (now < cur.ask.deadline) return { sharing: cur };
    return apply(want, 'info', `Search sharing: no one said Not now within ${s.askSeconds} seconds, so `);
  }
  delete cur.advice;
  return { sharing: { ...cur, ask: { ...want, at: now, deadline: now + s.askSeconds * 1000 } }, log: { level: 'info', message: `Search sharing asks: ${want.why} It applies in ${s.askSeconds} seconds unless someone chooses Not now.` } };
}

/** The most searches the run may start at once for sharing (Infinity = no limit; 0 = none now). */
export function sharingLimit(sh: RunSharing | undefined): number {
  if (!sh) return Infinity;
  const own = sh.state === 'paused' ? 0 : sh.state === 'lowered' ? (sh.limit ?? 1) : Infinity;
  return Math.min(own, sh.share ?? Infinity);
}

/** An answer from the run page or the ask dialog. */
export type SharingAnswer = 'apply' | 'decline' | 'full';

/** Apply now, Not now (decline the ask or the advice), or Keep full speed (back to normal and hold it). */
export function answer(sh: RunSharing | undefined, a: SharingAnswer, now: number): Decision | undefined {
  if (!sh) return undefined;
  const pend = sh.ask ?? sh.advice;
  if (a === 'apply') {
    if (!pend) return undefined;
    const next: RunSharing = { state: pend.state, since: now, ...(pend.limit !== undefined ? { limit: pend.limit } : {}), why: pend.why, ...(sh.others ? { others: sh.others } : {}), ...(sh.peers !== undefined ? { peers: sh.peers, share: sh.share } : {}) };
    return { sharing: next, log: { level: 'info', message: `Search sharing, applied by request: ${pend.why}` } };
  }
  const next: RunSharing = { ...sh, declinedUntil: now + DECLINE_MS };
  delete next.ask;
  delete next.advice;
  delete next.relaxSince;
  if (a === 'full') {
    next.state = 'normal';
    next.since = now;
    delete next.limit;
    delete next.why;
    return { sharing: next, log: { level: 'info', message: 'Search sharing: keeping full speed for an hour by request, whatever else is searching.' } };
  }
  return { sharing: next, log: { level: 'info', message: 'Search sharing: Not now. The run keeps its speed for an hour; after that it may ask again.' } };
}

/** One line for the run page and Runs: what sharing is doing to the run. */
export function sharingText(sh: RunSharing | undefined): string | undefined {
  if (!sh) return undefined;
  if (sh.state === 'paused') return 'Paused for other searches';
  if (sh.state === 'lowered') return `Slowed for other searches (${sh.limit ?? 1} at a time)`;
  if (sh.ask) return 'Asking to make room for other searches';
  if (sh.share !== undefined && sh.peers) return `Sharing with ${sh.peers} other ${sh.peers === 1 ? 'run' : 'runs'} (${sh.share} at a time)`;
  return undefined;
}

/** The sharing settings from the app's Settings (missing fields: the defaults). */
export function sharingSettings(s: Partial<Record<'sharingMode' | 'sharingBusyAt' | 'sharingQuietMinutes' | 'sharingAskSeconds' | 'sharingFairShare', unknown>>): SharingSettings {
  const num = (v: unknown, d: number, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d);
  const mode = s.sharingMode === 'off' || s.sharingMode === 'advise' || s.sharingMode === 'ask' || s.sharingMode === 'auto' ? s.sharingMode : DEFAULT_SHARING.mode;
  return {
    mode,
    busyAt: num(s.sharingBusyAt, DEFAULT_SHARING.busyAt, 1, 100),
    quietMinutes: num(s.sharingQuietMinutes, DEFAULT_SHARING.quietMinutes, 1, 120),
    askSeconds: num(s.sharingAskSeconds, DEFAULT_SHARING.askSeconds, 10, 600),
    fairShare: typeof s.sharingFairShare === 'boolean' ? s.sharingFairShare : DEFAULT_SHARING.fairShare,
  };
}

/**
 * For an engine that drives several runs: one Search history read every SHARING_CHECK_MS for all of
 * them, and which of its runs are searching (for fair share).
 */
export class SharingPeers {
  private searching = new Map<string, boolean>();
  private cached?: { at: number; value: Promise<OtherSearches | undefined> };
  private read: () => Promise<SearchJobInfo[]>;
  private appIds: string[];
  private now: () => number;
  constructor(read: () => Promise<SearchJobInfo[]>, appIds: string[], now: () => number = Date.now) {
    this.read = read;
    this.appIds = appIds;
    this.now = now;
  }

  otherSearches = (): Promise<OtherSearches | undefined> => {
    const t = this.now();
    if (!this.cached || t - this.cached.at >= SHARING_CHECK_MS) this.cached = { at: t, value: this.read().then((jobs) => countOthers(jobs, this.appIds, new Set(), this.now()), () => undefined) };
    return this.cached.value;
  };

  peers = (runId: string): number => [...this.searching].filter(([id, on]) => on && id !== runId).length;

  /** The read for this tick (each backend tick has its own API client and call budget). */
  setRead(read: () => Promise<SearchJobInfo[]>): void {
    this.read = read;
  }

  /** After a run's pass: whether it is searching; and the runs still active (others are forgotten). */
  seen(runId: string, searching: boolean, active?: string[]): void {
    this.searching.set(runId, searching);
    if (active) for (const id of [...this.searching.keys()]) if (!active.includes(id)) this.searching.delete(id);
  }
}
