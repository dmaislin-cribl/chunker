import { isEdgeDataset } from './datasetKinds.js';
import type { UsageGroup } from './usageGroups.js';
// Cribl REST client. Takes the fetch implementation and base URL as inputs so the same code runs:
//   - in the browser:  base = window.CRIBL_API_URL (the platform proxy adds auth)
//   - in the backend:  base = '/api/v1' (the runtime's wrapped fetch adds the capability token)
//   - in tests:        a fake fetch
// Every path used here must be declared in config/policies.yml (policiesOnly / Strict mode).

import { cpusOf, type SearchLimits } from './searchCapacity.js';
import { capacityOf, ingestOf, type GroupLoad, type GroupSize, type OutputHealth } from './streamLoad.js';
import type { LakeLayout, LakeSearchVersion } from './types.js';
import type { GitStatus, RoutesTable } from './streamRouting.js';
import { LAKE_RULESET, needsLakeRuleset, readCollectStats, runBody, type CollectJobInfo } from './collect.js';
import { parseRulesets, type BreakerRuleset } from './breakers.js';
import { collectErrorAdvice, identityFromEnv, savedS3, searchS3Source, type AccessCheck, type CloudIdentity, type GroupCloud, type SearchS3Source } from './collectSetup.js';
import { APP_PREFIX, assertAppId, CRIBL_HTTP_ID, isAlertSearchId } from './ids.js';
import { fillTimeTokens } from './query.js';
import { readProvider, type HttpProvider } from './httpProvider.js';
import type { StoredNotification, SystemMessage } from './notify.js';
import { agentRequest, cleanKql, kqlRequest, replyText, xContext, type ChatMessage } from './billy.js';

/** The sample check: events at most, and seconds of capture (the app's requests time out at 30 s). */
export const SAMPLE_EVENTS = 200;
export const SAMPLE_SECONDS = 20;

/** One step of the sample check, for the panel's Debug log. `ms` from the start. */
export interface SampleLogLine { ms: number; step: string; text: string; level: 'info' | 'warn' | 'error' }

export interface SampleResult {
  jobId: string;
  events: Array<Record<string, unknown>>;
  /** The Preview job's state and stats after the capture. */
  job?: CollectJobInfo;
  /** The job's task errors, as text, when it failed or captured nothing. */
  errors?: string;
  log: SampleLogLine[];
}

/** A Collector job's state and stats on one line, for the Debug log. */
export function jobLine(i: CollectJobInfo): string {
  const t = i.tasks;
  const parts = [`state ${i.state}`];
  if (t) parts.push(`tasks ${t.finished ?? 0} finished, ${t.inFlight ?? 0} running, ${t.failed ?? 0} failed of ${t.count ?? 0}`);
  if (i.discovered !== undefined) parts.push(`${i.discovered.toLocaleString('en-US')} files found`);
  if (i.bytes !== undefined) parts.push(`${i.bytes.toLocaleString('en-US')} bytes read`);
  if (i.events !== undefined) parts.push(`${i.events.toLocaleString('en-US')} events`);
  if (i.filtered) parts.push(`${i.filtered.toLocaleString('en-US')} of ${(i.read ?? i.filtered).toLocaleString('en-US')} read dropped by the time range`);
  if (i.reason) parts.push(`reason: ${i.reason}`);
  return parts.join(', ');
}

/** A copy with anything named like a secret (keys, tokens, passwords, External IDs) masked, for logs. */
export function maskSecrets<T>(v: T): T {
  if (Array.isArray(v)) return v.map(maskSecrets) as T;
  if (!v || typeof v !== 'object') return v;
  return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, /secret|password|token|apikey|accesskey|externalid|credential/i.test(k) && x !== undefined && x !== '' ? '(hidden)' : maskSecrets(x)])) as T;
}
export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export class ApiError extends Error {
  readonly status: number;
  /** From a Retry-After header on 429/503, when Cribl sent one. */
  readonly retryAfterMs?: number;
  constructor(status: number, message: string, retryAfterMs?: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    if (retryAfterMs !== undefined) this.retryAfterMs = retryAfterMs;
  }
}

export const SEARCH_GROUP = 'default_search';

export function isTerminalJobStatus(s: string): boolean {
  return s === 'completed' || s === 'failed' || s === 'canceled';
}

export interface SendMetrics {
  sent?: number;
  dropped?: number;
  /** What the search read (job metrics totalMetrics), when the metrics call reported it. */
  bytesIn?: number;
  eventsIn?: number;
}

export interface WorkerGroup {
  id: string;
  name: string;
}

export interface LakeDataset {
  id: string;
  retentionDays?: number;
  description?: string;
  deletionStartedAt?: number;
}

export interface LakehouseEngine {
  id: string;
  tierSize?: string;
  /** provisioning | ready | failed | delayed | blocked | resizing | terminated */
  status?: string;
  description?: string;
  deleting: boolean;
}

function toEngine(e: Record<string, unknown>): LakehouseEngine {
  return {
    id: String(e.id),
    tierSize: typeof e.tierSize === 'string' ? e.tierSize : undefined,
    status: typeof e.status === 'string' ? e.status.toLowerCase() : undefined,
    description: typeof e.description === 'string' ? e.description : undefined,
    deleting: typeof e.deletionStartedAt === 'number' && e.deletionStartedAt > 0,
  };
}

export interface SearchDataset {
  id: string;
  type?: string;
  provider?: string;
  description?: string;
  /** Hosted on a lakehouse engine (type cribl_search, or the older cribl_local): an `export to search` target. */
  lakehouse: boolean;
  /** A Lake or S3 dataset: a source to migrate into Lakehouse. */
  migratable: boolean;
  /** Dataset Intelligence has been generated for it, when Cribl reports this. */
  intelligenceEnabled?: boolean;
  /** Lakehouse datasets: the engine that hosts it. */
  engine?: string;
  /** Federated datasets (S3, Amazon Security Lake…): the object path template, with its partition
   * tokens such as `${region}` and `${_time:%Y%m%d}` (shared/partitions.ts reads it). */
  path?: string;
  /** Federated datasets: the bucket or container. */
  bucket?: string;
  /** Generic HTTP API datasets: which of the provider's endpoints the dataset calls. */
  enabledEndpoints?: string[];
  /** "v2" runs on Search v2 compute, which Cribl starts on demand (shared/compute.ts). */
  searchVersion?: string;
  /** A Dataset view (1.3.63): a dataset defined by a Search query over other datasets. Searched as
   * `dataset="<id>"`, read-only, never an export target; type is DATASET_VIEW_TYPE. */
  view?: boolean;
  /** Dataset views: the defining query. Empty when Cribl withholds it (no update permission on the view). */
  query?: string;
  /** Lakehouse datasets (1.3.83, live): the first and last event (epoch ms) and the events stored. */
  minEventTime?: number;
  maxEventTime?: number;
  totalEventCount?: number;
}

/** The type the app gives Dataset views, which Cribl lists apart from datasets (search/dataset/views). */
export const DATASET_VIEW_TYPE = 'dataset_view';

export type IntelligenceStatus = 'processing' | 'complete' | 'partial' | 'failed';

export interface DatasetIntelligence {
  status: IntelligenceStatus;
  /** Markdown reference file written by the Dataset Intelligence agent. */
  content?: string;
  failureReason?: string;
}

const LAKEHOUSE_TYPES = /^(cribl_search|cribl_local)$/i;
const MIGRATABLE_TYPES = /^(cribl_lake|s3|aws_s3|s3_.*|cribl_lake_.*)$/i;

/** Counts API calls so a backend tick can stay under the per-installation callback budget. */
export class CallBudget {
  used = 0;
  /** Calls allowed; the backend tick raises it once it has read the workspace's limit (1.3.59). */
  limit: number;
  /** Refuse calls past the limit instead of only counting them (the agent endpoint). */
  readonly hard: boolean;
  constructor(limit: number, opts: { hard?: boolean } = {}) {
    this.limit = limit;
    this.hard = !!opts.hard;
  }
  get remaining(): number {
    return this.limit - this.used;
  }
  take(): void {
    if (this.hard && this.used >= this.limit) {
      throw new ApiError(429, `This request used its ${this.limit} Cribl API calls. Try again in a minute; the app shares its call limit with the run engine.`);
    }
    this.used++;
  }
}

async function toError(res: Response): Promise<never> {
  const text = await res.text().catch(() => '');
  let message = text;
  try {
    const body = JSON.parse(text);
    if (body?.message) message = body.message;
    else if (typeof body?.error === "string") message = body.error;
    const details = body?.details ?? body?.errors;
    if (details) message = `${message ? `${message} ` : ''}${JSON.stringify(details).slice(0, 400)}`;
  } catch {
    /* not JSON */
  }
  throw new ApiError(res.status, `${message.trim() || 'No details returned'} (HTTP ${res.status})`, retryAfterMs(res.headers?.get?.('retry-after') ?? null));
}

/** Retry-After as seconds or an HTTP date, in ms from now. Undefined when absent or unreadable. */
export function retryAfterMs(v: string | null, now = Date.now()): number | undefined {
  if (!v) return undefined;
  const secs = Number(v);
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const at = Date.parse(v);
  return Number.isFinite(at) ? Math.max(0, at - now) : undefined;
}

/** Parses Cribl's NDJSON results stream: a header line `{isFinished, job, totalEventCount}` then rows. */
export function parseResults(text: string): { rows: Record<string, unknown>[]; total?: number } {
  const rows: Record<string, unknown>[] = [];
  let total: number | undefined;
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (!t) continue;
    const obj = JSON.parse(t);
    if (obj && typeof obj === 'object' && 'isFinished' in obj && 'job' in obj) {
      const n = obj.totalEventCount ?? obj.persistedEventCount;
      if (typeof n === 'number') total = n;
    } else {
      rows.push(obj);
    }
  }
  return { rows, total };
}

/** One page of a job's stored results, with what the header line says about the whole job. */
export interface ResultsPage {
  rows: Record<string, unknown>[];
  /** totalEventCount, else persistedEventCount (kept for older callers). */
  total?: number;
  finished?: boolean;
  /** persistedEventCount: the events the job kept, which is what can be read back. */
  stored?: number;
  /** totalEventCount: the events the search matched. More than `stored` when the results limit cut it off. */
  matched?: number;
  /** Cribl warned MAX_RESULTS_PER_SEARCH (seen live: "You have reached the Usage Group limit"). */
  limited?: boolean;
}

/** Reads the header line of a results response (`{"isFinished":…,"job":…}`). */
export function resultsHeader(text: string): Pick<ResultsPage, 'finished' | 'stored' | 'matched' | 'limited'> {
  const head = text.split('\n').find((l) => l.includes('"isFinished"'));
  if (!head) return {};
  try {
    const h = JSON.parse(head) as { isFinished?: unknown; persistedEventCount?: unknown; totalEventCount?: unknown; warnings?: Array<{ type?: unknown }> };
    return {
      finished: Boolean(h.isFinished),
      stored: typeof h.persistedEventCount === 'number' ? h.persistedEventCount : undefined,
      matched: typeof h.totalEventCount === 'number' ? h.totalEventCount : undefined,
      limited: Array.isArray(h.warnings) && h.warnings.some((w) => w?.type === 'MAX_RESULTS_PER_SEARCH'),
    };
  } catch {
    return {};
  }
}

export interface SearchJobInfo {
  id: string;
  query: string;
  earliest?: number | string;
  latest?: number | string;
  status: string;
  user?: string;
  /** Cribl's display name for the owner ("unknown" for app identities). */
  displayUser?: string;
  /** App that started the job, if any. */
  appId?: string;
  /** Owned by the app itself (started by the server-side engine), not by a person. Cribl Search's
   * History lists it under All History only; My History keeps jobs whose owner is you. */
  appOwned: boolean;
  created?: number;
  started?: number;
  completed?: number;
  completionInfo?: string;
  raw: Record<string, unknown>;
}

const ms = (v: unknown): number | undefined => (typeof v === 'number' && v > 0 ? v : undefined);

/**
 * Why a job failed: `completionInfo`, else `errorStateConfig.errors[].message`, where Cribl puts errors
 * it raises before the search runs (live 2026-12-09: a Generic HTTP provider variable the query doesn't
 * set, "The following parameters must be set to exact values by Provider X: city").
 */
/**
 * Cribl Search v2 starts compute only when a search needs it, so the first search on a dataset after a
 * quiet spell waits while instances are provisioned ("Provisioning instances...", then "Getting instances
 * ready..."). The job's status carries `pendingComputeNodeStatuses` {countCold, countWarm} meanwhile
 * (Cribl's SearchAnimatedLoadingScreen reads the same fields).
 */
export type Provisioning = 'cold' | 'warm';
/** One job's state from the batched list (jobStates); `ranMs` is Cribl's own run time once it ended. */
export interface JobStateItem { status: string; provisioning?: Provisioning; ranMs?: number }

export const PROVISIONING_TEXT: Record<Provisioning, string> = {
  cold: 'Provisioning instances...',
  warm: 'Getting instances ready...',
};

/** Extra waiting allowed while Cribl provisions compute, on top of a wait's own timeout. */
export const PROVISIONING_GRACE_MS = 5 * 60_000;

/** Whether a job status (or job) says Cribl is still provisioning compute for it. */
export function provisioningOf(body: unknown): Provisioning | undefined {
  const b = body as { pendingComputeNodeStatuses?: { countCold?: number; countWarm?: number }; items?: Array<{ pendingComputeNodeStatuses?: { countCold?: number; countWarm?: number } }> } | undefined;
  const p = b?.pendingComputeNodeStatuses ?? b?.items?.[0]?.pendingComputeNodeStatuses;
  if (!p) return undefined;
  if ((p.countCold ?? 0) > 0) return 'cold';
  if ((p.countWarm ?? 0) > 0) return 'warm';
  return undefined;
}

/** Whether a job failed because Cribl couldn't provision compute (category compute_provisioning_error or cpe_*). */
export function isProvisioningFailure(item: Record<string, unknown> | undefined): boolean {
  const errs = (item?.errorStateConfig as { errors?: Array<{ category?: unknown }> } | undefined)?.errors;
  return Array.isArray(errs) && errs.some((e) => typeof e?.category === 'string' && (e.category === 'compute_provisioning_error' || e.category.startsWith('cpe_')));
}

export const PROVISIONING_FAILED =
  'Cribl Search couldn\'t provision compute for this search. This is usually brief: try again in a minute.';

/** A search that failed because Cribl couldn't provision compute; nothing was read, so it is safe to run again. */
export class ProvisioningError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProvisioningError';
  }
}

/** A finished job's completionInfo saying it was canceled (by a person, or by Cribl's full search queue). */
export function isCanceledInfo(info: string): boolean {
  return /\bcancel+(ed|ation)\b|queue limit reached/i.test(info);
}

export function jobError(item: Record<string, unknown> | undefined): string | undefined {
  const info = item?.completionInfo;
  if (info !== undefined && info !== null && info !== '') return typeof info === 'string' ? info : JSON.stringify(info);
  const errs = (item?.errorStateConfig as { errors?: Array<{ message?: unknown }> } | undefined)?.errors;
  const msgs = Array.isArray(errs) ? errs.map((e) => (typeof e?.message === 'string' ? e.message.replace(/^Error running search:\s*/, '') : '')).filter(Boolean) : [];
  if (!msgs.length) return undefined;
  return [...new Set(msgs)].map((m) => {
    const unset = m.match(/must be set to exact values by Provider\s+(\S+):\s*(.+)$/);
    if (!unset) return m;
    const names = unset[2].split(/\s*,\s*/).filter(Boolean);
    return `${m}. The query must set ${names.join(' and ')} for provider ${unset[1]}, for example ${names.map((n) => `${n}='…'`).join(' ')}.`;
  }).join(' ');
}

export function toJobInfo(item: Record<string, unknown>): SearchJobInfo {
  // 1.3.98, live: `output=short` (listJobs) has no `appId`, only `appOwner: {appId, installationId}`.
  // Reading only appId made every listed search look like no app's, so Search sharing counted the
  // app's other runs as searches outside it.
  const owner = item.appOwner as { appId?: unknown } | undefined;
  const appId = typeof item.appId === 'string' && item.appId ? item.appId : typeof owner?.appId === 'string' && owner.appId ? owner.appId : undefined;
  return {
    id: String(item.id ?? ''),
    query: String(item.query ?? ''),
    earliest: item.earliest as number | string | undefined,
    latest: item.latest as number | string | undefined,
    status: String(item.status ?? 'unknown'),
    user: typeof item.user === 'string' ? item.user : typeof item.userName === 'string' ? item.userName : undefined,
    displayUser: typeof item.displayUsername === 'string' && item.displayUsername !== 'unknown' ? item.displayUsername : undefined,
    appId,
    appOwned: !!appId && item.user === appId,
    created: ms(item.timeCreated),
    started: ms(item.timeStarted),
    completed: ms(item.timeCompleted),
    completionInfo: jobError(item),
    raw: item,
  };
}

/**
 * Stream's task errors, as text. Live, `GET /m/<g>/jobs/<id>/errors` is one JSON object per error
 * (`{timestamp, taskId, error: {name, message, reason: {name, message, hint, bucket, code}}}`), one
 * per line; `{items: [...]}` is read too. The reason is the useful part ("discover task
 * initialization failed" is not). AWS's long console link is cut to its authorization id.
 */
export function taskErrorText(body: string): string | undefined {
  type E = { error?: { message?: string; reason?: { message?: string } | string } };
  const items: E[] = [];
  const take = (v: unknown) => {
    if (!v || typeof v !== 'object') return;
    const o = v as { items?: unknown };
    if (Array.isArray(o.items)) items.push(...(o.items as E[]));
    else items.push(v as E);
  };
  try {
    take(JSON.parse(body));
  } catch {
    for (const line of body.split('\n')) {
      try {
        if (line.trim()) take(JSON.parse(line));
      } catch {
        /* not JSON */
      }
    }
  }
  const msgs = [...new Set(items.map((e) => (typeof e.error?.reason === 'string' ? e.error.reason : e.error?.reason?.message) ?? e.error?.message).filter((m): m is string => !!m).map(trimAwsLink))];
  return msgs.length ? msgs.slice(0, 3).join('; ') : undefined;
}

function trimAwsLink(m: string): string {
  return m.replace(/\.?\s*Go to https:\/\/\S+ for complete details, or call the GetRequestAuthorizationDetails API with the following authorization id: (\S+)/, ' (AWS authorization id $1)').trim();
}

export class CriblApi {
  private readonly fetchFn: FetchFn;
  private readonly base: string;
  readonly budget?: CallBudget;

  constructor(fetchFn: FetchFn, base: string, budget?: CallBudget) {
    this.fetchFn = fetchFn;
    this.base = base.replace(/\/$/, '');
    this.budget = budget;
  }

  private call(path: string, init?: RequestInit): Promise<Response> {
    this.budget?.take();
    return this.fetchFn(`${this.base}${path}`, init);
  }

  private jobs(suffix = ''): string {
    return `/m/${SEARCH_GROUP}/search/jobs${suffix}`;
  }

  private job(id: string, suffix = ''): string {
    return this.jobs(`/${encodeURIComponent(id)}${suffix}`);
  }

  // ---- Search jobs -------------------------------------------------------------------------------

  async createJob(query: string, earliest: number | string, latest: number | string): Promise<string> {
    const res = await this.call(this.jobs(), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      // {{earliest}} and {{latest}} in the query become this search's own range (query.ts fillTimeTokens).
      body: JSON.stringify({ query: fillTimeTokens(query, earliest, latest), earliest, latest }),
    });
    if (!res.ok) return toError(res);
    const id = (await res.json())?.items?.[0]?.id;
    if (!id) throw new Error('Cribl Search did not return a job id.');
    return id;
  }

  async jobStatus(id: string): Promise<string> {
    return (await this.jobState(id)).status;
  }

  /** A job's status, plus whether Cribl is still provisioning compute for it. */
  /**
   * The state of many jobs in one call (1.3.58): the full job list filtered by id carries each job's
   * status, completionInfo (so a cancel shows, live 2026-12-15) and pending compute. A job the list
   * doesn't return is left out; the caller checks it on its own (jobState), which also sees a 404.
   */
  async jobStates(ids: string[]): Promise<Map<string, JobStateItem>> {
    const out = new Map<string, JobStateItem>();
    if (!ids.length) return out;
    const q = new URLSearchParams({ limit: String(ids.length), offset: '0' });
    for (const id of ids) q.append('id', id);
    const res = await this.call(this.jobs(`?${q}`));
    if (!res.ok) return toError(res);
    const body = await res.json();
    const items: Record<string, unknown>[] = Array.isArray(body) ? body : (body?.items ?? []);
    const wanted = new Set(ids);
    for (const item of items) {
      const id = typeof item?.id === 'string' ? item.id : undefined;
      if (!id || !wanted.has(id)) continue;
      let status = typeof item.status === 'string' ? item.status : 'unknown';
      if (status === 'completed') {
        const info = jobError(item);
        if (info && isCanceledInfo(info)) status = 'canceled';
      }
      const provisioning = isTerminalJobStatus(status) ? undefined : provisioningOf(item);
      const t0 = Number(item.timeStarted);
      const t1 = Number(item.timeCompleted);
      const ranMs = isTerminalJobStatus(status) && t0 > 0 && t1 >= t0 ? t1 - t0 : undefined;
      out.set(id, { status, ...(provisioning ? { provisioning } : {}), ...(ranMs !== undefined ? { ranMs } : {}) });
    }
    return out;
  }

  async jobState(id: string): Promise<{ status: string; provisioning?: Provisioning }> {
    const res = await this.call(this.job(id, '/status'));
    if (!res.ok) return toError(res);
    const body = await res.json();
    const status = body?.status ?? body?.items?.[0]?.status ?? 'unknown';
    if (status === 'completed') {
      // Cribl reports a canceled search as completed: only the job's completionInfo says so ("User
      // canceled execution", seen live 2026-12-15). One more read, once, when the job ends.
      const info = await this.call(this.job(id)).then(async (r) => (r.ok ? jobError((await r.json())?.items?.[0]) : undefined)).catch(() => undefined);
      if (info && isCanceledInfo(info)) return { status: 'canceled' };
    }
    const provisioning = isTerminalJobStatus(status) ? undefined : provisioningOf(body);
    return provisioning ? { status, provisioning } : { status };
  }

  /** Human-readable failure reason for a finished job, if Cribl reports one. */
  async jobFailureReason(id: string): Promise<string | undefined> {
    return (await this.jobFailure(id)).reason;
  }

  /** Why a finished job failed, and whether it was Cribl failing to provision compute. */
  async jobFailure(id: string): Promise<{ reason?: string; provisioning: boolean }> {
    try {
      const res = await this.call(this.job(id));
      if (!res.ok) return { provisioning: false };
      const item = (await res.json())?.items?.[0];
      const info = jobError(item)?.slice(0, 400);
      if (isProvisioningFailure(item)) return { reason: info ? `${PROVISIONING_FAILED} Cribl said: ${info}` : PROVISIONING_FAILED, provisioning: true };
      return { reason: info, provisioning: false };
    } catch {
      return { provisioning: false };
    }
  }

  /** Called while a waited-for job is provisioning compute (state) and once it stops (undefined). The UI shows a notice. */
  onProvisioning?: (jobId: string, state: Provisioning | undefined) => void;

  /** Total events the job returned, from the results header. */
  async resultCount(id: string): Promise<number | undefined> {
    try {
      const res = await this.call(this.job(id, '/results?limit=1'));
      if (!res.ok) return undefined;
      return parseResults(await res.text()).total;
    } catch {
      return undefined;
    }
  }

  async results(id: string, limit: number): Promise<{ rows: Record<string, unknown>[]; total?: number }> {
    const res = await this.call(this.job(id, `/results?limit=${limit}`));
    if (!res.ok) return toError(res);
    return parseResults(await res.text());
  }

  /** Events delivered / dropped by a job's send operator (Cribl.Cloud reports this in job metrics). */
  async sendMetrics(id: string): Promise<SendMetrics | undefined> {
    try {
      const res = await this.call(this.job(id, '/metrics'));
      if (!res.ok) return undefined;
      const body = await res.json();
      const m = body?.metrics ?? body?.items?.[0]?.metrics ?? body;
      const sent = m?.sendMetrics?.eventsOut;
      if (sent === undefined) return undefined;
      const t = m?.totalMetrics ?? {};
      const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined);
      return { sent, dropped: m?.sendMetrics?.droppedEvents, ...(num(t.bytesIn) !== undefined ? { bytesIn: num(t.bytesIn) } : {}), ...(num(t.eventsIn) !== undefined ? { eventsIn: num(t.eventsIn) } : {}) };
    } catch {
      return undefined;
    }
  }

  /** What a finished job read, from its metrics (totalMetrics bytesIn / eventsIn). Undefined fields when Cribl reports none. */
  async readStats(id: string): Promise<{ bytes?: number; events?: number }> {
    try {
      const res = await this.call(this.job(id, '/metrics'));
      if (!res.ok) return {};
      const body = await res.json();
      const t = (body?.metrics ?? body?.items?.[0]?.metrics ?? body)?.totalMetrics ?? {};
      const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined);
      return { bytes: num(t.bytesIn), events: num(t.eventsIn) };
    } catch {
      return {};
    }
  }

  /** Events a job has passed on so far (totalMetrics.eventsOut), for a running export without tee
   * (shared/liveCounts.ts). Undefined when Cribl reports none. */
  async jobEventsOut(id: string): Promise<number | undefined> {
    const res = await this.call(this.job(id, '/metrics'));
    if (!res.ok) return toError(res);
    const body = await res.json();
    const v = (body?.metrics ?? body?.items?.[0]?.metrics ?? body)?.totalMetrics?.eventsOut;
    return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined;
  }

  /**
   * Progress counters of a running job, from its metrics: bytes and events read, and events sent.
   * Undefined when Cribl reports none, so stall detection then stays out of the way.
   */
  async jobProgress(id: string): Promise<{ value: number; out: number } | undefined> {
    try {
      const res = await this.call(this.job(id, '/metrics'));
      if (!res.ok) return undefined;
      const body = await res.json();
      const m = body?.metrics ?? body?.items?.[0]?.metrics ?? body;
      const t = m?.totalMetrics ?? {};
      const nums = [t.bytesIn, t.eventsIn, t.objectsSearched, m?.sendMetrics?.eventsOut].filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
      if (!nums.length) return undefined;
      return { value: nums.reduce((a, b) => a + b, 0), out: typeof m?.sendMetrics?.eventsOut === 'number' ? m.sendMetrics.eventsOut : 0 };
    } catch {
      return undefined;
    }
  }

  /**
   * Events written / dropped by a job's export operator, from the statistics events it returns
   * instead of results (tee=false). Job send metrics are used only if there are none.
   */
  async exportStats(id: string): Promise<SendMetrics | undefined> {
    // The statistics events in the results are authoritative. Job metrics only describe `send`,
    // and report 0 for an export, so they are a fallback for when no statistics are found.
    try {
      const res = await this.call(this.job(id, '/results?limit=10000'));
      if (res.ok) {
        const stats = parseExportStats(parseResults(await res.text()).rows);
        if (stats) return stats;
      }
    } catch {
      /* fall through */
    }
    const m = await this.sendMetrics(id);
    return m && (m.sent ?? 0) > 0 ? m : undefined;
  }

  /**
   * Waits for a job to finish (UI helpers only; the engine never blocks like this). Resolves true
   * when it completed, false when `isCurrent` turned false first (the caller moved on). Throws with
   * Cribl's reason when the job failed or was canceled, and `timeoutMessage` after `timeoutMs`.
   * The job is left running on timeout; callers decide whether to cancel it.
   */
  async waitForJob(
    id: string,
    opts: { timeoutMs?: number; pollMs?: number; timeoutMessage?: string; isCurrent?: () => boolean; firstPollDelay?: boolean; onProvisioning?: (p: Provisioning | undefined) => void; signal?: AbortSignal } = {},
  ): Promise<boolean> {
    const { timeoutMs = 90_000, pollMs = 1000, isCurrent = () => true } = opts;
    const t0 = Date.now();
    // Time spent while Cribl provisions compute doesn't count against the timeout (up to PROVISIONING_GRACE_MS).
    let provisioned = 0;
    let last = t0;
    let shown: Provisioning | undefined;
    const show = (p: Provisioning | undefined) => {
      if (p === shown) return;
      shown = p;
      opts.onProvisioning?.(p);
      this.onProvisioning?.(id, p);
    };
    try {
      for (let first = true; ; first = false) {
        if (!first || opts.firstPollDelay) {
          // 1.3.96: a `signal` wakes the wait at once, so a stopped search is cancelled without waiting a poll.
          await new Promise<void>((r) => {
            const t = setTimeout(done, pollMs);
            function done() { clearTimeout(t); opts.signal?.removeEventListener('abort', done); r(); }
            opts.signal?.addEventListener('abort', done, { once: true });
          });
        }
        if (!isCurrent()) return false;
        const { status: st, provisioning } = await this.jobState(id);
        const now = Date.now();
        if (provisioning) provisioned += now - last;
        last = now;
        show(provisioning);
        if (isTerminalJobStatus(st)) {
          if (st !== 'completed') {
            const f = await this.jobFailure(id);
            const reason = f.reason ?? `The search ${st}.`;
            throw f.provisioning ? new ProvisioningError(reason) : new Error(reason);
          }
          return true;
        }
        if (now - t0 - Math.min(provisioned, PROVISIONING_GRACE_MS) > timeoutMs) throw new Error(opts.timeoutMessage ?? `The search took longer than ${Math.round(timeoutMs / 1000)} seconds.`);
      }
    } finally {
      show(undefined);
    }
  }

  /**
   * Runs a short search and waits for it (UI helpers only). Cancels it on failure or timeout, and when
   * `signal` aborts (1.3.96: Stop, or the user picking another range), throwing an AbortError.
   */
  async runAndWait(query: string, earliest: number, latest: number, limit: number, timeoutMs = 90_000, pollMs = 1000, signal?: AbortSignal): Promise<{ rows: Record<string, unknown>[]; total?: number }> {
    const aborted = () => Object.assign(new Error('Stopped.'), { name: 'AbortError' });
    // A search that failed because Cribl couldn't provision compute never read anything: run it once more.
    for (let attempt = 1; ; attempt++) {
      if (signal?.aborted) throw aborted();
      const id = await this.createJob(query, earliest, latest);
      try {
        await this.waitForJob(id, { timeoutMs, pollMs, isCurrent: () => !signal?.aborted, signal });
        if (signal?.aborted) throw aborted();
        return await this.results(id, limit);
      } catch (e) {
        await this.cancelJob(id);
        if (e instanceof ProvisioningError && attempt < 2 && !signal?.aborted) continue;
        throw e;
      }
    }
  }

  /** A job's metadata: query, time range, status, timestamps. Fields vary by Cribl version. */
  async getJob(id: string): Promise<SearchJobInfo> {
    const res = await this.call(this.job(id));
    // Cribl answers a deleted job's details with HTTP 500 ("Cannot read properties of null"), while its
    // status says 404 (seen live, tests/live/jobs.live.test.ts). Ask the status so a gone job reads as 404.
    if (res.status === 500) {
      const st = await this.call(this.job(id, '/status')).catch(() => undefined);
      if (st?.status === 404) throw new ApiError(404, `Search job ${id} was not found. Cribl Search keeps jobs for a limited time; it may have expired or been deleted.`);
    }
    if (!res.ok) return toError(res);
    const item = (await res.json())?.items?.[0];
    if (!item) throw new ApiError(404, `Search job ${id} was not found.`);
    return toJobInfo(item);
  }

  /** One page of a job's results, with the total and whether the job is still producing them. */
  async resultsPage(id: string, offset: number, limit: number): Promise<ResultsPage> {
    const res = await this.call(this.job(id, `/results?offset=${offset}&limit=${limit}`));
    if (!res.ok) return toError(res);
    const text = await res.text();
    return { ...parseResults(text), ...resultsHeader(text) };
  }

  /** A finished job's counts from its results header (one row read): stored, matched, cut off. */
  async resultCounts(id: string): Promise<Pick<ResultsPage, 'stored' | 'matched' | 'limited'>> {
    const r = await this.resultsPage(id, 0, 1);
    return { stored: r.stored ?? r.total, matched: r.matched, limited: r.limited };
  }

  /** Search job history visible to the caller, newest first. */
  async listJobs(opts: { limit?: number; offset?: number; ids?: string[] } = {}): Promise<{ items: SearchJobInfo[]; total?: number }> {
    const q = new URLSearchParams({ output: 'short', sortExp: 'timeCreated', sortDir: 'desc', limit: String(opts.limit ?? 50), offset: String(opts.offset ?? 0) });
    for (const id of opts.ids ?? []) q.append('id', id);
    const res = await this.call(this.jobs(`?${q}`));
    if (!res.ok) return toError(res);
    const body = await res.json();
    const items: Record<string, unknown>[] = Array.isArray(body) ? body : (body?.items ?? []);
    const total = typeof body?.count === 'number' ? body.count : typeof body?.totalCount === 'number' ? body.totalCount : undefined;
    return { items: items.map(toJobInfo), total };
  }

  /** Removes a job and its stored results from Cribl Search history. 404 counts as done. */
  async deleteJob(id: string): Promise<void> {
    const res = await this.call(this.job(id), { method: 'DELETE' });
    if (!res.ok && res.status !== 404) await toError(res);
  }

  /**
   * Cancels a job and waits briefly until Cribl reports it ended. Returns its last status ('gone' when
   * Cribl no longer has it), so callers can say truthfully whether it stopped.
   */
  async cancelAndWait(id: string, waitMs = 8000, pollMs = 1000): Promise<string> {
    const read = () => this.jobStatus(id).catch((e) => (e instanceof ApiError && e.status === 404 ? 'gone' : 'unknown'));
    let status = await read();
    if (status === 'gone' || isTerminalJobStatus(status)) return status;
    await this.cancelJob(id);
    for (const t0 = Date.now(); ; ) {
      status = await read();
      if (status === 'gone' || isTerminalJobStatus(status) || Date.now() - t0 >= waitMs) return status;
      await new Promise((r) => setTimeout(r, pollMs));
    }
  }

  /** Asks Cribl to cancel a job. True when it accepted, or the job is already gone or finished. */
  async cancelJob(id: string): Promise<boolean> {
    try {
      const res = await this.call(this.job(id, '/cancel'), { method: 'POST' });
      if (res.ok || res.status === 404) return true;
      // Refused (already finished, not ours, or Cribl busy): done if the job has ended or is gone.
      try {
        return isTerminalJobStatus(await this.jobStatus(id));
      } catch (e) {
        return e instanceof ApiError && e.status === 404;
      }
    } catch {
      return false;
    }
  }

  // ---- Discovery ---------------------------------------------------------------------------------

  async workerGroups(): Promise<WorkerGroup[]> {
    const res = await this.call('/products/stream/groups');
    if (!res.ok) return toError(res);
    const items: Array<Record<string, unknown>> = (await res.json())?.items ?? [];
    return items
      // Hybrid (on-prem) groups can't be targeted by `send group=`; users pick a custom URL for those.
      .filter((g) => g.id && !g.isFleet && !g.isSearch && !g.onPrem)
      .map((g) => ({ id: String(g.id), name: String(g.name || g.id) }));
  }

  // ---- Stream Replay: a Worker Group's size and load (shared/streamLoad.ts) ----------------------

  /** A Worker Group's size: Cribl-managed or not, its connected Workers and their processes. */
  async groupSize(group: string): Promise<GroupSize | undefined> {
    const [gr, wr] = await Promise.all([this.call('/products/stream/groups'), this.call('/master/workers')]);
    if (!gr.ok) return toError(gr);
    if (!wr.ok) return toError(wr);
    const g = ((await gr.json())?.items ?? []).find((x: Record<string, unknown>) => x.id === group) as Record<string, unknown> | undefined;
    if (!g) return undefined;
    const workers = ((await wr.json())?.items ?? [])
      .filter((w: Record<string, unknown>) => w.group === group && !w.disconnected && w.status !== 'shutting down')
      .map((w: { workerProcesses?: number; info?: { architecture?: string; cpus?: number } }) => ({
        processes: Math.max(1, Number(w.workerProcesses ?? w.info?.cpus ?? 1)),
        arm: /arm|aarch/i.test(String(w.info?.architecture ?? '')),
      }));
    const managed = g.provisioned === true && !g.onPrem;
    const rate = typeof g.estimatedIngestRate === 'number' ? g.estimatedIngestRate : undefined;
    return {
      id: group,
      managed,
      estimatedIngestRate: rate,
      ingestLimit: managed && rate ? ingestOf(rate) : undefined,
      workers: workers.length,
      processes: workers.reduce((n: number, w: { processes: number }) => n + w.processes, 0),
      arm: workers.length > 0 && workers.every((w: { arm: boolean }) => w.arm),
      capacity: capacityOf(workers),
    };
  }

  /** A Worker Group's throughput and its Destinations' and Cribl HTTP Source's health over the last `seconds`. */
  async streamGroupLoad(group: string, seconds: number): Promise<GroupLoad> {
    const latest = Math.floor(Date.now() / 1000);
    const q = (aggregations: string[], splitBys: string[]) => this.call('/system/metrics/query', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      // earliest/latest must be epoch seconds: relative strings ("-5m") match nothing.
      body: JSON.stringify({ where: `__worker_group==${JSON.stringify(group)}`, aggs: { aggregations, splitBys, timeWindowSeconds: seconds }, earliest: latest - seconds, latest }),
    });
    // Two reads: splitting by output or input drops the group's totals (live 2026-12-14).
    const [tr, hr] = await Promise.all([
      q(['sum("total.in_bytes").as("inBytes")', 'sum("total.out_bytes").as("outBytes")'], ['__worker_group']),
      q(['max("health.outputs").as("h")', 'sum("backpressure.outputs").as("bp")', 'sum("blocked.outputs").as("bl")', 'max("health.inputs").as("hi")'], ['__worker_group', 'output', 'input']),
    ]);
    if (!tr.ok) return toError(tr);
    if (!hr.ok) return toError(hr);
    const totals: Array<Record<string, unknown>> = (await tr.json())?.results ?? [];
    const rows: Array<Record<string, unknown>> = (await hr.json())?.results ?? [];
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    // Buckets are aligned to the window, so the read spans parts of two: divide by the time covered.
    const covered = (rs: Array<Record<string, unknown>>) => {
      const s = Math.max(latest - seconds, Math.min(...rs.map((r) => num(r.starttime))));
      const e = Math.min(latest, Math.max(...rs.map((r) => num(r.endtime))));
      return Number.isFinite(s) && Number.isFinite(e) && e > s ? e - s : seconds;
    };
    const span = totals.length ? covered(totals) : seconds;
    const inBytes = totals.reduce((n, r) => n + num(r.inBytes), 0);
    const outBytes = totals.reduce((n, r) => n + num(r.outBytes), 0);
    let source: number | undefined;
    const outputs = new Map<string, OutputHealth>();
    for (const r of rows) {
      if (typeof r.output === 'string') {
        const [type, ...rest] = r.output.split(':');
        const id = rest.join(':') || type;
        const o = outputs.get(id) ?? { id, type, health: 0, backpressure: 0, blocked: 0 };
        o.health = Math.max(o.health, num(r.h));
        o.backpressure += num(r.bp);
        o.blocked += num(r.bl);
        outputs.set(id, o);
      }
      if (r.input === `cribl_http:${CRIBL_HTTP_ID}`) source = Math.max(source ?? 0, num(r.hi));
    }
    return { inRate: inBytes / span, outRate: outBytes / span, outputs: [...outputs.values()], source };
  }

  // ---- Stream: Cribl HTTP Source, Destinations, Routes, commit and deploy (shared/streamRouting.ts)

  private gp(group: string, rest: string): string {
    return `/m/${encodeURIComponent(group)}${rest}`;
  }

  /** A group's Source by id, or undefined when it doesn't exist. */
  async streamInput(group: string, id: string): Promise<Record<string, unknown> | undefined> {
    const res = await this.call(this.gp(group, `/system/inputs/${encodeURIComponent(id)}`));
    if (res.status === 404) return undefined;
    if (!res.ok) return toError(res);
    const item = (await res.json())?.items?.[0];
    if (!item) return undefined;
    const { status: _status, ...conf } = item as Record<string, unknown>;
    return conf;
  }

  /** Replaces a Source (Cribl removes omitted fields, so pass the whole object). */
  async saveStreamInput(group: string, input: Record<string, unknown>): Promise<void> {
    if (input.id !== CRIBL_HTTP_ID) throw new Error(`Refusing to change Source ${String(input.id)}: the app only turns on ${CRIBL_HTTP_ID}.`);
    const res = await this.call(this.gp(group, `/system/inputs/${encodeURIComponent(String(input.id))}`), {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    });
    if (!res.ok) return toError(res);
  }

  // ---- Stream Replay: Collectors (shared/collect.ts) ----

  /** The group's saved Collectors (saved jobs of type collection). */
  async savedCollectors(group: string): Promise<Array<{ id: string; type?: string; description?: string; output?: string }>> {
    const res = await this.call(this.gp(group, '/lib/jobs'));
    if (!res.ok) return toError(res);
    return ((await res.json())?.items ?? [])
      .filter((j: Record<string, unknown>) => j.type === 'collection')
      .map((j: { id: string; description?: string; collector?: { type?: string }; input?: { output?: string; sendToRoutes?: boolean } }) => ({
        id: j.id, type: j.collector?.type, description: j.description, output: j.input?.sendToRoutes === false ? j.input.output : undefined,
      }));
  }

  /** One saved Collector as Stream keeps it, or undefined when there is none by that id. Never stored by the app: it may carry the Collector's own auth. */
  async savedCollector(group: string, id: string): Promise<Record<string, unknown> | undefined> {
    const res = await this.call(this.gp(group, `/lib/jobs/${encodeURIComponent(id)}`));
    if (res.status === 404) return undefined;
    if (!res.ok) return toError(res);
    return (await res.json())?.items?.[0];
  }

  /** Saves a Collector: creates it, or updates the one with the same id. */
  async saveCollector(group: string, job: Record<string, unknown>, exists: boolean): Promise<void> {
    const init = { headers: { 'content-type': 'application/json' }, body: JSON.stringify(job) };
    const res = exists
      ? await this.call(this.gp(group, `/lib/jobs/${encodeURIComponent(String(job.id))}`), { method: 'PATCH', ...init })
      : await this.call(this.gp(group, '/lib/jobs'), { method: 'POST', ...init });
    if (!res.ok) return toError(res);
  }

  /** Runs a Collector job body (shared/collect.ts runBody); returns the job id. 429: the group's job limit is reached. */
  async runCollectJob(group: string, body: Record<string, unknown>): Promise<string> {
    const res = await this.call(this.gp(group, '/jobs'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) return toError(res);
    const id = (await res.json())?.items?.[0];
    if (typeof id !== 'string' || !id) throw new Error('Cribl Stream did not return a job id for the Collector run.');
    return id;
  }

  async collectJob(group: string, id: string): Promise<CollectJobInfo> {
    const res = await this.call(this.gp(group, `/jobs/${encodeURIComponent(id)}`));
    if (!res.ok) return toError(res);
    const j = (await res.json())?.items?.[0] ?? {};
    const stats = j.stats as Record<string, unknown> | undefined;
    const reason = j.status?.reason;
    return { state: String(j.status?.state ?? 'unknown'), tasks: stats?.tasks as CollectJobInfo['tasks'], ...readCollectStats(stats), reason: reason ? String(reason.message ?? reason) : undefined };
  }

  /** The first task errors of a Collector job, as text. */
  async collectJobErrors(group: string, id: string): Promise<string | undefined> {
    const res = await this.call(this.gp(group, `/jobs/${encodeURIComponent(id)}/errors`)).catch(() => undefined);
    if (!res?.ok) return undefined;
    return taskErrorText(await res.text());
  }

  /** A Worker Group's cloud and Workers, for the Collector setup guide (shared/collectSetup.ts). */
  async groupCloud(group: string): Promise<GroupCloud | undefined> {
    const [gr, wr] = await Promise.all([this.call('/products/stream/groups'), this.call('/master/workers')]);
    if (!gr.ok) return toError(gr);
    const g = ((await gr.json())?.items ?? []).find((x: Record<string, unknown>) => x.id === group) as Record<string, any> | undefined;
    if (!g) return undefined;
    const workers = wr.ok ? ((await wr.json())?.items ?? []).filter((w: Record<string, unknown>) => w.group === group && !w.disconnected && w.status !== 'shutting down').length : 0;
    return { provider: typeof g.cloud?.provider === 'string' ? g.cloud.provider : undefined, region: typeof g.cloud?.region === 'string' ? g.cloud.region : undefined, onPrem: g.onPrem === true, provisioned: typeof g.provisioned === 'boolean' ? g.provisioned : undefined, workers };
  }

  /** Cribl's AWS account and the workspace name, read from a Cribl-managed Worker's env (shared/collectSetup.ts). */
  async cloudIdentity(): Promise<CloudIdentity> {
    const res = await this.call('/master/workers');
    if (!res.ok) return toError(res);
    for (const w of ((await res.json())?.items ?? []) as Array<{ info?: { env?: Record<string, unknown> } }>) {
      const id = identityFromEnv(w.info?.env);
      if (id.account && id.workspace) return id;
    }
    return {};
  }

  /** A Worker Group's Event Breaker ruleset ids. */
  async streamBreakerRulesets(group: string): Promise<string[]> {
    return (await this.streamBreakers(group)).map((r) => r.id);
  }

  /** A Worker Group's Event Breaker rulesets with their rules (shared/breakers.ts). Read-only. */
  async streamBreakers(group: string): Promise<BreakerRuleset[]> {
    const res = await this.call(this.gp(group, '/lib/breakers'));
    if (!res.ok) return toError(res);
    return parseRulesets((await res.json())?.items);
  }

  /** One Event Breaker ruleset as saved (undefined when the group has none of that id). */
  async streamBreaker(group: string, id: string): Promise<Record<string, unknown> | undefined> {
    const res = await this.call(this.gp(group, `/lib/breakers/${encodeURIComponent(id)}`));
    if (res.status === 404) return undefined;
    if (!res.ok) return toError(res);
    return (await res.json())?.items?.[0];
  }

  // ---- Stream map and cleanup (1.3.93, shared/streamObjects.ts) ----

  /** Every saved job in a group, as Stream keeps it (Collectors and others). Read-only. */
  async streamJobs(group: string): Promise<Array<Record<string, unknown>>> {
    const res = await this.call(this.gp(group, '/lib/jobs'));
    if (!res.ok) return toError(res);
    return (await res.json())?.items ?? [];
  }

  /** Every Event Breaker ruleset in a group, as Stream keeps it. Read-only. */
  async streamBreakerConfs(group: string): Promise<Array<Record<string, unknown>>> {
    const res = await this.call(this.gp(group, '/lib/breakers'));
    if (!res.ok) return toError(res);
    return (await res.json())?.items ?? [];
  }

  /** Every Source in a group (without its status). Read-only. */
  async streamInputs(group: string): Promise<Array<Record<string, unknown>>> {
    const res = await this.call(this.gp(group, '/system/inputs'));
    if (!res.ok) return toError(res);
    return ((await res.json())?.items ?? []).map(({ status: _s, ...i }: Record<string, unknown>) => i);
  }

  /** Deletes one of the app's own saved Collectors (chunker_* only). Missing counts as deleted. */
  async deleteCollector(group: string, id: string): Promise<void> {
    assertAppId(id, 'Collector', 'delete');
    const res = await this.call(this.gp(group, `/lib/jobs/${encodeURIComponent(id)}`), { method: 'DELETE' });
    if (res.status === 404) return;
    if (!res.ok) return toError(res);
  }

  /** Deletes one of the app's own Event Breaker rulesets (chunker_* only). Missing counts as deleted. */
  async deleteBreaker(group: string, id: string): Promise<void> {
    assertAppId(id, 'Event Breaker ruleset', 'delete');
    const res = await this.call(this.gp(group, `/lib/breakers/${encodeURIComponent(id)}`), { method: 'DELETE' });
    if (res.status === 404) return;
    if (!res.ok) return toError(res);
  }

  /** Saves the app's own Event Breaker ruleset (1.3.92): creates it, or updates the one with the same id. Only `chunker_*` ids. */
  async saveBreaker(group: string, ruleset: Record<string, unknown>, exists: boolean): Promise<void> {
    assertAppId(ruleset.id, 'Event Breaker ruleset');
    const init = { headers: { 'content-type': 'application/json' }, body: JSON.stringify(ruleset) };
    const res = exists
      ? await this.call(this.gp(group, `/lib/breakers/${encodeURIComponent(String(ruleset.id))}`), { method: 'PATCH', ...init })
      : await this.call(this.gp(group, '/lib/breakers'), { method: 'POST', ...init });
    if (!res.ok) return toError(res);
  }

  /**
   * A live capture (POST /m/<group>/system/capture): a copy of the events passing one stage, for at
   * most `duration` seconds or `maxEvents` events. NDJSON back, read as it streams, so `signal` can end
   * it early and keep what came so far. Cribl reports a refused capture as an error line, which throws
   * here rather than reading as "no events". Read-only toward Stream.
   */
  async captureEvents(group: string, opts: { filter: string; level?: number; duration: number; maxEvents: number; signal?: AbortSignal }): Promise<Array<Record<string, unknown>>> {
    const out: Array<Record<string, unknown>> = [];
    const take = (line: string) => {
      if (!line.trim()) return;
      let v: unknown;
      try {
        v = JSON.parse(line);
      } catch {
        return;
      }
      if (!v || typeof v !== 'object' || Array.isArray(v)) return;
      const o = v as Record<string, unknown>;
      if (o.status === 'error' && typeof o.message === 'string' && !('_raw' in o)) throw new Error(`Stream refused the capture: ${o.message}`);
      out.push(o);
    };
    let res: Response;
    try {
      res = await this.call(this.gp(group, '/system/capture'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ filter: opts.filter, level: opts.level ?? 0, duration: opts.duration, maxEvents: opts.maxEvents, workerThreshold: 0 }), ...(opts.signal ? { signal: opts.signal } : {}) });
    } catch (e) {
      if (opts.signal?.aborted) return out;
      throw e;
    }
    if (!res.ok) return toError(res);
    const reader = res.body?.getReader?.();
    if (!reader) {
      for (const line of (await res.text()).split('\n')) take(line);
      return out;
    }
    const dec = new TextDecoder();
    let rest = '';
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        rest += dec.decode(value, { stream: true });
        const lines = rest.split('\n');
        rest = lines.pop() ?? '';
        lines.forEach(take);
      }
      take(rest + dec.decode());
    } catch (e) {
      if (!opts.signal?.aborted) throw e;
    }
    return out;
  }

  /**
   * Resumes a paused Collector job. Stream starts a Preview job paused (Jobs.ts sets `initialState:
   * paused` for run.mode 'preview'), so nothing is read until it is resumed; Stream's own Preview
   * starts the capture first and resumes the job then. POST is current, PATCH the older form.
   */
  async resumeCollectJob(group: string, id: string): Promise<number> {
    const path = this.gp(group, `/jobs/${encodeURIComponent(id)}/resume`);
    let res = await this.call(path, { method: 'POST' });
    if (res.status === 404 || res.status === 405) res = await this.call(path, { method: 'PATCH' });
    if (!res.ok) return toError(res);
    return res.status;
  }

  /**
   * The sample check (1.3.91, fixed 1.3.94): a Preview run of the Collector over [earliest, latest),
   * the way Stream's Run > Preview does it. Stream starts the job paused and sends nothing anywhere;
   * the app starts a capture of the job's events before any pipeline (`__inputId ==
   * 'collection:<job>'`, up to `duration` seconds, under the app's 30-second request limit), resumes
   * the job, watches it, and ends the capture early once the job has ended. Then it reads the job's
   * stats and errors and cancels it. `saved`: run the saved Collector by id; otherwise the inline body
   * without an id (an ad-hoc job, as Check access does). Nothing is saved, committed or deployed.
   * `onLog` gets each step as it happens (the panel's Debug log); the same lines are returned.
   */
  async sampleCollect(group: string, job: Record<string, unknown>, earliest: number, latest: number, opts: { saved?: boolean; maxEvents?: number; duration?: number; onLog?: (l: SampleLogLine) => void; sleep?: (ms: number) => Promise<void>; pollMs?: number; resumeAfterMs?: number; now?: () => number } = {}): Promise<SampleResult> {
    const maxEvents = opts.maxEvents ?? SAMPLE_EVENTS;
    const duration = opts.duration ?? SAMPLE_SECONDS;
    const now = opts.now ?? Date.now;
    const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const t0 = now();
    const log: SampleLogLine[] = [];
    const note = (step: string, text: string, level: SampleLogLine['level'] = 'info') => {
      const l = { ms: now() - t0, step, text, level };
      log.push(l);
      opts.onLog?.(l);
    };
    const body = runBody(job, {}, earliest, latest, 'preview');
    (body.run as Record<string, unknown>).capture = { duration, maxEvents, level: 0 };
    if (!opts.saved) delete body.id;
    if (needsLakeRuleset(job)) note('job', `The Lake Collector names no ruleset, so this run uses ${LAKE_RULESET} (Cribl's own NDJSON), which reads each event's _raw and _time.`);
    note('job', `POST /m/${group}/jobs ${JSON.stringify(maskSecrets(body))}`);
    let jobId: string;
    try {
      jobId = await this.runCollectJob(group, body);
    } catch (e) {
      note('job', `Stream refused the Preview run: ${e instanceof Error ? e.message : String(e)}`, 'error');
      throw Object.assign(e instanceof Error ? e : new Error(String(e)), { sampleLog: log });
    }
    note('job', `Job ${jobId} created (Stream starts a Preview job paused).`);
    let info: CollectJobInfo | undefined;
    let capturing = true;
    const ctl = typeof AbortController === 'function' ? new AbortController() : undefined;
    try {
      const filter = `__inputId=='collection:${jobId.replace(/['\\]/g, '')}'`;
      note('capture', `POST /m/${group}/system/capture ${JSON.stringify({ filter, level: 0, duration, maxEvents, workerThreshold: 0 })}`);
      const cap = this.captureEvents(group, { filter, level: 0, duration, maxEvents, signal: ctl?.signal }).finally(() => {
        capturing = false;
      });
      cap.catch(() => undefined);
      await sleep(opts.resumeAfterMs ?? 1_000);
      try {
        note('resume', `POST /m/${group}/jobs/${jobId}/resume: HTTP ${await this.resumeCollectJob(group, jobId)}`);
      } catch (e) {
        note('resume', `Couldn't resume the job: ${e instanceof Error ? e.message : String(e)}`, 'error');
      }
      // Watch the job while the capture runs; once it has ended, give the last events a moment, then stop.
      const watch = (async () => {
        let last = '';
        while (capturing) {
          await sleep(opts.pollMs ?? 2_000);
          if (!capturing) break;
          try {
            info = await this.collectJob(group, jobId);
          } catch {
            continue;
          }
          const line = jobLine(info);
          if (line !== last) note('status', line);
          last = line;
          if (['finished', 'failed', 'cancelled', 'orphaned'].includes(info.state)) {
            await sleep(1_000);
            ctl?.abort();
            break;
          }
        }
      })();
      const events = await cap;
      await watch;
      note('capture', `${events.length.toLocaleString('en-US')} event${events.length === 1 ? '' : 's'} captured${ctl?.signal.aborted ? ' (stopped when the job ended)' : ''}.`, events.length ? 'info' : 'warn');
      info = await this.collectJob(group, jobId).catch(() => info);
      if (info) note('status', jobLine(info));
      let errors: string | undefined;
      if (info && (info.state === 'failed' || (info.tasks?.failed ?? 0) > 0 || !events.length)) {
        errors = await this.collectJobErrors(group, jobId);
        if (errors) note('errors', errors, 'error');
        else if (!events.length) note('errors', 'The job reported no task errors.');
      }
      return { jobId, events, ...(info ? { job: info } : {}), ...(errors ? { errors } : {}), log };
    } finally {
      if (!info || !['finished', 'failed', 'cancelled', 'orphaned'].includes(info.state)) {
        const ok = await this.cancelCollectJob(group, jobId).catch(() => false);
        note('cancel', ok ? `Job ${jobId} cancelled.` : `Couldn't cancel job ${jobId}; Stream ends Preview jobs by themselves after 60 seconds.`, ok ? 'info' : 'warn');
      }
    }
  }

  /** Cribl Search's S3 datasets as Cribl returns them (bucket templates, paths, regions). */
  async searchS3Datasets(): Promise<Array<Record<string, unknown>>> {
    const res = await this.call(`/m/${SEARCH_GROUP}/search/datasets`);
    if (!res.ok) return toError(res);
    return (((await res.json())?.items ?? []) as Array<Record<string, unknown>>).filter((d) => d.type === 's3' && typeof d.id === 'string').sort((a, b) => String(a.id).localeCompare(String(b.id)));
  }

  /** A Search S3 dataset read into Collector settings. Only the provider's role ARN and External ID are kept: never keys. */
  async searchS3Source(dataset: Record<string, unknown>): Promise<SearchS3Source> {
    let provider: Record<string, unknown> | undefined;
    if (typeof dataset.provider === 'string' && dataset.provider) {
      const res = await this.call(`/m/${SEARCH_GROUP}/search/dataset-providers/${encodeURIComponent(dataset.provider)}`);
      if (res.ok) {
        const b = await res.json();
        const raw = (b?.items?.[0] ?? b) as Record<string, unknown>;
        provider = { awsAuthenticationMethod: raw.awsAuthenticationMethod, enableAssumeRole: raw.enableAssumeRole, assumeRoleArn: raw.assumeRoleArn, assumeRoleExternalId: raw.assumeRoleExternalId, region: raw.region };
      }
    }
    return searchS3Source(dataset, provider);
  }

  /**
   * Check access: a list-only run of a Collector over [earliest, latest), which discovers files and
   * collects nothing. `job` is the saved Collector (`saved: true`, run by its id), or the one the app
   * would save, sent inline without its id: live, Stream runs an id-less body as an ad-hoc job
   * (`<ts>.<n>.adhoc.<ts>_<rand>`) and refuses an unsaved id with 404 "Failed to find saved job".
   * Polls up to `waitMs`. Read-only toward Stream's config.
   */
  async checkCollectorAccess(group: string, job: Record<string, unknown>, earliest: number, latest: number, opts: { saved?: boolean; waitMs?: number; pollMs?: number; sleep?: (ms: number) => Promise<void>; now?: () => number } = {}): Promise<AccessCheck> {
    const now = opts.now ?? Date.now;
    const sleep = opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
    const ctx = { group, bucket: savedS3(job)?.bucket, roleArn: savedS3(job)?.roleArn };
    let id: string;
    try {
      const body = runBody(job, {}, earliest, latest, 'list');
      if (!opts.saved) delete body.id;
      id = await this.runCollectJob(group, body);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (e instanceof ApiError && (e.status === 404 || e.status === 400) && /find saved job|not found/i.test(msg)) return { state: 'unknown', at: now(), message: `Stream wouldn't run a Collector that isn't saved yet (${msg}). Start the run: the app saves it, and the first chunk shows whether the Workers can read the bucket.` };
      return { state: 'failed', at: now(), message: `Stream refused the list run: ${msg}`, advice: collectErrorAdvice(msg, ctx) };
    }
    const until = now() + (opts.waitMs ?? 90_000);
    for (;;) {
      const info = await this.collectJob(group, id);
      if (['finished', 'failed', 'cancelled', 'orphaned'].includes(info.state)) {
        const failed = info.state !== 'finished' || (info.tasks?.failed ?? 0) > 0;
        if (!failed) return { state: 'ok', at: now(), ...(info.discovered !== undefined ? { found: info.discovered } : {}) };
        const errors = await this.collectJobErrors(group, id);
        const msg = errors ?? info.reason ?? `The list run ${info.state}.`;
        return { state: 'failed', at: now(), message: msg, advice: collectErrorAdvice(msg, ctx) };
      }
      if (now() > until) {
        await this.cancelCollectJob(group, id);
        return { state: 'unknown', at: now(), message: 'The list run was still going after 90 seconds, so the app stopped it. Large prefixes take longer to list: a path with time tokens lists only the chunk\'s own folders.' };
      }
      await sleep(opts.pollMs ?? 2_000);
    }
  }

  async cancelCollectJob(group: string, id: string): Promise<boolean> {
    try {
      const res = await this.call(this.gp(group, `/jobs/${encodeURIComponent(id)}/cancel`), { method: 'POST' });
      return res.ok || res.status === 404 || res.status === 409;
    } catch {
      return false;
    }
  }

  async streamOutputs(group: string): Promise<Array<Record<string, unknown>>> {
    const res = await this.call(this.gp(group, '/system/outputs'));
    if (!res.ok) return toError(res);
    return ((await res.json())?.items ?? []).map(({ status: _s, ...o }: Record<string, unknown>) => o);
  }

  /** Creates a Destination, or replaces it when it already exists (idempotent setup). */
  async putStreamOutput(group: string, output: Record<string, unknown>): Promise<void> {
    const id = output.id;
    assertAppId(id, 'Destination');
    const init = { headers: { 'content-type': 'application/json' }, body: JSON.stringify(output) };
    const res = await this.call(this.gp(group, '/system/outputs'), { method: 'POST', ...init });
    if (res.ok) return;
    if (res.status !== 409 && res.status !== 400) return toError(res);
    const upd = await this.call(this.gp(group, `/system/outputs/${encodeURIComponent(id)}`), { method: 'PATCH', ...init });
    if (!upd.ok) return toError(upd);
  }

  /** Deletes one of the app's own Destinations (chunker_*, or chunker_* from before the rename). Missing counts as deleted. */
  async deleteStreamOutput(group: string, id: string): Promise<void> {
    assertAppId(id, 'Destination', 'delete');
    const res = await this.call(this.gp(group, `/system/outputs/${encodeURIComponent(id)}`), { method: 'DELETE' });
    if (res.status === 404) return;
    if (!res.ok) return toError(res);
  }

  /** Pipeline ids in a Worker Group, sorted, for the Route's Pipeline picker. */
  async streamPipelines(group: string): Promise<string[]> {
    const res = await this.call(this.gp(group, '/pipelines'));
    if (!res.ok) return toError(res);
    const items: { id?: unknown }[] = (await res.json())?.items ?? [];
    return items.map((p) => (typeof p.id === 'string' ? p.id : '')).filter(Boolean).sort();
  }

  async streamPipelineExists(group: string, id: string): Promise<boolean> {
    const res = await this.call(this.gp(group, `/pipelines/${encodeURIComponent(id)}`));
    if (res.status === 404) return false;
    if (!res.ok) return toError(res);
    return ((await res.json())?.items ?? []).length > 0;
  }

  async routesTable(group: string): Promise<RoutesTable> {
    const res = await this.call(this.gp(group, '/routes/default'));
    if (!res.ok) return toError(res);
    const t = (await res.json())?.items?.[0];
    if (!t || !Array.isArray(t.routes)) throw new ApiError(502, `Worker Group ${group} returned no Routing table.`);
    return t;
  }

  /** Replaces the whole Routing table (Cribl removes routes left out, so pass every route). */
  async saveRoutesTable(group: string, table: RoutesTable): Promise<void> {
    const res = await this.call(this.gp(group, '/routes/default'), {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(table),
    });
    if (!res.ok) return toError(res);
  }

  /** Uncommitted changes in a group's config. Undefined when versioning isn't available. */
  async versionStatus(group: string): Promise<GitStatus | undefined> {
    const res = await this.call(this.gp(group, '/version/status'));
    if (res.status === 404 || res.status === 501) return undefined;
    if (!res.ok) return toError(res);
    return (await res.json())?.items?.[0];
  }

    /**
   * Config files in the group's commits that are newer than `commit` (the version the group runs):
   * other people's committed but undeployed changes, which a deploy would make live too.
   * Cribl's /version/files?commit=X lists the files of commit X itself (a tree of path segments),
   * so this walks the group's log (GET /m/<group>/version, newest first, only commits that touch
   * the group) down to the deployed commit. When the deployed commit doesn't touch the group, the
   * Leader log (GET /version) gives its date and every newer group commit counts. Undefined when
   * the log can't be read (older Leaders), so callers say they couldn't check.
   */
  async filesChangedSince(group: string, commit: string): Promise<string[] | undefined> {
    const log = await this.versionLog(this.gp(group, `/version?count=${CHANGED_LOG_WINDOW}`));
    if (!log) return undefined;
    let at = log.findIndex((c) => sameCommit(c.hash, commit));
    if (at < 0) {
      const leader = await this.versionLog(`/version?count=${CHANGED_LOG_WINDOW * 2}`).catch(() => undefined);
      const dep = leader?.find((c) => sameCommit(c.hash, commit));
      const depAt = dep && gitDate(dep.date);
      if (depAt === undefined) return undefined;
      at = log.findIndex((c) => (gitDate(c.date) ?? Infinity) <= depAt);
      if (at < 0) at = log.length;
    }
    const newer = log.slice(0, at).slice(0, MAX_CHANGED_COMMITS);
    const files = await Promise.all(newer.map((c) => this.commitFilesOf(group, c.hash)));
    return [...new Set(files.flat())].sort();
  }

  /**
   * Commits only the given files in the group (effective config), when the user presses Commit and
   * deploy on the run page after reviewing them. Leader-level commit with the group named in the
   * body, as Cribl's own Terraform provider does (Cribl refuses `effective` without `group`).
   * Returns the commit id, or undefined when there was nothing to commit.
   */
  async commitFiles(group: string, files: string[], message: string): Promise<string | undefined> {
    if (!files.length) throw new Error('No files to commit.');
    const body = JSON.stringify({ message, group, effective: true, files });
    let res = await this.call('/version/commit', { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    // Older Leaders: the group-scoped path.
    if (res.status === 404 || res.status === 405) res = await this.call(this.gp(group, '/version/commit'), { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    if (!res.ok) return toError(res);
    const c = (await res.json())?.items?.[0]?.commit;
    return typeof c === 'string' && c ? c : undefined;
  }

  /** Deploys a commit to a Stream Worker Group (POST; the older PATCH forms as a fallback). */
  async deployGroup(group: string, version: string): Promise<void> {
    const path = `/products/stream/groups/${encodeURIComponent(group)}/deploy`;
    const init = { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ version }) };
    const res = await this.call(path, { method: 'POST', ...init });
    if (res.ok) return;
    if (res.status !== 404 && res.status !== 405) return toError(res);
    const old = await this.call(path, { method: 'PATCH', ...init });
    if (old.ok) return;
    if (old.status !== 404 && old.status !== 405) return toError(old);
    const legacy = await this.call(`/master/groups/${encodeURIComponent(group)}/deploy`, { method: 'PATCH', ...init });
    if (!legacy.ok) return toError(legacy);
  }

  /**
   * The uncommitted changes to one config file, against the last commit (GET /m/<group>/version/diff
   * ?filename=, Cribl's `git diff HEAD -- file`), as lines starting with +, - or a space. Undefined
   * when Cribl doesn't offer it.
   */
  async versionDiff(group: string, file: string): Promise<string[] | undefined> {
    const res = await this.call(this.gp(group, `/version/diff?commit=HEAD&diffLineLimit=400&filename=${encodeURIComponent(file)}`));
    if (res.status === 404 || res.status === 501) return undefined;
    if (!res.ok) return toError(res);
    return diffLines((await res.json())?.items?.[0]?.diffJson);
  }

  /** The files one commit changed in a group (GET /m/<group>/version/files?commit=<hash>). */
  async commitFilesOf(group: string, commit: string): Promise<string[]> {
    const res = await this.call(this.gp(group, `/version/files?commit=${encodeURIComponent(commit)}`));
    if (!res.ok) return toError(res);
    return filePaths((await res.json())?.items?.[0]?.items);
  }

  /** A git log from GET /version (Leader) or /m/<group>/version: [{hash, date}], newest first. */
  private async versionLog(path: string): Promise<{ hash: string; date?: string }[] | undefined> {
    const res = await this.call(path);
    if (res.status === 404 || res.status === 501) return undefined;
    if (!res.ok) return toError(res);
    const items: unknown = (await res.json())?.items;
    if (!Array.isArray(items)) return undefined;
    return items
      .map((c) => ({ hash: String((c as { hash?: unknown })?.hash ?? ''), date: (c as { date?: string })?.date }))
      .filter((c) => c.hash);
  }

  /** The config version a group runs. */
  async groupConfigVersion(group: string): Promise<string | undefined> {
    const res = await this.call(`/products/stream/groups/${encodeURIComponent(group)}/configVersion`);
    if (res.status === 404) return undefined;
    if (!res.ok) return toError(res);
    const v = (await res.json())?.items?.[0];
    return typeof v === 'string' ? v : undefined;
  }

  // ---- Notification targets and saved searches (run alerts, shared/notify.ts) --------------------

  /** Every notification target (all types; pickableTargets filters them). Empty when none exist. */
  async notificationTargets(): Promise<Array<{ id: string; type: string }>> {
    const res = await this.call('/notification-targets');
    if (res.status === 404) return [];
    if (!res.ok) return toError(res);
    const items: Array<Record<string, unknown>> = (await res.json())?.items ?? [];
    return items.filter((t) => t.id).map((t) => ({ id: String(t.id), type: String(t.type ?? '') }));
  }

  /** Creates a notification target. Throws when Cribl refuses it; 409 means the ID is taken. */
  async createNotificationTarget(body: Record<string, unknown>): Promise<void> {
    const res = await this.call('/notification-targets', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.status === 409) throw new ApiError(409, `A notification target named ${String(body.id)} already exists.`);
    if (!res.ok) return toError(res);
  }

  /** A saved search, or undefined when it doesn't exist. Includes its notifications under
   * schedule.notifications.items. */
  async getSavedSearch(id: string): Promise<{ id: string; schedule?: { notifications?: { items?: StoredNotification[] } } } | undefined> {
    const res = await this.call(`/m/${SEARCH_GROUP}/search/saved/${encodeURIComponent(id)}`);
    if (res.status === 404) return undefined;
    if (!res.ok) return toError(res);
    const body = await res.json();
    return (body?.items ?? [body])[0];
  }

  /** Ids of the saved searches in Search, optionally only those starting with a prefix. */
  async listSavedSearchIds(prefix = ''): Promise<string[]> {
    const res = await this.call(`/m/${SEARCH_GROUP}/search/saved`);
    if (!res.ok) return toError(res);
    const body = await res.json();
    return ((body?.items ?? []) as { id?: unknown }[]).map((s) => String(s.id ?? '')).filter((id) => id && id.startsWith(prefix));
  }

  /** Deletes one of the app's own alert saved searches (refuses any other id). Gone already is fine. */
  async deleteSavedSearch(id: string): Promise<void> {
    if (!isAlertSearchId(id)) throw new Error(`Refusing to delete saved search ${id}: the app deletes only its own alert searches (${APP_PREFIX}alert_…).`);
    const res = await this.call(`/m/${SEARCH_GROUP}/search/saved/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (res.status === 404) return;
    if (!res.ok) return toError(res);
  }

  /** Creates a saved search. Returns false if it already existed. */
  async createSavedSearch(body: { id: string } & Record<string, unknown>): Promise<boolean> {
    const res = await this.call(`/m/${SEARCH_GROUP}/search/saved`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.status === 409) return false;
    if (!res.ok) return toError(res);
    return true;
  }

  /** Adds a notification to a saved search. Returns false if one with that id already existed. */
  async createSavedSearchNotification(savedId: string, body: { id: string } & Record<string, unknown>): Promise<boolean> {
    const res = await this.call(`/m/${SEARCH_GROUP}/search/saved/${encodeURIComponent(savedId)}/notifications`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.status === 409) return false;
    if (!res.ok) return toError(res);
    return true;
  }

  /**
   * Sends Cribl's test message through a notification target, like Test Target in Cribl
   * (POST /notification-targets/:id/test). For email targets Cribl sends right away and answers
   * with the delivery error when it fails, so this is how to check a target can deliver.
   */
  async testNotificationTarget(id: string, testEmails: string): Promise<void> {
    const res = await this.call(`/notification-targets/${encodeURIComponent(id)}/test`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ testEmails }),
    });
    if (!res.ok) return toError(res);
  }

  /** Cribl System Message (the notification bell): POST /system/messages. */
  async postSystemMessage(msg: SystemMessage): Promise<void> {
    const res = await this.call('/system/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(msg),
    });
    if (!res.ok) return toError(res);
  }

  // ---- Lake datasets -----------------------------------------------------------------------------

  private datasets(lakeId: string, suffix = ''): string {
    return `/products/lake/lakes/${encodeURIComponent(lakeId)}/datasets${suffix}`;
  }

  /** Creates the dataset. Returns false if it already existed (safe to call again). */
  /**
   * Creates a Lake dataset. `searchVersion` sets `searchConfig.searchVersion`; leaving it out lets
   * Cribl pick its default (v1). Cribl answers 403 to v2 when Search v2 is not licensed or enabled.
   */
  async createDataset(lakeId: string, id: string, retentionDays: number, description: string, searchVersion?: LakeSearchVersion, layout?: LakeLayout): Promise<boolean> {
    return (await this.createLakeDataset(lakeId, id, retentionDays, description, searchVersion, layout)).created;
  }

  /**
   * createDataset, saying whether Cribl took the layout. `layout` adds `format` and `acceleratedFields`
   * (Lake Partitions). When Cribl answers 400 to a body with a layout, the dataset is created again
   * without it, so the run still goes ahead, and `layoutRefused` carries Cribl's reason.
   */
  async createLakeDataset(lakeId: string, id: string, retentionDays: number, description: string, searchVersion?: LakeSearchVersion, layout?: LakeLayout): Promise<{ created: boolean; layoutRefused?: string }> {
    const extras: Record<string, unknown> = {};
    if (layout?.format) extras.format = layout.format;
    if (layout?.partitions?.length) extras.acceleratedFields = layout.partitions.slice(0, 3);
    const post = (withLayout: boolean) => this.call(this.datasets(lakeId), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id, retentionPeriodInDays: retentionDays, description, ...(searchVersion ? { searchConfig: { searchVersion } } : {}), ...(withLayout ? extras : {}) }),
    });
    let res = await post(true);
    let layoutRefused: string | undefined;
    if (res.status === 400 && Object.keys(extras).length) {
      layoutRefused = (await res.text().catch(() => '')).slice(0, 300) || 'HTTP 400';
      res = await post(false);
    }
    const done = (created: boolean) => ({ created, ...(layoutRefused ? { layoutRefused } : {}) });
    if (res.status === 409) return done(false);
    if (res.status === 403 && searchVersion === 'v2') {
      const body = await res.text().catch(() => '');
      if (/v2|licen/i.test(body)) {
        throw new Error(`Cribl refused a Search v2 dataset (it needs an Enterprise license with Search v2 turned on). Start the run again with dataset type v1. ${body.slice(0, 200)}`.trim());
      }
      throw new Error(`HTTP 403 Forbidden: ${body.slice(0, 300)}`);
    }
    if (!res.ok) return toError(res);
    return done(true);
  }

  async deleteDataset(lakeId: string, id: string): Promise<void> {
    const res = await this.call(this.datasets(lakeId, `/${encodeURIComponent(id)}`), { method: 'DELETE' });
    if (res.status === 404) return;
    if (!res.ok) return toError(res);
  }

  async listDatasets(lakeId: string): Promise<LakeDataset[]> {
    const res = await this.call(this.datasets(lakeId));
    if (!res.ok) return toError(res);
    const items: Array<Record<string, unknown>> = (await res.json())?.items ?? [];
    return items
      .filter((d) => d.id)
      .map((d) => ({
        id: String(d.id),
        description: typeof d.description === 'string' ? d.description : undefined,
        retentionDays: typeof d.retentionPeriodInDays === 'number' ? d.retentionPeriodInDays : undefined,
        deletionStartedAt:
          typeof d.deletionStartedAt === 'number' && d.deletionStartedAt > 0 ? d.deletionStartedAt : undefined,
      }));
  }
  // ---- Lakehouse engines ------------------------------------------------------------------------

  /** Cribl Search's limits, with dynamic concurrency's live cap (shared/searchCapacity.ts). */
  async searchLimits(): Promise<SearchLimits | undefined> {
    const res = await this.call(`/m/${SEARCH_GROUP}/system/search-limits`);
    if (!res.ok) return toError(res);
    const body = await res.json();
    const item = Array.isArray(body?.items) ? body.items[0] : body;
    return item && typeof item === 'object' ? (item as SearchLimits) : undefined;
  }

  /**
   * The workspace's limit on app backend calls a minute per installation (Settings > Global > App
   * Platform > Leader requests limit): GET /system/settings/conf → `apps.appBackendMaxCallbacksPerInstallation`
   * (live 2026-12-15: 100). Undefined when it isn't there.
   */
  async appCallLimit(): Promise<number | undefined> {
    const res = await this.call('/system/settings/conf');
    if (!res.ok) return toError(res);
    const body = (await res.json()) as { items?: Array<{ apps?: { appBackendMaxCallbacksPerInstallation?: unknown } }>; apps?: { appBackendMaxCallbacksPerInstallation?: unknown } };
    const v = (body.items?.[0] ?? body).apps?.appBackendMaxCallbacksPerInstallation;
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : undefined;
  }

  /** The Leader's CPU count (GET /system/info), which percentage search limits are shares of. */
  async leaderCpus(): Promise<number | undefined> {
    const res = await this.call('/system/info');
    if (!res.ok) return toError(res);
    return cpusOf(await res.json());
  }

  /** Usage Groups visible to the caller (all of them for a Search Admin, else only their own). */
  async listUsageGroups(): Promise<UsageGroup[]> {
    const res = await this.call(`/m/${SEARCH_GROUP}/search/usage-groups`);
    if (!res.ok) return toError(res);
    const items: UsageGroup[] = (await res.json())?.items ?? [];
    return items.filter((g) => g && typeof g.id === 'string').map((g) => ({ ...g, rules: g.rules ?? {} }));
  }

  /** Replaces a Usage Group (the endpoint takes the complete group). Needs Search Admin. */
  async updateUsageGroup(g: UsageGroup): Promise<UsageGroup | undefined> {
    const res = await this.call(`/m/${SEARCH_GROUP}/search/usage-groups/${encodeURIComponent(g.id)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(g),
    });
    if (!res.ok) return toError(res);
    return (await res.json().catch(() => undefined))?.items?.[0];
  }

  /** Every lakehouse engine, with its size and status (provisioning, ready, failed, …). */
  async listEngines(): Promise<LakehouseEngine[]> {
    const res = await this.call(`/m/${SEARCH_GROUP}/search/local_search/engines`);
    if (!res.ok) return toError(res);
    const items: Array<Record<string, unknown>> = (await res.json())?.items ?? [];
    return items.filter((e) => typeof e.id === 'string' && e.id).map(toEngine).sort((a, b) => a.id.localeCompare(b.id));
  }

  async getEngine(id: string): Promise<LakehouseEngine | undefined> {
    const res = await this.call(`/m/${SEARCH_GROUP}/search/local_search/engines/${encodeURIComponent(id)}`);
    if (res.status === 404) return undefined;
    if (!res.ok) return toError(res);
    const item = (await res.json())?.items?.[0];
    return item ? toEngine(item) : undefined;
  }

  /** Starts provisioning an engine. Returns false if one with that ID already exists. Billed by size. */
  async createEngine(id: string, tierSize: string, description: string): Promise<boolean> {
    const res = await this.call(`/m/${SEARCH_GROUP}/search/local_search/engines`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id, tierSize, description }),
    });
    if (res.status === 409) return false;
    if (!res.ok) {
      // Cribl answers 400 rather than 409 for some duplicates.
      const text = await res.clone().text().catch(() => '');
      if (res.status === 400 && /already exists/i.test(text)) return false;
      return toError(res);
    }
    return true;
  }

  /** Creates a Lakehouse (Search) dataset on `engine`. Returns false if it already exists. */
  async createSearchDataset(id: string, engine: string, retentionDays: number, description: string): Promise<boolean> {
    const res = await this.call(`/m/${SEARCH_GROUP}/search/datasets`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id, provider: 'lakehouse', type: 'cribl_search', engine, retentionPeriod: retentionDays, description }),
    });
    if (res.status === 409) return false;
    if (!res.ok) {
      const text = await res.clone().text().catch(() => '');
      if (res.status === 400 && /already exists/i.test(text)) return false;
      return toError(res);
    }
    return true;
  }

  // ---- Search datasets and Dataset Intelligence ----------------------------------------------------

  /** Every Search dataset the caller can read, with Dataset Intelligence status where available. */
  async searchDatasets(): Promise<SearchDataset[]> {
    const [res, views] = await Promise.all([this.call(`/m/${SEARCH_GROUP}/search/datasets?datasetIntelligence=1`), this.datasetViews()]);
    if (!res.ok) return toError(res);
    const items: Array<Record<string, unknown>> = (await res.json())?.items ?? [];
    const datasets = items
      .filter((d) => typeof d.id === 'string' && d.id && !isEdgeDataset(d))
      .map((d) => {
        const type = typeof d.type === 'string' ? d.type : undefined;
        return {
          id: String(d.id),
          type,
          provider: typeof d.provider === 'string' ? d.provider : undefined,
          description: typeof d.description === 'string' ? d.description : undefined,
          lakehouse: !!type && LAKEHOUSE_TYPES.test(type),
          migratable: !!type && MIGRATABLE_TYPES.test(type),
          intelligenceEnabled: typeof d.intelligenceEnabled === 'boolean' ? d.intelligenceEnabled : undefined,
          engine: typeof d.engine === 'string' ? d.engine : undefined,
          path: typeof d.path === 'string' && d.path ? d.path : undefined,
          bucket: typeof d.bucket === 'string' && d.bucket ? d.bucket : undefined,
          enabledEndpoints: Array.isArray(d.enabledEndpoints) ? (d.enabledEndpoints as unknown[]).map(String) : undefined,
          searchVersion: typeof d.searchVersion === 'string' ? d.searchVersion : undefined,
          ...(typeof d.minEventTime === 'number' ? { minEventTime: d.minEventTime } : {}),
          ...(typeof d.maxEventTime === 'number' ? { maxEventTime: d.maxEventTime } : {}),
          ...(typeof d.totalEventCount === 'number' ? { totalEventCount: d.totalEventCount } : {}),
        } as SearchDataset;
      });
    const ids = new Set(datasets.map((d) => d.id));
    return [...datasets, ...views.filter((v) => !ids.has(v.id))].sort((a, b) => a.id.localeCompare(b.id));
  }

  /**
   * Dataset views (1.3.63), as datasets of type DATASET_VIEW_TYPE. Cribl lists them apart from datasets,
   * at search/dataset/views. Where the feature is off (404) or the caller can't read them, there are none.
   */
  async datasetViews(): Promise<SearchDataset[]> {
    let res: Response;
    try {
      res = await this.call(`/m/${SEARCH_GROUP}/search/dataset/views`);
    } catch {
      return [];
    }
    if (!res.ok) return [];
    const body = await res.json().catch(() => undefined);
    const items: Array<Record<string, unknown>> = Array.isArray(body?.items) ? body.items : [];
    return items
      .filter((v) => typeof v.id === 'string' && v.id)
      .map((v) => ({
        id: String(v.id),
        type: DATASET_VIEW_TYPE,
        description: typeof v.description === 'string' && v.description ? v.description : undefined,
        lakehouse: false,
        migratable: false,
        view: true,
        query: typeof v.query === 'string' ? v.query : '',
      }));
  }

  /** A Generic HTTP API provider's endpoints (shared/httpProvider.ts), or undefined if Cribl has none by that id. */
  async httpProvider(id: string): Promise<HttpProvider | undefined> {
    const res = await this.call(`/m/${SEARCH_GROUP}/search/dataset-providers/${encodeURIComponent(id)}`);
    if (res.status === 404) return undefined;
    if (!res.ok) return toError(res);
    const body = await res.json();
    return readProvider(body?.items?.[0] ?? body);
  }

  /**
   * Creates a Generic HTTP API provider (Connect to Splunk, shared/splunkSetup.ts), or updates it when
   * `update` is set (PATCH takes a partial provider). Only the app's own provider ids are written.
   */
  async saveHttpProvider(body: { id: string } & Record<string, unknown>, update: boolean): Promise<void> {
    if (!body.id.startsWith(APP_PREFIX)) throw new Error(`Refusing to write provider ${body.id}: the app only writes its own (${APP_PREFIX}*).`);
    const path = `/m/${SEARCH_GROUP}/search/dataset-providers${update ? `/${encodeURIComponent(body.id)}` : ''}`;
    const res = await this.call(path, { method: update ? 'PATCH' : 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) return toError(res);
  }

  /** Creates a Generic HTTP API dataset on a provider. Returns false if it already exists. */
  async createHttpDataset(body: { id: string; provider: string } & Record<string, unknown>): Promise<boolean> {
    if (!body.id.startsWith(APP_PREFIX)) throw new Error(`Refusing to create dataset ${body.id}: the app only creates its own (${APP_PREFIX}*).`);
    const res = await this.call(`/m/${SEARCH_GROUP}/search/datasets`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (res.status === 409) return false;
    if (!res.ok) {
      const text = await res.clone().text().catch(() => '');
      if (res.status === 400 && /already exists/i.test(text)) return false;
      return toError(res);
    }
    return true;
  }

  // ---- Event size (1.3.103, shared/eventSize.ts) ------------------------------------------------

  /** A Search dataset's raw config (paths and their datatypes, breaker rulesets); undefined when it isn't one (a view, a 404). */
  async searchDatasetConfig(id: string): Promise<Record<string, unknown> | undefined> {
    const res = await this.call(`/m/${SEARCH_GROUP}/search/datasets/${encodeURIComponent(id)}`);
    if (res.status === 404) return undefined;
    if (!res.ok) return toError(res);
    const item = (await res.json())?.items?.[0];
    return item && typeof item === 'object' ? item : undefined;
  }

  /** Cribl Search's datatypes (v2), Cribl's own and custom ones. Read-only. */
  async searchDatatypes(): Promise<Record<string, unknown>[]> {
    const res = await this.call(`/m/${SEARCH_GROUP}/search/datatypes`);
    if (!res.ok) return toError(res);
    return (await res.json())?.items ?? [];
  }

  /** The Search group's v1 rulesets. Read-only. */
  async searchRulesets(): Promise<Record<string, unknown>[]> {
    const res = await this.call(`/m/${SEARCH_GROUP}/lib/breakers`);
    if (!res.ok) return toError(res);
    return (await res.json())?.items ?? [];
  }

  /**
   * Raises the Max Event Bytes of a custom datatype, keeping everything else as it is. Only on the
   * user's confirmed press of Raise the limit (shared/eventSize.ts). Cribl's own datatypes can't be
   * changed: use copySearchDatatype.
   */
  async setDatatypeMaxBytes(id: string, bytes: number): Promise<void> {
    const all = await this.searchDatatypes();
    const dt = all.find((d) => d.id === id);
    if (!dt) throw new Error(`Datatype ${id} wasn't found in Cribl Search.`);
    if (dt.lib !== 'custom') throw new Error(`${id} is one of Cribl's datatypes and can't be changed; a copy is made instead.`);
    const res = await this.call(`/m/${SEARCH_GROUP}/search/datatypes/${encodeURIComponent(id)}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...dt, maxEventBytes: bytes }) });
    if (!res.ok) return toError(res);
  }

  /** Copies one of Cribl's datatypes as a custom one (`copy`) with a higher Max Event Bytes, or raises the copy if it exists. */
  async copySearchDatatype(id: string, copy: string, bytes: number): Promise<void> {
    const all = await this.searchDatatypes();
    if (all.some((d) => d.id === copy)) return this.setDatatypeMaxBytes(copy, bytes);
    const dt = all.find((d) => d.id === id);
    if (!dt) throw new Error(`Datatype ${id} wasn't found in Cribl Search.`);
    const body = { ...dt, id: copy, lib: 'custom', maxEventBytes: bytes, description: `Copy of ${id} with Max Event Bytes ${bytes}, made by Chunker` };
    const res = await this.call(`/m/${SEARCH_GROUP}/search/datatypes`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) return toError(res);
  }

  /** Points every path filter of a dataset that uses datatype `from` at `to`; nothing else changes. */
  async repointDatasetDatatype(datasetId: string, from: string, to: string): Promise<void> {
    const ds = await this.searchDatasetConfig(datasetId);
    if (!ds) throw new Error(`Dataset ${datasetId} wasn't found in Cribl Search.`);
    const paths = (Array.isArray(ds.paths) ? ds.paths : []).map((p: Record<string, unknown>) => ({
      ...p,
      ...(Array.isArray(p.filters) ? { filters: (p.filters as Record<string, unknown>[]).map((f) => (f.dataTypeId === from ? { ...f, dataTypeId: to } : f)) } : {}),
    }));
    const res = await this.call(`/m/${SEARCH_GROUP}/search/datasets/${encodeURIComponent(datasetId)}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...ds, paths }) });
    if (!res.ok) return toError(res);
  }

  /** Deletes a Search (Lakehouse) dataset with all of its data. Cannot be undone. */
  async deleteSearchDataset(id: string): Promise<void> {
    const res = await this.call(`/m/${SEARCH_GROUP}/search/datasets/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (res.status === 404) return;
    if (!res.ok) return toError(res);
  }

  // ---- Billy (Cribl AI Copilot); see shared/billy.ts ---------------------------------------------

  /** Plain English to KQL with Billy's KQL assistant. */
  async billyKql(prompt: string, datasets: string[], currentQuery: string, fields: string[], appId: string, signal?: AbortSignal): Promise<string> {
    const res = await this.call('/ai/q/kql', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', 'x-context': xContext(appId) },
      body: JSON.stringify(kqlRequest(prompt, datasets, currentQuery, fields)),
      signal,
    });
    if (!res.ok) return toError(res);
    return cleanKql(replyText(await res.text()));
  }

  /** One conversation turn with a Billy chat agent. Returns the assistant's text. */
  async billyChat(agent: string, messages: ChatMessage[], sessionId: string, appId: string, signal?: AbortSignal): Promise<string> {
    const res = await this.call(`/ai/q/agents/${encodeURIComponent(agent)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, application/x-ndjson, text/event-stream', 'x-context': xContext(appId) },
      body: JSON.stringify(agentRequest(messages, sessionId, newUuid())),
      signal,
    });
    if (!res.ok) return toError(res);
    return replyText(await res.text());
  }

  /**
   * Billy with the app's tools as native tools (shared/agent/native.ts): posts the request and
   * returns the open NDJSON response, so the caller can read it as it streams.
   */
  async billyAgent(agent: string, body: unknown, appId: string, signal?: AbortSignal): Promise<Response> {
    const res = await this.call(`/ai/q/agents/${encodeURIComponent(agent)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/x-ndjson, application/json', 'x-context': xContext(appId) },
      body: JSON.stringify(body),
      signal,
    });
    if (!res.ok) return toError(res);
    return res;
  }

  private intelligence(datasetId: string): string {
    return `/ai/settings/dataset-intelligence/${encodeURIComponent(datasetId)}`;
  }

  /** The Dataset Intelligence file, or undefined when none has been generated. */
  async getIntelligence(datasetId: string): Promise<DatasetIntelligence | undefined> {
    const res = await this.call(this.intelligence(datasetId));
    if (res.status === 404) return undefined;
    if (!res.ok) return toError(res);
    const b = await res.json();
    return { status: b?.status ?? 'processing', content: b?.content, failureReason: b?.failureReason };
  }

  /** Starts the Dataset Intelligence agent (about 2-3 minutes). Returns false when a run is already in progress. */
  async enableIntelligence(datasetId: string): Promise<boolean> {
    const res = await this.call(this.intelligence(datasetId), { method: 'POST' });
    if (res.status === 409) return false;
    if (!res.ok) return toError(res);
    return true;
  }

  /** Removes the Dataset Intelligence file (turns it off). */
  async disableIntelligence(datasetId: string): Promise<void> {
    const res = await this.call(this.intelligence(datasetId), { method: 'DELETE' });
    if (!res.ok && res.status !== 404) return toError(res);
  }

}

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
const CHANGED_LOG_WINDOW = 100;
/** At most this many undeployed commits are opened to list their files. */
const MAX_CHANGED_COMMITS = 25;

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
