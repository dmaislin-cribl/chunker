// Part of Chunker's tool list (shared/agent/tools.ts; 1.3.109: split by area, same tools in the same order).
import { cleanupAsks, cleanupTasks } from '../../stream/cleanupPlan.js';
import { JOB_LIMIT_DEFAULTS, saturationOf, saturationText, sizeOptions } from '../../stream/groupScale.js';
import { controlMode, runSpeed } from '../../run/runControl.js';
import { sharingText } from '../../plan/sharing.js';
import { chunkLimit, maxChunksOf } from '../../run/chunkLimit.js';
import { fitText, fmtRate, ingestOf, sizeText, streamFit } from '../../stream/streamLoad.js';
import { loadText } from '../../plan/searchLoad.js';
import { partitionAdvice } from '../../sources/partitions.js';
import { checkCriblHttp, CRIBL_HTTP_ID, pickableOutputs, readPreflight } from '../../stream/streamRouting.js';
import { NOTIFY_TYPES, pickableTargets } from '../../alerts/notify.js';
import { UNLISTED_DATASETS } from '../../ids.js';
import { leafChunks } from '../../run/chunking.js';
import { HTTP_DATASET_TYPE } from '../../plan/query.js';
import { chunkQueries, runReport } from '../../run/report.js';
import { chunkVerdicts, refreshableChunks, runVerdict, validateRun } from '../../run/validate.js';
import { failureGroups, runStats } from '../../run/stats.js';
import { runOutlook } from '../../run/runOutlook.js';
import { datasetKind } from '../../sources/datasetKinds.js';
import { httpDatasetCheck } from '../httpCheck.js';
import { fail, isOutcome, iso, loadRun, nowMs, ok, str, UNTRUSTED } from '../kit.js';
import { errMsg } from '../../text.js';
import { type AgentTool, configSummary } from './types.js';
import { scheduleView } from './schedules.js';
// describe_app lists the whole catalog when it runs (read at call time, so the circular import is safe).
import { AGENT_TOOLS } from '../tools.js';
import { quiet } from '../../app/bestEffort.js';

/** The read-only tools, first in the catalog (the order is what Chunker sees). */
export const READ_TOOLS: AgentTool[] = [
  {
    name: 'describe_app',
    title: 'What Chunker does',
    description: 'How the app works, the delivery modes, the rules for queries, and what the AI can and cannot do. Call this first.',
    readOnly: true,
    inputSchema: { type: 'object', properties: {} },
    async run(ctx) {
      const s = await ctx.store.settings();
      return ok({
        app: 'Chunker runs one Cribl Search KQL query over a long time range as many back-to-back chunks (one search per chunk, a few at a time, with retries), on Cribl\'s side, so it keeps going with no browser open.',
        deliveries: {
          search: 'Results stay in Cribl Search; nothing is sent. Summaries and investigations.',
          direct: 'Each chunk sends to a Stream Worker Group (or a Cribl HTTP Source URL) as it finishes. Backfills and replays. A chunk retried after a partial failure can send some events twice.',
          lake: 'Each chunk is staged in a temporary Cribl Lake dataset and the totals are checked; then the cache is delivered (send_cache, or autoSend) to sendGroup/sendUrl, or to up to five `destinations` at once (Stream, Lake datasets, Lakehouse datasets, new or existing), in batches, reading the source only once. No duplicates unless a delivery batch fails part-way. Cribl.Cloud only.',
          'export-lake': 'Each chunk writes to a Cribl Lake dataset you keep. Every event is written regardless of the results limit.',
          'export-search': 'Each chunk writes to a Lakehouse (Search) dataset. Migrating Lake or S3 data into Lakehouse.',
        },
        queryRules: [
          'No time range in the query; each chunk supplies its own.',
          'No export or send; the app adds them.',
          'Several datasets: (dataset="a" or dataset="b").',
          'Each chunk summarizes separately: counts and sums add up across chunks, averages and distinct counts do not.',
          'To cap events per chunk, add | limit N to the query.',
        ],
        workflow:
          ctx.where === 'browser'
            ? 'plan_run first (errors, estimate, recommended chunk size, approval needs, overlaps), show the plan, then start_run with plan_run\'s startRunArgs (its planId). Every change is shown to the user as an approval card and runs only if they approve; the tool result says what happened.'
            : 'plan_run first (errors, estimate, recommended chunk size, approval needs, overlaps), show the plan, then start_run with plan_run\'s startRunArgs. Every change returns needs_confirmation first; repeat the call with confirm: true only after the user agrees.',
        limits: { maxChunksPerRun: maxChunksOf(s), maxChunksWhy: chunkLimit(s).why, maxConcurrency: s.maxConcurrency, approvalAboveTB: s.approvalBytes / 1e12 || 'off', approvalAboveSearchHours: s.approvalSearchHours || 'off' },
        startingManyRuns: 'Several runs at once (split parts, or a batch the user asks for) can overload Cribl Search. plan_run\'s startAdvice compares the searches they would run at once with the Usage Group\'s concurrent-search limit and recommends a startMode: sequential (back to back, cascade), staggered (starts staggerMinutes apart) or parallel (all at once, when it fits). For a batch of separate runs use startAfterRunId to cascade or startDelayMinutes to stagger. For schedules due at the same time, set jitterMinutes. The engine also slows down on its own when Cribl throttles, tunes parallel searches at a time to throughput (tuneConcurrency, default on), starts chunks launchGapSeconds apart, and restarts chunks whose search makes no progress for stallMinutes. Exports always go through the Search coordinator; for the fastest bulk move suggest Direct to Stream (send runs on the executors) unless the query sorts, summarizes, joins or limits first.',
        notAvailableToAI: 'Deleting runs, datasets, caches or schedules, changing Usage Group results limits, and moving runs between engines. Point the user to Runs, Datasets, Schedules or New run → Results limit in the app.',
        tools: AGENT_TOOLS.map((t) => `${t.name}${t.readOnly ? '' : ' (asks to confirm)'}: ${t.title}`),
      });
    },
  },
  {
    name: 'list_runs',
    title: 'List runs',
    description: 'Runs, newest first, with status and progress; archived: deleted runs in the archive (run_again takes the runId).',
    readOnly: true,
    inputSchema: { type: 'object', properties: { archived: { type: 'boolean' }, status: { type: 'string', description: 'Only runs with this status (running, paused, waiting_to_send, completed, completed_with_errors, failed, canceled).' }, limit: { type: 'number', description: 'Default 25.' } } },
    async run(ctx, args) {
      const all = args.archived === true ? await ctx.store.archived() : (await ctx.store.summaries()).sort((a, b) => b.updatedAt - a.updatedAt);
      const want = str(args.status);
      const rows = all.filter((s) => !want || s.status === want).slice(0, typeof args.limit === 'number' ? args.limit : 25);
      return ok(rows.map((s) => ({ runId: s.id, name: s.name, status: s.status, startedBy: s.createdBy, delivery: s.delivery, target: s.target, from: iso(s.earliest), to: iso(s.latest), chunks: `${s.done}/${s.total} done${s.failed ? `, ${s.failed} failed` : ''}`, events: s.events, part: s.part ? `${s.part.n} of ${s.part.of}` : undefined, updated: new Date(s.updatedAt).toISOString(), ...('archivedAt' in s ? { archived: new Date(s.archivedAt as number).toISOString() } : {}) })));
    },
  },
  {
    name: 'get_run',
    title: 'Run details and progress',
    description: 'One run: status, what it is doing now, what it does next and whether it needs anyone (needsYou), every stage it goes through, what it handled by itself (retries, splits, slow-downs), progress, estimated time left, failures grouped by cause, the latest log lines. report: true adds the full Markdown run report.',
    readOnly: true,
    inputSchema: { type: 'object', required: ['runId'], properties: { runId: { type: 'string' }, report: { type: 'boolean' } } },
    async run(ctx, args) {
      const run = await loadRun(ctx, args);
      if (isOutcome(run)) return run;
      const now = nowMs(ctx);
      const st = runStats(run, now);
      const mins = (ms?: number) => (ms === undefined ? undefined : `${Math.round(ms / 60_000)} min`);
      const o = runOutlook(run, now);
      return ok({
        runId: run.id,
        status: run.status,
        startedBy: run.createdBy,
        cleanupTasks: cleanupAsks(run) && cleanupTasks(run).length ? cleanupTasks(run).map((t) => ({ id: t.id, title: t.title, state: t.state, what: t.lines })) : undefined,
        now: o.now,
        next: o.next,
        needsYou: o.needsYou ? `${o.needsYou.title}: ${o.needsYou.text}` : undefined,
        stages: o.stages.map((s) => `${s.title}: ${s.state}. ${s.detail}`),
        handledByItself: o.handled.length ? o.handled.map((h) => h.text) : undefined,
        settings: configSummary(run.config),
        progress: { done: st.completed, running: st.running, pending: st.pending, failed: st.failed, canceled: st.canceled, total: st.total, percent: Math.round(st.fraction * 100), events: st.events },
        time: { elapsed: mins(st.elapsedMs), left: mins(st.etaMs), total: mins(st.totalMs) },
        cache: run.cache ? { verify: run.cache.verify, send: run.cache.send, events: run.cache.verifyCount, error: run.cache.error } : undefined,
        failures: failureGroups(run).map((g) => ({ reason: g.reason, chunks: g.chunks.length })),
        validation: validateRun(run).map((c) => ({ check: c.label, state: c.optional ? 'off' : c.state, detail: c.detail })),
        verdict: (() => {
          const v = runVerdict(run);
          const review = chunkVerdicts(run).filter((c) => c.verdict === 'review').slice(0, 20).map((c) => ({ chunk: c.id, reasons: c.reasons }));
          const refresh = refreshableChunks(run).length;
          return { result: v.verdict, title: v.title, chunksVerified: `${v.verified} of ${v.total}`, chunksNeedingReview: review.length ? review : undefined, chunksWithoutCounts: refresh || undefined };
        })(),
        lakeArrival: run.arrivalCheck ? { state: run.arrivalCheck.state, countsAt: new Date(run.arrivalCheck.dueAt).toISOString(), waitSeconds: run.arrivalCheck.waitSeconds, datasets: run.arrivalCheck.targets.map((t) => ({ dataset: t.dataset, destination: t.outputId, sent: t.expected, found: t.found, error: t.error })) } : undefined,
        countCheck: run.countCheck ? { state: run.countCheck.state, mismatchedChunks: run.countCheck.mismatched, missing: run.countCheck.missing, extra: run.countCheck.extra } : undefined,
        startsAt: run.startAt && run.startAt > now ? new Date(run.startAt).toISOString() : undefined,
        throttled: run.throttle ? `Launching at most ${run.throttle.limit} at a time after Cribl throttled searches.` : undefined,
        searchQueue: run.load?.noticedAt ? loadText(run.load, run.config.concurrency) : undefined,
        // 1.3.98: who sets the speed and why it is what it is (the run page's Controls panel says the same).
        control: controlMode(run.config),
        speed: runSpeed(run).text,
        scale: run.scale ? { state: run.scale.state, group: run.scale.group, from: run.scale.from, to: run.scale.to, workers: run.scale.workers, processes: run.scale.processes, restoreBy: run.scale.restoreBy ? new Date(run.scale.restoreBy).toISOString() : undefined, timedOut: run.scale.timedOut, note: run.scale.note, error: run.scale.error } : undefined,
        trial: run.trial && run.trial.state !== 'done' ? { state: run.trial.state, verdict: run.trial.verdict, why: run.trial.why, sent: run.trial.sent, counts: run.trial.counts } : undefined,
        searchSharing: run.sharing && (run.sharing.state !== 'normal' || run.sharing.ask || run.sharing.advice || run.sharing.share !== undefined) ? [sharingText(run.sharing), run.sharing.why, (run.sharing.ask ?? run.sharing.advice)?.why].filter(Boolean).join(' ') : undefined,
        throughputTuning: run.flow ? `Running ${run.flow.limit} of up to ${run.config.concurrency} parallel searches at a time${run.flow.holdUntil ? ' (held after more chunks stopped helping)' : ''}. Events per minute measured: ${Object.entries(run.flow.rates).map(([l, r]) => `${l} at a time ${Math.round(r)}`).join(', ') || 'none yet'}.` : undefined,
        stalledChunks: run.chunks.filter((c) => c.stalls).length || undefined,
        log: run.log.slice(-10).map((l) => `${new Date(l.at).toISOString()} ${l.level}: ${l.message}`),
        report: args.report ? runReport(run, now) : undefined,
        note: UNTRUSTED,
      });
    },
  },
  {
    name: 'chunk_queries',
    title: 'The exact query each chunk runs',
    description: 'The KQL and time window of each chunk of a run, to rerun one by hand.',
    readOnly: true,
    inputSchema: { type: 'object', required: ['runId'], properties: { runId: { type: 'string' }, limit: { type: 'number', description: 'Default 20.' } } },
    async run(ctx, args) {
      const run = await loadRun(ctx, args);
      if (isOutcome(run)) return run;
      const qs = chunkQueries(run.config, run.id, leafChunks(run.chunks), typeof args.limit === 'number' ? args.limit : 20);
      return ok(qs.map((q) => ({ chunk: q.id, earliest: iso(q.earliest), latest: iso(q.latest), query: q.query })));
    },
  },
  {
    name: 'list_datasets',
    title: 'List Search datasets',
    description: 'Cribl Search datasets and Dataset views: id, kind (Lakehouse, Cribl Lake, Amazon S3, Generic HTTP API, Dataset view…), provider, which are Lakehouse (export-search targets) and which can be migrated. Give match to find one by name, kind or description.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { match: { type: 'string', description: 'Only datasets whose id, kind, provider or description contains this (any case).' } } },
    async run(ctx, args) {
      // 1.3.127: compact rows (a workspace with 60 datasets came to 18,930 chars and Cribl's cut hid the rest).
      const all = (await ctx.api.searchDatasets()).filter((d) => !UNLISTED_DATASETS.has(d.id));
      const want = str(args.match)?.toLowerCase();
      const ds = want ? all.filter((d) => [d.id, datasetKind(d), d.provider ?? '', d.description ?? ''].some((x) => x.toLowerCase().includes(want))) : all;
      const brief = !want && ds.length > 25;
      const rows = ds.map((d) => {
        const p = partitionAdvice(d);
        const desc = d.description ? d.description.replace(/\s+/g, ' ').trim() : '';
        return {
          id: d.id,
          kind: datasetKind(d),
          ...(d.provider ? { provider: d.provider } : {}),
          ...(d.lakehouse ? { lakehouse: true } : {}),
          ...(d.migratable ? { migratable: true } : {}),
          ...(desc && !brief ? { description: desc.length > 80 ? `${desc.slice(0, 79)}…` : desc } : {}),
          ...(d.view && d.query ? { viewQuery: d.query } : {}),
          ...(p.coarse ? { repartition: `coarser than an hour (event time ${p.eventTime ? `${p.eventTime.field}/${p.eventTime.unit}` : 'unknown'})` } : {}),
        };
      });
      const kinds = new Set(rows.map((r) => r.kind));
      return ok({
        count: rows.length,
        ...(want ? { of: all.length } : {}),
        ...(brief ? { descriptions: 'left out of a long list: call again with match for descriptions' } : {}),
        notes: {
          ...(ds.some((d) => d.type === HTTP_DATASET_TYPE) ? { 'Generic HTTP API': 'call check_http_dataset with the query before answering or planning (its provider may take no time range, so every chunk would return the same events). Pass the time range as arguments ({{earliest}}/{{latest}} or earliestTime()), and set spec.sourceLimit if the API caps events per call.' } : {}),
          ...(kinds.has('Dataset view') ? { 'Dataset view': 'a saved query over other datasets. Search it as dataset="<id>" like any dataset (a run runs the view\'s query per chunk). Read only: never an export target, and not deletable here.' } : {}),
          ...(rows.some((r) => r.repartition) ? { repartition: 'suggest the Re-partition by hour goal (Export to Lake with the event time field, Parquet) and 1-day chunks.' } : {}),
        },
        datasets: rows,
        note: UNTRUSTED,
      });
    },
  },
  {
    name: 'check_http_dataset',
    title: 'Check a Generic HTTP API dataset',
    description: 'For a Generic HTTP API dataset: the arguments its provider endpoint takes (which are time start/end), and whether a query passes them. Without its time arguments every chunk fetches the same events. Returns a fixed query when it can.',
    readOnly: true,
    inputSchema: { type: 'object', required: ['datasetId'], properties: { datasetId: { type: 'string' }, query: { type: 'string', description: 'The query to check; default dataset="<id>".' } } },
    async run(ctx, args) {
      const id = str(args.datasetId);
      if (!id) return fail('Give datasetId.');
      const d = (await ctx.api.searchDatasets()).find((x) => x.id === id);
      if (!d) return fail(`No dataset ${id}.`);
      if (d.type !== HTTP_DATASET_TYPE) return ok({ datasetId: id, kind: datasetKind(d), http: false, note: 'Not a Generic HTTP API dataset: the chunk time range applies by itself.' });
      const query = str(args.query) ?? `dataset=${JSON.stringify(id)}`;
      const a = await httpDatasetCheck(ctx, d, query);
      if (!a) return ok({ datasetId: id, provider: d.provider, http: true, note: 'Could not read the provider; pass its time arguments with {{earliest}}/{{latest}} or earliestTime()/latestTime().' });
      return ok({ datasetId: id, provider: d.provider, params: a.params, missing: a.missing, level: a.level, advice: a.message, ...(a.fix ? { fixedQuery: a.fix } : {}), ...(a.splunk ? { splunk: 'This provider calls Splunk\'s search API. To migrate Splunk data, plan with spec.splunk instead of a query (mode oneshot for one call per chunk, at most 50,000 events; paged for a search job read a page at a time), with the SPL and the dataset ids.' } : {}) });
    },
  },
  {
    name: 'list_worker_groups',
    title: 'List Stream Worker Groups',
    description: 'Worker Groups a run can send to (direct and lake deliveries).',
    readOnly: true,
    inputSchema: { type: 'object', properties: {} },
    async run(ctx) {
      return ok(await ctx.api.workerGroups());
    },
  },
  {
    name: 'stream_capacity',
    title: 'Check a Worker Group\'s capacity for a replay',
    description: 'A Worker Group\'s size (Workers, processes, ARM/x86, managed), Collector task slots, the managed sizes, capacity (managed: its size\'s ingest; hybrid: 480 GB/day in+out per ARM process, 200 per x86), last 15 minutes of load and Destination health. With bytes (plan_run\'s streamBytes) and seconds: fits, tight (over 70%) or over, a suggested concurrency and, managed, nextSize. Runs slow while it backs up (streamPressure).',
    readOnly: true,
    inputSchema: {
      type: 'object',
      required: ['group'],
      properties: {
        group: { type: 'string', description: 'Worker Group id (list_worker_groups).' },
        bytes: { type: 'number', description: 'Bytes Stream would receive.' },
        seconds: { type: 'number', description: 'How long the run takes, start to finish.' },
        destinations: { type: 'number', description: 'Destinations each event goes to (default 1).' },
        concurrency: { type: 'number', description: 'Parallel searches at a time (default 1).' },
      },
    },
    async run(ctx, args) {
      const group = str(args.group) ?? 'default';
      const [size, load, limits, busy] = await Promise.all([ctx.api.groupSize(group), ctx.api.streamGroupLoad(group, 900).catch(quiet('agent/tools/read')), ctx.api.jobLimits(group).catch(quiet('agent/tools/read', JOB_LIMIT_DEFAULTS)), ctx.api.groupTasksInFlight(group).catch(quiet('agent/tools/read'))]);
      const concurrency = typeof args.concurrency === 'number' && args.concurrency >= 1 ? Math.floor(args.concurrency) : 1;
      const f = streamFit(size, load, typeof args.bytes === 'number' ? args.bytes : undefined, typeof args.seconds === 'number' ? args.seconds : undefined, typeof args.destinations === 'number' ? args.destinations : 1, concurrency);
      return ok({
        size,
        capacity: size?.capacity ? sizeText(size) : undefined,
        nextSize: f.nextRate ? { estimatedIngestRate: f.nextRate, ingest: fmtRate(ingestOf(f.nextRate)) } : undefined,
        load: load ? { ingest: fmtRate(load.inRate), inOut: fmtRate(load.inRate + load.outRate), busyDestinations: load.outputs.filter((o) => o.blocked > 0 || o.backpressure > 0 || o.health >= 1).map((o) => o.id), sourceHealth: load.source } : undefined,
        fit: f,
        // 1.3.127: Collector task slots, and every managed size (for collect.scale.to).
        slots: size ? { ...saturationOf(size.processes, limits, concurrency, busy?.total), limits, text: saturationText(group, size.processes, saturationOf(size.processes, limits, concurrency, busy?.total)) } : undefined,
        sizes: size?.managed ? sizeOptions(size.estimatedIngestRate, limits).map((o) => ({ estimatedIngestRate: o.rate, mbps: o.mbps, processes: o.processes, slots: o.slots, current: o.current || undefined })) : undefined,
        summary: fitText(group, size, f, concurrency),
      });
    },
  },
  {
    name: 'list_stream_destinations',
    title: 'Check a Worker Group for routing',
    description: 'For one Worker Group: whether its Cribl HTTP Source (in_cribl_http, where send delivers) is on and sends to Routes, the Destinations a run can route to with routeTo, its Pipelines (for routePipeline), its saved Collectors, and a pre-flight of its config: uncommitted files, and committed but undeployed changes that a deploy would make live too.',
    readOnly: true,
    inputSchema: { type: 'object', required: ['group'], properties: { group: { type: 'string', description: 'Worker Group id (list_worker_groups).' } } },
    async run(ctx, args) {
      const group = str(args.group) ?? 'default';
      const [input, outputs, pipelines, collectors, preflight] = await Promise.all([
        ctx.api.streamInput(group, CRIBL_HTTP_ID),
        ctx.api.streamOutputs(group),
        ctx.api.streamPipelines(group).catch(quiet('agent/tools/read')),
        ctx.api.savedCollectors(group).catch(quiet('agent/tools/read')),
        readPreflight(ctx.api, group).catch((e: unknown) => ({ error: errMsg(e) })),
      ]);
      return ok({
        group,
        criblHttpSource: checkCriblHttp(input),
        destinations: pickableOutputs(outputs),
        pipelines,
        collectors,
        // uncommitted: files with someone's uncommitted edits (the user's commit of the run's files would include them).
        // undeployed: committed changes the user's deploy would make live too.
        preflight,
      });
    },
  },
  {
    name: 'list_notification_targets',
    title: 'List Cribl notification targets',
    description: 'Notification targets a run alert can go to (Webhook, Slack, PagerDuty, Amazon SNS, Email): pass them as spec.alertTargets. Email targets also need to.',
    readOnly: true,
    inputSchema: { type: 'object', properties: {} },
    async run(ctx) {
      return ok(pickableTargets(await ctx.api.notificationTargets()).map((t) => ({ ...t, typeLabel: NOTIFY_TYPES[t.type] })));
    },
  },
  {
    name: 'list_lakehouse_engines',
    title: 'List Lakehouse engines',
    description: 'Lakehouse engines a new export-search dataset can be created on.',
    readOnly: true,
    inputSchema: { type: 'object', properties: {} },
    async run(ctx) {
      return ok(await ctx.api.listEngines());
    },
  },
  {
    name: 'list_schedules',
    title: 'List schedules',
    description: 'Scheduled runs: when they start next and what they run.',
    readOnly: true,
    inputSchema: { type: 'object', properties: {} },
    async run(ctx) {
      return ok((await ctx.store.schedules()).map(scheduleView));
    },
  },
  {
    name: 'get_settings',
    title: 'App settings',
    description: 'Defaults and limits new runs use.',
    readOnly: true,
    inputSchema: { type: 'object', properties: {} },
    async run(ctx) {
      return ok(await ctx.store.settings());
    },
  },
];
