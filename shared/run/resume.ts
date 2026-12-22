// Resume a tagged export that failed part-way (1.3.73). Lake can't delete events, so a plain retry
// writes the whole window again and leaves the failed attempt's events in the dataset as duplicates.
// With an event ID field (a field unique per event, such as CloudTrail's eventID) the next attempt
// skips what earlier attempts wrote instead: a `join kind=leftanti` against their events in the
// destination. Cribl's join reads at most 50,000 events from its right side and silently ignores
// the rest (live 2026-12-17: a 418,000-event right side excluded nothing), so a chunk whose earlier
// attempts wrote more than RESUME_RIGHT_MAX is split into partitions, hash(eventId, mod) == rem,
// each with its own small right side. hash(x, 8) % 4 == hash(x, 4) (live, 8,335 events, 0 off),
// so partitions can be split again. Pure, for tests (tests/resume.test.ts).

import { fieldRef, kqlString } from '../plan/query.js';
import type { Chunk, ExportTarget, RunConfig } from '../types.js';

/** Cribl's limit on the events a join reads from its right side. */
export const JOIN_RIGHT_LIMIT = 50_000;
/** Most events of earlier attempts one resumed chunk joins against, with a margin under the limit. */
export const RESUME_RIGHT_MAX = 40_000;
/** Most partitions one failed chunk is split into. */
export const MAX_PARTS = 64;
/** The right side reads the destination this far either side of the chunk's window, for runs that
 * rewrite _time (Re-partition by hour): the written events' _time is the event's own time. */
export const RIGHT_SLACK_SECONDS = 86_400;
/** Two counts of what the earlier attempts wrote, this far apart, must agree before resuming:
 * Lake data becomes searchable gradually, and a not-yet-visible event would be written twice. */
export const RESUME_SETTLE_MS = 30_000;
/** Count searches before a resume gives up and the chunk fails (it can still be retried). */
export const RESUME_COUNT_TRIES = 5;

const KEY_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Fields that are usually unique per event, best first. */
export const KEY_CANDIDATES = ['eventID', 'eventId', 'event_id', 'EventID', 'uuid', 'guid', 'id', '_id', 'record_id', 'RecordId', 'requestID', 'request_id'];

export function validateKeyField(name: string): string | undefined {
  if (!KEY_NAME.test(name)) return `"${name}" can't be used as the event ID field. Use a top-level field of letters, digits and _ (such as eventID).`;
  return undefined;
}

/** The best event ID field among a dataset's fields, if any. */
export function suggestKeyField(fields: string[]): string | undefined {
  const have = new Set(fields);
  return KEY_CANDIDATES.find((f) => have.has(f));
}

/** Whether a failed attempt of this run can be resumed instead of written again in full. */
export function canResume(config: Pick<RunConfig, 'delivery' | 'export'>): boolean {
  return config.delivery === 'export' && !!config.export?.tag && !!config.export.keyField && !validateKeyField(config.export.keyField);
}

/**
 * Whether a failed tagged export attempt is resumed (1.3.75): with an event ID field, or without one,
 * in which case the engine samples what the attempt wrote to find one (resumeSampleQuery).
 */
export function resumable(config: Pick<RunConfig, 'delivery' | 'export'>): boolean {
  return config.delivery === 'export' && !!config.export?.tag && (!config.export.keyField || !validateKeyField(config.export.keyField));
}

/** One event the chunk's earlier attempts wrote, to pick its event ID field (suggestKeyField). */
export function resumeSampleQuery(config: Pick<RunConfig, 'export'>, runId: string, c: Pick<Chunk, 'earliest' | 'latest' | 'skipTags' | 'part'>): string {
  return `${writtenScope(config.export!, runId, c)} | limit 1`;
}

/** Every attempt tag whose events belong to this chunk: its own and the ones it resumed. */
export function chunkTags(c: Pick<Chunk, 'cacheTag' | 'keptTags'>): string[] {
  return [...(c.keptTags ?? []), ...(c.cacheTag ? [c.cacheTag] : [])];
}

function partFilter(key: string, part: Chunk['part']): string {
  return part ? ` | where hash(tostring(${fieldRef(key)}), ${part.mod}) == ${part.rem}` : '';
}

/** What the chunk's earlier attempts wrote in the destination (its partition only). */
function writtenScope(t: ExportTarget, runId: string, c: Pick<Chunk, 'earliest' | 'latest' | 'skipTags' | 'part'>): string {
  const e = c.earliest - RIGHT_SLACK_SECONDS;
  const l = c.latest + RIGHT_SLACK_SECONDS;
  return `dataset=${kqlString(t.datasetId)} earliest=${e} latest=${l} | where sc_run == ${kqlString(runId)} and sc_try in (${(c.skipTags ?? []).map(kqlString).join(', ')})${t.keyField ? partFilter(t.keyField, c.part) : ''}`;
}

/**
 * The stages a resumed chunk adds before its tags: its partition, then the anti-join that drops the
 * events its earlier attempts wrote. Empty for a chunk that resumes nothing.
 */
export function resumeStages(config: Pick<RunConfig, 'export'>, runId: string, c: Pick<Chunk, 'earliest' | 'latest' | 'skipTags' | 'part'>): string {
  const t = config.export;
  if (!t?.keyField || (!c.part && !c.skipTags?.length)) return '';
  const key = t.keyField;
  const part = partFilter(key, c.part);
  if (!c.skipTags?.length) return part;
  return `${part} | join kind=leftanti (${writtenScope(t, runId, c)} | project ${key}) on ${key}`;
}

/** Counts what the chunk's earlier attempts wrote, to size the join (and wait until it settles). */
export function resumeCountQuery(config: Pick<RunConfig, 'export'>, runId: string, c: Pick<Chunk, 'earliest' | 'latest' | 'skipTags' | 'part'>): string {
  return `${writtenScope(config.export!, runId, c)} | summarize n=count()`;
}

/** How many partitions a chunk needs so each joins against at most RESUME_RIGHT_MAX events. */
export function partsFor(written: number): number {
  return Math.min(MAX_PARTS, Math.max(1, Math.ceil(written / RESUME_RIGHT_MAX)));
}

/**
 * Splits a chunk into k partitions of its window. Each skips the same earlier attempts within its
 * partition; the first keeps the earlier attempts' events for the count (they cover every partition),
 * so the partitions together hold the chunk's events once.
 */
export function partitionChunk(c: Chunk, k: number): Chunk[] {
  const mod = (c.part?.mod ?? 1) * k;
  const rem = c.part?.rem ?? 0;
  const step = c.part?.mod ?? 1;
  const ids = Array.from({ length: k }, (_, j) => `${c.id}p${j + 1}`);
  return ids.map((id, j) => ({
    id,
    earliest: c.earliest,
    latest: c.latest,
    status: 'pending' as const,
    attempts: 0,
    splitFrom: c.id,
    part: { mod, rem: rem + step * j },
    partOf: c.partOf ?? c.id,
    ...(c.skipTags?.length ? { skipTags: [...c.skipTags] } : {}),
    ...(j === 0 && c.keptTags?.length ? { keptTags: [...c.keptTags] } : {}),
  }));
}

/** "part 2 of 4" for a partition chunk. */
export function partLabel(c: Pick<Chunk, 'part'>): string | undefined {
  if (!c.part || c.part.mod < 2) return undefined;
  return `part ${Math.floor(c.part.rem) + 1} of ${c.part.mod}`;
}
