// What a run is expected to cost before it starts, and whether it needs an explicit approval.
// Cribl bills Search by compute, so the app reports what drives it (data read, total search time,
// number of searches) rather than a price it can't know.

import type { RunConfig, Settings } from '../types.js';
import { numText } from '../text.js';

/**
 * Bytes `send` adds to each event on top of its own fields: JSON framing plus the app's routing
 * marker (sc_route) and run tag. An estimate, set from the shape of what send writes.
 */
export const SEND_OVERHEAD_BYTES = 64;

/** How many copies of the data go to Stream: one for Direct, one per Stream destination for Lake delivery. */
export function streamCopies(config: Pick<RunConfig, 'delivery' | 'send' | 'lake'>): number {
  if (config.delivery === 'direct') return config.send ? 1 : 0;
  if (config.delivery === 'collect') return 1;
  if (config.delivery === 'lake') return (config.lake?.destinations ?? []).filter((d) => d.kind === 'stream').length;
  return 0;
}

/** Estimated bytes sent to Stream: what is read, plus per-event overhead and extra fields, per copy. */
export function streamBytesFor(p: { bytes?: number; events?: number; copies: number; extraFields?: { name: string; value: string }[] }): number | undefined {
  if (!p.copies || p.bytes === undefined) return undefined;
  const perEvent = SEND_OVERHEAD_BYTES + (p.extraFields ?? []).reduce((n, f) => n + f.name.length + f.value.length + 6, 0);
  return (p.bytes + (p.events ?? 0) * perEvent) * p.copies;
}

export interface CostInput {
  events?: number;
  bytes?: number;
  /** Seconds of searching per second of data (from the count or samples). */
  searchCost?: number;
  writeFactor?: number;
  chunks: number;
  totalSeconds?: number;
  /** Copies sent to Stream (streamCopies) and the extra fields send adds. */
  streamCopies?: number;
  extraFields?: { name: string; value: string }[];
}

export interface CostPreview {
  events?: number;
  bytes?: number;
  /** Total search time across every chunk, in seconds. */
  searchSeconds?: number;
  chunks: number;
  /** Wall-clock estimate for the whole run, in seconds. */
  totalSeconds?: number;
  /** Estimated bytes sent to Stream Worker Groups (all copies); undefined when nothing goes to Stream. */
  streamBytes?: number;
}

export function costPreview(config: Pick<RunConfig, 'earliest' | 'latest'>, input: CostInput): CostPreview {
  const range = Math.max(0, config.latest - config.earliest);
  return {
    events: input.events,
    bytes: input.bytes,
    searchSeconds: input.searchCost !== undefined ? input.searchCost * range * (input.writeFactor ?? 1) : undefined,
    chunks: input.chunks,
    totalSeconds: input.totalSeconds,
    streamBytes: streamBytesFor({ bytes: input.bytes, events: input.events, copies: input.streamCopies ?? 0, extraFields: input.extraFields }),
  };
}

const TB = 1e12;

/** Why a run needs approval under the Settings thresholds; empty when it doesn't. */
export function approvalReasons(p: CostPreview, s: Pick<Settings, 'approvalBytes' | 'approvalSearchHours'>): string[] {
  const out: string[] = [];
  if (s.approvalBytes > 0 && p.bytes !== undefined && p.bytes > s.approvalBytes) {
    out.push(`It reads about ${fmtTB(p.bytes)}, more than the ${fmtTB(s.approvalBytes)} that needs approval.`);
  }
  if (s.approvalSearchHours > 0 && p.searchSeconds !== undefined && p.searchSeconds > s.approvalSearchHours * 3600) {
    out.push(`It searches for about ${fmtHours(p.searchSeconds)} in total, more than the ${s.approvalSearchHours} hours that needs approval.`);
  }
  return out;
}

/**
 * 1.3.134: estimated credits from the rates the user entered in Settings (their contract's, not the
 * app's): search hours × credits per search hour plus TB read × credits per TB. Undefined when no rate
 * is set or nothing to multiply is known.
 */
export function creditEstimate(p: Pick<CostPreview, 'searchSeconds' | 'bytes'>, s: Pick<Settings, 'creditsPerSearchHour' | 'creditsPerTB'>): number | undefined {
  const perHour = s.creditsPerSearchHour ?? 0;
  const perTB = s.creditsPerTB ?? 0;
  const parts = [perHour > 0 && p.searchSeconds !== undefined ? (p.searchSeconds / 3600) * perHour : undefined, perTB > 0 && p.bytes !== undefined ? (p.bytes / TB) * perTB : undefined].filter((x): x is number => x !== undefined);
  return parts.length ? parts.reduce((a, b) => a + b, 0) : undefined;
}

export function fmtCredits(n: number): string {
  return n >= 100 ? numText(Math.round(n)) : n >= 1 ? n.toFixed(1).replace(/\.0$/, '') : n.toFixed(2);
}

export function fmtTB(bytes: number): string {
  if (bytes >= TB) return `${(bytes / TB).toFixed(bytes >= 10 * TB ? 0 : 1)} TB`;
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(bytes >= 1e10 ? 0 : 1)} GB`;
  return `${Math.round(bytes / 1e6)} MB`;
}

export function fmtHours(seconds: number): string {
  const h = seconds / 3600;
  if (h >= 48) return `${Math.round(h / 24)} days`;
  if (h >= 1) return `${h.toFixed(h >= 10 ? 0 : 1).replace(/\.0$/, '')} ${h < 1.05 ? 'hour' : 'hours'}`;
  const m = Math.max(1, Math.round(seconds / 60));
  return `${m} ${m === 1 ? 'minute' : 'minutes'}`;
}
