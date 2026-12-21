// 1.3.123: Live capture for a running Stream Replay chunk. Each chunk is a Collector job, and Stream
// tags every event the job reads with `__inputId = 'collection:<job id>'`, so a capture (POST
// /m/<group>/system/capture) filtered on it shows the events the job is reading right now, before any
// pipeline. Live (demo, 2026-12-21, chunker_cloudtrail_v2 running): 5 whole CloudTrail records in 0.4 s,
// each with its own _time. A capture copies events; it changes nothing in Stream and sends nothing.
// Pure.

export const CAPTURE_SECONDS = 10;
export const CAPTURE_EVENTS = 50;

/** The capture filter for one or more Collector jobs. */
export function captureFilter(jobIds: string[]): string {
  const ids = jobIds.map((id) => `'collection:${id.replace(/['\\]/g, '')}'`);
  return ids.length === 1 ? `__inputId==${ids[0]}` : `[${ids.join(',')}].includes(__inputId)`;
}

/**
 * The event as a person reads it: Stream's internal fields (`__raw`, a second copy of the raw text,
 * `__inputId`, `__ctrlFields`, …) are dropped; `_raw`, `_time` and the event's own fields stay.
 */
export function capturedEvent(e: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(e).filter(([k]) => !k.startsWith('__')));
}

/** Where a Stream Replay run's events can be searched: the Lake or Lakehouse dataset it landed in. */
export function collectSearchDataset(collect: { land?: { kind: 'lake' | 'lakehouse'; dataset?: string } } | undefined): { datasetId: string; label: string } | undefined {
  const l = collect?.land;
  return l?.dataset ? { datasetId: l.dataset, label: `${l.kind === 'lake' ? 'Lake' : 'Lakehouse'} dataset ${l.dataset}` } : undefined;
}
