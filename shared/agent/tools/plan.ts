// Part of Chunker's tool list (shared/agent/tools.ts; 1.3.109: split by area, same tools in the same order).

import { collectText } from '../../stream/collect.js';
import { savedS3 } from '../../stream/collectSetup.js';
import { appRulesetId, applyAuto, autoRuleset, guessData, rulesetWhat, savedRulesets } from '../../stream/breakers.js';
import { detectDatatype, landAdvice, withLandOutput } from '../../stream/landing.js';
import { trialStartText } from '../../stream/trial.js';
import { chunkLimit, maxChunksOf, TOO_MANY_CHUNKS } from '../../run/chunkLimit.js';
import { describeStreamChanges, plannedSetups, planStreamChanges, routedTargets, routingSummary } from '../../stream/streamRouting.js';
import type { SearchDataset } from '../../api.js';
import { countChunks, chunkLabel } from '../../run/chunking.js';
import { saveNewPartRuns, saveNewRun } from '../../app/commands.js';
import { approvalReasons, costPreview, fmtHours, fmtTB, streamCopies } from '../../plan/cost.js';
import { configFromTemplate, defaultRange, templateFromConfig, type RunTemplate } from '../../schedule/templates.js';
import { checkQuery, countQuery, httpTimeAdvice, sizeQuery } from '../../plan/query.js';
import { findOverlaps, newRunId, splitIntoParts, validateConfig } from '../../run/runs.js';
import { scanConfig } from '../../app/secrets.js';
import { approachAdvice, replaySourceOf, type Advice } from '../../plan/advice.js';
import { capacityText, type SearchCapacity } from '../../plan/searchCapacity.js';
import { activeLoad, DEFAULT_STAGGER_MINUTES, MAX_STAGGER_MINUTES, searchCapacity, startAdvice, type RunStart, type StartAdvice, type StartMode } from '../../plan/stagger.js';
import { deliveryTarget } from '../../store.js';
import { DEFAULT_WRITE_FACTOR, FULL_COUNT_MAX_SECONDS, estimateFromSamples, fromFullCount, fromWindowSamples, looksSparse, NO_OBJECTS_NOTE, objectsWindowNote, sparseNote, unevenNote, sampleWindows, sizeForEvents, suggestChunking, type Estimate, type Sample } from '../../plan/suggest.js';
import { retrySafe, rowLimitApplies } from '../../plan/limits.js';
import { objectsQuery, parseObjects } from '../../sources/objects.js';
import { STORED_EXPANSION, replaySizing, replaySizingText } from '../../stream/groupScale.js';
import { bucketCheckable, extentOf, objectsWindow } from '../../sources/objectsRange.js';
import { datasetsInQuery as bucketDatasets } from '../../plan/query.js';
import { httpDatasetCheck, httpDatasets } from '../httpCheck.js';
import { recommendEngineSize } from '../../plan/engineSizing.js';
import { SPLUNK_ONESHOT_LIMIT, splunkRunQuery } from '../../sources/splunk.js';
import { collectorId, validateCollect, validateCollectTarget } from '../../stream/collect.js';
import { connectedConfig, splunkDatasetId } from '../../sources/splunkSetup.js';
import { VENDORS, datasetIdFor, providerId, resolve as resolveVendor, vendorProblems, vendorRunParts } from '../../sources/vendors.js';
import { DEFAULT_SETTINGS, ENGINE_SIZES } from '../../types.js';
import type { RunConfig, Settings } from '../../types.js';
import { allTimeBlocked, allTimeRange, findExtent, METHOD_TEXT } from '../../sources/dataExtent.js';
import { configFromSpec, parseChunk, parseTime, SPEC_DELIVERIES, type RunSpec } from '../spec.js';
import { confirmFirst, deps, fail, isOutcome, iso, loadRun, nowMs, num, ok, str } from '../kit.js';
import { durationText, errMsg, numText } from '../../text.js';
import { type ToolContext, type ToolOutcome, type Json, destination, configSummary } from './types.js';
import { quiet, noteQuiet } from '../../app/bestEffort.js';

// ---------------------------------------------------------------------------------------------
// Planning (shared by plan_run and start_run)

export const SPEC_SCHEMA: Json = {
  type: 'object',
  description: 'The run. Give query (or splunk) and earliest; everything else has the same default as New run.',
  required: ['earliest'],
  properties: {
    name: { type: 'string' },
    query: { type: 'string', description: 'KQL, e.g. dataset="cribl_logs" | where level=="error". No time range, export or send (the app adds them).' },
    earliest: { type: 'string', description: 'ISO, epoch seconds, relative (-30d, -2w), or all (from the first event).' },
    latest: { type: 'string', description: 'Same formats; default now.' },
    delivery: { type: 'string', enum: SPEC_DELIVERIES, description: 'search (results stay in Search), direct (send each chunk to Stream), lake (stage in Lake, verify, deliver to destinations), export-lake, export-search (write to a dataset you keep), collect (Stream Replay: give collect, no query).' },
    collect: {
      type: 'object',
      description: 'Stream Replay. source: {kind saved, id, breakerRulesets?, newRuleset?}, {kind lake, dataset} or {kind s3, bucket, path?, region?, assumeRoleArn?, externalId?, breakerRulesets?, newRuleset?: {arrayField, timeField?}} (no keys). CloudTrail: newRuleset {arrayField Records, timeField eventTime}. output: Destination id; none = Routes. land {kind lakehouse|lake, dataset, engine?, create?: {retentionDays, format?, suffix? (name+_YYYYmmddHH)}, datatype?, widen?}: into one dataset (the app picks output). trial {seconds?}: send that window first, check where it landed, pause (resume continues).',
      properties: {
        group: { type: 'string' },
        source: { type: 'object', required: ['kind'] },
        output: { type: 'string' },
        pipeline: { type: 'string' },
        land: { type: 'object', required: ['kind', 'dataset'] },
        trial: { type: 'object' },
        scale: { type: 'object', required: ['to'], properties: { to: { type: 'number' }, fill: { type: 'boolean' }, maxHours: { type: 'number' } }, description: 'Scale up for this run, a Cribl-managed group only: to = a bigger estimatedIngestRate (stream_capacity sizes). The app resizes the group before the first chunk, waits for the new Workers, raises concurrency to fill the slots (fill, default true) and puts the size back at the end or after maxHours (default 12). Costs money while set: only when the user asks.' },
      },
      required: ['group', 'source'],
    },
    chunk: { type: 'string', description: '15m, 1h, 1d, 1w. Leave out to use the recommended size.' },
    targetEvents: { type: 'number', description: 'Size chunks for about this many events each instead.' },
    concurrency: { type: 'number', description: 'Parallel searches at a time.' },
    order: { type: 'string', enum: ['oldest', 'newest'] },
    tee: { type: 'boolean', description: 'Keep results in Search history too (direct, lake, exports). Default true.' },
    sendGroup: { type: 'string', description: 'direct/lake: Worker Group id (list_worker_groups).' },
    sendUrl: { type: 'string', description: 'direct/lake: URL of a Cribl HTTP Source instead, e.g. https://10.0.0.5:10200. Not Splunk HEC. Needs the Search Admin role.' },
    routeTo: { type: 'array', items: { type: 'string' }, maxItems: 10, description: 'Route the events to these Stream Destinations (list_stream_destinations): one Route at the top of the Routing table matching only its events (several: one Output Router). The run holds until the user commits and deploys, then starts; at the end the app removes what it added. Leave out to let Stream decide.' },
    routeCleanup: { type: 'string', enum: ['remove', 'disable', 'keep'], description: 'routeTo: what happens to the Route when the run ends, reusable or not. Default remove.' },
    enableSource: { type: 'boolean', description: 'routeTo: turn the group\'s Cribl HTTP Source in_cribl_http on if it is off (only with the user\'s agreement).' },
    routeReuse: { type: 'boolean', description: 'routeTo: true (default): one Route per group, Destinations and Pipeline, shared by runs; with routeCleanup keep, later runs need no commit or deploy. false: a Route for this run.' },
    routeToLake: { type: 'array', maxItems: 5, items: { type: 'object', required: ['dataset'], properties: { dataset: { type: 'string' }, createDataset: { type: 'boolean' }, retentionDays: { type: 'number' }, lakeVersion: { type: 'string', enum: ['v1', 'v2'] } } }, description: 'Route the events into Cribl Lake datasets through Stream: a Lake Destination chunker_lake_<dataset> each (dataset first if createDataset), alongside any routeTo. Lakehouse: routeTo its cribl_search_engine Destination.' },
    routePipeline: { type: 'string', description: 'routeTo: Pipeline id in the Worker Group (pipelines from list_stream_destinations) the Route sends through. Default passthru (events unchanged). Part of a reusable Route\'s identity.' },
    manualRouting: { type: 'boolean', description: 'The user sets up Stream; the events still carry sc_route so a Route can match them.' },
    destinations: {
      type: 'array',
      maxItems: 5,
      description: 'lake only: deliver the verified cache to several places at once (Stream, Lake datasets, Lakehouse datasets), reading the source only once. Replaces sendGroup/sendUrl. Each is fed in batches of chunks.',
      items: {
        type: 'object',
        required: ['kind'],
        properties: {
          kind: { type: 'string', enum: ['stream', 'lake', 'search'] },
          group: { type: 'string', description: 'stream: Worker Group id.' },
          url: { type: 'string', description: 'stream: URL of a Cribl HTTP Source instead.' },
          routeTo: { type: 'array', items: { type: 'string' }, maxItems: 10, description: 'stream: route to these Stream Destinations, as spec.routeTo (one Route, held until the user commits and deploys).' },
          routeCleanup: { type: 'string', enum: ['remove', 'disable', 'keep'], description: 'As spec.routeCleanup.' },
          enableSource: { type: 'boolean', description: 'As spec.enableSource.' },
          routeReuse: { type: 'boolean', description: 'As spec.routeReuse.' },
          routeToLake: { type: 'array', maxItems: 5, items: { type: 'object', required: ['dataset'], properties: { dataset: { type: 'string' }, createDataset: { type: 'boolean' }, retentionDays: { type: 'number' }, lakeVersion: { type: 'string', enum: ['v1', 'v2'] } } }, description: 'As spec.routeToLake.' },
          routePipeline: { type: 'string', description: 'As spec.routePipeline.' },
          manualRouting: { type: 'boolean', description: 'The user sets up Stream; the events still carry sc_route so a Route can match them.' },
          dataset: { type: 'string', description: 'lake/search: dataset id.' },
          createDataset: { type: 'boolean', description: 'Create the dataset if missing. search: also give engine (an existing lakehouse engine id, list_lakehouse_engines) or a new engine id with newEngineSize; a new engine is requested when the run starts and provisions while the chunks run.' },
          engine: { type: 'string', description: 'search + createDataset: lakehouse engine id.' },
          newEngineSize: { type: 'string', enum: [...ENGINE_SIZES], description: 'search + createDataset: create `engine` at this size. Billed until deleted.' },
          retentionDays: { type: 'number' },
          lakeVersion: { type: 'string', enum: ['v1', 'v2'] },
          tag: { type: 'boolean', description: 'Add sc_run and sc_try at the destination (default true).' },
        },
      },
    },
    dataset: { type: 'string', description: 'export-lake/export-search: dataset id.' },
    createDataset: { type: 'boolean' },
    retentionDays: { type: 'number' },
    engine: { type: 'string', description: 'export-search + createDataset: lakehouse engine id.' },
    newEngineSize: { type: 'string', description: 'Create that engine at this size (3xsmall … 2xlarge).' },
    lakeVersion: { type: 'string', enum: ['v1', 'v2'] },
    datasetSuffix: { type: 'boolean', description: 'Add _YYYYmmddHH to a new dataset name. Default true.' },
    lakeFormat: { type: 'string', enum: ['parquet', 'json'], description: 'export-lake + createDataset: storage format of the new Lake dataset. JSON by default, as in New run.' },
    eventTimeField: { type: 'string', description: 'Set _time from this field before writing when _time is per file/day (repartition; CloudTrail: eventTime). Epoch or date text. Security Lake: time.' },
    eventTimeUnit: { type: 'string', enum: ['auto', 'text', 's', 'ms', 'us', 'ns'], description: 'Security Lake: ms.' },
    eventTimeZoneMinutes: { type: 'number', description: 'Offset, zoneless times.' },
    deleteCacheAfterSend: { type: 'boolean' },
    autoSend: { type: 'boolean', description: 'lake: send without waiting for send_cache.' },
    rowLimit: { type: 'number' },
    maxResults: { type: 'number', description: 'set max_results_per_search for each chunk.' },
    splunk: {
      type: 'object',
      description: 'Migrate from Splunk (search head through Generic HTTP API datasets). Give this instead of query: the app builds the query. mode oneshot = one dataset, at most 50,000 events per chunk; paged = job dataset (returns sid), optional status dataset (isDone, resultCount), results dataset (sid, offset, count). Archived DDSS/SmartStore buckets on S3 are an ordinary dataset: use query instead.',
      properties: {
        mode: { type: 'string', enum: ['oneshot', 'paged'] },
        spl: { type: 'string', description: 'SPL without earliest=/latest=, e.g. index=fw sourcetype=pan:traffic.' },
        dataset: { type: 'string', description: 'Leave out to use the app\'s own Splunk connection (made in New run with Connect to Splunk). Otherwise oneshot: the user\'s Splunk dataset; paged: the dataset that creates the job.' },
        statusDataset: { type: 'string' },
        resultsDataset: { type: 'string' },
        pageSize: { type: 'number', description: 'paged: events per page, up to 50000. Default 10000.' },
      },
      required: ['mode', 'spl'],
    },
    vendor: {
      type: 'object',
      description: `Migrate from a tool through the app's connection (New run's Connect). Instead of query: the app builds the query, per-call limit and XSIAM job settings. Tools (vendor: backend [streams]): ${VENDORS.filter((v) => v.id !== 'custom').map((v) => `${v.id}: ${v.backends.map((b) => `${b.id} [${b.streams.map((x) => x.id).join(', ')}]`).join('; ')}`).join(' | ')}.`,
      properties: {
        vendor: { type: 'string' },
        backend: { type: 'string', description: 'Only for tools with several (grafana: loki, prometheus, tempo). Default the first.' },
        stream: { type: 'string', description: 'What to copy (logs, spans, metrics…). Default the first.' },
        query: { type: 'string', description: 'In the tool\'s own language, without a time range: Exabeam filter, LogQL, PromQL, TraceQL, Lucene, Datadog search, a Databricks table or SELECT, XQL, NRQL, Log Analytics KQL…' },
        params: { type: 'object', description: 'The stream\'s other arguments: esIndex, esTimeField (elastic, opensearch), promStep (grafana prometheus), dbWarehouse, dbTimeColumn (databricks), nrAccount (newrelic), laWorkspace (sentinel), lsRepo (logscale).' },
      },
      required: ['vendor', 'query'],
    },
    approveCleanup: { type: 'boolean', description: 'Only when the user agrees: approve the Stream cleanup (Routes, size back, the saved Collector) now; else it waits for approval after the run.' },
    finishWithinHours: { type: 'number', description: 'Stream Replay: finish time to size the Worker Group for (default 4); plan_run returns replaySizing.' },
    sourceLimit: { type: 'number', description: 'Generic HTTP API sources only: most events the API returns per call when it cannot page (Exabeam Search API: 3000). Chunks are sized under it; a chunk returning that many is marked cut off.' },
    retries: { type: 'number' },
    timeoutMinutes: { type: 'number' },
    adaptive: { type: 'boolean', description: 'Split unstarted chunks that look too big. Default true.' },
    stallMinutes: { type: 'number', description: 'Retry a chunk whose search makes no progress this many minutes (split on a second stall). 0 = off. Default 15.' },
    tuneConcurrency: { type: 'boolean', description: 'Start at half the concurrency, add one while events per minute rise, step back when they stop. Default true.' },
    streamPressure: { type: 'boolean', description: 'Runs that send to Stream: one fewer search at a time while a Destination or the Cribl HTTP Source backs up (checked every 2 minutes). Default true. Check room first with stream_capacity.' },
    launchGapSeconds: { type: 'number', description: 'Start chunks at least this many seconds apart. Default 10.' },
    waitForEach: { type: 'boolean', description: 'One chunk at a time. Default on for exports.' },
    pauseSeconds: { type: 'number', description: 'Seconds between chunks. Default 10.' },
    keyField: { type: 'string', description: 'Exports: unique event field (eventID), to resume failed chunks.' },
    extraFields: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, value: { type: 'string' } } } },
    tags: { type: 'array', items: { type: 'string' }, description: 'Tags written to ss_tags; tokens {YYmmddHH} {YYYYmmdd} {run}.' },
    alert: { type: 'string', enum: ['off', 'failure', 'always'], description: 'Older form of alertEvents.' },
    stageMessages: { type: 'boolean', description: 'Post a Cribl System Message (the bell) at each stage (started, on hold, delivering, finished, failed). Default true.' },
    alertEvents: { type: 'array', items: { type: 'string', enum: ['failure', 'success', 'cache_ready', 'progress'] }, description: 'Any combination: failure (fails or ends with errors), success (no errors; lake: delivered; routed to a Lake Destination: after the arrival check), cache_ready (lake: cache complete and checked), progress (digest every progressEveryJobs jobs or progressEveryMinutes minutes, 5 min apart at least). Empty = none.' },
    progressEveryJobs: { type: 'integer', minimum: 1, maximum: 10000, description: 'progress alerts: a digest once this many more jobs have finished. Default 25.' },
    progressEveryMinutes: { type: 'integer', minimum: 5, maximum: 1440, description: 'progress alerts: or once this many minutes have passed with at least one more job finished. Default 30.' },
    alertLimitCount: { type: 'integer', minimum: 1, maximum: 500, description: 'Max alerts per alertLimitMinutes (default 20); extra ones are held back.' },
    alertLimitMinutes: { type: 'integer', minimum: 5, maximum: 10080, description: 'Minutes (default 60).' },
    alertLimitFinishCounts: { type: 'boolean', description: 'Finish alert counts too (default false).' },
    verifyCounts: { type: 'boolean', description: 'After the run, count each chunk again and compare with what was delivered (exact for Lake and tagged exports). One count search per chunk.' },
    checkLakeArrival: { type: 'boolean', description: 'Runs routed to a Cribl Lake Destination. Default true: after the last send and lakeArrivalWaitSeconds, count the run\'s events in each Lake dataset against what was sent. Adds 5+ minutes; tell the user.' },
    lakeArrivalWaitSeconds: { type: 'integer', minimum: 300, maximum: 3600, description: 'Wait after the last send before counting in Lake. At least 300 (the default, Stream\'s Max file open time); longer when the Destination keeps files open longer.' },
    lateRecountMinutes: { type: 'integer', minimum: 0, maximum: 10080, description: 'Minutes after the run to recount each chunk and report late data (nothing is resent). 0 = off.' },
    alertTargets: {
      type: 'array',
      description: 'Cribl notification targets to alert (Webhook, Slack, PagerDuty, SNS, Email), from list_notification_targets. Email targets need to (comma-separated recipients). Sent 1 to 3 minutes after the run ends. Omit for in-app only.',
      items: { type: 'object', properties: { id: { type: 'string' }, type: { type: 'string' }, to: { type: 'string' } }, required: ['id'] },
    },
    timeZone: { type: 'string', enum: ['local', 'utc'] },
  },
};

export const PLAN_PROPS: Json = {
  spec: SPEC_SCHEMA,
  events: { type: 'number', description: 'Events over the whole range if you already counted them (skips the app\'s own count).' },
  bytes: { type: 'number', description: 'Bytes of _raw over the range, if known.' },
  estimate: { type: 'boolean', description: 'Count or sample events to size chunks (default true). Runs small count searches.' },
};

export const PLAN_ID_PROP: Json = { type: 'string', description: 'plan_run\'s planId (from startRunArgs), instead of spec. Only in the app\'s own chat.' };

/** args with planId swapped for the spec plan_run kept. */
export function withPlan(ctx: ToolContext, args: Json): Json | ToolOutcome {
  if (args.planId === undefined) return args;
  const id = String(args.planId);
  const spec = ctx.plans?.get(id);
  if (!spec) return fail(ctx.plans ? `No plan ${id} in this chat. Call plan_run again.` : 'planId only works in the app\'s own chat; pass spec.');
  const rest = { ...args };
  delete rest.planId;
  return { ...rest, spec: rest.spec ?? spec };
}

export interface Plan {
  spec: RunSpec;
  advice?: StartAdvice;
  config?: RunConfig;
  errors: string[];
  warnings: string[];
  estimate?: Estimate;
  estimateNote?: string;
  recommendation?: string;
  chunks: number;
  parts?: RunConfig[];
  cost: ReturnType<typeof costPreview>;
  approval: string[];
  secrets: { where: string; kind: string; sample: string }[];
  overlaps: ReturnType<typeof findOverlaps>;
  /** Recommended approach (shared/plan/advice.ts); the user decides. */
  approach: Advice[];
  /** 1.3.134 Stream Replay: each Worker Group size's estimated time for this replay. */
  replaySizing?: ReplayPlanSizing;
}

export interface ReplayPlanSizing {
  storedBytes: number;
  assumedBytes: number;
  finishSeconds: number;
  recommendedRate?: number;
  currentRate?: number;
  sizes: Array<{ rate: number; mbps: number; minutes: number; inTime: boolean; pickable: boolean }>;
  summary: string;
}

export async function measure(ctx: ToolContext, query: string, earliest: number, latest: number, o: { timeoutMs?: number; span?: boolean } = {}): Promise<Sample & { first?: number; last?: number }> {
  const t0 = Date.now();
  const poll = ctx.where === 'backend' ? 3000 : 1000;
  const timeout = o.timeoutMs ?? 90_000;
  const withSpan = (q: string) => (o.span ? `${q}, first=min(_time), last=max(_time)` : q);
  let rows: Record<string, unknown>[];
  try {
    rows = (await ctx.api.runAndWait(withSpan(sizeQuery(query)), earliest, latest, 1, timeout, poll)).rows;
  } catch (quietErr) {
    noteQuiet('agent/tools/plan', quietErr);
    // Queries without _raw can't sum its length; count only.
    rows = (await ctx.api.runAndWait(withSpan(countQuery(query)), earliest, latest, 1, timeout, poll)).rows;
  }
  const events = Number(rows[0]?.events ?? 0);
  const bytes = Number(rows[0]?.bytes);
  const first = Number(rows[0]?.first);
  const last = Number(rows[0]?.last);
  return {
    seconds: latest - earliest,
    events: Number.isFinite(events) ? events : 0,
    bytes: Number.isFinite(bytes) && bytes > 0 ? bytes : undefined,
    searchSeconds: (Date.now() - t0) / 1000,
    ...(o.span && Number.isFinite(first) && Number.isFinite(last) && first > 0 && last >= first ? { first, last } : {}),
  };
}

/** Sparse samples on S3, Azure Blob, GCS or Security Lake (1.3.70): size from the object listing. */
export async function bucketEstimate(ctx: ToolContext, query: string, earliest: number, latest: number, count: number): Promise<{ est?: Estimate; note?: string } | undefined> {
  const ids = bucketDatasets(query).filter((d) => !d.includes('*'));
  if (!ids.length) return undefined;
  const ds = await ctx.api.searchDatasets();
  if (!bucketCheckable(ids.map((id) => ds.find((d) => d.id === id)?.type))) return undefined;
  const listed = parseObjects((await ctx.api.runAndWait(objectsQuery(ids), earliest, latest, 100, ctx.where === 'backend' ? 120_000 : 300_000)).rows, ids);
  const x = extentOf(listed);
  if (!x.objects) return { est: { rate: 0, events: 0, bytes: 0, peak: 1, coverage: 1 }, note: `${NO_OBJECTS_NOTE} Ask whether to move the range to where the bucket's objects are (New run offers it with Use this time range).` };
  const w = objectsWindow(x, earliest, latest);
  if (!w) return undefined;
  const again: Sample[] = [];
  for (const s of sampleWindows(w.earliest, w.latest, count)) {
    try { again.push(await measure(ctx, query, s.earliest, s.latest)); } catch (quietErr) {
      noteQuiet('agent/tools/plan', quietErr); /* left out */ }
  }
  const e = again.length ? fromWindowSamples(again, w.latest - w.earliest, latest - earliest) : undefined;
  const iso = (t: number) => new Date(t * 1000).toISOString().slice(0, 16).replace('T', ' ');
  return e ? { est: e, note: `${objectsWindowNote(e.events, iso(w.earliest), iso(w.latest))} Times UTC.` } : undefined;
}

export async function estimateRange(ctx: ToolContext, query: string, earliest: number, latest: number): Promise<{ est?: Estimate; note?: string }> {
  const range = latest - earliest;
  const sampled = range > FULL_COUNT_MAX_SECONDS;
  const windows = sampled ? sampleWindows(earliest, latest, ctx.where === 'backend' ? 2 : 6) : [{ earliest, latest }];
  const samples: Sample[] = [];
  const errors: string[] = [];
  for (const w of windows) {
    try {
      samples.push(await measure(ctx, query, w.earliest, w.latest));
    } catch (e) {
      errors.push(errMsg(e));
    }
  }
  const est = samples.length ? estimateFromSamples(samples, range) : undefined;
  if (!est) return { note: `Could not count events (${errors[0] ?? 'no result'}); sized from the time range only.` };
  // Sparse samples (all or most empty, 1.3.62): count the whole range instead of scaling them up. On a
  // bucket the object listing decides instead (1.3.70): a whole-range count there can take thousands of
  // CPU seconds.
  if (sampled && looksSparse(samples)) {
    const b = await bucketEstimate(ctx, query, earliest, latest, windows.length).catch(quiet('agent/tools/plan'));
    if (b) return b;
    try {
      const full = fromFullCount(await measure(ctx, query, earliest, latest, { timeoutMs: ctx.where === 'backend' ? 120_000 : 300_000, span: true }), range);
      if (full) return { est: full, note: full.events === 0 ? 'Counted over the whole range: no events match.' : est.events > 0 ? unevenNote(full.events, est.events) : sparseNote(full.events) };
    } catch (e) {
      if (est.events > 0) return { est, note: `Most sample windows were empty and the count over the whole range failed (${errMsg(e)}), so the estimate is a rough guess.` };
      return { note: `The sampled windows found no events and the count over the whole range failed (${errMsg(e)}); sized from the time range only.` };
    }
  }
  return { est, note: sampled ? `Estimated from ${samples.length} sample windows${errors.length ? `; ${errors.length} failed` : ''}.` : 'Counted over the whole range.' };
}

export async function planRun(ctx: ToolContext, args: Json): Promise<Plan | ToolOutcome> {
  let spec = args.spec as RunSpec | undefined;
  if (spec && typeof spec === 'object' && spec.splunk) {
    // Migrate from Splunk: the query comes from the SPL; oneshot calls stop at 50,000 events.
    let s = spec.splunk;
    if (s.mode !== 'oneshot' && s.mode !== 'paged') return fail('spec.splunk.mode must be oneshot or paged.');
    // No datasets named: the app's own Splunk connection (New run's Connect to Splunk).
    if (!s.dataset) {
      const ids = new Set((await ctx.api.searchDatasets().catch(quiet('agent/tools/plan', []))).map((d) => d.id));
      if (!ids.has(splunkDatasetId('oneshot'))) return fail('No Splunk connection yet: ask the user to open New run, choose Migrate from Splunk and use Connect to Splunk (search head and a token), or give spec.splunk.dataset for their own Generic HTTP dataset.');
      s = { ...connectedConfig(s.mode, s.spl, s.pageSize), ...s, dataset: splunkDatasetId(s.mode === 'oneshot' ? 'oneshot' : 'job') };
      spec = { ...spec, splunk: s };
    }
    spec = { ...spec, query: splunkRunQuery(s), sourceLimit: s.mode === 'oneshot' ? spec.sourceLimit || SPLUNK_ONESHOT_LIMIT : undefined };
  }
  if (spec && typeof spec === 'object' && spec.vendor) {
    // Migrate from another tool: the app's own connection (New run's Connect) builds everything.
    const r = resolveVendor(spec.vendor);
    if (!r.vendor || !r.backend || !r.stream) return fail(`Unknown tool or stream: ${JSON.stringify(spec.vendor)}. Tools: ${VENDORS.map((v) => v.id).join(', ')}.`);
    const pid = providerId(r.vendor, r.backend);
    const ids = new Set((await ctx.api.searchDatasets().catch(quiet('agent/tools/plan', []))).map((d) => d.id));
    if (!ids.has(datasetIdFor(pid, r.stream.id))) return fail(`No ${r.vendor.name} connection yet: ask the user to open New run, choose Migrate from ${r.vendor.generic ? 'another tool (any API)' : r.vendor.name} and press Connect (address and sign-in). The app then creates ${pid}.`);
    const v = { ...spec.vendor, backend: r.backend.id, stream: r.stream.id, provider: pid };
    const problems = vendorProblems(v);
    if (problems.length) return fail(problems.join(' '));
    const parts = vendorRunParts(v);
    spec = { ...spec, vendor: v, query: parts.query, ...(parts.splunk ? { splunk: parts.splunk } : {}), sourceLimit: parts.sourceLimit };
  }
  if (spec && typeof spec === 'object' && spec.delivery === 'collect' && spec.collect?.source && spec.collect.source.kind !== 'lake') {
    // 1.3.118: the ruleset the data needs, chosen as New run does (names, the rulesets in use).
    const src = spec.collect.source;
    if (!src.newRuleset && !src.autoPick && !src.noAutoRuleset && !(src.kind === 's3' && src.keepWhole)) {
      const job = src.kind === 'saved' ? await ctx.api.savedCollector(spec.collect.group, src.id).catch(quiet('agent/tools/plan')) : undefined;
      const auto = autoRuleset({
        selected: src.breakerRulesets ?? savedRulesets(job), rulesets: await ctx.api.streamBreakers(spec.collect.group).catch(quiet('agent/tools/plan')),
        ...(src.kind === 's3' ? { bucket: src.bucket, path: src.path, name: src.fromDataset } : { name: src.id, bucket: job ? savedS3(job)?.bucket : undefined, path: job ? savedS3(job)?.path : undefined }),
      });
      if (auto) spec = { ...spec, collect: { ...spec.collect, source: applyAuto(src, auto) } };
    }
  }
  if (spec && typeof spec === 'object' && spec.delivery === 'collect' && spec.collect?.land) {
    // 1.3.116: a landing picks its own Destination and, unless given, the datatype the names suggest.
    let c = withLandOutput(spec.collect, await ctx.api.streamOutputs(spec.collect.group).catch(quiet('agent/tools/plan', [])));
    if (c.land && !('datatype' in c.land)) {
      const types = await ctx.api.searchDatatypes().then((l) => l.map((d) => ({ id: String(d.id) })), () => undefined);
      const src = c.source;
      const kind = guessData({ bucket: src.kind === 's3' ? src.bucket : undefined, path: src.kind === 's3' ? src.path : undefined, name: src.kind === 's3' ? src.fromDataset : src.kind === 'lake' ? src.dataset : src.id })?.kind;
      const g = detectDatatype({ kind, splits: src.kind !== 'lake' && !!src.newRuleset, keepWhole: src.kind === 's3' && !!src.keepWhole, format: c.land.kind === 'lake' ? c.land.create?.format ?? 'json' : undefined }, types);
      if (g.datatype && (c.land.kind === 'lakehouse' || c.land.create)) c = { ...c, land: { ...c.land, datatype: g.datatype } };
    }
    spec = { ...spec, collect: c };
  }
  if (spec && typeof spec === 'object' && spec.delivery === 'collect') {
    const problems = [...validateCollect(spec.collect), ...validateCollectTarget(spec.collect)];
    if (problems.length) return fail(problems.join(' '));
    spec = { ...spec, query: '' };
  }
  if (!spec || typeof spec !== 'object' || typeof spec.query !== 'string') return fail('Give spec with at least query and earliest.');
  // Generic HTTP API sources: Cribl doesn't fill the API's time arguments, so add the provider's
  // missing ones as {{earliest}}/{{latest}} before anything measures (each chunk then asks for its own window).
  const collecting = spec.delivery === 'collect';
  const http = spec.splunk || spec.vendor || collecting ? [] : await httpDatasets(ctx, spec.query);
  let timeArgsAdded: string | undefined;
  for (const d of http) {
    const a = await httpDatasetCheck(ctx, d, spec.query);
    if (!a?.fix) continue;
    spec = { ...spec, query: a.fix };
    const added = a.params.filter((x) => x.time && !x.reserved && a.missing.includes(x.name)).map((x) => `${x.name}='{{${x.time === 'end' ? 'latest' : 'earliest'}}}'`);
    timeArgsAdded = `${timeArgsAdded ? `${timeArgsAdded} ` : ''}${added.join(' ')}`;
  }
  const settings = await ctx.store.settings();
  const nowSec = Math.floor(nowMs(ctx) / 1000);
  let allTimeNote: string | undefined;
  if (typeof spec.earliest === 'string' && /^all( time)?$/i.test(spec.earliest.trim())) {
    // All time (1.3.83): from the data's first event, found the cheapest way (shared/sources/dataExtent.ts).
    if (spec.splunk || spec.vendor || collecting) return fail('earliest "all" is for Cribl Lake, Lakehouse and bucket datasets; give a start time for this source.');
    const all = await ctx.api.searchDatasets().catch(quiet('agent/tools/plan', [] as SearchDataset[]));
    const ids = bucketDatasets(spec.query);
    const sets = ids.map((id) => all.find((d) => d.id === id)).filter((d): d is SearchDataset => !!d);
    const why = sets.length < ids.length ? `Not every dataset in the query is in the list (${ids.join(', ')}).` : allTimeBlocked(sets);
    if (why) return fail(`earliest "all": ${why} Give a start time instead.`);
    const x = await findExtent(ctx.api, sets, { nowSec, timeoutMs: ctx.where === 'backend' ? 60_000 : 180_000 }).catch(quiet('agent/tools/plan'));
    if (!x) return fail('earliest "all": the first event can\'t be found without searching every event (a Lakehouse dataset without statistics, or Lake objects with a custom partition). Give a start time instead.');
    if (x.empty || x.first === undefined) return fail('earliest "all": these datasets hold no data.');
    const r = allTimeRange(x, parseTime(spec.latest ?? 'now', nowSec) ?? nowSec);
    if (!r) return fail('earliest "all": the data starts after the end time.');
    spec = { ...spec, earliest: r.earliest, dataFirst: x.first };
    allTimeNote = `All time: the data starts ${iso(r.earliest)} (${METHOD_TEXT[x.method]}), so the run starts there. Tell the user.`;
  }
  const earliest = parseTime(spec.earliest, nowSec);
  const latest = parseTime(spec.latest ?? 'now', nowSec);
  const delivery = spec.delivery ?? 'search';

  let est: Estimate | undefined;
  let estimateNote: string | undefined;
  const queryErrors = collecting ? [] : checkQuery(spec.query, delivery === 'export-lake' || delivery === 'export-search' ? 'export' : delivery === 'direct' || delivery === 'lake' ? delivery : 'search').filter((i) => i.level === 'error');
  if (earliest !== undefined && latest !== undefined && latest > earliest && !queryErrors.length) {
    const range = latest - earliest;
    if (typeof args.events === 'number' && args.events >= 0) {
      est = { rate: args.events / range, events: args.events, bytes: typeof args.bytes === 'number' ? args.bytes : undefined, peak: 1, coverage: 1 };
      estimateNote = 'Using the event count you gave.';
    } else if (collecting) {
      estimateNote = 'Not estimated: Stream Replay runs no search, and each Collector run reports what it read and sent. Give events or bytes (from the source\'s own size) for an estimate and a Stream capacity check.';
    } else if (spec.vendor) {
      estimateNote = `Not estimated: each sample would call ${spec.vendor.vendor}'s API. Give events (from the tool's own count) to size chunks under its per-call limit; chunks that reach it are split.`;
    } else if (spec.splunk) {
      estimateNote = spec.splunk.mode === 'oneshot'
        ? 'Not estimated (a oneshot call stops at 50,000 events). Chunks that return 50,000 are marked cut off. Give events (from Splunk: | tstats count where index=…) to size chunks under the limit.'
        : 'Not estimated: give events (from Splunk: | tstats count where index=…) to size chunks; each chunk is checked against Splunk\'s own count.';
    } else if (args.estimate !== false && (!spec.chunk || ctx.where === 'browser')) {
      ({ est, note: estimateNote } = await estimateRange(ctx, spec.query, earliest, latest));
    }
  }

  const writes = delivery !== 'search';
  const exportKind = delivery === 'export-lake' ? 'lake' : delivery === 'export-search' ? 'search' : undefined;
  // Generic HTTP API sources: no time estimate from the window (a call's time follows what it returns),
  // and chunks sized under the API's limit per request when the spec gives one.
  const sourceLimit = (http.length || spec.splunk || spec.vendor) && spec.sourceLimit && spec.sourceLimit > 0 ? spec.sourceLimit : undefined;
  let recommendation: string | undefined;
  let size = parseChunk(spec.chunk);
  if (!size && earliest !== undefined && latest !== undefined && latest > earliest) {
    if (spec.targetEvents && est) {
      const fit = sizeForEvents(spec.targetEvents, est.rate, latest - earliest, est.peak);
      if (fit) {
        size = fit;
        recommendation = `${fit.chunks} chunks of ${chunkLabel(fit.amount, fit.unit)}, about ${num(fit.perChunk)} events each.`;
      }
    }
    if (!size) {
      const rec = suggestChunking({
        earliest,
        latest,
        rowLimit: spec.rowLimit ?? settings.defaultRowLimit,
        maxChunks: maxChunksOf(settings),
        maxChunksWhy: chunkLimit(settings).why,
        maxConcurrency: settings.maxConcurrency,
        estimatedEvents: est?.events,
        rowBound: rowLimitApplies({ delivery: exportKind ? 'export' : delivery === 'direct' || delivery === 'lake' ? delivery : 'search', export: exportKind ? { kind: exportKind, datasetId: '', tag: false, tee: spec.tee ?? true } : undefined }),
        peakFactor: est?.peak,
        searchCost: http.length ? undefined : est?.cost,
        writeFactor: writes ? DEFAULT_WRITE_FACTOR : 1,
        timeoutSeconds: (spec.timeoutMinutes ?? settings.jobTimeoutMinutes) * 60,
        ...(sourceLimit ? { sourceLimit } : {}),
        ...(exportKind && (settings.exportMaxEvents ?? DEFAULT_SETTINGS.exportMaxEvents!) > 0 ? { maxEvents: settings.exportMaxEvents ?? DEFAULT_SETTINGS.exportMaxEvents! } : {}),
      });
      if (rec) {
        size = rec;
        recommendation = rec.reason;
      }
    }
  }

  const runId = newRunId(nowMs(ctx));
  const built = configFromSpec({ ...spec, sourceLimit }, settings, { runId, nowSec, size });
  const plan = await assessPlan(ctx, settings, {
    // 1.3.152: the plan keeps the range as resolved now, so a start approved later covers what the card showed.
    spec: { ...spec, ...(earliest !== undefined ? { earliest } : {}), ...(latest !== undefined ? { latest } : {}), chunk: spec.chunk ?? (size ? compactChunk(size.seconds) : undefined) },
    config: built.config,
    errors: built.errors,
    est,
    estimateNote,
    recommendation,
    range: { earliest: earliest ?? 0, latest: latest ?? 0 },
  });
  if (allTimeNote) plan.warnings.push(allTimeNote);
  if (http.length) {
    // The provider's own arguments when Cribl lets us read it; the generic advice otherwise.
    const q = spec.query;
    if (timeArgsAdded) plan.warnings.push(`Added the API's time arguments to the query (${timeArgsAdded}), so each chunk asks for its own window. Tell the user, and use this query: ${q}`);
    const checks = await Promise.all(http.map((d) => httpDatasetCheck(ctx, d, q)));
    const a = checks.find(Boolean) ?? httpTimeAdvice(q, http);
    if (a?.fix) plan.warnings.push(`${a.message} Use this query instead (ask the user first): ${a.fix}`);
    else if (a) plan.warnings.push(a.message);
    plan.warnings.push(sourceLimit
      ? `Chunks are sized so the busiest stays at half of the API's ${num(sourceLimit)} events per request; a chunk that returns ${num(sourceLimit)} is marked as cut off by the API${built.config && retrySafe({ config: built.config }) ? ' and split' : ''}.`
      : `${http.map((d) => d.id).join(', ')} ${http.length > 1 ? 'are Generic HTTP API datasets' : 'is a Generic HTTP API dataset'}. If the API returns at most N events per call and can't page (Exabeam's Search API: 3,000), give spec.sourceLimit so chunks stay under it; otherwise the API silently cuts chunks off. Search time isn't estimated for HTTP APIs.`);
  }
  if (collecting && spec.collect) {
    const c = spec.collect;
    plan.warnings.push(c.source.kind === 'saved'
      ? `Stream Replay: each chunk runs Collector ${c.source.id} in Worker Group ${c.group} over its own window; ${c.source.newRuleset ? `${c.source.newRuleset.auto ? `the app chose ruleset ${appRulesetId(c.source.newRuleset)} because ${c.source.newRuleset.auto} (${rulesetWhat(c.source.newRuleset)}; plan again with source.noAutoRuleset true if the user says no); ` : ''}at Start the app saves ruleset ${appRulesetId(c.source.newRuleset)} in ${c.group} for this run's copy of the Collector, commits only breakers.yml and deploys ${c.group} (tell the user before start_run); the saved Collector is not changed` : 'nothing changes in Stream'}. ${collectText(c)}.`
      : `Stream Replay: ${c.source.kind === 's3' && c.source.newRuleset?.auto ? `The app chose ruleset ${appRulesetId(c.source.newRuleset)} because ${c.source.newRuleset.auto} (plan again with source.noAutoRuleset true if the user says no). At` : 'at'} Start the app saves Collector ${collectorId(c.source)} in Worker Group ${c.group} (or reuses one an earlier run saved), commits only that change and deploys ${c.group}, then runs it once per chunk. Tell the user before start_run. It stops instead if ${c.group} has someone else's undeployed changes. ${collectText(c)}.`);
    plan.warnings.push('A Collector run that failed after sending is not re-run (it may have sent some events); one that sent nothing is retried.');
    if (c.land) {
      const conf = !c.land.create ? (c.land.kind === 'lakehouse' ? await ctx.api.searchDatasetConfig(c.land.dataset).catch(quiet('agent/tools/plan')) : undefined) : undefined;
      for (const a of landAdvice(c.land, { earliest: earliest ?? nowSec, latest: latest ?? nowSec, now: nowSec, retentionDays: typeof conf?.retentionPeriod === 'number' ? conf.retentionPeriod : undefined, range: conf?.expectedRelativeTimeRange as { earliest?: string } | undefined })) {
        plan.warnings.push(`${a.title}: ${a.text}${a.fix ? ' Ask the user; if yes, plan again with collect.land.widen set to that value.' : ''}`);
      }
    }
    // 1.3.134: size the Worker Group for the finish time (stored files listed, nothing read).
    const ids = c.source.kind === 'lake' ? [c.source.dataset] : c.source.kind === 's3' && c.source.fromDataset ? [c.source.fromDataset] : [];
    if (ids.length && earliest !== undefined && latest !== undefined && latest > earliest && ctx.where !== 'backend') {
      const [listed, size, load] = await Promise.all([
        ctx.api.runAndWait(objectsQuery(ids), earliest, latest, 100, 120_000, 1000).then((r) => parseObjects(r.rows, ids).bytes).catch(quiet('agent/tools/plan')),
        ctx.api.groupSize(c.group).catch(quiet('agent/tools/plan')),
        ctx.api.streamGroupLoad(c.group, 900).catch(quiet('agent/tools/plan')),
      ]);
      if (listed && size?.estimatedIngestRate) {
        const finishSeconds = Math.max(3600, Math.round((spec.finishWithinHours ?? 4) * 3600));
        const r = replaySizing(listed * STORED_EXPANSION, finishSeconds, size.estimatedIngestRate, load?.inRate ?? 0, size.managed);
        const hours = finishSeconds / 3600;
        plan.replaySizing = {
          storedBytes: listed, assumedBytes: listed * STORED_EXPANSION, finishSeconds, currentRate: size.estimatedIngestRate, recommendedRate: r.recommended,
          sizes: r.sizes.filter((x) => x.pickable).map((x) => ({ rate: x.rate, mbps: x.mbps, minutes: Math.round(x.seconds / 60), inTime: x.meets, pickable: x.pickable })),
          summary: replaySizingText(c.group, r, `${hours} ${hours === 1 ? 'hour' : 'hours'}`, (ms) => durationText(ms, 'words')),
        };
        plan.warnings.push(`Worker Group size: ${plan.replaySizing.summary} Tell the user the sizes (replaySizing) and let them pick; a bigger one is collect.scale {to: rate}, set only if they agree (it costs money while set).`);
      }
    }
    if (c.land && !c.trial) plan.warnings.push('Suggest collect.trial {seconds: 900}: the run sends 15 minutes first, checks where they landed and pauses for the user; nothing is sent twice.');
    if (c.trial) plan.warnings.push(trialStartText(c, built.config?.chunkSeconds ?? 3600) ?? '');
  }
  if (spec.vendor) {
    const r = resolveVendor(spec.vendor);
    plan.warnings.push(`Migrate from ${r.vendor?.name}: ${r.stream?.note ?? ''} The query was built from the user's ${r.stream?.query?.label ?? 'settings'}; it was not run against ${r.vendor?.name} yet, so suggest Test query in New run (or a short run) first.`);
  } else if (spec.splunk) {
    plan.warnings.push(spec.splunk.mode === 'oneshot'
      ? `Migrate from Splunk, oneshot: each chunk is one call to ${spec.splunk.dataset}, at most ${num(SPLUNK_ONESHOT_LIMIT)} events; Verify counts asks Splunk to count each window.`
      : `Migrate from Splunk, job and pages: each chunk starts a Splunk search job on ${spec.splunk.dataset}, waits for it${spec.splunk.statusDataset ? ` (${spec.splunk.statusDataset})` : ''}, then reads ${spec.splunk.resultsDataset} a page at a time. Keep parallel searches at a time within the Splunk role's search quota (srchJobsQuota).`);
  }
  return plan;
}

/** The checks and estimates every plan gets once its config is built (from a spec or a template). */
export async function assessPlan(
  ctx: ToolContext,
  settings: Settings,
  p: { spec: RunSpec; config?: RunConfig; errors: string[]; est?: Estimate; estimateNote?: string; recommendation?: string; range: { earliest: number; latest: number } },
): Promise<Plan> {
  const { config, est, estimateNote, recommendation } = p;
  const errors = [...p.errors];
  const writes = !!config && config.delivery !== 'search';
  const warnings: string[] = [];
  let chunks = 0;
  let parts: RunConfig[] | undefined;
  let secrets: Plan['secrets'] = [];
  let overlaps: Plan['overlaps'] = [];
  let advice: StartAdvice | undefined;
  let capacity: SearchCapacity | undefined;
  let approach: Advice[] = [];
  if (config) {
    errors.push(...validateConfig(config, settings));
    if (config.delivery !== 'collect') for (const i of checkQuery(config.query, config.delivery)) if (i.level !== 'error') warnings.push(i.message);
    chunks = countChunks(config.earliest, config.latest, config.chunkSeconds);
    if (chunks > maxChunksOf(settings)) parts = splitIntoParts(config, maxChunksOf(settings));
    secrets = scanConfig(config).map((f) => ({ where: f.where, kind: f.kind, sample: f.sample }));
    const summaries = await ctx.store.summaries();
    overlaps = findOverlaps(config, summaries, deliveryTarget(config));
    capacity = await searchCapacity(ctx.api, ctx.user);
    advice = startAdvice({
      runs: parts?.length ?? 1,
      concurrency: config.concurrency,
      active: activeLoad(summaries, nowMs(ctx)),
      limit: capacity?.now,
      settingsMax: settings.maxConcurrency,
    });
    if (capacity) advice.lines.unshift(capacityText(capacity));
    approach = approachAdvice({
      delivery: config.delivery, exportKind: config.export?.kind, query: config.query, events: est?.events, bytes: est?.bytes,
      rangeSeconds: config.latest - config.earliest, concurrency: config.concurrency, tuneConcurrency: !!config.tuneConcurrency,
      destinations: config.lake?.destinations?.length,
      replay: config.splunk || config.vendor || config.delivery === 'collect' ? undefined : replaySourceOf(config.query, await ctx.api.searchDatasets().catch(quiet('agent/tools/plan', []))),
    });
  }
  const cost = costPreview(config ?? p.range, {
    events: est?.events,
    bytes: est?.bytes,
    searchCost: est?.cost,
    writeFactor: writes ? DEFAULT_WRITE_FACTOR : 1,
    chunks,
    streamCopies: config ? streamCopies(config) : 0,
    extraFields: config?.extraFields,
  });
  return { spec: p.spec, config, errors, warnings, estimate: est, estimateNote, recommendation, chunks, parts, cost, approval: approvalReasons(cost, settings), secrets, overlaps, advice, approach };
}

/** A plan for a run from a saved template (start_from_template): its settings over a new range. */
export async function planTemplate(ctx: ToolContext, args: Json): Promise<Plan | ToolOutcome> {
  const id = str(args.templateId);
  const t = id ? await ctx.store.getTemplate(id) : undefined;
  if (!t) return fail(`No template ${id ?? ''}. Use list_templates.`);
  return planFromTemplate(ctx, t, args);
}

/** run_again: an earlier run's settings as a template, over the same range unless earliest/latest are given. */
export async function planRunAgain(ctx: ToolContext, args: Json): Promise<Plan | ToolOutcome> {
  // 1.3.111: a deleted run is read from the run archive (list_runs archived: true).
  const id = str(args.runId);
  const kept = id && !(await ctx.store.getRun(id)) ? await ctx.store.getArchived(id).catch(quiet('agent/tools/plan')) : undefined;
  const run = kept ?? (await loadRun(ctx, args));
  if (isOutcome(run)) return run;
  const t = templateFromConfig(run.config, { name: run.config.name, now: nowMs(ctx) });
  return planFromTemplate(ctx, t, args, { earliest: run.config.earliest, latest: run.config.latest });
}

export async function planFromTemplate(ctx: ToolContext, t: RunTemplate, args: Json, fixed?: { earliest: number; latest: number }): Promise<Plan | ToolOutcome> {
  const settings = await ctx.store.settings();
  const nowSec = Math.floor(nowMs(ctx) / 1000);
  const range = fixed ?? defaultRange(t, floorHour(nowSec));
  const earliest = args.earliest !== undefined ? parseTime(args.earliest as string, nowSec) : range.earliest;
  const latest = args.latest !== undefined ? parseTime(args.latest as string, nowSec) : range.latest;
  const errors: string[] = [];
  if (earliest === undefined) errors.push(`Can't read the start time "${String(args.earliest)}".`);
  if (latest === undefined) errors.push(`Can't read the end time "${String(args.latest)}".`);
  const config = errors.length ? undefined : configFromTemplate(t, { runId: newRunId(nowMs(ctx)), earliest: earliest!, latest: latest!, name: str(args.name) });
  let est: Estimate | undefined;
  let estimateNote: string | undefined;
  if (config && config.latest > config.earliest && args.estimate !== false && ctx.where === 'browser') ({ est, note: estimateNote } = await estimateRange(ctx, config.query, config.earliest, config.latest));
  return assessPlan(ctx, settings, {
    spec: { name: config?.name ?? t.name, query: t.config.query, earliest: earliest ?? 0, latest: latest ?? 0, chunk: compactChunk(t.config.chunkSeconds) },
    config,
    errors,
    est,
    estimateNote,
    range: { earliest: earliest ?? 0, latest: latest ?? 0 },
  });
}

export const floorHour = (sec: number) => sec - (sec % 3600);

/** Starts a planned run (start_run, start_from_template) after the same checks and confirmation. */
export async function startPlanned(ctx: ToolContext, args: Json, confirm: boolean | undefined, p: Plan, again: Json): Promise<ToolOutcome> {
  const blocking = args.splitParts ? p.errors.filter((e) => !TOO_MANY_CHUNKS.test(e)) : p.errors;
  if (blocking.length || !p.config) return fail('The run cannot start yet.', { errors: blocking.length ? blocking : ['Could not build the run.'] });
  if (p.parts && !args.splitParts) return fail(`This needs ${numText(p.chunks)} chunks, more than one run allows. Use a larger chunk, a shorter range, or splitParts: true to start ${p.parts.length} runs back to back.`);
  if (p.overlaps.length && !args.acknowledgeOverlap)
    return fail('Earlier runs already delivered this time range to the same destination. Tell the user; pass acknowledgeOverlap: true only if they want it delivered again.', { overlaps: planResult(p).overlaps });
  if (p.secrets.length && !args.acknowledgeSecrets)
    return fail('The run settings may contain secrets or personal data (extra fields, tags or URLs). Tell the user; pass acknowledgeSecrets: true only if they confirm it is fine.', { possibleSecrets: p.secrets });
  const c = p.config;
  const mode = (str(args.startMode) ?? 'sequential') as StartMode;
  if (!['sequential', 'staggered', 'parallel'].includes(mode)) return fail('startMode is sequential, staggered or parallel.');
  const stagger = typeof args.staggerMinutes === 'number' ? Math.min(MAX_STAGGER_MINUTES, Math.max(1, Math.round(args.staggerMinutes))) : DEFAULT_STAGGER_MINUTES;
  const nowSec = Math.floor(nowMs(ctx) / 1000);
  const atSec = args.startAt !== undefined ? parseTime(args.startAt as string, nowSec) : undefined;
  if (args.startAt !== undefined && atSec === undefined) return fail(`Can't read startAt "${String(args.startAt)}".`);
  const afterId = str(args.startAfterRunId);
  if (afterId && !(await ctx.store.getRun(afterId))) return fail(`No run ${afterId}.`);
  const start: RunStart | undefined =
    atSec !== undefined || typeof args.startDelayMinutes === 'number' || afterId
      ? { at: atSec !== undefined ? atSec * 1000 : undefined, delayMinutes: typeof args.startDelayMinutes === 'number' ? Math.max(0, args.startDelayMinutes) : undefined, afterRunId: afterId }
      : undefined;
  const how = { sequential: 'back to back', staggered: `staggered ${stagger} minutes apart`, parallel: 'all at once' }[mode];
  const when = start
    ? [start.at ? `at ${iso(Math.floor(start.at / 1000))}` : start.delayMinutes ? `in ${start.delayMinutes} minutes` : '', start.afterRunId ? `after run ${start.afterRunId} finishes` : ''].filter(Boolean).join(', ')
    : '';
  const lines = [
    p.parts ? `Start ${p.parts.length} runs ${how} named "${c.name}" (parts 1 to ${p.parts.length}).` : `Start the run "${c.name}"${when ? ` ${when}` : ''}.`,
    `Query: ${c.query}`,
    `Range: ${iso(c.earliest)} to ${iso(c.latest)}, ${numText(p.chunks)} chunks of ${c.chunkLabel}, ${c.concurrency} at a time.`,
    `Delivery: ${destination(c)}.`,
    ...(costLine(p) ? [`Expected: ${costLine(p)}.`] : []),
    ...(p.approval.length ? [`Needs approval: ${p.approval.join(' ')}`] : []),
    ...(p.overlaps.length ? [`Delivers again a range ${p.overlaps.length} earlier run(s) already delivered.`] : []),
    ...routingSummary(plannedSetups('<run>', c), (x) => routedTargets(c).find((t) => t.key === x.key)?.send.routing),
    ...(p.advice && p.advice.peak > p.advice.capacity && (!p.parts || mode === 'parallel') && !start ? [`Note: ${p.advice.lines[p.advice.lines.length - 1]}`] : []),
  ];
  if (p.approval.length && !args.approve) return fail('This run needs approval. Tell the user why (needsApproval), and call again with approve: true only if they approve the cost.', { needsApproval: p.approval });
  if (!confirm) return confirmFirst(lines, again);
  const extras = {
    estimate: { totalSeconds: p.cost.totalSeconds, events: p.cost.events, bytes: p.cost.bytes, searchSeconds: p.cost.searchSeconds, searches: p.cost.chunks, streamBytes: p.cost.streamBytes },
    approval: p.approval.length ? { by: ctx.user, at: nowMs(ctx), reasons: p.approval } : undefined,
    start,
    partsMode: mode,
    staggerMinutes: stagger,
  };
  if (p.parts) {
    const runs = await saveNewPartRuns(deps(ctx), p.parts, 'backend', extras);
    return ok({ runIds: runs.map((r) => r.id), startMode: mode }, `${runs.length} runs created, ${how}; the first starts within a minute.`);
  }
  const run = await saveNewRun(deps(ctx), c, 'backend', newRunId(nowMs(ctx)), extras);
  return ok({ runId: run.id, name: c.name }, 'Started on Cribl. It keeps going with no browser open; use get_run to follow it.');
}

export function compactChunk(sec: number): string {
  if (sec % 86_400 === 0) return `${sec / 86_400}d`;
  if (sec % 3600 === 0) return `${sec / 3600}h`;
  return `${Math.round(sec / 60)}m`;
}

export function costLine(p: Plan): string | undefined {
  const bits = [
    p.cost.events !== undefined ? `about ${num(p.cost.events)} events` : undefined,
    p.cost.bytes !== undefined ? `${fmtTB(p.cost.bytes)} read` : undefined,
    p.cost.chunks ? `${num(p.cost.chunks)} ${p.cost.chunks === 1 ? 'search' : 'searches'}` : undefined,
    p.cost.searchSeconds !== undefined ? `${fmtHours(p.cost.searchSeconds)} of search time in total` : undefined,
    p.cost.streamBytes !== undefined ? `about ${fmtTB(p.cost.streamBytes)} sent to Stream (estimate)` : undefined,
  ].filter(Boolean);
  return bits.length ? bits.join(', ') : undefined;
}

export function planResult(p: Plan) {
  return {
    run: p.config ? configSummary(p.config) : undefined,
    errors: p.errors,
    warnings: p.warnings,
    estimate: p.estimate ? { events: Math.round(p.estimate.events), bytes: p.estimate.bytes, busiestVsAverage: Number(p.estimate.peak.toFixed(2)), note: p.estimateNote } : { note: p.estimateNote ?? 'No estimate.' },
    recommendation: p.recommendation,
    expected: costLine(p),
    needsApproval: p.approval,
    splitInto: p.parts ? `${p.parts.length} runs (the limit is ${p.parts[0] ? countChunks(p.parts[0].earliest, p.parts[0].latest, p.parts[0].chunkSeconds) : 0} chunks per run); pass splitParts: true to start_run, with startMode` : undefined,
    startAdvice: p.advice ? { recommendedStartMode: p.advice.mode, staggerMinutes: p.advice.staggerMinutes, searchesAtOnce: p.advice.peak, capacity: p.advice.capacity, capacityFrom: p.advice.capacityFrom, why: p.advice.lines } : undefined,
    recommendedApproach: p.approach.length
      ? {
          rule: 'Tell the user each recommendation with its why, what gets better and what they give up. Change the spec only if they agree (for use-send: delivery "direct" with a send group; drop-sort: the query given; tune-on: tuneConcurrency true), then plan again. If they keep their choice, go ahead as they asked.',
          items: p.approach.map((a) => ({ id: a.id, title: a.title, why: a.why, better: a.gains, tradeoffs: a.costs, change: a.action ? { kind: a.action.kind, label: a.action.label, query: a.action.query } : undefined })),
        }
      : undefined,
    streamChanges: p.config
      ? planStreamChanges(plannedSetups('<run>', p.config), (x) => routedTargets(p.config!).find((t) => t.key === x.key)?.send.routing).map((c) => ({ ...c, summary: describeStreamChanges(c) }))
      : undefined,
    possibleSecrets: p.secrets,
    overlaps: p.overlaps.map((o) => ({ runId: o.id, name: o.name, status: o.status, from: iso(o.earliest), to: iso(o.latest), sameQuery: o.sameQuery })),
    replaySizing: p.replaySizing,
    engineSizing: p.config?.delivery === 'export' && p.config.export?.kind === 'search' ? recommendEngineSize({ runBytes: p.cost.bytes, runSeconds: p.cost.totalSeconds, rangeSeconds: p.config.latest - p.config.earliest }) : undefined,
    startRunArgs: { spec: p.spec, events: p.estimate ? Math.round(p.estimate.events) : undefined, bytes: p.estimate?.bytes },
  };
}
