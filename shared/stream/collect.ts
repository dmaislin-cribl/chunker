// Stream Replay: a Collector in Cribl Stream reads the data and sends it on through the Worker
// Group. Each chunk is one Collector run over the chunk's time window.
//
// Read from Cribl (live 2026-12-14, demo workspace):
// - GET /m/<group>/lib/jobs lists saved jobs; a Collector is `type: 'collection'` with
//   `collector: {type, conf}` and `input: {type: 'collection', sendToRoutes, output?, pipeline?, …}`.
//   A cribl_lake Collector's conf is {storageLocationId: 'cribl_lake', dataset}.
// - POST /m/<group>/jobs with the whole job body and `run: {mode, timeRangeType: 'absolute',
//   earliest, latest}` (epoch seconds) runs it and returns {items: [jobId]}, for example
//   "1797265783.575.adhoc.Windows". mode 'list' only discovers; 'run' collects and sends.
// - GET /m/<group>/jobs/<id> gives {id, args, status: {state, reason?}, stats: {tasks: {finished,
//   failed, cancelled, orphaned, inFlight, count}, discoveryComplete, state: {<state>: epoch ms}}}.
//   States: initializing, pending, running, paused, finished, failed, cancelled, orphaned, unknown.
// - POST /m/<group>/jobs/<id>/cancel, GET /m/<group>/jobs/<id>/errors (task errors). A 429 on
//   create means the group's job limit is reached (docs.cribl.io Stream API, Jobs).
import { EXTERNAL_ID, ROLE_ARN } from './collectSetup.js';
import { collectorRulesets, rulesHash } from './breakers.js';
import { landText, validateLand, withLandFields } from './landing.js';
import type { CollectConfig, CollectSource } from '../types.js';

export const COLLECTOR_PREFIX = 'chunker_';

/** The saved Collector a run uses: the user's own, or the app's for that Lake dataset or bucket. */
export function collectorId(source: CollectSource): string {
  if (source.kind === 'saved') return source.id;
  const slug = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);
  if (source.kind === 'lake') return `${COLLECTOR_PREFIX}lake_${slug(source.dataset)}`;
  // 1.3.92: other rulesets, another Collector, so a change never alters a Collector another run uses.
  const rules = collectorRulesets(source);
  return `${COLLECTOR_PREFIX}s3_${slug(`${source.bucket}_${source.path ?? ''}`)}${rules.length ? `_b${rulesHash(rules)}` : ''}`;
}

/** Quotes a value as the JavaScript string expression Cribl's S3 bucket field expects. */
const jsString = (t: string) => `'${t.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

/** The Collector the app saves for a Lake dataset or an S3 bucket. Carries no credentials. */
export function buildCollector(source: Exclude<CollectSource, { kind: 'saved' }>, description: string): Record<string, unknown> {
  const collector = source.kind === 'lake'
    ? { type: 'cribl_lake', conf: { storageLocationId: 'cribl_lake', dataset: source.dataset }, destructive: false }
    : {
      type: 's3',
      conf: {
        bucket: jsString(source.bucket),
        path: source.path ?? '',
        ...(source.region ? { region: source.region } : {}),
        // The Workers' own IAM role (auto); with an ARN, Stream assumes that role on top of it.
        awsAuthenticationMethod: 'auto',
        ...(source.assumeRoleArn ? { enableAssumeRole: true, assumeRoleArn: source.assumeRoleArn, ...(source.externalId ? { assumeRoleExternalId: source.externalId } : {}), durationSeconds: 3600 } : {}),
        recurse: true,
      },
      destructive: false,
    };
  return {
    id: collectorId(source),
    type: 'collection',
    description,
    ttl: '4h',
    ignoreGroupJobsLimit: false,
    removeFields: [],
    resumeOnBoot: false,
    schedule: {},
    streamtags: ['chunker'],
    workerAffinity: false,
    collector,
    input: { type: 'collection', staleChannelFlushMs: 10000, sendToRoutes: true, preprocess: { disabled: true }, throttleRatePerSec: '0', ...(collectorRulesets(source).length ? { breakerRulesets: collectorRulesets(source) } : {}) },
  };
}

/** Cribl's built-in ruleset for its own NDJSON (what Lake writes): unpacks each record's _raw and _time. */
export const LAKE_RULESET = 'Cribl';

/** A Lake Collector that names no ruleset, so a run would stamp every event with the time it was read. */
export function needsLakeRuleset(job: Record<string, unknown>): boolean {
  if ((job.collector as { type?: string } | undefined)?.type !== 'cribl_lake') return false;
  const r = (job.input as { breakerRulesets?: unknown } | undefined)?.breakerRulesets;
  return !Array.isArray(r) || r.length === 0;
}

/** Whether a saved Collector already reads what `want` would (same type and conf), so nothing needs writing. */
export function sameCollector(have: Record<string, unknown> | undefined, want: Record<string, unknown>): boolean {
  const a = have?.collector as { type?: string; conf?: Record<string, unknown> } | undefined;
  const b = want.collector as { type: string; conf: Record<string, unknown> };
  if (!a || a.type !== b.type) return false;
  const rules = (j: Record<string, unknown> | undefined) => JSON.stringify((j?.input as { breakerRulesets?: string[] } | undefined)?.breakerRulesets ?? []);
  return Object.entries(b.conf).every(([k, v]) => JSON.stringify(a.conf?.[k]) === JSON.stringify(v)) && rules(have) === rules(want);
}

/**
 * The body that runs a saved Collector over one chunk: the job as saved, collecting (mode 'run')
 * over [earliest, latest), and, when the run names a Destination, straight to it instead of Routes.
 */
export function runBody(job: Record<string, unknown>, cfg: Pick<CollectConfig, 'output' | 'pipeline' | 'land'> & { source?: CollectSource }, earliest: number, latest: number, mode: 'run' | 'list' | 'preview' = 'run'): Record<string, unknown> {
  const { history: _h, savedState: _s, ...rest } = job;
  // 1.3.116: a Lakehouse landing adds dataset (and datatype) to every event of this run only.
  const input = withLandFields({ ...(job.input as Record<string, unknown> | undefined) }, cfg.land);
  // 1.3.95, live on demo: a Lake Collector with no ruleset breaks Lake's NDJSON with Stream's default
  // rule, so each event keeps the whole record and gets the time it was read; the run's time range
  // then filters every one (discoveredEvents == filteredEvents, 0 collected). Cribl's own `Cribl`
  // ruleset unpacks _raw and _time. Only this run's body changes; the saved Collector is untouched.
  if (needsLakeRuleset(job)) input.breakerRulesets = [LAKE_RULESET];
  // 1.3.118: a saved Collector run with rulesets of its own (the app's JSON Array ruleset, or ones the user
  // picked): only this run's body carries them; the saved Collector keeps its own Event Breakers.
  const forRun = cfg.source?.kind === 'saved' ? collectorRulesets(cfg.source) : [];
  if (forRun.length) input.breakerRulesets = forRun;
  if (cfg.output) {
    input.sendToRoutes = false;
    input.output = cfg.output;
    input.pipeline = cfg.pipeline ?? 'passthru';
  }
  return { ...rest, input, run: { ...(job.run as Record<string, unknown> | undefined), mode, timeRangeType: 'absolute', earliest, latest } };
}

export interface CollectJobInfo {
  state: string;
  tasks?: { finished?: number; failed?: number; cancelled?: number; orphaned?: number; inFlight?: number; count?: number };
  /** Numbers Stream reports for the job, when it does (events and bytes collected). */
  events?: number;
  bytes?: number;
  /** Events the breakers made (`discoveredEvents`) and those the run's time range dropped (`filteredEvents`). */
  read?: number;
  filtered?: number;
  /** A list-mode run: the files discovery found, when Stream reports it. */
  discovered?: number;
  reason?: string;
}

/**
 * Reads a job's events, bytes and discovered files from its stats. Live (Cribl.Cloud, 2026-12-14):
 * a run reports `collectedEvents`, `collectedBytes` (plus `discoveredEvents` read and `filteredEvents`
 * dropped by the time range), and both modes report `totalResults` (files found) and `estimatedSize`
 * (their bytes). Other names are guessed at as a fallback.
 */
export function readCollectStats(stats: Record<string, unknown> | undefined): { events?: number; bytes?: number; discovered?: number; read?: number; filtered?: number } {
  const out: { events?: number; bytes?: number; discovered?: number; read?: number; filtered?: number } = {};
  const n = (k: string) => (typeof stats?.[k] === 'number' ? (stats[k] as number) : undefined);
  out.read = n('discoveredEvents');
  out.filtered = n('filteredEvents');
  out.events = n('collectedEvents');
  out.bytes = n('collectedBytes');
  out.discovered = n('totalResults');
  const walk = (o: unknown, path: string) => {
    if (!o || typeof o !== 'object') return;
    for (const [k, v] of Object.entries(o)) {
      const name = `${path}${k}`.toLowerCase();
      if (typeof v === 'number') {
        if (out.events === undefined && /event/.test(name) && !/discover|fail|drop/.test(name)) out.events = v;
        if (out.bytes === undefined && /bytes/.test(name) && !/discover|fail|drop/.test(name)) out.bytes = v;
        if (out.discovered === undefined && /discover|result/.test(name) && !/complete|bytes|fail|event/.test(name)) out.discovered = v;
      } else if (k !== 'state' && k !== 'tasks') walk(v, `${name}.`);
    }
  };
  walk(stats, '');
  for (const k of ['events', 'bytes', 'discovered', 'read', 'filtered'] as const) if (out[k] === undefined) delete out[k];
  return out;
}

/** The engine's job status for a Collector job ('running', 'completed', 'failed', 'canceled'). */
export function collectStatus(info: CollectJobInfo): string {
  switch (info.state) {
    case 'finished':
      return (info.tasks?.failed ?? 0) > 0 || (info.tasks?.orphaned ?? 0) > 0 ? 'failed' : 'completed';
    case 'cancelled':
      return 'canceled';
    case 'failed':
    case 'orphaned':
      return 'failed';
    default:
      return 'running';
  }
}

/**
 * 1.3.110: after the app's own deploy, the first chunk waits until the group's Workers have settled.
 * Live (demo, 2026-12-20): the group reported the new version 12 s after the deploy, the first chunk
 * started, and 6 of its 82 tasks failed with "worker … has down processes" while the Workers restarted;
 * a re-run a few minutes later worked. So: at least WORKERS_SETTLE_MIN_MS after the deploy, every
 * connected Worker healthy and on the new version, on two checks WORKERS_STEADY_MS apart.
 */
export const WORKERS_SETTLE_MIN_MS = 30_000;
export const WORKERS_STEADY_MS = 20_000;

/** Whether the group's Workers run `commit` and are healthy; `why` says what is still not, in words. */
export function workersSettled(workers: Array<{ id: string; status: string; version?: string }>, commit: string): { ok: boolean; why?: string } {
  if (!workers.length) return { ok: false, why: 'no Worker is connected' };
  const same = (v?: string) => !!v && (v.startsWith(commit) || commit.startsWith(v));
  const old = workers.filter((w) => w.version !== undefined && !same(w.version));
  const sick = workers.filter((w) => w.status !== 'healthy');
  if (!old.length && !sick.length) return { ok: true };
  const parts = [
    old.length ? `${old.length} of ${workers.length} Workers still run an older version` : '',
    sick.length ? `${sick.length} of ${workers.length} Workers are not healthy (${[...new Set(sick.map((w) => w.status))].join(', ')})` : '',
  ].filter(Boolean);
  return { ok: false, why: parts.join('; ') };
}

/** Files a saved Collector lives in, for telling them apart in the group's git status. */
// 1.3.110: only local/cribl/jobs.yml, where Stream saves Collectors (see isBreakersFile).
export const isJobsFile = (path: string) => /(^|\/)local\/cribl\/jobs\.yml$/.test(path);

/** Where a Stream Replay run reads and sends, in one line. */
export function collectText(cfg: CollectConfig | undefined): string {
  if (!cfg) return 'Stream Replay (no Collector set)';
  const from = cfg.source.kind === 'saved' ? `Collector ${cfg.source.id}` : cfg.source.kind === 'lake' ? `Lake dataset ${cfg.source.dataset}` : `S3 bucket ${cfg.source.bucket}${cfg.source.path ? cfg.source.path.startsWith('/') ? cfg.source.path : `/${cfg.source.path}` : ''}${cfg.source.fromDataset ? ` (from Search dataset ${cfg.source.fromDataset})` : ''}`;
  return `${from} through Stream group ${cfg.group}, ${cfg.land ? `into ${landText(cfg.land)}` : cfg.output ? `to Destination ${cfg.output}` : "by the group's Routes"}`;
}

const BUCKET = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;

/** What's missing or wrong in a Stream Replay source, as messages for New run (empty when ready). */
export function validateCollect(cfg: CollectConfig | undefined): string[] {
  if (!cfg) return ['Stream Replay: choose the Worker Group and the Collector.'];
  const out: string[] = [];
  if (!cfg.group || cfg.group === '__url__') out.push('Stream Replay: choose the Worker Group that runs the Collector.');
  const s = cfg.source;
  if (s.kind === 'saved' && !s.id.trim()) out.push('Stream Replay: choose a saved Collector.');
  if (s.kind === 'lake' && !s.dataset.trim()) out.push('Stream Replay: choose the Cribl Lake dataset to replay.');
  if (s.kind === 's3') {
    if (s.fromDataset === '') out.push('Stream Replay: choose the Cribl Search dataset to copy the bucket from.');
    else if (!BUCKET.test(s.bucket.trim())) out.push('Stream Replay: enter the S3 bucket name (3 to 63 lowercase letters, numbers, dots or hyphens).');
    if (s.assumeRoleArn?.trim() && !ROLE_ARN.test(s.assumeRoleArn.trim())) out.push('Stream Replay: the role to assume must be an IAM role ARN, like arn:aws:iam::123456789012:role/replay.');
    if (s.externalId?.trim() && !EXTERNAL_ID.test(s.externalId.trim())) out.push('Stream Replay: the External ID can only use letters, numbers and + = , . @ : / - _ (2 to 1,224 characters).');
    if (s.externalId?.trim() && !s.assumeRoleArn?.trim()) out.push('Stream Replay: an External ID goes with a role to assume; give the role too.');
  }
  return out;
}

/** What's missing in where a Stream Replay run sends (New run's Destinations step). */
export function validateCollectTarget(cfg: CollectConfig | undefined): string[] {
  if (!cfg) return [];
  const out: string[] = [];
  if (cfg.land) return validateLand(cfg.land, cfg.output);
  if (cfg.output === '') out.push('Stream Replay: choose the Destination, or send through the group\'s Routes.');
  if (cfg.pipeline && !cfg.output) out.push('Stream Replay: a Pipeline needs a Destination to send to.');
  return out;
}
