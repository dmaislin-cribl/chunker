// Part of Chunker's tool list (shared/agent/tools.ts; 1.3.109: split by area, same tools in the same order).
import { controlMode, type ControlMode } from '../../run/runControl.js';
import { describeTargetForm, TARGET_TYPE_INFO, targetBody, validateTargetForm, type TargetForm } from '../../alerts/notifyTargets.js';
import { isUnstarted, leafChunks, chunkLabel } from '../../run/chunking.js';
import { issueCommand } from '../../app/commands.js';
import { newRunId, validateConfig } from '../../run/runs.js';
import { missedStarts, newScheduleId, periodSeconds, type Schedule } from '../../schedule/schedules.js';
import { copyConfig, copyTarget, describeCopy, firstCopyAt, newCopySpec, validateCopy } from '../../schedule/copies.js';
import { waitsForEach } from '../../plan/pacing.js';
import { capacityText, concurrencyMax, readCapacity } from '../../plan/searchCapacity.js';
import { DEFAULT_STAGGER_MINUTES } from '../../plan/stagger.js';
import { observedRate, sizeForEvents } from '../../plan/suggest.js';
import { engineSizingGuide, recommendEngineSize } from '../../plan/engineSizing.js';
import { ENGINE_ID, datasetsInQuery } from '../../plan/query.js';
import { lineageSuggestion } from '../../run/lineage.js';
import { createCollector, describeCreate, providerAuthText, sourceFromProvider, type CreateCollectorSpec } from '../../stream/collectorCreate.js';
import { ENGINE_SIZES, ENGINE_SIZE_INFO, type EngineSize } from '../../types.js';
import type { Settings } from '../../types.js';
import { configFromSpec, parseChunk, parseTime, type RunSpec } from '../spec.js';
import { confirmFirst, deps, fail, isOutcome, iso, loadRun, nowMs, ok, str } from '../kit.js';
import { type Json, type AgentTool, type ToolContext, destination, configSummary } from './types.js';
import { SPEC_SCHEMA, PLAN_PROPS, PLAN_ID_PROP, withPlan, planRun, planTemplate, planRunAgain, startPlanned, planResult } from './plan.js';
import { COMMAND_TOOLS, commandTool } from './commands.js';
import { SETTINGS_RANGES, SETTINGS_TEXT, SCHEDULE_PROPS, nextHour, scheduleView, buildSchedule, scheduleLines } from './schedules.js';
import { quiet } from '../../app/bestEffort.js';

/** 1.3.110: what earlier runs wrote into a one-dataset query's dataset (shared/run/lineage.ts). */
async function sourceLineage(ctx: ToolContext, query: string | undefined): Promise<Json | undefined> {
  const ids = query ? datasetsInQuery(query) : [];
  if (ids.length !== 1) return undefined;
  const s = lineageSuggestion(ids[0]!, await ctx.store.lineage(ids[0]!).catch(quiet('agent/tools/write', [])));
  if (!s) return undefined;
  return {
    datasetId: s.datasetId, earliest: iso(s.earliest), latest: iso(s.latest),
    runs: s.entries.slice(0, 5).map((e) => ({ runId: e.runId, name: e.runName, status: e.status, finishedAt: iso(Math.floor(e.finishedAt / 1000)) })),
    ...(s.missing ? { chunksNotWritten: s.missing } : {}),
    ...(s.gapSeconds ? { gapSeconds: s.gapSeconds } : {}),
    ...(s.cleanQuery ? { cleanQuery: s.cleanQuery } : {}),
  };
}

/** New run's three steps, as open_in_new_run names them. */
const NEW_RUN_STEPS = ['sources', 'processing', 'destinations'];

/** Planning and the tools that change something, after READ_TOOLS in the catalog. */
export const WRITE_TOOLS: AgentTool[] = [
  {
    name: 'plan_run',
    title: 'Plan a run (no changes)',
    description: 'Check a run before starting: problems, warnings, an event estimate (small count or sample searches), recommended chunk size, cost, approval, possible secrets, earlier runs over the same range, and lineage (the range earlier runs wrote to the source dataset). Returns startRunArgs for start_run.',
    readOnly: true,
    inputSchema: { type: 'object', required: ['spec'], properties: PLAN_PROPS },
    async run(ctx, args) {
      const p = await planRun(ctx, args);
      if (isOutcome(p)) return p;
      const plan = planResult(p);
      let result: Json = plan;
      const lineage = await sourceLineage(ctx, p.spec.query);
      if (lineage) result = { ...result, lineage };
      if (ctx.plans) {
        const planId = `plan_${ctx.plans.size + 1}`;
        ctx.plans.set(planId, p.spec);
        result = { ...plan, startRunArgs: { planId, events: plan.startRunArgs.events, bytes: plan.startRunArgs.bytes } };
      }
      return ok(result, p.errors.length ? 'The run has problems to fix before it can start.' : 'Ready to start with start_run.');
    },
  },
  {
    name: 'open_in_new_run',
    title: 'Open the plan in New run',
    description: 'Opens New run filled in from a planId, at a step, so the user checks or changes it there and starts it. Changes nothing.',
    readOnly: true,
    inputSchema: { type: 'object', required: ['planId'], properties: { planId: PLAN_ID_PROP, step: { type: 'string', enum: NEW_RUN_STEPS } } },
    async run(ctx, args) {
      if (!ctx.ui?.openNewRun || !ctx.plans) return fail('Only in the app\'s own chat. Tell the user to open New run.');
      const spec = ctx.plans.get(str(args.planId) ?? '');
      if (!spec) return fail(`No plan ${String(args.planId)} in this chat. Call plan_run again.`);
      const built = configFromSpec(spec, await ctx.store.settings(), { runId: newRunId(nowMs(ctx)), nowSec: Math.floor(nowMs(ctx) / 1000), size: parseChunk(spec.chunk) ?? parseChunk('1h') });
      if (!built.config) return fail(`New run can't open this plan yet: ${built.errors.join(' ')}`);
      const step = Math.max(0, NEW_RUN_STEPS.indexOf(str(args.step) ?? 'sources'));
      ctx.ui.openNewRun({ from: built.config, step });
      return ok({ opened: 'New run', step: NEW_RUN_STEPS[step] }, `Opened New run at ${NEW_RUN_STEPS[step]}. Nothing starts until the user presses Start run.`);
    },
  },
  {
    name: 'start_run',
    title: 'Start a run',
    description: 'Start a run on Cribl. Pass plan_run\'s startRunArgs. Asks to confirm first. Needs approve: true when the plan said it needs approval, acknowledgeOverlap: true when earlier runs delivered the same range, acknowledgeSecrets: true for possible secrets, and splitParts: true when it needs more chunks than one run allows.',
    readOnly: false,
    inputSchema: {
      type: 'object',
      properties: {
        ...PLAN_PROPS,
        planId: PLAN_ID_PROP,
        splitParts: { type: 'boolean' },
        startMode: { type: 'string', enum: ['sequential', 'staggered', 'parallel'], description: 'Split parts only: back to back (default), staggered starts, or all at once. plan_run\'s startAdvice recommends one.' },
        staggerMinutes: { type: 'number', description: `startMode staggered: minutes between starts (default ${DEFAULT_STAGGER_MINUTES}).` },
        startDelayMinutes: { type: 'number', description: 'Start this run this many minutes from now.' },
        startAt: { type: 'string', description: 'Start this run at this time (ISO or epoch seconds).' },
        startAfterRunId: { type: 'string', description: 'Start once this other run has finished (cascade).' },
        approve: { type: 'boolean', description: 'The user approved the cost.' },
        acknowledgeOverlap: { type: 'boolean' },
        acknowledgeSecrets: { type: 'boolean' },
      },
    },
    async run(ctx, given, { confirm }) {
      const args = withPlan(ctx, given);
      if (isOutcome(args)) return args;
      const p = await planRun(ctx, args);
      if (isOutcome(p)) return p;
      return startPlanned(ctx, args, confirm, p, { startRunArgs: given.planId ? given : { ...args, spec: p.spec } });
    },
  },
  {
    name: 'list_templates',
    title: 'List saved run templates',
    description: 'Run templates saved in the app (New run or Run detail, Save as template): each a run\'s settings under a name, with the length of its saved time range. Start one with start_from_template.',
    readOnly: true,
    inputSchema: { type: 'object', properties: {} },
    async run(ctx) {
      const list = await ctx.store.templates();
      return ok(list.map((t) => ({ id: t.id, name: t.name, description: t.description, rangeHours: Math.round((t.rangeSeconds / 3600) * 10) / 10, settings: configSummary(t.config), updatedAt: new Date(t.updatedAt).toISOString() })));
    },
  },
  {
    name: 'start_from_template',
    title: 'Start a run from a template',
    description: 'Start a run from a saved template (list_templates). Range: the template\'s length ending at the last whole hour, or earliest/latest. Same checks and acknowledgements as start_run.',
    readOnly: false,
    inputSchema: {
      type: 'object',
      required: ['templateId'],
      properties: {
        templateId: { type: 'string' },
        earliest: { type: 'string' },
        latest: { type: 'string' },
        name: { type: 'string', description: 'Run name (default: the template\'s name).' },
        splitParts: { type: 'boolean' },
        startMode: { type: 'string', enum: ['sequential', 'staggered', 'parallel'] },
        staggerMinutes: { type: 'number' },
        startDelayMinutes: { type: 'number' },
        startAt: { type: 'string' },
        startAfterRunId: { type: 'string' },
        approve: { type: 'boolean' },
        acknowledgeOverlap: { type: 'boolean' },
        acknowledgeSecrets: { type: 'boolean' },
      },
    },
    async run(ctx, args, { confirm }) {
      const p = await planTemplate(ctx, args);
      if (isOutcome(p)) return p;
      const { confirm: _c, ...again } = args;
      return startPlanned(ctx, args, confirm, p, { startFromTemplateArgs: again });
    },
  },
  {
    name: 'engine_sizing_guide',
    title: 'Lakehouse engine sizing guide',
    description: 'The Lakehouse engine sizes (raw data a day each takes in) and a recommended size. Give ongoingGbPerDay (new data a day), and/or runBytes with runSeconds or rangeSeconds for a backfill or migration (plan_run gives these).',
    readOnly: true,
    inputSchema: { type: 'object', properties: { ongoingGbPerDay: { type: 'number' }, runBytes: { type: 'number' }, runSeconds: { type: 'number' }, rangeSeconds: { type: 'number' } } },
    async run(_ctx, args) {
      const n = (k: string) => (typeof args[k] === 'number' ? (args[k] as number) : undefined);
      return ok({
        sizes: engineSizingGuide(),
        recommendation: recommendEngineSize({ ongoingGbPerDay: n('ongoingGbPerDay'), runBytes: n('runBytes'), runSeconds: n('runSeconds'), rangeSeconds: n('rangeSeconds') }),
        notes: [
          'Size is the raw data the engine takes in a day; a backfill or migration counts as ingest while it runs, on top of ongoing data.',
          '25% headroom is kept for bursts and for searching while data arrives.',
          'Engines are billed by size, plus storage, until deleted. They can be resized later in Cribl Search.',
        ],
      });
    },
  },
  {
    name: 'create_engine',
    title: 'Create a Lakehouse engine',
    description: `Create a Lakehouse engine of a chosen size (${ENGINE_SIZES.join(', ')}). Billed by size until deleted; takes a few minutes. engine_sizing_guide picks the size. For one migration run, use start_run with spec.createDataset, engine and newEngineSize instead.`,
    readOnly: false,
    inputSchema: { type: 'object', required: ['engineId', 'size'], properties: { engineId: { type: 'string', description: 'Starts with a letter; letters, digits, underscores. Not main.' }, size: { type: 'string', enum: [...ENGINE_SIZES] }, description: { type: 'string' } } },
    async run(ctx, args, { confirm }) {
      const id = (str(args.engineId) ?? '').trim();
      const size = str(args.size) as EngineSize | undefined;
      if (!ENGINE_ID.test(id) || id === 'main') return fail('The engine ID must start with a letter and use only letters, digits and underscores; main is reserved.');
      if (!size || !(ENGINE_SIZES as readonly string[]).includes(size)) return fail(`Size must be one of ${ENGINE_SIZES.join(', ')}.`);
      const existing = await ctx.api.getEngine(id).catch(quiet('agent/tools/write'));
      if (existing) return fail(`An engine named ${id} already exists (${existing.tierSize ?? 'size unknown'}, ${existing.status ?? 'status unknown'}).`);
      const info = ENGINE_SIZE_INFO[size];
      if (!confirm) return confirmFirst([`Create the Lakehouse engine "${id}" at ${info.label} (up to ${info.perDay} of raw data a day).`, 'It is billed by size, plus storage, until you delete it in Cribl Search. Provisioning takes a few minutes. The app never deletes or resizes engines.']);
      const created = await ctx.api.createEngine(id, size, str(args.description) ?? `Created by Chunker${ctx.user ? ` for ${ctx.user}` : ''}`);
      if (!created) return fail(`An engine named ${id} already exists.`);
      return ok({ engineId: id, size }, `Engine ${id} is provisioning. list_lakehouse_engines shows when it is ready.`);
    },
  },
  {
    name: 'create_collector',
    title: 'Create a Stream Collector',
    description: 'Save a kept Collector chunker_<name> in a Worker Group for later runs (collect.source {kind saved}). Source: provider (a Cribl Search S3 provider: its role; bucket from its dataset searchDataset or typed), bucket, or lakeDataset. No source: lists the providers. Never keys. Commits and deploys only its file.',
    readOnly: false,
    inputSchema: { type: 'object', required: ['group', 'name'], properties: { group: { type: 'string' }, name: { type: 'string' }, provider: { type: 'string' }, searchDataset: { type: 'string' }, bucket: { type: 'string' }, path: { type: 'string' }, region: { type: 'string' }, assumeRoleArn: { type: 'string' }, externalId: { type: 'string' }, lakeDataset: { type: 'string' } } },
    async run(ctx, args, { confirm }) {
      const pid = str(args.provider);
      const providers = pid || !(str(args.bucket) || str(args.lakeDataset)) ? await ctx.api.searchS3Providers() : [];
      if (!pid && !str(args.bucket) && !str(args.lakeDataset)) return ok({ providers: providers.map((p) => ({ id: p.id, region: p.region, signIn: providerAuthText(p.auth).text, datasets: p.datasets })) }, 'Give provider (and searchDataset or bucket), bucket, or lakeDataset.');
      let source: CreateCollectorSpec['source'];
      let from: string | undefined;
      if (str(args.lakeDataset)) [source, from] = [{ kind: 'lake', dataset: str(args.lakeDataset)! }, `Cribl Lake dataset ${str(args.lakeDataset)}`];
      else if (pid) {
        const p = providers.find((x) => x.id === pid);
        if (!p) return fail(`No Cribl Search S3 provider ${pid}. Call without a source to list them.`);
        const a = providerAuthText(p.auth);
        if (!a.usable) return fail(a.text);
        const dsId = str(args.searchDataset);
        const raw = dsId ? (await ctx.api.searchS3Datasets()).find((d) => d.id === dsId) : undefined;
        if (dsId && !raw) return fail(`No S3 dataset ${dsId} in Cribl Search.`);
        const loc = raw ? (await ctx.api.searchS3Source(raw)).locations[0] : undefined;
        source = sourceFromProvider(p, str(args.bucket) ?? loc?.bucket ?? '', str(args.path) ?? loc?.path, str(args.region) ?? loc?.region);
        from = `Cribl Search provider ${pid}${dsId ? ` (dataset ${dsId})` : ''}`;
      } else source = { kind: 's3', bucket: str(args.bucket)!, path: str(args.path), region: str(args.region), assumeRoleArn: str(args.assumeRoleArn), externalId: str(args.externalId) };
      const spec: CreateCollectorSpec = { group: str(args.group) ?? '', name: str(args.name) ?? '', source, from };
      if (!confirm) return confirmFirst(describeCreate(spec));
      const r = await createCollector(ctx.api, spec, { kv: ctx.store.kv, by: ctx.user ?? 'Chunker', now: () => nowMs(ctx) });
      if (r.error || r.hold) return fail(r.error ?? r.hold!);
      return ok({ collector: r.id, group: r.group, deployed: r.deployed }, `Saved ${r.id}. Use collect.source {kind: "saved", id: "${r.id}"}.`);
    },
  },
  {
    name: 'create_notification_target',
    title: 'Create a Cribl notification target',
    description: 'Create a Slack, Webhook, PagerDuty, Amazon SNS or Email (smtp) notification target for run alerts (spec.alertTargets) and Search alerts. Org-wide; never edited or deleted. Fields: slack {url}; webhook {url, method, format json_array|ndjson, authType none|basic|token, username, password, token}; pager_duty {routingKey, severity}; sns {region, destinationType topic|phoneNumber, topicArn, topicType standard|fifo, messageGroupId, phoneNumber, awsAuthenticationMethod auto|manual, awsApiKey, awsSecretKey}; smtp {host, port, from, encryptionOption, smtpUsername, smtpPassword}. URLs, keys and passwords are secrets: ask the user, never invent or repeat them.',
    readOnly: false,
    inputSchema: { type: 'object', required: ['id', 'type'], properties: { id: { type: 'string' }, type: { type: 'string', enum: ['slack', 'webhook', 'pager_duty', 'sns', 'smtp'] } }, additionalProperties: true },
    async run(ctx, args, { confirm }) {
      const form = { ...args, id: str(args.id) ?? '', type: str(args.type) } as TargetForm;
      if (!TARGET_TYPE_INFO[form.type]) return fail('type must be slack, webhook, pager_duty, sns or smtp.');
      if (typeof args.port === 'string') form.port = Number(args.port);
      const existing = await ctx.api.notificationTargets().catch(quiet('agent/tools/write', []));
      const problems = validateTargetForm(form, existing.map((t) => t.id));
      if (problems.length) return fail(problems.join(' '));
      if (!confirm) return confirmFirst(describeTargetForm(form));
      await ctx.api.createNotificationTarget(targetBody(form));
      return ok({ id: form.id.trim(), type: form.type }, `Created ${TARGET_TYPE_INFO[form.type].label} target ${form.id.trim()}. Use it as spec.alertTargets: [{ id: "${form.id.trim()}"${form.type === 'smtp' ? ', type: "smtp", to: "<recipients>"' : ''} }].`);
    },
  },
  ...COMMAND_TOOLS.map(commandTool),
  {
    name: 'resize_run',
    title: 'Pacing: chunk size, parallel searches, wait and pause',
    description: 'Pacing of a running or paused run: re-plan unstarted chunks (chunk e.g. 30m, or targetEvents), concurrency, waitForEach, pauseSeconds; control auto (app tunes) or manual (as set).',
    readOnly: false,
    inputSchema: { type: 'object', required: ['runId'], properties: { runId: { type: 'string' }, chunk: { type: 'string' }, targetEvents: { type: 'number' }, concurrency: { type: 'number' }, waitForEach: { type: 'boolean' }, pauseSeconds: { type: 'number' }, control: { enum: ['auto', 'manual'] } } },
    async run(ctx, args, { confirm }) {
      const run = await loadRun(ctx, args);
      if (isOutcome(run)) return run;
      const settings = await ctx.store.settings();
      const leaves = leafChunks(run.chunks);
      const unstarted = leaves.filter(isUnstarted);
      const extra: { chunkSeconds?: number; chunkLabel?: string; concurrency?: number; targetEvents?: number; waitForEach?: boolean; pauseSeconds?: number; control?: ControlMode } = {};
      const lines: string[] = [];
      if (args.chunk || args.targetEvents) {
        if (run.status !== 'paused' && run.status !== 'running') return fail('The run has finished, so there are no chunks left to re-plan.');
        if (!unstarted.length) return fail('No chunks are left to re-plan.');
        let size = parseChunk(str(args.chunk));
        if (!size && typeof args.targetEvents === 'number') {
          const seen = observedRate(leaves);
          if (!seen) return fail('No chunks have finished with a count yet, so sizing by events is not possible. Give chunk instead.');
          const left = unstarted.reduce((a, c) => a + (c.latest - c.earliest), 0);
          const fit = sizeForEvents(args.targetEvents, seen.rate, Math.max(60, left), seen.busiest);
          if (fit) size = fit;
          extra.targetEvents = args.targetEvents;
        }
        if (!size) return fail(`Can't read the chunk size "${String(args.chunk)}". Use 15m, 1h, 1d.`);
        extra.chunkSeconds = size.seconds;
        extra.chunkLabel = chunkLabel(size.amount, size.unit);
        const left = unstarted.reduce((a, c) => a + (c.latest - c.earliest), 0);
        lines.push(`Re-plan the ${unstarted.length} chunks that have not started as about ${Math.ceil(left / size.seconds)} chunks of ${extra.chunkLabel}.`);
      }
      if (typeof args.concurrency === 'number') {
        const n = Math.round(args.concurrency);
        const cap = await readCapacity(ctx.api, ctx.user ? [ctx.user] : []).catch(quiet('agent/tools/write'));
        const most = concurrencyMax(settings.maxConcurrency, cap);
        if (!(n >= 1 && n <= most)) return fail(`Parallel searches at a time must be 1 to ${most}${cap ? ` (${capacityText(cap)})` : ''}.`);
        extra.concurrency = n;
        lines.push(`Run ${n} parallel searches at a time (now ${run.config.concurrency}).`);
        if (cap) lines.push(capacityText(cap));
      }
      if (typeof args.waitForEach === 'boolean' && args.waitForEach !== waitsForEach(run.config)) {
        extra.waitForEach = args.waitForEach;
        lines.push(args.waitForEach ? 'Run one chunk at a time, each after the last finishes.' : 'Stop waiting for each chunk; run up to the parallel searches at a time.');
      }
      if (typeof args.pauseSeconds === 'number' && args.pauseSeconds >= 0) {
        extra.pauseSeconds = Math.min(3600, Math.round(args.pauseSeconds));
        lines.push(`Pause ${extra.pauseSeconds} seconds after each chunk${(extra.waitForEach ?? waitsForEach(run.config)) ? '' : ' (applies while waiting for each chunk is on)'}.`);
      }
      if ((args.control === 'auto' || args.control === 'manual') && args.control !== controlMode(run.config)) {
        extra.control = args.control;
        lines.push(args.control === 'auto' ? 'Auto: the app tunes parallel searches (up to the number set) and makes room for other searches by itself.' : 'Manual: the numbers set stand; the app only suggests changes. Safety backoffs stay.');
      }
      if (!lines.length) return fail('Give chunk, targetEvents, concurrency, waitForEach, pauseSeconds or control.');
      lines.unshift(`Change "${run.config.name}":`);
      if (!confirm) return confirmFirst(lines, { runId: run.id, ...extra });
      const next = await issueCommand(deps(ctx), run, 'resize', extra);
      return ok({ runId: run.id, applied: next ? 'now' : 'queued' }, next ? 'Changed.' : 'Sent to the engine; it applies on its next pass.');
    },
  },
  {
    name: 'create_schedule',
    title: 'Schedule a run',
    description: 'Start a run once at a set time, or repeatedly (every N hours/days/weeks over the period that just ended, back to back, with a delay for late data). Asks to confirm first.',
    readOnly: false,
    inputSchema: { type: 'object', properties: { ...SCHEDULE_PROPS, planId: PLAN_ID_PROP } },
    async run(ctx, given, { confirm }) {
      const args = withPlan(ctx, given);
      if (isOutcome(args)) return args;
      const s = await buildSchedule(ctx, args);
      if (isOutcome(s)) return s;
      if (!confirm) return confirmFirst(scheduleLines(s, 'Create'));
      await ctx.store.saveSchedule(s);
      return ok({ scheduleId: s.id, next: s.nextAt ? iso(s.nextAt) : undefined }, `Schedule "${s.name}" saved.`);
    },
  },
  {
    name: 'create_copy',
    title: 'Keep a copy',
    description: 'Keep a Lake/Lakehouse export copied window by window, 10 min after each ends (Continuous Copy). Failed windows recopy. Pause: set_schedule_enabled.',
    readOnly: false,
    inputSchema: { type: 'object', properties: {
      spec: SPEC_SCHEMA, planId: PLAN_ID_PROP, name: { type: 'string' },
      window: { type: 'string', enum: ['5m', '15m', '1h', '4h', '1d'], description: 'Default 1h.' },
      from: { type: 'string', description: 'start (spec earliest; all = first event), now, or a time.' },
      catchUp: { type: 'number', description: 'Windows per run when behind (default 4).' },
    } },
    async run(ctx, given, { confirm }) {
      const args = withPlan(ctx, given);
      if (isOutcome(args)) return args;
      if (!args.spec) return fail('Give spec or planId, the copy\'s query and export.');
      const settings = await ctx.store.settings();
      const now = nowMs(ctx);
      const nowSec = Math.floor(now / 1000);
      const spec = args.spec as RunSpec;
      const built = configFromSpec({ ...spec, earliest: spec.earliest ?? '-1d', chunk: spec.chunk ?? '1d' }, settings, { runId: newRunId(now), nowSec });
      if (!built.config) return fail(built.errors.join(' '));
      const windowSeconds = ({ '5m': 300, '15m': 900, '1h': 3600, '4h': 14_400, '1d': 86_400 } as Record<string, number>)[str(args.window) ?? '1h'];
      if (!windowSeconds) return fail('window is 5m, 15m, 1h, 4h or 1d.');
      const f = str(args.from) ?? 'start';
      const at = f === 'now' ? undefined : f === 'start' ? built.config.earliest : parseTime(f, nowSec);
      if (f !== 'now' && at === undefined) return fail(`Can't read from "${f}".`);
      const copy = newCopySpec({ windowSeconds, catchUpWindows: typeof args.catchUp === 'number' ? Math.min(48, Math.max(1, Math.round(args.catchUp))) : undefined, start: f === 'now' ? 'now' : 'date', from: at, nowSec });
      const name = (str(args.name) ?? built.config.name).trim();
      const config = copyConfig({ ...built.config, name }, now);
      const problems = [...validateCopy(copy, config), ...validateConfig({ ...config, earliest: copy.copiedUntil, latest: copy.copiedUntil + windowSeconds }, settings).filter((e) => !/end time|in the future|chunks\. The limit/.test(e))];
      if (problems.length) return fail(problems.join(' '));
      const s: Schedule = { id: newScheduleId(now), name, enabled: true, mode: 'repeat', config, startAt: nowSec, nextAt: firstCopyAt(copy, nowSec), copy, runIds: [], createdAt: now, createdBy: ctx.user, updatedAt: now };
      const past = Math.max(0, Math.round((copyTarget(copy, nowSec) - copy.copiedUntil) / windowSeconds));
      if (!confirm) {
        return confirmFirst([
          `Keep a copy "${name}": ${describeCopy(copy)}.`,
          `${config.query} → ${destination(config)}.`,
          copy.backfill ? `First copies the past, ${iso(copy.copiedUntil)} on (${past} windows), in one run of ${config.chunkLabel} chunks.` : past ? `Starts with ${past} complete windows since ${iso(copy.copiedUntil)}.` : 'Starts with the next complete window.',
        ]);
      }
      await ctx.store.saveSchedule(s);
      return ok({ copyId: s.id, copiedFrom: iso(copy.copiedUntil) }, `Copy "${name}" saved; see Continuous Copy.`);
    },
  },
  {
    name: 'update_schedule',
    title: 'Change a schedule',
    description: 'Change a schedule in place: name, the run (spec), when, how often. Give only what changes. Asks to confirm first.',
    readOnly: false,
    inputSchema: { type: 'object', required: ['scheduleId'], properties: { scheduleId: { type: 'string' }, ...SCHEDULE_PROPS, planId: PLAN_ID_PROP } },
    async run(ctx, given, { confirm }) {
      const args = withPlan(ctx, given);
      if (isOutcome(args)) return args;
      const existing = (await ctx.store.schedules()).find((x) => x.id === args.scheduleId);
      if (!existing) return fail(`No schedule with id ${String(args.scheduleId)}. Use list_schedules.`);
      // 1.3.152: a Continuous Copy is a schedule underneath, but rebuilding it as one drops what makes it a copy
      // (one tagged dataset, its own timing). Copies are changed on the Continuous Copy page.
      if (existing.copy) return fail(`"${existing.name}" is a Continuous Copy, not a schedule. Change it on the Continuous Copy page (/copies).`);
      const s = await buildSchedule(ctx, args, existing);
      if (isOutcome(s)) return s;
      if (!confirm) return confirmFirst(scheduleLines(s, 'Update'));
      await ctx.store.saveSchedule(s, existing);
      return ok({ scheduleId: s.id, next: s.nextAt ? iso(s.nextAt) : undefined }, `Schedule "${s.name}" updated.`);
    },
  },
  {
    name: 'set_schedule_enabled',
    title: 'Turn a schedule on or off',
    description: 'Turn a schedule on or off. Turning a repeating one on again keeps its time of day and skips the starts it missed while off; catchUp: true runs those missed starts instead, one a minute.',
    readOnly: false,
    inputSchema: { type: 'object', required: ['scheduleId', 'enabled'], properties: { scheduleId: { type: 'string' }, enabled: { type: 'boolean' }, catchUp: { type: 'boolean' } } },
    async run(ctx, args, { confirm }) {
      const existing = (await ctx.store.schedules()).find((x) => x.id === args.scheduleId);
      if (!existing) return fail(`No schedule with id ${String(args.scheduleId)}. Use list_schedules.`);
      const enabled = !!args.enabled;
      if (existing.enabled === enabled) return ok(scheduleView(existing), `Already ${enabled ? 'on' : 'off'}.`);
      const nowSec = Math.floor(nowMs(ctx) / 1000);
      // 1.3.152: as the Schedules page: a repeating schedule keeps its phase (missed starts skipped by whole
      // periods, or caught up when asked), instead of moving to the next hour.
      const missed = enabled ? missedStarts(existing, nowSec) : 0;
      const catchUp = missed > 0 && args.catchUp === true;
      const nextAt = !enabled ? existing.nextAt
        : missed > 0 ? (catchUp ? existing.nextAt : existing.nextAt! + missed * periodSeconds(existing))
        : existing.nextAt && existing.nextAt > nowSec - 60 ? existing.nextAt : existing.mode === 'once' ? undefined : nextHour(nowSec);
      if (enabled && nextAt === undefined) return fail('That one-time schedule already ran or its time passed. Use update_schedule with a new startAt.');
      const s: Schedule = { ...existing, enabled, nextAt, lastError: enabled ? undefined : existing.lastError, updatedAt: nowMs(ctx) };
      const missedLine = missed > 0 ? (catchUp ? ` It missed ${missed} ${missed === 1 ? 'start' : 'starts'} while off; they run first, one a minute.` : ` It missed ${missed} ${missed === 1 ? 'start' : 'starts'} while off; those windows are skipped (catchUp: true runs them).`) : '';
      if (!confirm) return confirmFirst([`Turn schedule "${s.name}" ${enabled ? `on; next start ${iso(nextAt!)}.${missedLine}` : 'off; nothing more starts until it is turned on.'}`]);
      await ctx.store.saveSchedule(s, existing);
      return ok(scheduleView(s), `Schedule "${s.name}" is ${enabled ? 'on' : 'off'}.`);
    },
  },
  {
    name: 'update_settings',
    title: 'Change app settings',
    description: `Change defaults, limits. Allowed: ${[...Object.keys(SETTINGS_RANGES), ...SETTINGS_TEXT].join(', ')}. approvalBytes in bytes (1e12 = 1 TB). Confirms first.`,
    readOnly: false,
    inputSchema: { type: 'object', required: ['changes'], properties: { changes: { type: 'object', description: 'Only the settings that change, e.g. {"defaultConcurrency": 4}.' } } },
    async run(ctx, args, { confirm }) {
      const changes = (args.changes ?? {}) as Record<string, unknown>;
      const current = await ctx.store.settings();
      const next: Settings = { ...current };
      const lines: string[] = [];
      const ignored: string[] = [];
      for (const [k, v] of Object.entries(changes)) {
        const key = k as keyof Settings;
        const range = SETTINGS_RANGES[key];
        if (range) {
          const n = Number(v);
          if (!Number.isFinite(n) || n < range[0] || n > range[1]) return fail(`${k} must be a number from ${range[0]} to ${range[1]}.`);
          (next as unknown as Record<string, unknown>)[k] = n;
        } else if (SETTINGS_TEXT.includes(key)) {
          if (typeof v !== 'string' || !v.trim()) return fail(`${k} must be text.`);
          if (key === 'defaultTimeZone' && v !== 'local' && v !== 'utc') return fail('defaultTimeZone must be local or utc.');
          (next as unknown as Record<string, unknown>)[k] = v.trim();
        } else {
          ignored.push(k);
          continue;
        }
        lines.push(`${k}: ${String(current[key])} → ${String(next[key])}`);
      }
      if (!lines.length) return fail(`Nothing to change.${ignored.length ? ` Not changeable here: ${ignored.join(', ')}.` : ''}`);
      // 1.3.152: a lower maxConcurrency also lowers defaultConcurrency; the card says so.
      const clamped = Math.min(next.defaultConcurrency, next.maxConcurrency);
      if (clamped !== next.defaultConcurrency) {
        const at = lines.findIndex((l) => l.startsWith('defaultConcurrency:'));
        if (at >= 0) lines.splice(at, 1);
        lines.push(`defaultConcurrency: ${String(current.defaultConcurrency)} → ${clamped} (it can't be above maxConcurrency)`);
        next.defaultConcurrency = clamped;
      }
      if (!confirm) return confirmFirst(['Change settings:', ...lines, ...(ignored.length ? [`Ignored (not changeable by the AI): ${ignored.join(', ')}`] : [])]);
      await ctx.store.saveSettings(next);
      return ok({ changed: lines, ignored }, 'Settings saved.');
    },
  },
  {
    name: 'run_again',
    title: 'Run again',
    description: 'Start a new run with an earlier run\'s settings, over the same range unless earliest/latest are given, optionally renamed. Same checks as start_run; the same range again needs acknowledgeOverlap.',
    readOnly: false,
    inputSchema: {
      type: 'object',
      required: ['runId'],
      properties: {
        runId: { type: 'string' },
        earliest: { type: 'string' },
        latest: { type: 'string' },
        name: { type: 'string' },
        splitParts: { type: 'boolean' },
        approve: { type: 'boolean' },
        acknowledgeOverlap: { type: 'boolean' },
        acknowledgeSecrets: { type: 'boolean' },
      },
    },
    async run(ctx, args, { confirm }) {
      const p = await planRunAgain(ctx, args);
      if (isOutcome(p)) return p;
      const { confirm: _c, ...again } = args;
      return startPlanned(ctx, args, confirm, p, { runAgainArgs: again });
    },
  },
];
