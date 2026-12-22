// FakeCribl shapes and helpers shared by the class and its route files.
import type { FakeCribl } from '../fakeCribl.js';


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
  /** A delivery from the Lake cache (shared/plan/deliver.ts). */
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

export type Planner = (job: Omit<FakeJob, 'plan' | 'status' | 'polls'>, nth: number) => JobPlan;

/**
 * Every Stream write the app must never make: changing or deleting a Destination or Route it didn't
 * create, changing another Route's content or order, or changing a Source other than in_cribl_http.
 * The fake records them here and refuses them; tests/setup.ts fails any test that left one.
 */
export const GUARD_VIOLATIONS: string[] = [];

export const APP_ID = /^chunker_./;
export const otherRoutes = (t: { routes?: Record<string, any>[] }) => JSON.stringify((t.routes ?? []).filter((r) => !APP_ID.test(String(r.id))));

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
export const onlyJobs = (files: unknown) => Array.isArray(files) && files.length > 0 && files.every((f) => /\/(jobs|breakers)\.yml$/.test(String(f)));
/** 1.3.93: Stream cleanup and Put back commit by themselves (Settings or a press on the Stream map), only the app's config files. */
export const isCleanupCommit = (b: { files?: unknown; message?: unknown }) => /^Chunker: (clean up|put back) /.test(String(b.message ?? '')) && Array.isArray(b.files) && b.files.length > 0 && b.files.every((f) => /\/(jobs|breakers|outputs)\.yml$|\/pipelines\/route\.yml$/.test(String(f)));
/** 1.3.116: a Stream Replay landing in Lake also commits the app's Lake Destination (outputs.yml), named in the message. */
export const isLandingCommit = (b: { files?: unknown; message?: unknown }) => /^Chunker: .*Lake Destination chunker_lake_\S+ for Stream Replay run /.test(String(b.message ?? '')) && Array.isArray(b.files) && b.files.length > 0 && b.files.every((f) => /\/(jobs|breakers|outputs)\.yml$/.test(String(f)));
export const engineMayCommit = (b: { files?: unknown; message?: unknown }) => onlyJobs(b.files) || isCleanupCommit(b) || isLandingCommit(b);


/** A git log date for a fake commit (one minute apart). */
export function gitLogDate(at: number): string {
  return new Date(Date.UTC(2026, 0, 1) + at * 60_000).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' +0000');
}

/** File paths as Cribl's /version/files tree of path segments. */
export function pathTree(paths: string[]): { name: string; children?: unknown[] }[] {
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

/** What a route file gets from FakeCribl.fetch. */
export interface FakeRoute {
  url: URL;
  path: string;
  method: string;
  init: RequestInit;
  body: string | undefined;
  json: (v: unknown, status?: number) => Response;
}
