// Recommended approach: when the run's size and query suggest a faster way to move the data, say
// what to change, why it is better and what it costs. Nothing changes until the user chooses the
// action (New run's Recommended approach card, Billy's plan_run). Pure, so tests and the AI share it.

import { centralizingStages, splitPipes } from './optimize.js';
import { datasetsInQuery } from './query.js';
import { fmtBytes } from './suggest.js';
import type { DeliveryMode } from '../types.js';
import { numText } from '../text.js';
import { guessData } from '../stream/breakers.js';

/** Exports at least this big are recommended Direct to Stream. */
export const BIG_EXPORT_EVENTS = 100_000_000;
export const BIG_EXPORT_BYTES = 1e12;
/** Without a size scan, a range this long counts as big. */
export const BIG_EXPORT_RANGE_SECONDS = 30 * 86_400;

export type AdviceAction = 'use-replay' | 'use-send' | 'drop-sort' | 'tune-on' | 'event-time' | 'align-day';

/**
 * 1.3.127: moving this much data with a query that only names the dataset goes to Stream Replay
 * first (the user's rule: search when the run selects fields, summarizes, aggregates or finds terms;
 * for bulk data movement, Stream Replay). Without an estimate, a range this long counts.
 */
export const BULK_EVENTS = 10_000_000;
export const BULK_BYTES = 100e9;
export const BULK_RANGE_SECONDS = 7 * 86_400;

/** A source a Stream Replay Collector can read the same data from. */
export interface ReplaySource { kind: 'lake' | 's3'; dataset: string }

/** The replay source for a query on one Cribl Lake or S3 dataset; undefined otherwise. */
export function replaySourceOf(query: string, datasets: Array<{ id: string; type?: string }> | undefined): ReplaySource | undefined {
  const ids = datasetsInQuery(query);
  if (ids.length !== 1 || !datasets) return undefined;
  const type = datasets.find((d) => d.id === ids[0])?.type;
  return type === 'cribl_lake' ? { kind: 'lake', dataset: ids[0] } : type === 's3' ? { kind: 's3', dataset: ids[0] } : undefined;
}

const WORK: Array<[RegExp, string]> = [
  [/^(summarize|timestats|stats|top|top-nested|count|distinct|dcount|make-series|bin|rare)$/, 'summarizes or aggregates'],
  [/^(project|project-keep|project-away|project-rename|project-reorder|fields)$/, 'selects fields'],
  [/^(where|filter|search|find)$/, 'finds terms or filters events'],
  [/^(join|lookup|union)$/, 'joins other data'],
  [/^(extend|parse|extract|mv-expand|rex|eval)$/, 'changes the events'],
  [/^(limit|take|head|sample|tail)$/, 'keeps only a sample'],
];
/** Stages that don't change which events move or how they look. */
const NEUTRAL = /^(sort|order)$/;

/**
 * What the query asks a search to do beyond reading the dataset, in plain words. Empty: it only
 * names the dataset (a plain data move).
 */
export function searchWork(query: string): string[] {
  const body = query.replace(/^\s*let\s[^;]*;\s*/gim, '').trim();
  if (!body) return [];
  const stages = splitPipes(body);
  const out = new Set<string>();
  const DS = String.raw`dataset\s*=\s*("(?:[^"\\]|\\.)*"|'[^']*'|[A-Za-z0-9_*-]+)`;
  const first = (stages[0] ?? '').replace(new RegExp(String.raw`\(\s*${DS}(?:\s+or\s+${DS})*\s*\)|${DS}`, 'gi'), '').trim();
  if (first) out.add('finds terms or filters events');
  for (const st of stages.slice(1)) {
    const name = st.trim().match(/^([a-z][a-z-]*)/i)?.[1]?.toLowerCase() ?? '';
    if (NEUTRAL.test(name)) continue;
    out.add(WORK.find(([re]) => re.test(name))?.[1] ?? `runs ${name || 'other stages'}`);
  }
  return [...out];
}

/**
 * 1.3.134: the query only unrolls an array inside each event (CloudTrail's Records): parse_json(_raw),
 * take the array, mv-expand it, put each record back in _raw. A Collector's Event Breaker does that as
 * it reads, so it isn't search work. Returns the array's field (when it can tell), else undefined.
 */
export function arrayUnrollOf(query: string): { field?: string } | undefined {
  const body = query.replace(/^\s*let\s[^;]*;\s*/gim, '').trim();
  const stages = splitPipes(body).slice(1).map((s) => s.trim());
  if (!stages.some((s) => /^mv-expand\b/i.test(s)) || !/parse_json\s*\(\s*_raw\s*\)/i.test(body)) return undefined;
  const ok = stages.every((s) => /^(mv-expand|project-away|sort|order)\b/i.test(s) || /^extend\b[^|]*$/i.test(s) && /parse_json\s*\(\s*_raw|tostring\s*\(|todatetime\s*\(|^extend\s+\w+\s*=\s*\w+(\.\w+|\[['"][^'"]+['"]\])\s*$/i.test(s));
  if (!ok) return undefined;
  const field = body.match(/=\s*\w+\.(\w+)\s*(?:\||$)/)?.[1] ?? body.match(/=\s*\w+\[['"]([^'"]+)['"]\]/)?.[1];
  return field ? { field } : {};
}

export interface Advice {
  id: AdviceAction | 'gather-stages';
  title: string;
  /** Why this is better, in one paragraph. */
  why: string;
  /** What gets better, and what the user gives up. */
  gains: string[];
  costs: string[];
  /** The change the user can approve. Missing = advice only. */
  action?: { kind: AdviceAction; label: string; query?: string; replay?: ReplaySource };
}

export interface AdviceInput {
  delivery: DeliveryMode;
  /** 'lake' or 'search' for exports. */
  exportKind?: 'lake' | 'search';
  query: string;
  events?: number;
  bytes?: number;
  rangeSeconds?: number;
  concurrency: number;
  tuneConcurrency: boolean;
  /** Lake cache runs: how many destinations it delivers to. */
  destinations?: number;
  /** The source is partitioned coarser than an hour (shared/sources/partitions.ts). */
  partition?: { summary: string; daySeconds?: number; eventTimeSet: boolean; field?: string };
  /** The chunk size in seconds. */
  chunkSeconds?: number;
  /** Run start, epoch seconds (for day alignment). */
  earliest?: number;
  /** 1.3.127: the same data as a Stream Replay source (replaySourceOf). */
  replay?: ReplaySource;
}

const SORTS = new Set(['sort', 'order']);

export function approachAdvice(input: AdviceInput): Advice[] {
  const out: Advice[] = [];
  const writes = input.delivery !== 'search';
  const exports = input.delivery === 'export' || input.delivery === 'lake';
  const gathers = centralizingStages(input.query);
  const size = input.events !== undefined
    ? `about ${numText(input.events)} events${input.bytes ? ` (${fmtBytes(input.bytes)})` : ''}`
    : input.rangeSeconds
      ? `${numText(Math.round(input.rangeSeconds / 86_400))} days of data`
      : 'this much data';
  const big = (input.events ?? 0) >= BIG_EXPORT_EVENTS || (input.bytes ?? 0) >= BIG_EXPORT_BYTES || (input.events === undefined && (input.rangeSeconds ?? 0) >= BIG_EXPORT_RANGE_SECONDS);

  const moves = input.delivery === 'export' || input.delivery === 'lake' || input.delivery === 'direct';
  const bulk = input.events !== undefined || input.bytes !== undefined
    ? (input.events ?? 0) >= BULK_EVENTS || (input.bytes ?? 0) >= BULK_BYTES
    : (input.rangeSeconds ?? 0) >= BULK_RANGE_SECONDS;
  const unroll = arrayUnrollOf(input.query);
  const replay = moves && bulk && input.replay && (unroll || !searchWork(input.query).length) ? input.replay : undefined;
  if (replay) {
    // Arrays of records inside each event (CloudTrail's Records): the query unrolls them, or the data looks like it.
    const arrays = unroll ? (unroll.field ? `the ${unroll.field} array` : 'the array') : guessData({ name: replay.dataset })?.kind === 'cloudtrail' ? 'the Records array' : undefined;
    out.push({
      id: 'use-replay',
      title: 'For moving this much data, use Stream Replay',
      why: `The run moves ${size} and ${unroll ? 'its query only unrolls an array of records in each event' : 'its query only names the dataset'}, so it needs nothing a search does. Search, then Export or Send, passes every event through the Cribl Search coordinator, and on a bulk move the coordinator is what slows down first, or gets overwhelmed (memory, the Results limit, queued searches). Stream Replay reads ${replay.kind === 'lake' ? 'the Cribl Lake dataset' : 'the S3 bucket behind this dataset'} with a Collector in Cribl Stream, spread over the Worker Group's Workers, one chunk of time per Collector run, and sends the events to a Lake, Lakehouse or any other Destination, with no search at all.${arrays ? ` Each event holds ${arrays}: a search must parse and expand every event on the coordinator (expanded CloudTrail ran out of memory in Search on a test), while the Collector's Event Breaker splits the records as it reads, one event per record with its own time.` : ''} Use a search when the run selects fields, summarizes, aggregates or finds terms.`,
      gains: [
        'The fastest way to move data from a bucket to another: no Cribl Search time and no search queue, the Worker Group reads the files itself.',
        'Not held back by the Search coordinator or the Results limit, so long ranges move faster and nothing funnels through one node.',
        ...(arrays ? [`${arrays[0]!.toUpperCase()}${arrays.slice(1)} is split into one event per record by the Collector, not by a search.`] : []),
        'New run sizes the Worker Group for the finish time you want, and Stream can still filter, reshape and route the events on the way.',
      ],
      costs: [
        `It needs a Worker Group with room (New run checks it)${replay.kind === 's3' ? ', and the Workers\' role must be trusted by the bucket\'s role (Check access tests it)' : ''}.`,
        'Counts come from Stream, not a search, and a Collector can deliver slightly fewer events than Search counts for the same window: try a short run first and compare.',
      ],
      action: { kind: 'use-replay', label: 'Use Stream Replay', replay },
    });
  }

  if (exports && big && !replay) {
    const target = input.delivery === 'lake' ? 'the Lake cache' : input.exportKind === 'search' ? 'the Lakehouse dataset' : 'the Lake dataset';
    const costs = [
      'The Stream Worker Group needs a route that sends these events on to the destination you want (for example a Cribl Lake, Lakehouse or S3 destination).',
      'A chunk that fails part-way may have sent some events, so it is not retried on its own. Check the destination before using Retry.',
    ];
    if (input.delivery === 'lake') costs.push(`The totals are no longer checked in a Lake cache before anything is delivered${(input.destinations ?? 0) > 1 ? `, and the run sends to one Worker Group instead of ${input.destinations} destinations (its routes can fan out to several)` : ''}.`);
    if (gathers.length) {
      out.push({
        id: 'use-send',
        title: 'This is big enough to move through Stream instead',
        why: `The run exports ${size}. Every export is written by the Cribl Search coordinator, one node, so past a few parallel searches at a time they queue behind it. send runs on the executors in parallel, but this query ends with ${gathers.join(', ')}, which gathers events on the coordinator anyway. Remove ${gathers.length === 1 ? 'it' : 'them'} (or do that work in Stream), then choose Direct to Stream.`,
        gains: [],
        costs,
      });
    } else {
      out.push({
        id: 'use-send',
        title: 'Direct to Stream should move this faster',
        why: `The run exports ${size} to ${target}. Every export is written by the Cribl Search coordinator, a single node, so with several parallel searches at a time they queue behind it and adding chunks stops helping. Direct to Stream uses send, which runs on every executor in parallel, and the Stream Worker Group then writes the events wherever its routes say.`,
        gains: ['Delivery is spread over the executors instead of one coordinator, so more parallel searches at a time keep helping.', 'Stream can transform, route and fan the events out before they land.'],
        costs,
        action: { kind: 'use-send', label: 'Use Direct to Stream' },
      });
    }
  }

  if (input.delivery === 'direct' && gathers.length) {
    const onlySorts = gathers.every((g) => SORTS.has(g));
    const stages = splitPipes(input.query.trim());
    const fixed = onlySorts ? [stages[0], ...stages.slice(1).filter((s) => !SORTS.has(s.match(/^([a-z-]+)/i)?.[1]?.toLowerCase() ?? ''))].join(' | ') : undefined;
    out.push({
      id: onlySorts ? 'drop-sort' : 'gather-stages',
      title: `${gathers.join(', ')} keeps send on one node`,
      why: `send normally runs on every Cribl Search executor. ${gathers.join(', ')} makes Cribl collect every event on the coordinator first, so one node sends them all. ${onlySorts ? 'Sorting is per chunk anyway, so the destination gains nothing from it: remove it.' : 'Send the events as they are and do this step in Stream, or keep it if the destination needs it.'}`,
      gains: onlySorts ? ['Each executor sends its own events, in parallel.', 'Nothing about which events are sent changes.'] : ['Each executor sends its own events, in parallel.'],
      costs: onlySorts ? ['Events arrive in the order each executor finds them, not sorted (they were only sorted within a chunk before).'] : ['The destination receives raw events, not the result of this stage, unless Stream does it.'],
      action: fixed && fixed !== input.query.trim() ? { kind: 'drop-sort', label: `Remove ${gathers.join(', ')}`, query: fixed } : undefined,
    });
  }

  const p = input.partition;
  if (p && writes && !p.eventTimeSet) {
    out.push({
      id: 'event-time',
      title: 'Write each event under its own hour',
      why: `${p.summary} A search over it lists a whole day of objects even for one hour, and its events can all carry the partition's time. Cribl Lake partitions what it stores by _time down to the hour, so set each event's _time from ${p.field ?? 'its own time field'} as it is written. Later searches on the destination then read only the hours they ask for.`,
      gains: ['The destination is partitioned by the hour of each event, not by the day it was stored under.', 'Searches over a few hours read a few hours of files.'],
      costs: ['Events without the field keep the time the source gave them. Use Check event time first.'],
      action: { kind: 'event-time', label: 'Set Event time' },
    });
  }
  if (p?.daySeconds && input.chunkSeconds && input.chunkSeconds < p.daySeconds) {
    const n = Math.round(p.daySeconds / input.chunkSeconds);
    const offset = input.earliest !== undefined ? input.earliest % p.daySeconds : 0;
    out.push({
      id: 'align-day',
      title: 'Use whole-day chunks for a day-partitioned source',
      why: `Each chunk shorter than a day still lists and reads that whole day of objects, so ${n} chunks read the same day's files ${n} times. One-day chunks read each day once${offset ? ', best with the range starting at midnight UTC' : ''}.`,
      gains: [`About ${n} times less listing and reading of the source.`],
      costs: ['Each chunk holds a day of events, so a failed chunk redoes a day.'],
      action: { kind: 'align-day', label: 'Use 1-day chunks' },
    });
  }

  if (writes && !input.tuneConcurrency && input.concurrency >= 3) {
    out.push({
      id: 'tune-on',
      title: 'Let the run find the best number of parallel searches at a time',
      why: `With ${input.concurrency} parallel searches at a time, the searches may share the coordinator (exports) or a busy source, and more at once can be slower than fewer. Throughput tuning starts at about half, adds one at a time while events per minute rise, and steps back when they stop.`,
      gains: [`Never more than your ${input.concurrency}; less load on Cribl Search when more would not help.`],
      costs: ['The first few minutes run fewer chunks while it measures.'],
      action: { kind: 'tune-on', label: 'Turn on throughput tuning' },
    });
  }
  return out;
}
