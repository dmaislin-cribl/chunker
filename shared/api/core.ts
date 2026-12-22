// Types, errors and response parsers of the Cribl REST client (1.3.109: moved out of shared/api.ts,
// which re-exports them).

import { type CollectJobInfo } from '../stream/collect.js';
import { numText } from '../text.js';
import { quiet } from '../app/bestEffort.js';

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
  if (i.discovered !== undefined) parts.push(`${numText(i.discovered)} files found`);
  if (i.bytes !== undefined) parts.push(`${numText(i.bytes)} bytes read`);
  if (i.events !== undefined) parts.push(`${numText(i.events)} events`);
  if (i.filtered) parts.push(`${numText(i.filtered)} of ${numText(i.read ?? i.filtered)} read dropped by the time range`);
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

export function toEngine(e: Record<string, unknown>): LakehouseEngine {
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
   * tokens such as `${region}` and `${_time:%Y%m%d}` (shared/sources/partitions.ts reads it). */
  path?: string;
  /** Federated datasets: the bucket or container. */
  bucket?: string;
  /** Generic HTTP API datasets: which of the provider's endpoints the dataset calls. */
  enabledEndpoints?: string[];
  /** "v2" runs on Search v2 compute, which Cribl starts on demand (shared/plan/compute.ts). */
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
  /** Lakehouse datasets (1.3.141): the fields accelerated today (`acceleratedFields[].id`). */
  acceleratedFields?: string[];
  /** Searches of the dataset in the last 30 days, when Cribl reports it (`searchCount30d`). */
  searchCount30d?: number;
  /** Lakehouse datasets (1.3.137): days kept (`retentionPeriod`). */
  retentionDays?: number;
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

export const LAKEHOUSE_TYPES = /^(cribl_search|cribl_local)$/i;
export const MIGRATABLE_TYPES = /^(cribl_lake|s3|aws_s3|s3_.*|cribl_lake_.*)$/i;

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

export async function toError(res: Response): Promise<never> {
  const text = await res.text().catch(quiet('api/core', ''));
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

export const ms = (v: unknown): number | undefined => (typeof v === 'number' && v > 0 ? v : undefined);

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

export function trimAwsLink(m: string): string {
  return m.replace(/\.?\s*Go to https:\/\/\S+ for complete details, or call the GetRequestAuthorizationDetails API with the following authorization id: (\S+)/, ' (AWS authorization id $1)').trim();
}
