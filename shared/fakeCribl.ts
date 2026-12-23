// In-memory stand-in for the Cribl REST endpoints the app uses: search jobs, Lake datasets and the
// app KV store. Jobs advance one status per poll so tests can step the engine deterministically.
// Used by the tests (tests/fakeCribl.ts re-exports it) and by preview mode (src/lib/preview.ts).
// 1.3.134: the routes are in fake/searchRoutes.ts and fake/streamRoutes.ts, shapes and helpers in fake/support.ts.

import { collectorPath, hasPathTime } from './stream/collectExtent.js';
import { APP_ID, gitLogDate, newStreamGroup, otherRoutes, type FakeCollectRun, type FakeJob, type FakeStreamGroup, type JobPlan, type Planner } from './fake/support.js';
import { searchRoutes } from './fake/searchRoutes.js';
import { streamRoutes } from './fake/streamRoutes.js';
export { GUARD_VIOLATIONS, FAKE_CRIBL_ACCOUNT, sampleEvents, newStreamGroup } from './fake/support.js';
export type { JobPlan, FakeJob, FakeStreamGroup, FakeCollectRun } from './fake/support.js';

export class FakeCribl {
  /** Orders commits across groups, for the git log dates. */
  clock = 0;

  /** A group's git log like Cribl's GET /m/<group>/version: newest first, ending at the initial version. */
  groupLog(g: FakeStreamGroup) {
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
  commitIn(g: FakeStreamGroup, b: { files?: string[]; message?: string; effective?: boolean }): Response {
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
  /** 1.3.148: answer 403 to any call whose path matches (an app without that grant). */
  refusePaths?: RegExp;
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
  listFound(b: { run: { earliest: number; latest: number } } & Record<string, unknown>): number {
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
  /** Stream Replay: each group's Workers and load (shared/stream/streamLoad.ts). `pressure` lists Destination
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
  scaling: Record<string, { rate: number; reads: number }> = {};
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
  /** 1.3.134: answer 404 to POST /kvstore/scan, like a Leader without it (reads then go key by key). */
  noKvScan = false;
  /** Backend callbacks a minute before 429, like Cribl's limiter (unset: no limit). Counted per clock minute. */
  callbackLimit?: number;
  callbackMinute = { minute: -1, n: 0 };
  statusPolls = 0;
  listPolls = 0;

  /** What /status (or the list by id) reports for a job, moving it on as polls do. */
  advance(job: FakeJob): { status: string; pendingComputeNodeStatuses?: { countCold: number; countWarm: number } } {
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

  completionInfoOf(job: FakeJob): string | undefined {
    return job.plan.provisionFail ? undefined : job.canceled && job.status === 'completed' ? 'User canceled execution' : job.plan.reason;
  }

  /** Search capacity (1.3.57): what GET search-limits, /system/info and usage-groups answer; unset answers 404. */
  searchLimits?: Record<string, unknown>;
  leaderCpus?: number;
  usageGroups?: Array<Record<string, unknown>>;
  /** Search datatypes (GET /search/datatypes): a few of Cribl's own. */
  searchDatatypeList: Record<string, unknown>[] = ['cloudtrail_event', 'aws_vpc_v2', 'aws_alb_accesslog', 'aws_elb_accesslog', 'aws_cloudfront_accesslog', 'generic_ndjson', 'generic_csv', 'cribl_lake_parquet', 'aws_vpcflow', 'splunk_journal'].map((id) => ({ id, lib: 'cribl', description: `${id} (Cribl)` }));
  /** 1.3.153: Search v1 rulesets (GET /m/default_search/lib/breakers), shaped like Cribl's shipped ones (read live on demo). */
  searchBreakerList: Array<Record<string, unknown>> = [
    { id: 'Cribl Search', lib: 'cribl', rules: [{ name: 'Cribl Search', type: 'regex', condition: 'true', maxEventBytes: 51_200 }] },
    { id: 'AWS Datatypes', lib: 'cribl', rules: [
      { name: 'AWS CloudTrail', type: 'aws_cloudtrail', condition: '/CloudTrail/.test(source)', maxEventBytes: 512_000 },
      { name: 'AWS WAF', type: 'json', condition: '/waf/i.test(source)', jsonArrayField: 'Records', maxEventBytes: 51_200 },
    ] },
    { id: 'Azure Datatypes', lib: 'cribl', rules: [{ name: 'Network Security Group', type: 'json_array', condition: '/NETWORKSECURITYGROUPS/i.test(source)', jsonArrayField: 'records', maxEventBytes: 51_200 }] },
  ];
  /** Search ruleset writes (`POST id` / `PATCH id`). */
  searchRulesetWrites: string[] = [];
  /** Search datasets POSTed and DELETEd (ids). */
  datasetPosts: string[] = [];
  datasetDeletes: string[] = [];
  /** 1.3.153: answer 403 (license) to a Search v2 dataset create or switch. */
  v2Forbidden = false;
  /** Ids of Search datasets PATCHed (1.3.116: widened for a landing). */
  datasetPatches: string[] = [];
  /** The bodies of those PATCHes, in order. */
  datasetPatchBodies: Array<Record<string, unknown>> = [];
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
  /** Cribl's notifications.log, for the alert confirm search (shared/alerts/alertConfirm.ts): every alert
   * notification fires unless `notificationsSilent`; `disabledTargets` log Cribl's "is disabled" warning;
   * `internalLogsDenied` fails the search like a principal that can't read cribl_internal_logs. */
  notificationsSilent = false;
  disabledTargets: string[] = [];
  internalLogsDenied?: string;

  notificationLog(query: string): JobPlan {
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

  isDelivery(q: string) {
    return /^(set [^;]+; )?cribl dataset="[^"]+" \| where sc_try in \([^)]*\) \| project-away sc_run, sc_try \|/.test(q);
  }

  cacheCount(q: string): number {
    const m = q.match(/cribl dataset="([^"]+)" \| where sc_try in \(([^)]*)\)/);
    if (!m) return 0;
    const ds = this.datasets.get(m[1]);
    return [...m[2].matchAll(/"([^"]+)"/g)].reduce((n, x) => n + (ds?.rows.get(x[1]) ?? 0), 0);
  }

  running(): number {
    return [...this.jobs.values()].filter((j) => j.status === 'running' && !this.isMeta(j)).length;
  }

  /** Why a Stream write breaks the app's rules (see GUARD_VIOLATIONS), or undefined when it's fine. */
  guard(g: FakeStreamGroup, method: string, rest: string, body: string | undefined): string | undefined {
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

  isMeta(j: FakeJob) {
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
    if (this.refusePaths?.test(path)) return json({ message: 'Forbidden' }, 403);
    const route = { url, path, method, init, body, json };
    return (await searchRoutes.call(this, route)) ?? (await streamRoutes.call(this, route)) ?? json({ message: `fake: no route for ${method} ${path}` }, 501);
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

  finish(job: FakeJob) {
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

  results(job: FakeJob): string {
    // Search v2 compute (shared/plan/compute.ts): one idle machine, as a live workspace showed it.
    if (job.query.trim() === '.show compute') {
      const row = { cloudProviderId: 'aws', region: 'us-east-2', instanceId: 'preview', status: 'healthy', currentAllocations: [], sessionLifecycle: { instanceState: 'running' }, budgetSlotState: { type: 'scheduledStop', scheduledStop: { stopScheduledAtMs: Date.now() + 4 * 3600_000 } } };
      return [JSON.stringify({ isFinished: true, job: {}, totalEventCount: 1 }), JSON.stringify(row)].join('\n');
    }
    // 1.3.134 `.show objects(...)` (replay sizing, bucket estimates): 1 GB of stored files an hour of range per dataset.
    const objs = job.query.match(/^\.show objects\(([^)]*)\)/);
    if (objs && !job.plan.rows) {
      const hours = Math.max(1, (job.latest - job.earliest) / 3600);
      const rows = [...objs[1].matchAll(/"([^"]+)"/g)].map((m) => ({ dataset: m[1], datasetType: 'cribl_lake', objects: Math.round(hours * 12), bytes: Math.round(hours * 1e9), largest: 9e7, failed: 0, first: job.earliest, last: job.latest }));
      return [JSON.stringify({ isFinished: true, job: {}, totalEventCount: rows.length }), ...rows.map((r) => JSON.stringify(r))].join('\n');
    }
    // 1.3.134 Data quality: duplicates by _raw over what the run wrote (none in the fake: every event is distinct).
    const quality = job.query.match(/^dataset="([^"]+)"(?: \| where sc_run == "([^"]+)")?.*\| summarize n=count\(\) by _raw \| (summarize events|where n > 1)/);
    if (quality) {
      const ds = this.datasets.get(quality[1]);
      const events = ds ? [...ds.rows.entries()].filter(([t]) => !quality[2] || t.startsWith(quality[2])).reduce((a, [, n]) => a + n, 0) : job.plan.count ?? 0;
      const rows = quality[3] === 'summarize events' ? [{ events, duplicated: 0, extra: 0 }] : [];
      return [JSON.stringify({ isFinished: true, job: {}, totalEventCount: rows.length }), ...rows.map((r) => JSON.stringify(r))].join('\n');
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
