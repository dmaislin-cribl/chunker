// Preview mode: a made-up Cribl, Splunk and every other tool, so people can try the whole app without
// running anything. Pure apart from the FakeCribl it drives (shared/fakeCribl.ts, also the tests'
// Cribl). The browser side (on/off, storage, the engine timer) is src/lib/preview.ts.
//
// Everything here pretends the setup is perfect: every connection exists, Splunk is Splunk Cloud with
// the DDAA restore calls, searches return believable events, and counts always add up, because a
// window's count is floor(rate x end) - floor(rate x start), so chunks sum to the whole range.

import { ARCHIVE_DOC, ARCHIVE_SUM, archiveRow } from './archive.js';
import { lineageKey, type LineageEntry } from './lineage.js';
import { createRun } from './runs.js';
import { summarize } from './store.js';
import { FakeCribl, newStreamGroup, type FakeJob, type JobPlan } from './fakeCribl.js';
import { SPLUNK_PROVIDER_ID, connectionRoles, splunkDatasetBody, splunkDatasetId, splunkProviderBody } from './splunkSetup.js';
import { VENDORS, providerId, vendorDatasetBodies, vendorProviderBody } from './vendors.js';

export const PREVIEW_SPLUNK_HOST = 'https://preview-acme.splunkcloud.com:8089';
export const PREVIEW_TEXT = 'Preview: nothing runs in Cribl or Splunk; results are made up.';

/** Made-up Splunk indexes, with their event counts and dates. */
export const PREVIEW_INDEXES = ['fw', 'pan_traffic', 'wineventlog', 'main', 'linux_secure', '_audit', '_internal'];

const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};

/** The source a query reads: its dataset plus any Splunk indexes, so a chunk and its counts agree. */
export function sourceKey(query: string): string {
  const ds = query.match(/dataset="([^"]+)"/)?.[1] ?? 'data';
  const idx = [...new Set([...query.matchAll(/\bindex\s*=\s*\\?["']?([\w*.-]+)/g)].map((m) => m[1]))].sort().join(',');
  return `${ds}|${idx}`;
}

/** Events per second the made-up source holds: 0.5 to 3.5. */
export function rateFor(key: string): number {
  return 0.5 + (hash(key) % 3000) / 1000;
}

/** Events a query matches between two epoch seconds. Additive: chunks sum to the whole range. */
export function eventsIn(query: string, earliest: number, latest: number): number {
  const r = rateFor(sourceKey(query));
  return Math.max(0, Math.floor(r * latest) - Math.floor(r * earliest));
}

const HOSTS = ['fw01', 'fw02', 'web-01', 'web-02', 'dc01', 'db-03'];
const ACTIONS = ['allowed', 'blocked', 'allowed', 'allowed', 'reset'];
const USERS = ['alice', 'bob', 'svc_backup', 'carol', 'dave'];

/** Believable events in a window, oldest first (newest first for `sort by _time desc`). */
const CT_EVENTS: Array<[string, string]> = [['ssm.amazonaws.com', 'ListInstanceAssociations'], ['ec2.amazonaws.com', 'DescribeInstances'], ['s3.amazonaws.com', 'GetObject'], ['sts.amazonaws.com', 'AssumeRole'], ['iam.amazonaws.com', 'CreateAccessKey'], ['kms.amazonaws.com', 'Decrypt']];

export function sampleRows(query: string, earliest: number, latest: number, n: number): Record<string, unknown>[] {
  const desc = /sort by _time desc/.test(query);
  const splunk = /splunk/.test(query);
  const index = query.match(/\bindex\s*=\s*\\?["']?([\w*.-]+)/)?.[1] ?? 'main';
  // All time (earliest 0): the made-up data only goes back 90 days, like a real retention window.
  if (earliest <= 0) earliest = Math.max(0, latest - 90 * 86_400);
  const span = Math.max(1, latest - earliest);
  return Array.from({ length: n }, (_, i) => {
    const t = desc ? latest - 1 - Math.floor((i * span) / Math.max(n, 1)) : earliest + Math.floor((i * span) / Math.max(n, 1));
    const h = hash(`${query}${i}`);
    const host = HOSTS[h % HOSTS.length];
    const src = `10.0.${h % 20}.${(h >>> 5) % 250}`;
    const dst = `172.16.${(h >>> 9) % 10}.${(h >>> 13) % 250}`;
    const action = ACTIONS[h % ACTIONS.length];
    const user = USERS[(h >>> 3) % USERS.length];
    if (splunk) {
      const time = new Date(t * 1000).toISOString();
      return { _time: t, index, host, source: index === 'wineventlog' ? 'WinEventLog:Security' : `/var/log/${index}.log`, sourcetype: index === 'pan_traffic' ? 'pan:traffic' : index, _raw: `${time} ${host} action=${action} src=${src} dst=${dst} user=${user}` };
    }
    const dataset = query.match(/dataset="([^"]+)"/)?.[1];
    // CloudTrail datasets (1.3.64): CloudTrail-shaped events, with nested objects and arrays as real ones have.
    if (dataset && /cloudtrail/i.test(dataset)) {
      const name = CT_EVENTS[h % CT_EVENTS.length];
      return {
        // _time is the file's (CloudTrail writes a file about every 5 minutes); eventTime is each record's own.
        _time: Math.floor(t / 300) * 300 + 290, dataset, source: `s3://acme-cloudtrail-archive/AWSLogs/111111111111/CloudTrail/us-east-1/${new Date(t * 1000).toISOString().slice(0, 10).replace(/-/g, '/')}/trail.json.gz`, datatype: 'aws_cloudtrail',
        awsRegion: 'us-east-1', eventID: `${(h >>> 0).toString(16).padStart(8, '0')}-c14c-4008-b555-294f07eefd60`, eventName: name[1], eventSource: name[0],
        eventTime: new Date(t * 1000).toISOString().replace(/\.\d+Z$/, 'Z'), eventType: 'AwsApiCall', eventVersion: '1.11', managementEvent: true, readOnly: name[1].startsWith('List') || name[1].startsWith('Describe') || name[1].startsWith('Get'),
        recipientAccountId: '111111111111', sourceIPAddress: src,
        userAgent: 'aws-sdk-go/1.55.5 (go1.25.11; linux; amd64)',
        userIdentity: { type: 'AssumedRole', principalId: `AROAEXAMPLE:${user}`, arn: `arn:aws:sts::111111111111:assumed-role/ops/${user}`, accountId: '111111111111', sessionContext: { sessionIssuer: { type: 'Role', userName: 'ops' }, attributes: { mfaAuthenticated: false, creationDate: new Date((t - 600) * 1000).toISOString() } } },
        requestParameters: { maxResults: 50, filters: [{ key: 'InstanceIds', values: [`i-0${(h % 100000).toString(16)}`] }] },
        resources: [{ accountId: '111111111111', type: 'AWS::EC2::Instance', ARN: `arn:aws:ec2:us-east-1:111111111111:instance/i-0${(h % 100000).toString(16)}` }],
        tlsDetails: { tlsVersion: 'TLSv1.3', cipherSuite: 'TLS_AES_128_GCM_SHA256', clientProvidedHostHeader: `${name[0]}` },
        errorCode: action === 'blocked' ? 'AccessDenied' : null,
      };
    }
    return { _time: t, host, action, src_ip: src, dest_ip: dst, user, bytes: 200 + (h % 9000), dataset };
  });
}

/** One summary row: each `name=` in the summarize gets a value that fits its name. */
function summaryRow(query: string, events: number): Record<string, unknown> {
  const clause = query.slice(query.lastIndexOf('| summarize') + 11).split(/\bby\b/)[0];
  const names = [...clause.matchAll(/(\w+)\s*=/g)].map((m) => m[1]);
  const row: Record<string, unknown> = {};
  for (const name of names.length ? names : ['count_']) {
    row[name] = /byte|size/i.test(name) ? events * 380 : /largest/i.test(name) ? 48_000_000 : /objects/i.test(name) ? Math.max(1, Math.round(events / 20_000)) : /failed/i.test(name) ? 0 : /earliest|min/i.test(name) ? undefined : events;
  }
  return row;
}

/** Per-preview state the planner keeps between searches (DDAA checks, restore status reads). */
export interface PreviewMemory {
  /** tstats checks seen per source key: the first (Restore's baseline) finds nothing restored yet. */
  restoreChecks: Record<string, number>;
  statusReads: Record<string, number>;
}

export const newMemory = (): PreviewMemory => ({ restoreChecks: {}, statusReads: {} });

/** How a made-up search behaves: how long it runs and what it returns. */
export function previewPlan(job: Pick<FakeJob, 'query' | 'earliest' | 'latest'>, mem: PreviewMemory, cribl?: FakeCribl): JobPlan {
  const q = job.query;
  const e = Number(job.earliest) || 0;
  const l = Number(job.latest) || 0;
  const events = eventsIn(q, e, l);
  const idx = q.match(/\bindex='([^']+)'/)?.[1] ?? q.match(/\bindex\s*=\s*\\?["']?([\w*.-]+)/)?.[1] ?? 'main';
  const quick = (rows: Record<string, unknown>[]): JobPlan => ({ polls: 1, final: 'completed', rows });

  if (q.includes(`dataset="${splunkDatasetId('indexes')}"`)) {
    const now = Math.floor(Date.now() / 1000);
    return quick(PREVIEW_INDEXES.map((name, i) => ({
      name,
      content: { totalEventCount: Math.round(rateFor(`x|${name}`) * 86_400 * (30 + i * 11)), minTime: new Date((now - (30 + i * 11) * 86_400) * 1000).toISOString(), maxTime: new Date(now * 1000).toISOString(), disabled: false },
    })));
  }
  if (q.includes('ddaa_size')) return quick([{ size_bytes: Math.max(1, events) * 420 }]);
  if (q.includes('ddaa_restore')) return quick([{ entry: [{ name: `preview_restore_${idx}`, content: { status: 'Pending', earliest_time: e, latest_time: l } }] }]);
  if (q.includes('ddaa_status')) {
    const n = (mem.statusReads[idx] = (mem.statusReads[idx] ?? 0) + 1);
    return quick([{ entry: [{ name: `preview_restore_${idx}`, content: { status: n < 2 ? 'In progress' : 'Success', earliest_time: e, latest_time: l } }] }]);
  }
  if (q.includes('ddaa_clear')) return quick([]);
  if (q.includes('| tstats count')) {
    const key = sourceKey(q);
    const n = (mem.restoreChecks[key] = (mem.restoreChecks[key] ?? 0) + 1);
    return quick([{ n: n <= 1 ? 0 : events }]);
  }
  if (/^\s*print\b/.test(q) || /\| export to lake chunker_alerts/.test(q)) return { polls: 0, final: 'completed', count: 1 };
  if (/^\s*\.show objects/.test(q)) {
    // The made-up S3 buckets (1.3.69) hold objects written from 120 days ago to now, so a range before that lists none.
    const now = Math.floor(Date.now() / 1000);
    const from = Math.floor((now - 120 * 86_400) / 3600) * 3600;
    const ids = [...q.slice(0, q.indexOf(')')).matchAll(/'([^']+)'|"([^"]+)"/g)].slice(0, 5).map((m) => m[1] ?? m[2]);
    const bucket = (id: string) => /cloudtrail|vpc_flows|legacy_archive|security_lake/i.test(id);
    const lo = Math.max(e, from), hi = Math.min(l, now);
    const inBucket = hi > lo ? Math.max(1, Math.round((hi - lo) / 300)) : 0;
    // Lake objects by event hour (1.3.83): the made-up Lake datasets hold the last 45 days.
    if (/\| extend k=/.test(q)) {
      const key = (t: number) => { const d = new Date(t * 1000); return d.getUTCFullYear() * 1e6 + (d.getUTCMonth() + 1) * 1e4 + d.getUTCDate() * 100 + d.getUTCHours(); };
      const start = Math.floor((now - 45 * 86_400) / 3600) * 3600;
      return quick([ids.length ? { objects: 45 * 24, first: key(start), last: key(now) } : { objects: 0 }]);
    }
    if (/summarize objects=count\(\), first=/.test(q)) return quick([ids.some(bucket) && inBucket ? { objects: inBucket, first: lo + 290, last: hi - 10 } : { objects: 0 }]);
    return quick(ids.flatMap((id) => {
      if (!bucket(id)) return [{ dataset: id, datasetType: 'cribl_lake', objects: Math.max(1, Math.round(events / 20_000)), bytes: events * 380, largest: 48_000_000, failed: 0 }];
      return inBucket ? [{ dataset: id, datasetType: 's3', objects: inBucket, bytes: inBucket * 18_000, largest: 60_000, failed: 0, first: lo + 290, last: hi - 10 }] : [];
    }));
  }
  // An export into a dataset the preview doesn't hold yet: hold it now, so the written events count.
  const exp = q.match(/\| export to (?:lake|search) (\S+)/);
  const expId = exp?.[1].replace(/^"(.*)"$/, '$1');
  if (expId && cribl && !cribl.datasets.has(expId)) cribl.datasets.set(expId, { id: expId, rows: new Map() });

  const writes = /\| (send|export to)\b/.test(q);
  const limit = q.match(/\| (?:limit|head|take) (\d+)\s*$/) ?? (!writes ? q.match(/\| (?:limit|head|take) (\d+)/) : null);
  // Check event time (1.3.65): the sampled events, read as each event's own time, the way CloudTrail looks.
  if (/\| extend sc_orig=_time, sc_new=/.test(q)) {
    const n = Math.min(10_000, events);
    const field = q.match(/sc_new=.*?\['([^']+)'\]/)?.[1] ?? 'eventTime';
    // All time (earliest 0): the made-up events are the last day's.
    const start = e < 631_152_000 ? l - 86_400 : e;
    const end = Math.min(l, start + 86_400);
    return { polls: 1, final: 'completed', rows: [{ events: n, with_field: n, parsed: n, hours: Math.max(1, Math.round((end - start) / 3600)), orig_hours: Math.max(1, Math.round((end - start) / 3600)), moved: Math.round(n * 0.15), ahead: 0, behind: -319, first: start, last: end - 1, sample: field === 'eventTime' ? new Date(start * 1000).toISOString().replace('.000Z', 'Z') : String(start) }], count: 1 };
  }
  if (limit && !/\| summarize/.test(q)) return { polls: 1, final: 'completed', rows: sampleRows(q, e, l, Math.min(Number(limit[1]), events)) };
  if (/\| summarize/.test(q) && !writes) return { polls: 1, final: 'completed', rows: [summaryRow(q, events)], count: events };
  // A chunk: runs a few polls, then reports what it moved.
  const polls = 2 + (hash(`${q}${e}`) % 4);
  return { polls, final: 'completed', count: events, ...(/\| send\b/.test(q) ? { sent: events, dropped: 0 } : {}) };
}

/** Generic HTTP providers by id, for /dataset-providers (FakeCribl has none). */
export type Providers = Map<string, Record<string, unknown>>;

/** A FakeCribl with every connection made, sample datasets, targets and history. */
export function seedPreview(cribl: FakeCribl, providers: Providers, mem: PreviewMemory): void {
  cribl.userApproved = true; // the run page's Commit and deploy is a person's press
  cribl.planner = (job) => previewPlan(job, mem, cribl);
  cribl.stream.set('prod', newStreamGroup());
  // 1.3.93, the Stream map: a few objects the app made earlier, among other people's.
  const dg = cribl.stream.get('default')!;
  const rs = { id: 'chunker_json_array_records_eventtime', lib: 'custom', tags: 'chunker', rules: [{ name: 'JSON Array Records', condition: 'true', type: 'json_array', jsonArrayField: 'Records', jsonTimeField: 'eventTime' }] };
  cribl.breakerRulesets.push(rs);
  dg.savedJobs.set('chunker_s3_acme-cloudtrail-archive_b1x2y3', { id: 'chunker_s3_acme-cloudtrail-archive_b1x2y3', type: 'collection', description: 'Saved by the Chunker app for Stream Replay (preview)', collector: { type: 's3', conf: { bucket: "'acme-cloudtrail-archive'", path: '/AWSLogs/', awsAuthenticationMethod: 'auto' } }, input: { type: 'collection', breakerRulesets: [rs.id], sendToRoutes: true } });
  dg.savedJobs.set('nightly_s3_replay', { id: 'nightly_s3_replay', type: 'collection', collector: { type: 's3', conf: { bucket: "'ops-archive'" } }, input: { type: 'collection', breakerRulesets: ['AWS Ruleset'], sendToRoutes: false, output: 's3_archive', pipeline: 'main' } });
  dg.inputs.set('in_s3_vpc', { id: 'in_s3_vpc', type: 's3', breakerRulesets: ['AWS Ruleset'], sendToRoutes: true });
  dg.outputs.set('chunker_lake_old_replay', { id: 'chunker_lake_old_replay', type: 'cribl_lake', destPath: 'old_replay' });
  dg.routes.routes.unshift({ id: 'chunker_r0ld_lake', name: 'Chunker: old replay', filter: "sc_route=='r0ld_lake'", pipeline: 'passthru', output: 'chunker_lake_old_replay', final: true, disabled: true });

  // Splunk Cloud, with the DDAA restore calls.
  providers.set(SPLUNK_PROVIDER_ID, splunkProviderBody(PREVIEW_SPLUNK_HOST, { kind: 'token', token: 'preview' }, true));
  const http: Record<string, unknown>[] = connectionRoles(true).map((r) => splunkDatasetBody(r, PREVIEW_SPLUNK_HOST));
  // Every other tool, each with its first backend and sign-in.
  for (const vendor of VENDORS) {
    for (const backend of vendor.backends) {
      try {
        const c = { vendor, backend, host: `https://preview.${vendor.id}.example.com`, auth: backend.auth[0], values: Object.fromEntries((backend.auth[0]?.fields ?? []).map((f) => [f.key, 'preview'])) as Record<string, string>, customName: 'preview' };
        providers.set(providerId(vendor, backend, c.customName), vendorProviderBody(c));
        http.push(...vendorDatasetBodies(c));
      } catch {
        // A tool whose catalog entry needs more than defaults: leave it unconnected.
      }
    }
  }
  // Search's S3 providers (made-up accounts): the role Cribl Search assumes, which Stream Replay can reuse.
  cribl.searchProviders.set('s3', { id: 's3', type: 's3', awsAuthenticationMethod: 'auto', enableAssumeRole: true, assumeRoleArn: 'arn:aws:iam::222222222222:role/cribl-archive-reader', assumeRoleExternalId: 'preview-external-id', region: 'us-east-1' });
  cribl.searchProviders.set('s3_flows', { id: 's3_flows', type: 's3', awsAuthenticationMethod: 'auto', enableAssumeRole: true, assumeRoleArn: 'arn:aws:iam::222222222222:role/cribl-flows-reader', assumeRoleExternalId: 'preview-flows-id' });
  cribl.searchProviders.set('s3_keys', { id: 's3_keys', type: 's3', awsAuthenticationMethod: 'manual', awsApiKey: 'preview', awsSecretKey: 'preview' });
  cribl.searchDatasetList = [
    { id: 'firewall_logs', type: 'cribl_lake', provider: 'cribl_lake', searchVersion: 'v2', description: 'Firewall traffic (made up for the preview)' },
    { id: 'web_access', type: 'cribl_lake', provider: 'cribl_lake', description: 'Web server access logs (made up)' },
    { id: 'security_lake_cloudtrail', type: 's3', provider: 's3', bucket: 'aws-security-data-lake-us-east-1-preview', path: '/ext/AWS/CloudTrail/2.0/region=${region}/accountId=${accountId}/eventDay=${eventDay}', description: 'Amazon Security Lake, partitioned by day (made up)' },
    { id: 'app_events', type: 'cribl_search', provider: 'lakehouse', engine: 'preview_engine', description: 'A Lakehouse dataset (made up)', minEventTime: (Math.floor(Date.now() / 3_600_000) - 30 * 24) * 3_600_000, maxEventTime: Date.now(), totalEventCount: 41_250_000 },
    { id: 'dns_logs', type: 'cribl_lake', provider: 'cribl_lake', description: 'DNS queries (made up)' },
    { id: 'windows_security', type: 'cribl_lake', provider: 'cribl_lake', description: 'Windows Security event log (made up)' },
    { id: 'okta_auth', type: 'cribl_lake', provider: 'cribl_lake', description: 'Sign-in events (made up)' },
    { id: 'cloudtrail_archive', type: 's3', provider: 's3', bucket: 'acme-cloudtrail-archive', path: '/AWSLogs/${accountId}/CloudTrail/${region}/${year}/${month}/${day}', description: 'CloudTrail archive in S3 (made up)' },
    { id: 'vpc_flows', type: 's3', provider: 's3_flows', searchVersion: 'v2', description: 'VPC flow logs, hourly folders (made up)', paths: [{ bucket: 'acme-vpc-flows/cribl/${_time:%Y}/${_time:%m}/${_time:%d}/${_time:%H}/', region: 'us-east-2', partitioningScheme: 'none', filters: [{ filter: '**', dataTypeId: 'aws_vpcflow' }] }] },
    { id: 'legacy_archive', type: 's3', provider: 's3_keys', bucket: 'acme-legacy-archive', path: '/fw/', region: 'us-east-1', description: 'Older archive read with access keys (made up)' },
    ...http,
  ];
  cribl.datasetViewList = [
    { id: 'cloudtrail_expanded', description: 'CloudTrail, one event per record (made up)', query: 'dataset="cloudtrail_archive" | project-away _raw | mv-expand Records | extract type=JSON source=Records | project-away Records' },
  ];
  for (const id of ['firewall_logs', 'web_access', 'dns_logs', 'windows_security', 'okta_auth', 'archive_2025']) cribl.datasets.set(id, { id, rows: new Map() });
  // 1.3.110: an earlier run copied a week of sign-ins into okta_auth (one chunk failed), so New run
  // shows the dataset's lineage when okta_auth is the source.
  const day = 86_400;
  const end = Math.floor(Date.now() / 1000 / day) * day - 3 * day;
  const lineage: LineageEntry = {
    datasetId: 'okta_auth', kind: 'lake', runId: 'preview_lineage_run', runName: 'Okta archive to Lake', status: 'completed_with_errors',
    finishedAt: (end + day) * 1000, earliest: end - 7 * day, latest: end,
    spans: [{ earliest: end - 7 * day, latest: end - 4 * day }, { earliest: end - 3 * day, latest: end }], missing: 1, tagged: true, retried: 1_240,
    cleanQuery: `dataset="okta_auth" | where sc_run == "preview_lineage_run" | where sc_try !in ("preview_lineage_run.c3.t1")`,
    query: 'dataset="okta_archive"',
  };
  cribl.kv.set(lineageKey(lineage.datasetId, lineage.runId), JSON.stringify(lineage));
  // 1.3.111: a deleted test run in the run archive, so Runs > Archive has one to run again or restore.
  const test = createRun({
    name: 'Firewall test: one day of denies', query: 'dataset="firewall_logs" | where action == "deny"', earliest: end - day, latest: end,
    chunkSeconds: 3600, chunkLabel: '1 hour', order: 'oldest', concurrency: 2, delivery: 'search', rowLimit: 50_000, autoSplit: true,
    minChunkSeconds: 60, retries: 3, jobTimeoutMinutes: 60, timeZone: 'utc', extraFields: [],
  }, 'backend', 'preview_archived_run', (end + 2 * day) * 1000);
  const archived = {
    ...test, status: 'completed' as const, finishedAt: (end + 2 * day) * 1000 + 600_000,
    chunks: test.chunks.map((c, i) => ({ ...c, status: 'completed' as const, eventCount: 4_000 + ((i * 7919) % 900) })),
  };
  cribl.kv.set(`${ARCHIVE_DOC}${archived.id}`, JSON.stringify(archived));
  cribl.kv.set(`${ARCHIVE_SUM}${archived.id}`, JSON.stringify(archiveRow(summarize(archived), { at: (end + 2 * day) * 1000 + 3_600_000, by: 'preview user', why: 'deleted', chunks: archived.chunks.length })));
  // 1.3.112: a finished week-long export with real-looking timings (4 searches at a time, one retry,
  // one failure), so the run page's Flow tab has something to play back in preview.
  const showStart = (end + 2 * day) * 1000 + 3_600_000;
  const show = createRun({
    name: 'Firewall week to Lake', query: 'dataset="firewall_logs"', earliest: end - 7 * day, latest: end,
    chunkSeconds: 6 * 3600, chunkLabel: '6 hours', order: 'oldest', concurrency: 4, delivery: 'export', rowLimit: 50_000, autoSplit: true,
    minChunkSeconds: 60, retries: 3, jobTimeoutMinutes: 60, timeZone: 'utc', extraFields: [],
    export: { kind: 'lake', datasetId: 'firewall_archive', lakeId: 'default', tag: true, tee: false },
  }, 'backend', 'preview_flow_run', showStart);
  const lanes = [showStart, showStart, showStart, showStart];
  const showChunks = show.chunks.map((c, i) => {
    const lane = lanes.indexOf(Math.min(...lanes));
    const begin = lanes[lane]! + 1_500;
    // Busy afternoons, quiet nights: a day/night swell in the events, and the time a search takes.
    const hour = ((c.earliest / 3600) % 24 + 24) % 24;
    const swell = 0.55 + 0.45 * Math.sin(((hour - 6) / 24) * 2 * Math.PI);
    const events = Math.round(180_000 * swell + ((i * 7919) % 40_000));
    const failed = i === 17;
    const retried = i === 9;
    const took = Math.round(20_000 + events / 9 + ((i * 3571) % 9_000)) * (retried ? 2 : 1);
    lanes[lane] = begin + took;
    return {
      ...c, status: failed ? ('failed' as const) : ('completed' as const), launchedAt: begin - 800, startedAt: begin, completedAt: begin + took,
      attempts: retried ? 2 : failed ? 4 : 1, tries: retried ? 2 : failed ? 4 : 1,
      eventCount: failed ? undefined : events, writtenCount: failed ? undefined : events,
      error: failed ? 'Search ran out of memory (preview)' : undefined,
    };
  });
  const showRun = { ...show, status: 'completed_with_errors' as const, startedAt: showStart, finishedAt: Math.max(...lanes) + 2_000, updatedAt: Math.max(...lanes) + 2_000, chunks: showChunks };
  cribl.kv.set(`runs/doc/${showRun.id}`, JSON.stringify(showRun));
  cribl.kv.set(`runs/sum/${showRun.id}`, JSON.stringify(summarize(showRun)));
  cribl.engines.set('preview_engine', { id: 'preview_engine', tierSize: 'small', status: 'ready', polls: 0 });
  cribl.notificationTargetList = [
    { id: 'system_email', type: 'smtp' },
    { id: 'system_notifications', type: 'bulletin_message' },
    { id: 'ops_slack', type: 'slack' },
  ];
  // Search capacity: a 32-CPU Leader with dynamic concurrency at 800% (up to 256), now at 48.
  cribl.searchLimits = { maxConcurrentSearches: '50%', searchHistoryMaxJobs: 1000, searchHistoryTTL: '7d', dynamicMaxConcurrentSearches: { enabled: true, min: '2', max: '800%', initial: '100%', dynamicCap: 48 } };
  cribl.leaderCpus = 32;
  cribl.usageGroups = [{ id: 'system', rules: {} }, { id: 'default', rules: {} }];
  cribl.otherJobs = [
    { id: 'preview_other_1', query: 'dataset="firewall_logs" | summarize count() by action', status: 'completed', user: 'alice', displayUsername: 'alice' },
    { id: 'preview_other_2', query: 'dataset="web_access" | where status >= 500', status: 'running', user: 'bob', displayUsername: 'bob', type: 'standard' },
    // One of each kind the run's Controls panel lists (1.3.98), shaped like Cribl's short listing.
    { id: 'preview_sched_1', query: 'dataset="firewall_logs" | summarize count() by bin(_time, 1h)', status: 'running', user: 'alice', type: 'scheduled', correlationId: 'Hourly firewall summary' },
    { id: 'preview_sched_2', query: 'dataset="auth" | where result == "fail"', status: 'running', user: 'alice', type: 'scheduled', correlationId: 'Failed sign-ins' },
    { id: 'preview_dash_1', query: 'dataset="web_access" | summarize count() by status', status: 'running', user: 'carol', displayUsername: 'carol', type: 'dashboard' },
    { id: 'preview_agent_1', query: 'dataset="cloudtrail" | limit 100', status: 'running', user: 'dana', displayUsername: 'dana', type: 'agentic' },
    { id: 'preview_api_1', query: 'dataset="web_access" | limit 10', status: 'running', user: 'pReViEw1Client@clients', displayUsername: 'pReViEw1Client@clients', type: 'standard', userDetails: { type: 'apiCredential' } },
  ];
}

const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });

/**
 * The preview's fetch: what FakeCribl doesn't know (the engine probe, dataset providers, Usage Groups,
 * runtime permissions, AI), then FakeCribl. `kick` runs an engine pass now.
 */
export function previewRouter(cribl: FakeCribl, providers: Providers, kick: () => void) {
  return async (input: string, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(input, 'https://preview.local');
    const path = url.pathname.replace(/^.*?\/api\/v1/, '');
    const method = (init.method ?? 'GET').toUpperCase();
    const body = typeof init.body === 'string' ? init.body : undefined;

    if (/\/endpoints\/engine$/.test(path)) {
      const b = method === 'POST' && body ? (JSON.parse(body) as { jobAction?: string; jobIds?: unknown }) : undefined;
      if (b?.jobAction === 'cancel' || b?.jobAction === 'delete') {
        // The app's job actions, as backend/engine.ts does them: cancel, then delete when asked.
        const results = [];
        for (const id of Array.isArray(b.jobIds) ? b.jobIds.filter((x): x is string => typeof x === 'string') : []) {
          const job = `/api/v1/m/default_search/search/jobs/${encodeURIComponent(id)}`;
          await cribl.fetch(`${job}/cancel`, { method: 'POST' });
          if (b.jobAction === 'delete') {
            const r = await cribl.fetch(job, { method: 'DELETE' });
            results.push({ id, done: r.ok || r.status === 404, status: 'deleted' });
          } else results.push({ id, done: true, status: 'canceled' });
        }
        return json({ ok: true, results });
      }
      if (method === 'POST') kick();
      return json({ ok: true, preview: true });
    }
    if (/\/endpoints\/agent$/.test(path)) return json({ message: 'Not in preview mode.' }, 404);
    const pv = path.match(/^\/m\/default_search\/search\/dataset-providers(?:\/([^/]+))?$/);
    if (pv && !(pv[1] && cribl.searchProviders.has(decodeURIComponent(pv[1])))) {
      const id = pv[1] && decodeURIComponent(pv[1]);
      // The list holds the HTTP providers preview keeps and the made-up S3 ones (Create Collector).
      if (!id && method === 'GET') { const all = [...providers.values(), ...cribl.searchProviders.values()]; return json({ items: all, count: all.length }); }
      if (id && method === 'GET') return providers.has(id) ? json({ items: [providers.get(id)] }) : json({ message: 'not found' }, 404);
      const b = JSON.parse(body ?? '{}');
      if (!id && method === 'POST') { providers.set(b.id, b); return json({ items: [b] }); }
      if (id && method === 'PATCH') { providers.set(id, { ...providers.get(id), ...b }); return json({ items: [providers.get(id)] }); }
    }
    if (/^\/m\/default_search\/search\/usage-groups/.test(path)) {
      if (method === 'GET') return json({ items: [{ id: 'default', description: 'Everyone (preview)', enabled: true, rules: { maxResultsPerSearch: { type: 'maxResultsPerSearch', limit: 50_000 } } }] });
      return json({ items: [JSON.parse(body ?? '{}')] });
    }
    if (/^\/m\/default_search\/search\/srr\//.test(path)) return json({ items: [{ allowed: true }] });
    if (/^\/ai\//.test(path)) return json({ message: 'Billy isn\'t available in preview mode.' }, 404);
    if (path === '/system/info') return json({ items: [{ version: 'preview', BUILD: 'preview', cpus: Array.from({ length: cribl.leaderCpus ?? 32 }, () => ({ model: 'preview' })) }] });
    const res = await cribl.fetch(input, init);
    // A new Search dataset can be exported into, like a Lake dataset.
    if (path === '/m/default_search/search/datasets' && method === 'POST' && res.ok) {
      const b = JSON.parse(body ?? '{}');
      if (b.id && !cribl.datasets.has(b.id)) cribl.datasets.set(b.id, { id: b.id, rows: new Map() });
    }
    return res;
  };
}

/** What a preview keeps across reloads in one browser session. */
export interface PreviewSnapshot {
  v: 1;
  seq: number;
  kv: Array<[string, string]>;
  jobs: FakeJob[];
  datasets: Array<[string, Array<[string, number]>]>;
  searchDatasets: Record<string, unknown>[];
  providers: Array<[string, Record<string, unknown>]>;
  saved: Array<[string, Record<string, any>]>;
  notifications: Array<[string, Record<string, any>]>;
  targets: Array<{ id: string; type: string }>;
  memory: PreviewMemory;
  /** Other people's searches (Jobs and logs, All Search jobs I can see), so a deleted one stays deleted. */
  otherJobs?: Record<string, unknown>[];
}

/** Jobs older than this many are dropped from the snapshot (oldest first). */
const KEEP_JOBS = 1500;

export function snapshot(cribl: FakeCribl, providers: Providers, mem: PreviewMemory): PreviewSnapshot {
  return {
    v: 1,
    seq: cribl.seq,
    kv: [...cribl.kv],
    jobs: [...cribl.jobs.values()].slice(-KEEP_JOBS),
    datasets: [...cribl.datasets].map(([id, d]) => [id, [...d.rows]]),
    searchDatasets: cribl.searchDatasetList,
    providers: [...providers],
    saved: [...cribl.saved],
    notifications: [...cribl.notifications],
    targets: cribl.notificationTargetList,
    memory: mem,
    otherJobs: cribl.otherJobs,
  };
}

export function restore(cribl: FakeCribl, providers: Providers, mem: PreviewMemory, s: PreviewSnapshot): void {
  if (s?.v !== 1) return;
  cribl.seq = s.seq;
  cribl.kv = new Map(s.kv);
  cribl.jobs = new Map(s.jobs.map((j) => [j.id, j]));
  cribl.datasets = new Map(s.datasets.map(([id, rows]) => [id, { id, rows: new Map(rows) }]));
  cribl.searchDatasetList = s.searchDatasets;
  providers.clear();
  for (const [k, v] of s.providers) providers.set(k, v);
  cribl.saved = new Map(s.saved);
  cribl.notifications = new Map(s.notifications);
  cribl.notificationTargetList = s.targets;
  Object.assign(mem, s.memory);
  if (Array.isArray(s.otherJobs)) cribl.otherJobs = s.otherJobs;
}
