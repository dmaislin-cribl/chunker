// In-memory stand-in for the Cribl REST endpoints the app uses: search jobs, Lake datasets and the
// app KV store. Jobs advance one status per poll so tests can step the engine deterministically.
// Used by the tests (tests/fakeCribl.ts re-exports it) and by preview mode (src/lib/preview.ts).

import { collectorPath, hasPathTime } from './collectExtent.js';
import { processesFor } from './groupScale.js';
export interface JobPlan {
  /** How long Cribl says it ran, reported as timeStarted/timeCompleted in the job list once it ends. */
  ranMs?: number;
  /** Polls before the job reaches its final status. */
  polls?: number;
  final?: 'completed' | 'failed' | 'canceled';
  count?: number;
  sent?: number;
  dropped?: number;
  reason?: string;
  /** Events a failed attempt writes before failing (export runs). */
  partial?: number;
  /** A delivery from the Lake cache (shared/deliver.ts). */
  delivery?: boolean;
  /** Running-job metrics: 'moving' counters grow with every status poll, 'stuck' ones never change. */
  progress?: 'moving' | 'stuck';
  /** Status polls that report 'queued' (waiting in the Cribl Search queue) before it runs. */
  queuedPolls?: number;
  /** Rows the job's results return (for example a Splunk sid or job status from a Generic HTTP dataset). */
  rows?: Record<string, unknown>[];
  /** Status polls that report Cribl provisioning compute (pendingComputeNodeStatuses) before it runs. */
  provisioningPolls?: number;
  /** The job fails because Cribl couldn't provision compute (errorStateConfig category compute_provisioning_error). */
  provisionFail?: boolean;
}

export interface FakeJob {
  id: string;
  query: string;
  earliest: number;
  latest: number;
  polls: number;
  plan: JobPlan;
  status: string;
  canceled?: boolean;
  /** When it was made (ms), reported as timeCreated / timeStarted like Cribl (1.3.108). */
  createdAt?: number;
}

type Planner = (job: Omit<FakeJob, 'plan' | 'status' | 'polls'>, nth: number) => JobPlan;

/**
 * Every Stream write the app must never make: changing or deleting a Destination or Route it didn't
 * create, changing another Route's content or order, or changing a Source other than in_cribl_http.
 * The fake records them here and refuses them; tests/setup.ts fails any test that left one.
 */
export const GUARD_VIOLATIONS: string[] = [];

const APP_ID = /^chunker_./;
const otherRoutes = (t: { routes?: Record<string, any>[] }) => JSON.stringify((t.routes ?? []).filter((r) => !APP_ID.test(String(r.id))));

export interface FakeStreamGroup {
  inputs: Map<string, Record<string, any>>;
  outputs: Map<string, Record<string, any>>;
  pipelines: Set<string>;
  routes: { id: string; routes: Record<string, any>[]; groups?: unknown; comments?: unknown };
  /** Uncommitted files (paths relative to the config root). */
  pending: Set<string>;
  commits: Array<{ commit: string; files: string[]; message: string; effective?: boolean; at?: number }>;
  commitSeq: number;
  deploys: Array<{ version: string; method: string }>;
  deployed: string;
  /** The version the group started on (the oldest entry in its log). */
  initial: string;
  previous: string;
  /** configVersion keeps reporting the previous version for this many polls after a deploy. */
  deployLag: number;
  lagPolls: number;
  /** Stream Replay: saved jobs (Collectors) and Collector job runs. */
  savedJobs: Map<string, Record<string, any>>;
  collectRuns: Map<string, FakeCollectRun>;
}

/** A made-up 12-digit AWS account for Cribl's Workers in the fake. */
export const FAKE_CRIBL_ACCOUNT = '111111111111';

export interface FakeCollectRun {
  id: string;
  body: Record<string, any>;
  polls: number;
  state: string;
  /** Preview jobs start paused (live, Jobs.ts); a capture waits here until the job is resumed or ends. */
  waiters?: Array<() => void>;
  plan: { polls: number; final: 'finished' | 'failed'; failedTasks?: number; events: number; bytes: number; discovered?: number; error?: string };
}

/**
 * What a preview Collector run captures by default: CloudTrail-shaped files (path or dataset with
 * "cloudtrail") come back one record per event when a picked ruleset has a JSON Array rule on Records
 * whose condition matches the path, else as one event per file holding the Records array; anything
 * else comes back as short JSON lines.
 */
export function sampleEvents(body: Record<string, any>, rulesets: FakeCribl['breakerRulesets']): Array<Record<string, unknown>> {
  const conf = body.collector?.conf ?? {};
  const source = `s3://${conf.bucket ?? 'bucket'}${conf.path ?? '/'}`;
  const picked: string[] = Array.isArray(body.input?.breakerRulesets) ? body.input.breakerRulesets : [];
  const records = Array.from({ length: 6 }, (_, i) => ({ eventVersion: '1.08', eventTime: `2026-12-18T10:0${i}:00Z`, eventSource: 's3.amazonaws.com', eventName: i % 2 ? 'GetObject' : 'PutObject', awsRegion: 'us-east-1', sourceIPAddress: `10.0.0.${i + 1}` }));
  if (!/cloudtrail/i.test(`${source} ${conf.dataset ?? ''} ${body.id ?? ''}`)) return Array.from({ length: 5 }, (_, i) => ({ _raw: JSON.stringify({ n: i, msg: `line ${i}` }), _time: 1_766_052_000 + i, source, __isBroken: false }));
  const splits = picked.some((id) => {
    const r = rulesets.find((x) => (typeof x === 'string' ? x : x.id) === id);
    const rules = typeof r === 'string' || !r ? [] : r.rules ?? [];
    return rules.some((x) => x.type === 'json_array' && x.jsonArrayField === 'Records' && (!x.condition || x.condition === 'true' || (/^\/(.+)\/\.test\(source\)$/.exec(String(x.condition)) && new RegExp(/^\/(.+)\//.exec(String(x.condition))![1]).test(`${source}CloudTrail/`))));
  });
  if (splits) return records.map((r) => ({ _raw: JSON.stringify(r), _time: Date.parse(r.eventTime) / 1000, source: `${source}AWSLogs/1/CloudTrail/f.json.gz`, __isBroken: false }));
  const whole = JSON.stringify({ Records: records });
  return [{ _raw: whole, _time: 1_766_052_000, source, __isBroken: false }];
}

export function newStreamGroup(): FakeStreamGroup {
  return {
    inputs: new Map([['in_cribl_http', { id: 'in_cribl_http', type: 'cribl_http', disabled: false, host: '0.0.0.0', port: 10200, sendToRoutes: true, tls: { disabled: false } }]]),
    outputs: new Map([
      ['default', { id: 'default', type: 'default', defaultId: 'devnull' }],
      ['devnull', { id: 'devnull', type: 'devnull' }],
      ['splunk_hec', { id: 'splunk_hec', type: 'splunk_hec' }],
      ['s3_archive', { id: 's3_archive', type: 's3' }],
    ]),
    pipelines: new Set(['main', 'passthru', 'devnull']),
    routes: {
      id: 'default',
      routes: [
        { id: 'r_fw', name: 'firewall', filter: "sourcetype=='pan'", pipeline: 'main', output: 's3_archive', final: true },
        { id: 'default', name: 'default', filter: 'true', pipeline: 'main', output: 'default', final: true },
      ],
      groups: { g1: { name: 'Group one' } },
      comments: [{ id: 'c1', comment: 'keep me' }],
    },
    pending: new Set(),
    commits: [],
    commitSeq: 0,
    deploys: [],
    deployed: '1cce210',
    initial: '1cce210',
    previous: '1cce210',
    deployLag: 0,
    lagPolls: 0,
    savedJobs: new Map([['Windows', { id: 'Windows', type: 'collection', ttl: '4h', collector: { type: 'cribl_lake', conf: { storageLocationId: 'cribl_lake', dataset: 'windows_xml' }, destructive: false }, input: { type: 'collection', sendToRoutes: true }, history: [{ id: 'old' }] }]]),
    collectRuns: new Map(),
  };
}

/** A commit of the app's own Collector (and, 1.3.92, its Event Breaker ruleset) only (Stream Replay), which the engine may commit and deploy. */
const onlyJobs = (files: unknown) => Array.isArray(files) && files.length > 0 && files.every((f) => /\/(jobs|breakers)\.yml$/.test(String(f)));
/** 1.3.93: Stream cleanup and Put back commit by themselves (Settings or a press on the Stream map), only the app's config files. */
const isCleanupCommit = (b: { files?: unknown; message?: unknown }) => /^Chunker: (clean up|put back) /.test(String(b.message ?? '')) && Array.isArray(b.files) && b.files.length > 0 && b.files.every((f) => /\/(jobs|breakers|outputs)\.yml$|\/pipelines\/route\.yml$/.test(String(f)));
/** 1.3.116: a Stream Replay landing in Lake also commits the app's Lake Destination (outputs.yml), named in the message. */
const isLandingCommit = (b: { files?: unknown; message?: unknown }) => /^Chunker: .*Lake Destination chunker_lake_\S+ for Stream Replay run /.test(String(b.message ?? '')) && Array.isArray(b.files) && b.files.length > 0 && b.files.every((f) => /\/(jobs|breakers|outputs)\.yml$/.test(String(f)));
const engineMayCommit = (b: { files?: unknown; message?: unknown }) => onlyJobs(b.files) || isCleanupCommit(b) || isLandingCommit(b);

export class FakeCribl {
  /** Orders commits across groups, for the git log dates. */
  private clock = 0;

  /** A group's git log like Cribl's GET /m/<group>/version: newest first, ending at the initial version. */
  private groupLog(g: FakeStreamGroup) {
    const entry = (hash: string, at: number) => ({ hash, date: gitLogDate(at), message: '', refs: '', body: '' });
    return [...[...g.commits].reverse().map((c) => entry(c.commit, c.at ?? 0)), entry(`${g.initial}${'0'.repeat(33)}`, 0)];
  }

  /**
   * What a person does in Stream: commit the group's pending files (or only `files`) and deploy
   * that commit. Returns the commit, or undefined when nothing was pending (nothing deployed).
   */
  userCommitAndDeploy(group = 'default', files?: string[], message = 'by hand in Stream', deploy = true): string | undefined {
    const g = this.stream.get(group)!;
    const before = g.commits.length;
    this.commitIn(g, { files, message, effective: true });
    if (g.commits.length === before) return undefined;
    const c = g.commits.at(-1)!;
    if (deploy) this.userDeploy(group, c.commit);
    return c.commit;
  }

  /** A person deploys a commit to the group in Stream. */
  userDeploy(group: string, version: string): void {
    const g = this.stream.get(group)!;
    g.deploys.push({ version, method: 'user' });
    g.deployed = version;
    g.lagPolls = g.deployLag;
  }

  /** A commit in one Stream group: only the named files that are pending (all pending if none named). */
  private commitIn(g: FakeStreamGroup, b: { files?: string[]; message?: string; effective?: boolean }): Response {
    const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { 'content-type': 'application/json' } });
    const files: string[] = b.files ?? [...g.pending];
    // Like Cribl's git: a path that is neither a config file nor changed fails the whole commit.
    const bad = files.find((f) => !g.pending.has(f) && !/^groups\/[^/]+\/local\/cribl\/(pipelines\/route\.yml|outputs\.yml|inputs\.yml|jobs\.yml|pipelines\/[^/]+\/conf\.yml)$/.test(f));
    if (bad) return new Response(JSON.stringify({ status: 'error', message: `fatal: pathspec '${bad}' did not match any files` }), { status: 500, headers: { 'content-type': 'application/json' } });
    const touched = files.filter((f) => g.pending.has(f));
    if (!touched.length) return json({ count: 1, items: [{ commit: '', files: {} }] });
    touched.forEach((f) => g.pending.delete(f));
    const commit = `${(++g.commitSeq).toString(16).padStart(7, '0')}${'a'.repeat(33)}`;
    g.commits.push({ commit, files: touched, message: b.message ?? '', effective: b.effective, at: ++this.clock });
    return json({ count: 1, items: [{ commit, files: { modified: touched } }] });
  }
  jobs = new Map<string, FakeJob>();
  kv = new Map<string, string>();
  datasets = new Map<string, { id: string; rows: Map<string, number> }>();
  /** The POST body each Lake dataset was created with. */
  datasetBodies = new Map<string, Record<string, any>>();
  /** Lake datasets whose deletion is in progress (listed with deletionStartedAt). */
  deletingDatasets = new Set<string>();
  /** Answer 403 to Search v2 Lake datasets, like an org without Search v2. */
  refuseV2 = false;
  /** A person pressed Commit and deploy on the run page (after review): commits and deploys are allowed. */
  userApproved = false;
  /** Refuse job creation for queries matching this, as Cribl does for a KQL syntax error (HTTP 400). */
  refuseQuery?: RegExp;
  /** Refuse job creation for queries matching this as Cribl does when the caller can't read any dataset (HTTP 500). */
  denyDatasets?: RegExp;
  /** Answer 400 to Lake datasets created with a format or Lake Partitions (acceleratedFields). */
  refuseLakeLayout = false;
  calls: string[] = [];
  /** Respond 429 to the next N job creations. */
  throttleNext = 0;
  /** 1.3.99: the next N job creates are refused with 403, as Cribl Search did live while under strain. */
  forbidNext = 0;
  /** Body of that 403 (live: a bare Forbidden, or the dataset-permission error). */
  forbidMessage = 'Forbidden';
  /** Stream Replay: 429 to the next N Collector runs; how each Collector run goes. */
  collectThrottleNext = 0;
  collectSeq = 0;
  collectPlanner?: (body: Record<string, any>) => FakeCollectRun['plan'];
  /** Stream Replay: an AWS error every Collector run (list or run) of a matching body fails with. */
  collectAccessError?: (body: Record<string, any>) => string | undefined;
  /** Search dataset providers by id (S3 ones for the Collector guide); preview adds its own. */
  searchProviders = new Map<string, Record<string, unknown>>();
  /** Files a list-only Collector run finds. */
  collectListFound = 12;
  /** 1.3.120: the times (epoch seconds) of the files a list run from the epoch finds through a path with time tokens (All time); default one a day for the last 30 days. */
  collectFileTimes?: number[];
  private listFound(b: { run: { earliest: number; latest: number } } & Record<string, unknown>): number {
    if (b.run.earliest !== 0 || !hasPathTime(collectorPath(b))) return this.collectListFound;
    const day = 86_400;
    const start = Math.floor((Date.now() / 1000 - 30 * day) / day) * day;
    return (this.collectFileTimes ?? Array.from({ length: 31 }, (_, i) => start + i * day)).filter((t) => t >= b.run.earliest && t < b.run.latest).length;
  }
  /** Event Breaker rulesets in every Worker Group (live default has these among others). */
  breakerRulesets: Array<string | { id: string; description?: string; rules?: Array<Record<string, unknown>> }> = [
    { id: 'Cribl Search', rules: [{ name: 'Cribl Search', type: 'json', condition: 'true' }] },
    // As the live AWS Ruleset (Cribl.Cloud, 2026-12-18): CloudTrail is a JSON Array on Records for sources with CloudTrail in them.
    { id: 'AWS Ruleset', description: 'AWS', rules: [
      { name: 'AWS CloudTrail', type: 'json_array', condition: '/CloudTrail/.test(source)', jsonArrayField: 'Records', maxEventBytes: 51200 },
      { name: 'AWS VPC Flow', type: 'regex', condition: "sourcetype=='aws:vpcflow'" },
      { name: 'AWS ALB', type: 'regex', condition: "sourcetype=='aws:alb'" },
      { name: 'AWS Cloudfront Web', type: 'header', condition: "sourcetype=='aws:cloudfront:web'" },
    ] },
    { id: 'CSV Ruleset', rules: [{ name: 'CSV', type: 'csv', condition: 'true' }] },
  ];
  /** The sample check: the events a capture returns for a preview Collector run (default: from the path and rulesets, see `sampleEvents`). */
  captureFor?: (body: Record<string, any>) => Array<Record<string, unknown>>;
  /** Capture requests seen, for tests. */
  captures: Array<Record<string, unknown>> = [];
  /** Stream Replay: each group's Workers and load (shared/streamLoad.ts). `pressure` lists Destination
   * ids that report backpressure; `metricsStatus` answers the metrics query with that status instead. */
  /** Each group's cloud (`cloud.provider` in /products/stream/groups); aws unless set. */
  groupCloudProvider: Record<string, string> = {};
  /** 1.3.127: each group's estimatedIngestRate (default 1024), changed by PATCH /products/stream/groups/:id. */
  groupRates: Record<string, number> = { default: 1024 };
  /** Every group PATCH the app sent, in order. */
  groupPatches: Array<{ group: string; rate: number; at: number }> = [];
  /** Reads of /master/workers before a resized group's Workers match its new size (live: minutes). */
  scaleDelayReads = 2;
  /** A resize in progress: the Workers change after `reads` more reads. */
  private scaling: Record<string, { rate: number; reads: number }> = {};
  /** Job limits per group (GET …/system/job-limits items[0]); unset keys take Cribl's defaults. */
  jobLimitsConf: Record<string, Record<string, unknown>> = { default: { concurrentJobLimit: 10, concurrentTaskLimit: 2 } };
  streamWorkers: Record<string, Array<{ processes: number; arm: boolean; status?: string }>> = { default: [{ processes: 3, arm: true }, { processes: 3, arm: true }], prod: [{ processes: 4, arm: false }] };
  streamLoad: Record<string, { inBytes: number; outBytes: number; pressure: string[]; sourceHealth?: number }> = { default: { inBytes: 1.5e9, outBytes: 1.5e9, pressure: [] } };
  metricsStatus?: number;
  /** Lake: how many verify polls a newly exported count stays invisible for (data settling). */
  seq = 0;
  planner: Planner = () => ({ polls: 1, final: 'completed', count: 10 });
  /** Search history entries from outside the app (people, dashboards, scheduled searches). */
  otherJobs: Record<string, unknown>[] = [];
  /** Per-job /status calls and batched list-by-id calls, so tests can see which the engine used. */
  /** GET /system/settings/conf's `apps.appBackendMaxCallbacksPerInstallation` (1.3.59); unset answers 404. */
  appCallLimit?: number;
  /** Backend callbacks a minute before 429, like Cribl's limiter (unset: no limit). Counted per clock minute. */
  callbackLimit?: number;
  private callbackMinute = { minute: -1, n: 0 };
  statusPolls = 0;
  listPolls = 0;

  /** What /status (or the list by id) reports for a job, moving it on as polls do. */
  private advance(job: FakeJob): { status: string; pendingComputeNodeStatuses?: { countCold: number; countWarm: number } } {
    if (job.status === 'running' && !job.canceled && (job.plan.provisioningPolls ?? 0) > 0) {
      job.plan.provisioningPolls!--;
      return { status: 'running', pendingComputeNodeStatuses: { countCold: job.plan.provisioningPolls! > 0 ? 1 : 0, countWarm: 1 } };
    }
    if (job.status === 'running' && !job.canceled && (job.plan.queuedPolls ?? 0) > 0) {
      job.plan.queuedPolls!--;
      return { status: 'queued' };
    }
    if (job.status === 'running' && !job.canceled) {
      if (job.polls >= (job.plan.polls ?? 0)) this.finish(job);
      else job.polls++;
    }
    return { status: job.status };
  }

  private completionInfoOf(job: FakeJob): string | undefined {
    return job.plan.provisionFail ? undefined : job.canceled && job.status === 'completed' ? 'User canceled execution' : job.plan.reason;
  }

  /** Search capacity (1.3.57): what GET search-limits, /system/info and usage-groups answer; unset answers 404. */
  searchLimits?: Record<string, unknown>;
  leaderCpus?: number;
  usageGroups?: Array<Record<string, unknown>>;
  /** Search datatypes (GET /search/datatypes): a few of Cribl's own. */
  searchDatatypeList: Record<string, unknown>[] = ['cloudtrail_event', 'aws_vpc_v2', 'aws_alb_accesslog', 'aws_elb_accesslog', 'aws_cloudfront_accesslog', 'generic_ndjson', 'generic_csv', 'cribl_lake_parquet'].map((id) => ({ id, lib: 'cribl', description: `${id} (Cribl)` }));
  /** Ids of Search datasets PATCHed (1.3.116: widened for a landing). */
  datasetPatches: string[] = [];
  /** Search datasets returned by GET /search/datasets. */
  searchDatasetList: Record<string, unknown>[] = [];
  /** Dataset views returned by GET /search/dataset/views; undefined answers 404 (the feature is off). */
  datasetViewList?: Record<string, unknown>[];
  intelligence = new Map<string, { status: string; content?: string }>();
  /** Lakehouse engines: a new one reports `provisioning` for `engineProvisionPolls` GETs, then `ready`. */
  engines = new Map<string, { id: string; tierSize: string; status: string; polls: number }>();
  engineProvisionPolls = 2;
  /** Notification targets (GET /notification-targets), saved searches and their notifications. */
  notificationTargetList: Array<{ id: string; type: string }> = [];
  saved = new Map<string, Record<string, any>>();
  createdTargets: Record<string, any>[] = [];
  notifications = new Map<string, Record<string, any>>();
  /** Test emails sent through POST /notification-targets/:id/test, and an error to answer with. */
  testEmails: { id: string; to: string }[] = [];
  testEmailError?: string;
  /** System Messages posted (POST /system/messages). */
  systemMessages: Record<string, unknown>[] = [];
  /** Cribl's notifications.log, for the alert confirm search (shared/alertConfirm.ts): every alert
   * notification fires unless `notificationsSilent`; `disabledTargets` log Cribl's "is disabled" warning;
   * `internalLogsDenied` fails the search like a principal that can't read cribl_internal_logs. */
  notificationsSilent = false;
  disabledTargets: string[] = [];
  internalLogsDenied?: string;

  private notificationLog(query: string): JobPlan {
    if (this.internalLogsDenied) return { polls: 1, final: 'failed', reason: this.internalLogsDenied };
    const saved = query.match(/channel startswith "([^"]+)__"/)?.[1] ?? '';
    const rows: Record<string, unknown>[] = [];
    if (!this.notificationsSilent) {
      for (const n of this.notifications.values()) {
        if (n.conf?.savedQueryId === saved && !this.disabledTargets.some((t) => (n.targets ?? []).includes(t))) rows.push({ channel: n.id, message: n.conf?.message ?? '', n: 1, at: Date.now() / 1000 });
      }
    }
    for (const t of this.disabledTargets) rows.push({ channel: `output:${t}`, message: `Email target ${t} is disabled, its notifications will not be sent`, n: 1, at: Date.now() / 1000 });
    return { polls: 1, final: 'completed', rows };
  }

  maxConcurrentRunning = 0;
  /** Runs right after the app saves a Routing table: a test can play another writer here. */
  afterRoutesPatch?: (g: FakeStreamGroup, group: string) => void;
  /** Stream config per Worker Group (Sources, Destinations, Pipelines, Routing table, Git). */
  stream = new Map<string, FakeStreamGroup>([['default', newStreamGroup()]]);
  /** Fail the next N Stream config calls whose "METHOD path" matches, with this status. */
  streamFail: Array<{ match: RegExp; status: number; times?: number }> = [];
  /** Delivery searches matching one of these fail once each (the pattern is then removed), after
   * writing `partial` events. */
  failDeliveries: Array<{ match: RegExp; partial?: number; reason?: string }> = [];
  /** Fields of the events an export wrote, as a resume's sample search sees them (1.3.75). */
  writtenFields: Record<string, unknown> = { message: 'x' };

  private isDelivery(q: string) {
    return /^(set [^;]+; )?cribl dataset="[^"]+" \| where sc_try in \([^)]*\) \| project-away sc_run, sc_try \|/.test(q);
  }

  private cacheCount(q: string): number {
    const m = q.match(/cribl dataset="([^"]+)" \| where sc_try in \(([^)]*)\)/);
    if (!m) return 0;
    const ds = this.datasets.get(m[1]);
    return [...m[2].matchAll(/"([^"]+)"/g)].reduce((n, x) => n + (ds?.rows.get(x[1]) ?? 0), 0);
  }

  running(): number {
    return [...this.jobs.values()].filter((j) => j.status === 'running' && !this.isMeta(j)).length;
  }

  /** Why a Stream write breaks the app's rules (see GUARD_VIOLATIONS), or undefined when it's fine. */
  private guard(g: FakeStreamGroup, method: string, rest: string, body: string | undefined): string | undefined {
    if (method === 'GET') return undefined;
    const parsed = (): Record<string, any> => JSON.parse(body ?? '{}');
    const im = rest.match(/^\/system\/inputs\/([^/]+)$/);
    if (im && decodeURIComponent(im[1]) !== 'in_cribl_http') return 'changed a Source other than in_cribl_http';
    if (im && (parsed().disabled !== false || Object.keys(parsed()).length < Object.keys(g.inputs.get('in_cribl_http') ?? {}).length)) return 'changed in_cribl_http beyond turning it on';
    if (rest === '/system/outputs' && method === 'POST' && !APP_ID.test(String(parsed().id))) return `created Destination ${parsed().id}`;
    const om = rest.match(/^\/system\/outputs\/([^/]+)$/);
    if (om && !APP_ID.test(decodeURIComponent(om[1]))) return `${method === 'DELETE' ? 'deleted' : 'changed'} Destination ${decodeURIComponent(om[1])}`;
    if (rest === '/routes/default' && method === 'PATCH' && otherRoutes(parsed()) !== otherRoutes(g.routes)) return "changed another Route's content or order";
    // Stream Replay: the app saves only its own Collectors (chunker_…), and never with keys.
    const lj = rest === '/lib/jobs' ? String(parsed().id) : rest.match(/^\/lib\/jobs\/([^/]+)$/)?.[1];
    if (lj !== undefined && method !== 'GET' && !String(decodeURIComponent(lj)).startsWith('chunker_')) return `changed Collector ${lj}`;
    if (lj !== undefined && /secret|accessKey|awsApiKey/i.test(body ?? '')) return 'saved a Collector with credentials';
    return undefined;
  }

  private isMeta(j: FakeJob) {
    return j.query.startsWith('cribl dataset=') && !this.isDelivery(j.query);
  }

  fetch = async (input: string, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(input, 'https://leader.test');
    const path = url.pathname.replace(/^\/api\/v1/, '');
    const method = (init.method ?? 'GET').toUpperCase();
    this.calls.push(`${method} ${path}${url.search}`);
    if (this.callbackLimit !== undefined) {
      const minute = Math.floor(Date.now() / 60_000);
      if (this.callbackMinute.minute !== minute) this.callbackMinute = { minute, n: 0 };
      if (++this.callbackMinute.n > this.callbackLimit) return new Response(JSON.stringify({ message: 'Too many app backend callbacks' }), { status: 429, headers: { 'content-type': 'application/json', 'retry-after': '30' } });
    }
    const body = typeof init.body === 'string' ? init.body : undefined;
    const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });

    // ---- Search capacity (live shapes, 2026-12-15)
    if (path === '/m/default_search/system/search-limits' && method === 'GET') return this.searchLimits ? json({ items: [this.searchLimits], count: 1 }) : json({ message: 'Not found' }, 404);
    if (path === '/system/settings/conf' && method === 'GET') return this.appCallLimit ? json({ items: [{ apps: { enabled: true, appBackendMaxCallbacksPerInstallation: this.appCallLimit } }], count: 1 }) : json({ message: 'Not found' }, 404);
    if (path === '/system/info' && method === 'GET') return this.leaderCpus ? json({ items: [{ cpus: Array.from({ length: this.leaderCpus }, () => ({ model: 'cpu' })) }], count: 1 }) : json({ message: 'Not found' }, 404);
    if (path === '/m/default_search/search/usage-groups' && method === 'GET' && this.usageGroups) return json({ items: this.usageGroups, count: this.usageGroups.length });

    // ---- KV
    if (path === '/kvstore/keys' && method === 'POST') {
      const { prefix } = JSON.parse(body ?? '{}');
      return json([...this.kv.keys()].filter((k) => k.startsWith(prefix)));
    }
    if (path.startsWith('/kvstore/')) {
      const key = decodeURIComponent(path.slice('/kvstore/'.length));
      // Cribl's KV store answers 400 for a key outside [A-Za-z0-9/_.-] (seen live, 1.3.56).
      if (!/^[A-Za-z0-9/_.-]+$/.test(key)) return json({ message: 'Invalid key' }, 400);
      if (method === 'GET') return this.kv.has(key) ? new Response(this.kv.get(key)) : new Response('', { status: 404 });
      if (method === 'PUT') {
        // Cribl's limit for one value: MAX_KV_VALUE_SIZE, 100 KiB; bigger is HTTP 413 (1.3.82).
        if (new TextEncoder().encode(body ?? '').length > 100 * 1024) return new Response('request entity too large', { status: 413 });
        this.kv.set(key, body ?? '');
        return new Response(null, { status: 204 });
      }
      if (method === 'DELETE') {
        this.kv.delete(key);
        return new Response(null, { status: 204 });
      }
    }

    // ---- Search jobs
    const jobsBase = '/m/default_search/search/jobs';
    if (path === jobsBase && method === 'GET') {
      // Search history: this app's jobs plus otherJobs (searches from outside the app), newest first.
      const ids = url.searchParams.getAll('id');
      if (ids.length) {
        // Batched status (1.3.58): the full list filtered by id, advancing each job as /status does.
        this.listPolls++;
        const items = ids.flatMap((id) => {
          const job = this.jobs.get(id);
          if (job) {
            const st = this.advance(job);
            return [{ id: job.id, query: job.query, user: 'chunker', appId: 'chunker', ...st, completionInfo: this.completionInfoOf(job), ...(job.plan.ranMs !== undefined && st.status !== 'running' ? { timeStarted: 1_000, timeCompleted: 1_000 + job.plan.ranMs } : {}) }];
          }
          return this.otherJobs.filter((o) => o.id === id);
        });
        return json({ items, count: items.length });
      }
      const mine = [...this.jobs.values()].map((j) => ({ id: j.id, query: j.query, status: j.status, user: 'chunker', appId: 'chunker' }));
      return json({ items: [...this.otherJobs, ...mine.reverse()], count: this.otherJobs.length + mine.length });
    }
    if (path === jobsBase && method === 'POST') {
      if (this.throttleNext > 0) {
        this.throttleNext--;
        return json({ message: 'Too many searches' }, 429);
      }
      if (this.forbidNext > 0) {
        this.forbidNext--;
        return json({ message: this.forbidMessage }, 403);
      }
      const req = JSON.parse(body ?? '{}');
      if (this.refuseQuery?.test(req.query ?? '')) {
        return json({ message: "mismatched input '(' expecting ')'; token: (; line: 1 column: 137", name: 'KustoError', line: 1, column: 137 }, 400);
      }
      if (this.denyDatasets?.test(req.query ?? '')) {
        return json({ message: 'All the datasets addressed in this query are disallowed by permissions' }, 500);
      }
      const id = `job${++this.seq}`;
      const base = { id, query: req.query, earliest: req.earliest, latest: req.latest };
      let plan: JobPlan = this.isMeta(base as FakeJob) ? { polls: 0, final: 'completed' as const } : this.planner(base, this.seq);
      if (/^dataset="cribl_internal_logs" .*its notifications will not be sent/.test(req.query ?? '')) plan = this.notificationLog(req.query);
      if (this.isDelivery(req.query)) {
        const f = this.failDeliveries.findIndex((x) => x.match.test(req.query));
        const count = this.cacheCount(req.query);
        if (f >= 0) {
          const [fail] = this.failDeliveries.splice(f, 1);
          plan = { polls: 1, final: 'failed', partial: fail.partial ?? 0, reason: fail.reason ?? 'Destination unavailable', delivery: true };
        } else plan = { polls: 1, final: 'completed', count, delivery: true };
      }
      this.jobs.set(id, { ...base, plan, polls: 0, status: 'running', createdAt: Date.now() });
      this.maxConcurrentRunning = Math.max(this.maxConcurrentRunning, this.running());
      return json({ items: [{ id }] });
    }
    const m = path.match(/^\/m\/default_search\/search\/jobs\/([^/]+)(\/[a-z]+)?$/);
    if (m) {
      const jid = decodeURIComponent(m[1]);
      const job = this.jobs.get(jid);
      const sub = m[2] ?? '';
      if (!job) {
        // A search from outside the app (otherJobs): cancel and delete it like Cribl does.
        const o = this.otherJobs.find((j) => j.id === jid);
        if (!o) return json({ message: 'not found' }, 404);
        if (sub === '/cancel') { if (o.status === 'running' || o.status === 'queued') o.status = 'canceled'; return new Response(null, { status: 200 }); }
        if (sub === '/status') return json({ items: [{ status: o.status }] });
        if (sub === '' && method === 'DELETE') {
          if (o.status === 'running') return json({ message: `Cannot delete search job ${jid} while it is running. Cancel the job first, then delete it.` }, 409);
          this.otherJobs = this.otherJobs.filter((j) => j !== o);
          return json({ items: [o] });
        }
        if (sub === '') return json({ items: [o] });
        return json({ metrics: {} });
      }
      if (sub === '' && method === 'DELETE') {
        if (job.status === 'running') return json({ message: `Cannot delete search job ${jid} while it is running. Cancel the job first, then delete it.` }, 409);
        this.jobs.delete(jid);
        return json({ items: [{ id: jid }] });
      }
      if (sub === '/status') {
        this.statusPolls++;
        const st = this.advance(job);
        return st.pendingComputeNodeStatuses ? json(st) : json({ items: [st] });
      }
      if (sub === '/cancel') {
        this.cancelInSearch(job.id);
        return new Response(null, { status: 200 });
      }
      if (sub === '/metrics') {
        if (job.status === 'running' && job.plan.progress) {
          const n = job.plan.progress === 'moving' ? 1000 * (job.polls + 1) : 500;
          return json({ metrics: { totalMetrics: { eventsIn: n, bytesIn: n * 200, eventsOut: n / 2 }, sendMetrics: { eventsOut: 0 } } });
        }
        if (job.plan.sent === undefined) return json({ metrics: {} });
        return json({ metrics: { sendMetrics: { eventsOut: job.plan.sent, droppedEvents: job.plan.dropped ?? 0 } } });
      }
      if (sub === '/results') return new Response(this.results(job));
      if (sub === '') return json({ items: [{ id: job.id, query: job.query, status: job.status, ...(job.createdAt ? { timeCreated: job.createdAt, timeStarted: job.createdAt } : {}), user: 'chunker', appId: 'chunker', completionInfo: this.completionInfoOf(job), ...(job.plan.provisionFail ? { errorStateConfig: { coordinated: true, errors: [{ category: 'cpe_cold_start_timeout', message: 'Cold start timed out waiting for instance' }] } } : {}) }] });
    }

    // ---- Lake datasets
    const dm = path.match(/^\/products\/lake\/lakes\/([^/]+)\/datasets(?:\/([^/]+))?$/);
    if (dm) {
      const id = dm[2] && decodeURIComponent(dm[2]);
      if (!id && method === 'POST') {
        const req = JSON.parse(body ?? '{}');
        if (this.datasets.has(req.id)) return json({ message: 'exists' }, 409);
        if (this.refuseV2 && req.searchConfig?.searchVersion === 'v2') {
          return json({ status: 'error', message: 'Search v2 is not enabled or licensed for this organization' }, 403);
        }
        if (this.refuseLakeLayout && (req.format || req.acceleratedFields)) return json({ status: 'error', message: 'should NOT have additional properties' }, 400);
        this.datasets.set(req.id, { id: req.id, rows: new Map() });
        this.datasetBodies.set(req.id, req);
        return json({ items: [{ id: req.id }] });
      }
      if (!id && method === 'GET') {
        const live = [...this.datasets.keys()].map((k) => ({ id: k }));
        const deleting = [...this.deletingDatasets].map((k) => ({ id: k, deletionStartedAt: 1 }));
        return json({ items: [...live, ...deleting] });
      }
      if (id && method === 'DELETE') {
        if (!this.datasets.delete(id)) return json({ message: 'not found' }, 404);
        return new Response(null, { status: 200 });
      }
    }
    if (path === '/m/default_search/search/datasets' && method === 'GET') return json({ items: this.searchDatasetList });
    if (path === '/m/default_search/search/dataset/views' && method === 'GET') return this.datasetViewList ? json({ items: this.datasetViewList, count: this.datasetViewList.length }) : json({ message: 'Not found' }, 404);
    if (path === '/m/default_search/search/dataset-providers' && method === 'GET') return json({ items: [...this.searchProviders.values()], count: this.searchProviders.size });
    const sp = path.match(/^\/m\/default_search\/search\/dataset-providers\/([^/]+)$/);
    if (sp && method === 'GET' && this.searchProviders.has(decodeURIComponent(sp[1]))) return json({ items: [this.searchProviders.get(decodeURIComponent(sp[1]))] });
    if (path === '/m/default_search/search/datatypes' && method === 'GET') return json({ items: this.searchDatatypeList, count: this.searchDatatypeList.length });
    const sdm = path.match(/^\/m\/default_search\/search\/datasets\/([^/]+)$/);
    if (sdm && (method === 'GET' || method === 'PATCH')) {
      const id = decodeURIComponent(sdm[1]);
      const at = this.searchDatasetList.findIndex((d) => d.id === id);
      if (at < 0) return json({ message: 'not found' }, 404);
      if (method === 'PATCH') {
        this.searchDatasetList[at] = { ...JSON.parse(body ?? '{}'), id };
        this.datasetPatches.push(id);
      }
      return json({ count: 1, items: [this.searchDatasetList[at]] });
    }
    if (path === '/m/default_search/search/datasets' && method === 'POST') {
      const b = JSON.parse(body ?? '{}');
      if (this.searchDatasetList.some((d) => d.id === b.id)) return json({ message: `Dataset ${b.id} already exists` }, 409);
      this.searchDatasetList.push(b);
      return json({ count: 1, items: [b] });
    }
    const enginesBase = '/m/default_search/search/local_search/engines';
    if (path === enginesBase && method === 'POST') {
      const b = JSON.parse(body ?? '{}');
      if (this.engines.has(b.id)) return json({ message: `Engine ${b.id} already exists` }, 409);
      this.engines.set(b.id, { id: b.id, tierSize: b.tierSize, status: 'provisioning', polls: 0 });
      return json({ count: 1, items: [this.engines.get(b.id)] });
    }
    if (path === enginesBase && method === 'GET') return json({ items: [...this.engines.values()] });
    const em = path.match(/^\/m\/default_search\/search\/local_search\/engines\/([^/]+)$/);
    if (em && method === 'GET') {
      const e = this.engines.get(decodeURIComponent(em[1]));
      if (!e) return json({ message: 'not found' }, 404);
      if (e.status === 'provisioning' && ++e.polls > this.engineProvisionPolls) e.status = 'ready';
      return json({ count: 1, items: [{ id: e.id, tierSize: e.tierSize, status: e.status }] });
    }
    const im = path.match(/^\/ai\/settings\/dataset-intelligence\/([^/]+)$/);
    if (im) {
      const id = decodeURIComponent(im[1]);
      if (method === 'GET') return this.intelligence.has(id) ? json(this.intelligence.get(id)) : json({ error: 'Dataset intelligence not found' }, 404);
      if (method === 'POST') {
        if (this.intelligence.get(id)?.status === 'processing') return json({ error: 'Dataset intelligence generation is already in progress' }, 409);
        this.intelligence.set(id, { status: 'processing' });
        return json({ status: 'processing' }, 201);
      }
      if (method === 'DELETE') {
        this.intelligence.delete(id);
        return new Response(null, { status: 204 });
      }
    }
    if (path === '/notification-targets' && method === 'POST') {
      const body = JSON.parse(String(init?.body));
      if (this.notificationTargetList.some((t) => t.id === body.id)) return new Response('exists', { status: 409 });
      this.createdTargets.push(body);
      this.notificationTargetList.push({ id: body.id, type: body.type });
      return json({ items: [body] });
    }
    if (path === '/system/messages' && method === 'POST') {
      const body = JSON.parse(String(init?.body));
      this.systemMessages.push(body);
      return json({ items: [body], count: 1 });
    }
    const tt = path.match(/^\/notification-targets\/([^/]+)\/test$/);
    if (tt && method === 'POST') {
      // Like Cribl's Test Target: sends now, and answers 400 with the SMTP error when delivery fails.
      const id = decodeURIComponent(tt[1]);
      const target = this.notificationTargetList.find((t) => t.id === id);
      if (!target) return new Response(JSON.stringify({ message: `Notification target ${id} not found.` }), { status: 404 });
      if (target.type !== 'smtp') return new Response(JSON.stringify({ message: 'Target does not support connection check' }), { status: 405 });
      const to = String(JSON.parse(String(init?.body ?? '{}')).testEmails ?? '');
      if (this.testEmailError) return new Response(JSON.stringify({ message: this.testEmailError }), { status: 400 });
      this.testEmails.push({ id, to });
      return json({ items: [target] });
    }
    if (path === '/notification-targets' && method === 'GET') return json({ items: this.notificationTargetList, count: this.notificationTargetList.length });
    if (path === '/m/default_search/search/saved' && method === 'GET') return json({ items: [...this.saved.values()], count: this.saved.size });
    if (path === '/m/default_search/search/saved' && method === 'POST') {
      const body = JSON.parse(String(init?.body));
      if (this.saved.has(body.id)) return new Response('exists', { status: 409 });
      this.saved.set(body.id, body);
      return json({ items: [body] });
    }
    const nm = path.match(/^\/m\/default_search\/search\/saved\/([^/]+)\/notifications\/([^/]+)$/);
    if (nm && method === 'PATCH') {
      const nid = decodeURIComponent(nm[2]);
      if (!this.notifications.has(nid)) return new Response('not found', { status: 404 });
      const body = JSON.parse(String(init?.body));
      this.notifications.set(nid, { ...this.notifications.get(nid), ...body });
      return json({ items: [this.notifications.get(nid)] });
    }
    const sm = path.match(/^\/m\/default_search\/search\/saved\/([^/]+)(\/notifications)?$/);
    if (sm) {
      const id = decodeURIComponent(sm[1]);
      const saved = this.saved.get(id);
      if (!saved) return new Response('not found', { status: 404 });
      if (!sm[2] && method === 'DELETE') {
        this.saved.delete(id);
        for (const [nid, n] of this.notifications) if (n.conf?.savedQueryId === id) this.notifications.delete(nid);
        return json({ items: [saved] });
      }
      if (!sm[2] && method === 'GET') {
        const items = [...this.notifications.values()].filter((n) => n.conf?.savedQueryId === id);
        return json({ items: [{ ...saved, schedule: { ...saved.schedule, notifications: { ...saved.schedule?.notifications, items } } }] });
      }
      if (sm[2] && method === 'POST') {
        const body = JSON.parse(String(init?.body));
        if (body.conf?.savedQueryId !== id) return new Response('savedQueryId mismatch', { status: 400 });
        if (this.notifications.has(body.id)) return new Response('exists', { status: 409 });
        this.notifications.set(body.id, body);
        return json({ items: [body] });
      }
    }
    // ---- Stream config
    const fail = this.streamFail.find((f) => f.match.test(`${method} ${path}`));
    if (fail && /^\/(m\/(?!default_search)|products\/stream\/groups\/)/.test(path)) {
      if (fail.times === undefined || --fail.times <= 0) this.streamFail.splice(this.streamFail.indexOf(fail), 1);
      return json({ message: `fake failure ${fail.status}` }, fail.status);
    }
    const gm = path.match(/^\/m\/(?!default_search)([^/]+)(\/.*)$/);
    if (gm) {
      const g = this.stream.get(decodeURIComponent(gm[1]));
      if (!g) return json({ message: 'no such group' }, 404);
      const rest = gm[2];
      const dir = `groups/${decodeURIComponent(gm[1])}/local/cribl`;
      const violation = this.guard(g, method, rest, body);
      if (violation) {
        GUARD_VIOLATIONS.push(`${method} ${path}: ${violation}`);
        return json({ message: `guard: ${violation}` }, 403);
      }
      if (rest === '/system/inputs' && method === 'GET') return json({ count: g.inputs.size, items: [...g.inputs.entries()].map(([id, i]) => ({ id, ...i, status: { health: 'Green' } })) });
      const im2 = rest.match(/^\/system\/inputs\/([^/]+)$/);
      if (im2) {
        const id = decodeURIComponent(im2[1]);
        if (method === 'GET') return g.inputs.has(id) ? json({ count: 1, items: [{ ...g.inputs.get(id), status: { health: 'Green' } }] }) : json({ message: 'not found' }, 404);
        if (method === 'PATCH') {
          g.inputs.set(id, JSON.parse(body ?? '{}'));
          g.pending.add(`${dir}/inputs.yml`);
          return json({ count: 1, items: [g.inputs.get(id)] });
        }
      }
      // Stream Replay: saved Collectors and Collector job runs.
      if (rest === '/lib/breakers' && method === 'GET') return json({ count: this.breakerRulesets.length, items: this.breakerRulesets.map((r) => (typeof r === 'string' ? { id: r, rules: [] } : { rules: [], ...r })) });
      if (rest === '/lib/breakers' && method === 'POST') {
        const r = JSON.parse(body ?? '{}');
        if (!String(r.id ?? '').startsWith('chunker_')) {
          GUARD_VIOLATIONS.push(`POST ${path}: ruleset ${r.id} is not the app's`);
          return json({ message: 'guard: not an app ruleset' }, 403);
        }
        if (this.breakerRulesets.some((x) => (typeof x === 'string' ? x : x.id) === r.id)) return json({ status: 'error', message: `Ruleset ${r.id} already exists` }, 409);
        this.breakerRulesets.push(r);
        g.pending.add(`${dir}/breakers.yml`);
        return json({ count: 1, items: [r] });
      }
      const lb = rest.match(/^\/lib\/breakers\/([^/]+)$/);
      if (lb) {
        const id = decodeURIComponent(lb[1]);
        const i = this.breakerRulesets.findIndex((x) => (typeof x === 'string' ? x : x.id) === id);
        if (i < 0) return json({ status: 'error', message: 'not found' }, 404);
        if (method === 'DELETE') {
          if (!id.startsWith('chunker_')) {
            GUARD_VIOLATIONS.push(`DELETE ${path}: ruleset ${id} is not the app's`);
            return json({ message: 'guard: not an app ruleset' }, 403);
          }
          const [gone] = this.breakerRulesets.splice(i, 1);
          g.pending.add(`${dir}/breakers.yml`);
          return json({ count: 1, items: [gone] });
        }
        if (method === 'PATCH') {
          if (!id.startsWith('chunker_')) {
            GUARD_VIOLATIONS.push(`PATCH ${path}: ruleset ${id} is not the app's`);
            return json({ message: 'guard: not an app ruleset' }, 403);
          }
          this.breakerRulesets[i] = JSON.parse(body ?? '{}');
          g.pending.add(`${dir}/breakers.yml`);
        }
        const r = this.breakerRulesets[i]!;
        return json({ count: 1, items: [typeof r === 'string' ? { id: r, rules: [] } : r] });
      }
      if (rest === '/system/capture' && method === 'POST') {
        const c = JSON.parse(body ?? '{}');
        this.captures.push(c);
        if (typeof c.maxEvents !== 'number' || c.maxEvents > 10000) return new Response(JSON.stringify({ status: 'error', message: 'should be <= 10000' }) + '\n', { status: 200 });
        const jobId = String(c.filter ?? '').match(/^__inputId=='collection:([^']+)'$/)?.[1];
        const r = jobId ? g.collectRuns.get(jobId) : undefined;
        // 1.3.123: a real run's job is captured while it runs (Live capture), like a Preview job.
        const live = r && r.body.run?.mode !== 'list' && r.body.run?.mode !== 'preview' && r.state === 'running';
        const make = () => (r && (r.body.run?.mode === 'preview' || live) && r.state !== 'cancelled' && r.plan.final !== 'failed' ? (this.captureFor?.(r.body) ?? sampleEvents(r.body, this.breakerRulesets)) : []);
        const text = (events: Array<Record<string, unknown>>) => events.slice(0, c.maxEvents).map((e) => JSON.stringify(e)).join('\n');
        // Like Stream: a paused Preview job reads nothing, so the capture's events come once it is resumed.
        if (r && r.state === 'paused') {
          const enc = new TextEncoder();
          const stream = new ReadableStream<Uint8Array>({
            start: (ctl) => {
              (r.waiters ??= []).push(() => {
                const t = text(make());
                if (t) ctl.enqueue(enc.encode(t));
                ctl.close();
              });
            },
          });
          return new Response(stream, { status: 200, headers: { 'content-type': 'application/x-ndjson' } });
        }
        return new Response(text(make()), { status: 200, headers: { 'content-type': 'application/x-ndjson' } });
      }
      if (rest === '/lib/jobs' && method === 'GET') return json({ count: g.savedJobs.size, items: [...g.savedJobs.values()] });
      if (rest === '/lib/jobs' && method === 'POST') {
        const j = JSON.parse(body ?? '{}');
        if (g.savedJobs.has(j.id)) return json({ status: 'error', message: `Job ${j.id} already exists` }, 409);
        g.savedJobs.set(j.id, j);
        g.pending.add(`${dir}/jobs.yml`);
        return json({ count: 1, items: [j] });
      }
      const lj = rest.match(/^\/lib\/jobs\/([^/]+)$/);
      if (lj) {
        const id = decodeURIComponent(lj[1]);
        if (!g.savedJobs.has(id)) return json({ status: 'error', message: 'not found' }, 404);
        if (method === 'DELETE') {
          const gone = g.savedJobs.get(id);
          g.savedJobs.delete(id);
          g.pending.add(`${dir}/jobs.yml`);
          return json({ count: 1, items: [gone] });
        }
        if (method === 'PATCH') {
          g.savedJobs.set(id, JSON.parse(body ?? '{}'));
          g.pending.add(`${dir}/jobs.yml`);
        }
        return json({ count: 1, items: [g.savedJobs.get(id)] });
      }
      if (rest === '/system/job-limits' && method === 'GET') return json({ count: 1, items: [this.jobLimitsConf[decodeURIComponent(gm[1])] ?? {}] });
      if (rest === '/jobs' && method === 'GET') {
        const items = [...g.collectRuns.values()].map((r) => ({ id: r.id, status: { state: r.state === 'pending' ? 'running' : r.state }, stats: { tasks: { inFlight: r.state === 'pending' || r.state === 'running' ? 2 : 0 } } }));
        return json({ count: items.length, items });
      }
      if (rest === '/jobs' && method === 'POST') {
        if (this.collectThrottleNext > 0) {
          this.collectThrottleNext--;
          return json({ status: 'error', message: 'Job concurrency limit reached' }, 429);
        }
        const b = JSON.parse(body ?? '{}');
        if ((b.run?.mode !== 'run' && b.run?.mode !== 'list' && b.run?.mode !== 'preview') || typeof b.run?.earliest !== 'number' || typeof b.run?.latest !== 'number') return json({ status: 'error', message: 'fake: expected run or list mode with an absolute range' }, 400);
        // Live: a body with an id runs that saved job (404 when it isn't saved); without one, an ad-hoc job.
        if (b.id !== undefined && !g.savedJobs.has(String(b.id))) return json({ status: 'error', message: `Failed to find saved job with id=${b.id}` }, 404);
        const id = `${Math.floor(this.clock / 1)}.${++this.collectSeq}.adhoc.${b.id ?? `${Math.floor(this.clock / 1000)}_fake`}`;
        const denied = this.collectAccessError?.(b);
        const plan = denied ? { polls: 1, final: 'failed' as const, events: 0, bytes: 0, failedTasks: 2, error: denied }
          : b.run.mode === 'list' ? { polls: 1, final: 'finished' as const, events: 0, bytes: 0, discovered: this.listFound(b) }
          : b.run.mode === 'preview' ? { polls: 1, final: 'finished' as const, events: 0, bytes: 0 }
          : this.collectPlanner?.(b) ?? { polls: 1, final: 'finished' as const, events: 100, bytes: 50_000 };
        g.collectRuns.set(id, { id, body: b, polls: 0, state: b.run.mode === 'preview' ? 'paused' : 'pending', plan });
        return json({ count: 1, items: [id] });
      }
      const cj = rest.match(/^\/jobs\/([^/]+)(\/cancel|\/errors|\/resume)?$/);
      if (cj) {
        const r = g.collectRuns.get(decodeURIComponent(cj[1]));
        if (!r) return json({ status: 'error', message: 'Job not found' }, 404);
        const wake = () => {
          const w = r.waiters ?? [];
          r.waiters = [];
          w.forEach((f) => f());
        };
        if (cj[2] === '/cancel' && method === 'POST') {
          r.state = 'cancelled';
          wake();
          return json({ count: 1, items: [r.id] });
        }
        if (cj[2] === '/resume' && (method === 'POST' || method === 'PATCH')) {
          if (r.state !== 'paused') return json({ status: 'error', message: `Job ${r.id} is not paused` }, 409);
          r.state = 'pending';
          // A job that will fail sends nothing; its capture stays open until the job has ended.
          if (r.plan.final !== 'failed') wake();
          return json({ count: 1, items: [{ id: r.id, state: 'pending' }] });
        }
        // A paused job stays paused until it is resumed.
        if (r.state === 'paused') return json({ count: 1, items: [{ id: r.id, args: r.body, status: { state: 'paused' }, stats: { tasks: { finished: 0, failed: 0, cancelled: 0, orphaned: 0, inFlight: 0, count: 1 }, discoveryComplete: 0, state: {} } }] });
        // Live: one JSON object per error, one per line; the reason carries the S3 or STS message.
        if (cj[2] === '/errors') return new Response(r.plan.final === 'failed' ? [1, 2].map((i) => JSON.stringify({ timestamp: i, taskId: i === 1 ? 'discover' : `t${i}`, error: { name: 'FatalJobError', message: 'discover task initialization failed', reason: { name: 'S3Error', message: r.plan.error ?? "S3 bucket 'fake' error: 403 message: UnknownError", hint: 'Make sure access key is not inactive, empty, or incorrect; check resource and trust policies for your role.' } } })).join('\n') : '', { status: 200 });
        if (!['cancelled', 'finished', 'failed'].includes(r.state)) r.state = ++r.polls > r.plan.polls ? r.plan.final : 'running';
        if (['cancelled', 'finished', 'failed'].includes(r.state)) wake();
        const done = r.state === 'finished' || r.state === 'failed';
        const failed = r.plan.final === 'failed' ? (r.plan.failedTasks ?? 1) : 0;
        // 1.3.123: like Stream (live, demo 2026-12-21), a running run reports what it has read so far.
        const f = r.plan.polls > 0 ? Math.min(1, r.polls / (r.plan.polls + 1)) : 0;
        const soFar = !done && r.state === 'running' && r.body.run?.mode !== 'list' ? { totalResults: Math.max(1, Math.round(40 * f)), collectedEvents: Math.round(r.plan.events * f), collectedBytes: Math.round(r.plan.bytes * f), discoveredEvents: Math.round(r.plan.events * f), filteredEvents: 0 } : {};
        const tasksSoFar = !done && r.state === 'running' && r.plan.polls > 0 ? { finished: Math.round(20 * f), failed: 0, cancelled: 0, orphaned: 0, inFlight: 2, count: 20 } : undefined;
        return json({ count: 1, items: [{ id: r.id, args: r.body, status: { state: r.state }, stats: { tasks: tasksSoFar ?? { finished: done ? 2 - (done ? failed : 0) : 0, failed: done ? failed : 0, cancelled: 0, orphaned: 0, inFlight: done ? 0 : 2, count: 2 }, discoveryComplete: 1, ...soFar, ...(done && r.body.run?.mode === 'list' ? { totalResults: r.plan.discovered ?? 0, estimatedSize: (r.plan.discovered ?? 0) * 40_000 } : done ? { totalResults: 4, estimatedSize: r.plan.bytes, collectedBytes: r.plan.bytes, collectedEvents: r.plan.events, discoveredEvents: r.plan.events, filteredEvents: 0, flushedBuffers: 0 } : {}), state: {} }, ...(r.state === 'failed' ? { status: { state: 'failed', reason: { name: 'FatalJobError', message: 'discover task initialization failed' } } } : {}) }] });
      }
      if (rest === '/system/outputs' && method === 'GET') return json({ count: g.outputs.size, items: [...g.outputs.values()].map((o) => ({ ...o, status: {} })) });
      if (rest === '/system/outputs' && method === 'POST') {
        const o = JSON.parse(body ?? '{}');
        if (g.outputs.has(o.id)) return json({ message: `Output ${o.id} already exists` }, 409);
        g.outputs.set(o.id, o);
        g.pending.add(`${dir}/outputs.yml`);
        return json({ count: 1, items: [o] });
      }
      const om = rest.match(/^\/system\/outputs\/([^/]+)$/);
      if (om) {
        const id = decodeURIComponent(om[1]);
        if (!g.outputs.has(id)) return json({ message: 'not found' }, 404);
        if (method === 'PATCH') g.outputs.set(id, JSON.parse(body ?? '{}'));
        if (method === 'DELETE') g.outputs.delete(id);
        if (method !== 'GET') g.pending.add(`${dir}/outputs.yml`);
        return json({ count: 1, items: [g.outputs.get(id) ?? { id }] });
      }
      if (rest === '/pipelines' && method === 'GET') return json({ count: g.pipelines.size, items: [...g.pipelines].map((id) => ({ id })) });
      const pm = rest.match(/^\/pipelines\/([^/]+)$/);
      if (pm && method === 'GET') return g.pipelines.has(decodeURIComponent(pm[1])) ? json({ count: 1, items: [{ id: decodeURIComponent(pm[1]) }] }) : json({ message: 'not found' }, 404);
      if (rest === '/routes/default' && method === 'GET') return json({ count: 1, items: [structuredClone(g.routes)] });
      if (rest === '/routes/default' && method === 'PATCH') {
        const next = JSON.parse(body ?? '{}');
        // Like git: saving an identical table leaves nothing to commit.
        if (JSON.stringify(next) !== JSON.stringify(g.routes)) g.pending.add(`${dir}/pipelines/route.yml`);
        g.routes = next;
        this.afterRoutesPatch?.(g, decodeURIComponent(gm[1]));
        return json({ count: 1, items: [g.routes] });
      }
      if (rest.startsWith('/version/files') && method === 'GET') {
        // Like Cribl: the files of one commit (the working tree without ?commit=), as a tree of path segments.
        const at = url.searchParams.get('commit') ?? '';
        const c = at ? g.commits.find((x) => x.commit.startsWith(at) || at.startsWith(x.commit)) : undefined;
        const names = at ? (c?.files ?? []) : [...g.pending];
        return json({ count: 1, items: [{ count: names.length, items: pathTree(names), ...(at ? { commitMessage: `commit ${at}` } : {}) }] });
      }
      if (rest.startsWith('/version/diff') && method === 'GET') {
        const file = url.searchParams.get('filename') ?? '';
        return json({ count: 1, items: [{ diffJson: g.pending.has(file) ? [{ oldName: file, newName: file, blocks: [{ header: '@@ -1,2 +1,3 @@', lines: [{ type: 'context', content: ' routes:' }, { type: 'insert', content: '+  - id: chunker_route' }] }] }] : [] }] });
      }
      if (rest === '/version' && method === 'GET') return json({ count: 0, items: this.groupLog(g) });
      if (rest === '/version/status' && method === 'GET') return json({ count: 1, items: [{ modified: [...g.pending], created: [], deleted: [], not_added: [], conflicted: [], renamed: [], staged: [], files: [] }] });
      if (rest === '/version/commit' && method === 'POST') {
        if (!this.userApproved && !engineMayCommit(JSON.parse(body ?? '{}'))) GUARD_VIOLATIONS.push(`${method} ${path}: the engine must never commit (only a person, after review)`);
        const b = JSON.parse(body ?? '{}');
        // Like Cribl: effective commits need the group named in the body.
        if (b.effective && !b.group) return json({ status: 'error', message: '"effective" param must be used with "group"' }, 400);
        return this.commitIn(g, b);
      }
    }
    if (path === '/version' && method === 'GET') {
      const all = [...this.stream.values()].flatMap((g) => this.groupLog(g).slice(0, -1).map((e, i) => ({ e, at: [...g.commits].reverse()[i]?.at ?? 0 })));
      const initial = [...this.stream.values()].map((g) => ({ e: this.groupLog(g).at(-1)!, at: 0 }));
      return json({ count: 0, items: [...all, ...initial].sort((a, b) => b.at - a.at).map((x) => ({ ...x.e, refs: '' })) });
    }
    if (path === '/version/commit' && method === 'POST') {
      if (!this.userApproved && !engineMayCommit(JSON.parse(body ?? '{}'))) GUARD_VIOLATIONS.push(`${method} ${path}: the engine must never commit (only a person, after review)`);
      const b = JSON.parse(body ?? '{}');
      if (b.effective && !b.group) return json({ status: 'error', message: '"effective" param must be used with "group"' }, 400);
      const g = this.stream.get(String(b.group));
      if (!g) return json({ message: 'no such group' }, 404);
      return this.commitIn(g, b);
    }
    const dg = path.match(/^\/products\/stream\/groups\/([^/]+)\/(deploy|configVersion)$/);
    if (dg) {
      const g = this.stream.get(decodeURIComponent(dg[1]));
      if (!g) return json({ message: 'no such group' }, 404);
      if (dg[2] === 'deploy' && (method === 'POST' || method === 'PATCH')) {
        const v = JSON.parse(body ?? '{}').version;
        // Stream Replay may deploy exactly the commit of its own Collector (confirmed at Start in New run).
        const jobsCommit = g.commits.find((c) => c.commit === v && engineMayCommit(c));
        if (!this.userApproved && !jobsCommit) GUARD_VIOLATIONS.push(`${method} ${path}: the engine must never deploy (only a person, after review)`);
        g.deploys.push({ version: v, method });
        g.deployed = v;
        g.lagPolls = g.deployLag;
        return json({ count: 1, items: [{ id: dg[1], configVersion: v }] });
      }
      if (dg[2] === 'configVersion' && method === 'GET') {
        if (g.lagPolls > 0) {
          g.lagPolls--;
          return json({ count: 1, items: [g.previous] });
        }
        g.previous = g.deployed.slice(0, 7);
        return json({ count: 1, items: [g.deployed.slice(0, 7)] });
      }
    }
    const gpatch = path.match(/^\/products\/stream\/groups\/([^/]+)$/);
    if (gpatch && method === 'PATCH') {
      const id = decodeURIComponent(gpatch[1]);
      const b = JSON.parse(body ?? '{}');
      // Live: a partial body is rejected; the app sends the whole group back.
      if (b.name === undefined || b.id !== id) return json({ status: 'error', message: '"name" attribute is read-only' }, 400);
      if (id !== 'default' && id !== 'prod') return json({ message: 'no such group' }, 404);
      if (typeof b.estimatedIngestRate !== 'number') return json({ status: 'error', message: 'estimatedIngestRate must be a number' }, 400);
      this.groupRates[id] = b.estimatedIngestRate;
      this.groupPatches.push({ group: id, rate: b.estimatedIngestRate, at: this.clock });
      this.scaling[id] = { rate: b.estimatedIngestRate, reads: this.scaleDelayReads };
      return json({ count: 1, items: [{ ...b }] });
    }
    if (path === '/products/stream/groups') return json({ items: [{ id: 'default', name: 'default', provisioned: true, estimatedIngestRate: this.groupRates.default ?? 1024, onPrem: false, cloud: { provider: this.groupCloudProvider.default ?? 'aws', region: 'us-west-2' } }, { id: 'prod', name: 'Prod', onPrem: false, provisioned: true, ...(this.groupRates.prod ? { estimatedIngestRate: this.groupRates.prod } : {}), cloud: { provider: this.groupCloudProvider.prod ?? 'aws', region: 'us-east-1' } }, { id: 'edge', isFleet: true }] });
    if (path === '/master/workers' && method === 'GET') {
      for (const [group, sc] of Object.entries(this.scaling)) {
        if (--sc.reads > 0) continue;
        delete this.scaling[group];
        const procs = processesFor(sc.rate) ?? 6;
        const arm = this.streamWorkers[group]?.[0]?.arm ?? true;
        this.streamWorkers[group] = Array.from({ length: Math.ceil(procs / 3) }, (_, i) => ({ processes: Math.min(3, procs - i * 3), arm }));
      }
      const items = Object.entries(this.streamWorkers).flatMap(([group, ws]) => ws.map((w, i) => ({ id: `${group}-w${i}`, group, status: w.status ?? 'healthy', workerProcesses: w.processes, info: { architecture: w.arm ? 'arm64' : 'x64', cpus: w.processes + 1, cribl: { config: { version: this.stream.get(group)?.previous ?? this.stream.get(group)?.deployed?.slice(0, 7) ?? 'fake000' } }, env: { CRIBL_WORKSPACE_NAME: 'main', CRIBL_CLOUD_TENANT_CONFIG: `s3://tenant-config-fake/${FAKE_CRIBL_ACCOUNT}/fake-org/main`, CRIBL_CLOUD_PROVIDER: 'aws' } } })));
      return json({ items, count: items.length });
    }
    if (path === '/system/metrics/query' && method === 'POST') {
      if (this.metricsStatus) return json({ status: 'error', message: 'fake: metrics refused' }, this.metricsStatus);
      const b = JSON.parse(String(init?.body ?? '{}'));
      const group = String(b.where ?? '').match(/__worker_group=="([^"]+)"/)?.[1] ?? '';
      const l = this.streamLoad[group] ?? { inBytes: 0, outBytes: 0, pressure: [] };
      const span = { starttime: b.earliest, endtime: b.latest };
      const split: string[] = b.aggs?.splitBys ?? [];
      if (!split.includes('output')) return json({ results: [{ __worker_group: group, inBytes: l.inBytes, outBytes: l.outBytes, ...span }] });
      const outs = new Set([...(this.stream.get(group)?.outputs.keys() ?? []), ...l.pressure, 'devnull']);
      return json({ results: [
        ...[...outs].map((id) => ({ __worker_group: group, output: `${id === 'devnull' ? 'devnull' : 'webhook'}:${id}`, h: l.pressure.includes(id) ? 1 : 0, bp: l.pressure.includes(id) ? 3 : 0, bl: 0, ...span })),
        { __worker_group: group, input: 'cribl_http:in_cribl_http', hi: l.sourceHealth ?? 0, ...span },
      ] });
    }
    return json({ message: `fake: no route for ${method} ${path}` }, 501);
  };

  /**
   * Cancels a search the way Cribl Search does, from its UI or the API: the job ends with status
   * `completed` and completionInfo "User canceled execution" (seen live 2026-12-15), not `canceled`.
   */
  cancelInSearch(jobId: string): void {
    const job = this.jobs.get(jobId);
    if (!job || job.status !== 'running') return;
    job.canceled = true;
    job.status = 'completed';
  }

  private finish(job: FakeJob) {
    job.status = job.plan.final ?? 'completed';
    // Export into a Lake or Search dataset: credit the attempt's tag with what it wrote.
    const exp = job.query.match(/sc_try="([^"]+)" \| export to (?:lake|search) (\S+)/);
    const written = job.status === 'completed' ? (job.plan.count ?? 0) : (job.plan.partial ?? 0);
    if (exp && written) {
      const ds = this.datasets.get(exp[2].replace(/^"(.*)"$/, '$1'));
      if (ds) ds.rows.set(exp[1], (ds.rows.get(exp[1]) ?? 0) + written);
    }
    if (job.status !== 'completed') return;
    // Final send from the cache (also a delivery batch to Stream).
    const send = job.query.match(/^(?:set [^;]+; )?cribl dataset="([^"]+)" \| where sc_try in \(([^)]*)\).*\| send/);
    if (send) {
      const ds = this.datasets.get(send[1]);
      const tags = [...send[2].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
      job.plan.sent = tags.reduce((s, t) => s + (ds?.rows.get(t) ?? 0), 0);
      job.plan.dropped = 0;
    }
  }

  private results(job: FakeJob): string {
    // Search v2 compute (shared/compute.ts): one idle machine, as a live workspace showed it.
    if (job.query.trim() === '.show compute') {
      const row = { cloudProviderId: 'aws', region: 'us-east-2', instanceId: 'preview', status: 'healthy', currentAllocations: [], sessionLifecycle: { instanceState: 'running' }, budgetSlotState: { type: 'scheduledStop', scheduledStop: { stopScheduledAtMs: Date.now() + 4 * 3600_000 } } };
      return [JSON.stringify({ isFinished: true, job: {}, totalEventCount: 1 }), JSON.stringify(row)].join('\n');
    }
    if (job.plan.rows) return [JSON.stringify({ isFinished: true, job: {}, totalEventCount: job.plan.rows.length }), ...job.plan.rows.map((r) => JSON.stringify(r))].join('\n');
    // Resume of a failed export (1.3.73, 1.3.75): count or sample what earlier attempts wrote.
    const written = job.query.match(/^dataset="([^"]+)" earliest=\S+ latest=\S+ \| where sc_run == "[^"]+" and sc_try in \(([^)]*)\)/);
    if (written && /\| (summarize n=count\(\)|limit 1)$/.test(job.query)) {
      const ds = this.datasets.get(written[1]);
      const n = [...written[2].matchAll(/"([^"]+)"/g)].reduce((s, x) => s + (ds?.rows.get(x[1]) ?? 0), 0);
      const rows = /summarize/.test(job.query) ? [{ n }] : n ? [{ _time: 1, ...this.writtenFields }] : [];
      return [JSON.stringify({ isFinished: true, job: {}, totalEventCount: rows.length }), ...rows.map((r) => JSON.stringify(r))].join('\n');
    }
    if (job.plan.delivery && /\| export to /.test(job.query)) {
      const n = job.status === 'completed' ? job.plan.count ?? 0 : job.plan.partial ?? 0;
      return [JSON.stringify({ isFinished: true, job: {}, totalEventCount: 1 }), JSON.stringify({ status: 'Exporting complete', eventsOut: n })].join('\n');
    }
    const verify = job.query.match(/^cribl dataset="([^"]+)" \| where sc_try in \(([^)]*)\) \| summarize/);
    if (verify) {
      const ds = this.datasets.get(verify[1]);
      const tags = [...verify[2].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
      const rows = tags.filter((t) => ds?.rows.has(t)).map((t) => ({ sc_try: t, n: ds!.rows.get(t) }));
      return [JSON.stringify({ isFinished: true, job: {}, totalEventCount: rows.length }), ...rows.map((r) => JSON.stringify(r))].join('\n');
    }
    // Export run count: every attempt the run wrote, grouped by tag.
    const all = job.query.match(/^cribl dataset="([^"]+)" \| where sc_run == "([^"]+)" \| summarize/);
    if (all) {
      const ds = this.datasets.get(all[1]);
      const rows = [...(ds?.rows.entries() ?? [])].filter(([t]) => t.startsWith(`${all[2]}-`)).map(([t, n]) => ({ sc_try: t, n }));
      return [JSON.stringify({ isFinished: true, job: {}, totalEventCount: rows.length }), ...rows.map((r) => JSON.stringify(r))].join('\n');
    }
    // Verify counts: a source count for one chunk window.
    if (/\| summarize n=count\(\)$/.test(job.query)) {
      return [JSON.stringify({ isFinished: true, job: {}, totalEventCount: 1 }), JSON.stringify({ n: job.plan.count ?? 0 })].join('\n');
    }
    return JSON.stringify({ isFinished: true, job: {}, totalEventCount: job.plan.count ?? 0 });
  }
}

/** A git log date for a fake commit (one minute apart). */
function gitLogDate(at: number): string {
  return new Date(Date.UTC(2026, 0, 1) + at * 60_000).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' +0000');
}

/** File paths as Cribl's /version/files tree of path segments. */
function pathTree(paths: string[]): { name: string; children?: unknown[] }[] {
  const root: Map<string, Map<string, unknown>> = new Map();
  for (const p of paths) {
    let node = root as Map<string, unknown>;
    for (const part of p.split('/')) {
      if (!node.has(part)) node.set(part, new Map());
      node = node.get(part) as Map<string, unknown>;
    }
  }
  const out = (m: Map<string, unknown>): { name: string; children?: unknown[] }[] =>
    [...m].map(([name, kids]) => ((kids as Map<string, unknown>).size ? { name, children: out(kids as Map<string, unknown>) } : { name }));
  return out(root as Map<string, unknown>);
}
