// Stream Replay setup guide: what a Collector needs before it can read the data, worked out from the
// Worker Group, the source and, for S3, the AWS side the app can't change (the IAM role's trust
// policy, its permissions, a bucket policy). Pure: the API reads live in api.ts, the UI in
// src/components/newrun/CollectorGuide.tsx, Billy's tool in shared/agent/tools.ts.
//
// Read from Cribl (live 2026-12-14, demo workspace, read-only):
// - A Search S3 dataset keeps bucket and prefix in one template, `bucket: "my-bucket/prefix/${_time:%Y}/…"`
//   with `region` (v1), or in `paths: [{bucket, region, partitioningScheme, filters}]` (v2). Some keep
//   `bucket` and `path` apart. The `${_time:…}` and `${name}` tokens are the same syntax as a Stream
//   S3 Collector's path.
// - Its provider (GET /m/default_search/search/dataset-providers/:id) has `awsAuthenticationMethod`
//   (`auto`, `manual` keys, `secret`), `enableAssumeRole`, `assumeRoleArn` and `assumeRoleExternalId`,
//   readable; keys come back empty or masked. The app reads only the role ARN and External ID.
// - Cribl.Cloud Workers' env (GET /master/workers) has `CRIBL_WORKSPACE_NAME` and
//   `CRIBL_CLOUD_TENANT_CONFIG = s3://…/<account>/<org>/<workspace>`; Leader env has `ACCOUNTID`, the
//   same account. Cribl's principals are `arn:aws:iam::<account>:role/<workspace>-<group>` for a
//   Worker Group (docs.cribl.io AWS Cross-Account Data Collection: "role/main-default") and
//   `…:role/search-exec-<workspace>` for Search (seen together in one trust policy). A group's ARN
//   name can differ from its id (docs: "URL/ARN name mapping"), so the derived ARN is shown as
//   "confirm under Access > Trust" and the user can correct it.
// - GET /products/stream/groups has `cloud: {provider: 'aws' | 'azure', region}`, `onPrem`, `provisioned`.
//   Azure-based groups have no AWS identity (docs: Auto finds none).
import { appRulesetId } from './breakers.js';
import type { CollectSource } from '../types.js';
import { numText } from '../text.js';

export interface S3Location {
  bucket: string;
  /** The Stream Collector path: a leading `/`, then the prefix with its tokens. */
  path: string;
  region?: string;
}

export type ProviderAuth =
  | { kind: 'role'; roleArn: string; externalId?: string; base: 'auto' | 'keys' }
  | { kind: 'auto' }
  | { kind: 'keys' }
  | { kind: 'unknown' };

/** An S3 dataset in Cribl Search, as a Stream S3 Collector would read it. */
export interface SearchS3Source {
  datasetId: string;
  provider?: string;
  locations: S3Location[];
  auth: ProviderAuth;
  /** v1 datasets: the Event Breaker rulesets Search uses, by name (Stream has rulesets of its own). */
  rulesets: string[];
  /** Search Datatype ids on its paths (they don't carry over; they hint at what the data is). */
  types?: string[];
  /** Things that don't carry over, or can't. */
  notes: string[];
}

const TOKEN = /\$\{/;

/** Splits Search's `bucket/prefix…` template into the bucket and the Collector's path. */
export function splitBucketTemplate(template: string, path?: string, region?: string): S3Location | undefined {
  const t = template.trim().replace(/^s3:\/\//, '');
  const slash = t.indexOf('/');
  const bucket = slash < 0 ? t : t.slice(0, slash);
  if (!bucket || TOKEN.test(bucket)) return undefined;
  const rest = path?.trim() ? path.trim() : slash < 0 ? '' : t.slice(slash + 1);
  const clean = rest.replace(/^\/+/, '');
  return { bucket, path: clean ? `/${clean}` : '', ...(region ? { region } : {}) };
}

/** The part of a Collector path before its first token: what an IAM policy can name. */
export function staticPrefix(path: string): string {
  const p = path.replace(/^\/+/, '');
  const i = p.search(TOKEN);
  return i < 0 ? p : p.slice(0, i);
}

/** Only what the app may copy from a Search provider: never keys. */
export function providerAuth(provider: Record<string, unknown> | undefined): ProviderAuth {
  if (!provider) return { kind: 'unknown' };
  const method = String(provider.awsAuthenticationMethod ?? 'auto');
  const arn = typeof provider.assumeRoleArn === 'string' ? provider.assumeRoleArn.trim() : '';
  const ext = typeof provider.assumeRoleExternalId === 'string' ? provider.assumeRoleExternalId.trim() : '';
  const base = method === 'manual' || method === 'secret' ? 'keys' : 'auto';
  if (provider.enableAssumeRole !== false && arn) return { kind: 'role', roleArn: arn, ...(ext ? { externalId: ext } : {}), base };
  return base === 'keys' ? { kind: 'keys' } : { kind: 'auto' };
}

/** A Cribl Search S3 provider, as much of it as a Collector may use: never its keys. */
export interface S3Provider {
  id: string;
  description?: string;
  region?: string;
  auth: ProviderAuth;
  /** Search S3 datasets that read through this provider. */
  datasets: string[];
}

/**
 * The S3 providers among Cribl Search's dataset providers. Only the region and the role fields are
 * read: the provider API returns other providers' secrets as stored, and the app never keeps those.
 */
export function s3Providers(providers: Array<Record<string, unknown>>, datasets: Array<Record<string, unknown>>): S3Provider[] {
  return providers
    .filter((p) => p.type === 's3' && typeof p.id === 'string')
    .map((p) => ({
      id: p.id as string,
      ...(typeof p.description === 'string' && p.description ? { description: p.description } : {}),
      ...(typeof p.region === 'string' && p.region ? { region: p.region } : {}),
      auth: providerAuth({ awsAuthenticationMethod: p.awsAuthenticationMethod, enableAssumeRole: p.enableAssumeRole, assumeRoleArn: p.assumeRoleArn, assumeRoleExternalId: p.assumeRoleExternalId }),
      datasets: datasets.filter((d) => d.type === 's3' && d.provider === p.id && typeof d.id === 'string').map((d) => d.id as string).sort(),
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

/** Reads a Search S3 dataset (as Cribl returns it) and its provider into what a Collector needs. */
export function searchS3Source(dataset: Record<string, unknown>, provider: Record<string, unknown> | undefined): SearchS3Source {
  const notes: string[] = [];
  const locations: S3Location[] = [];
  const add = (bucket: unknown, path: unknown, region: unknown, scheme?: unknown, filters?: unknown) => {
    if (typeof bucket !== 'string' || !bucket) return;
    const loc = splitBucketTemplate(bucket, typeof path === 'string' ? path : undefined, typeof region === 'string' ? region : typeof provider?.region === 'string' ? provider.region : undefined);
    if (!loc) {
      notes.push(`The bucket name in "${bucket}" is itself a template; a Stream S3 Collector reads one bucket, so choose it under An S3 bucket instead.`);
      return;
    }
    const fs = Array.isArray(filters) ? (filters as Array<{ filter?: string; dataTypeId?: string }>) : [];
    const splunk = scheme === 'ddss' || fs.some((f) => /splunk_journal/i.test(f.dataTypeId ?? '') || /journal\.zst/i.test(f.filter ?? ''));
    const narrow = fs.map((f) => f.filter).filter((f): f is string => !!f && f !== '**' && f !== '*');
    if (narrow.length && !splunk) notes.push(`Cribl Search reads only the files matching ${narrow.join(', ')} under s3://${loc.bucket}${loc.path}; the Collector reads every file under its path, so narrow the path if other files sit there.`);
    if (splunk) notes.push(`${loc.bucket} is partitioned as Splunk DDSS (Splunk journal files). Cribl Search reads them with its Splunk journal datatype; check that the Stream Collector's Event Breakers can read them with Check access and a short run first.`);
    if (!locations.some((l) => l.bucket === loc.bucket && l.path === loc.path)) locations.push(loc);
  };
  const paths = Array.isArray(dataset.paths) ? (dataset.paths as Array<Record<string, unknown>>) : [];
  for (const p of paths) add(p.bucket, p.path, p.region, p.partitioningScheme, p.filters);
  if (!paths.length) add(dataset.bucket, dataset.path, dataset.region, dataset.partitioningScheme);
  for (const p of Array.isArray(dataset.extraPaths) ? (dataset.extraPaths as Array<Record<string, unknown>>) : []) add(p.bucket, p.path, p.region ?? dataset.region);
  const auth = providerAuth(provider);
  if (auth.kind === 'keys') notes.push('Its provider signs in with access keys, which the app never copies (Cribl hides them anyway). Save an S3 Collector with the keys, or a secret, in Stream, then choose A saved Collector.');
  if (auth.kind === 'role' && auth.base === 'keys') notes.push('Its provider assumes the role with access keys as the base sign-in. Cribl-managed Workers use their own AWS role as the base instead, so the role must trust the Worker Group (see the trust policy step).');
  const types = [...new Set(paths.flatMap((p) => (Array.isArray(p.filters) ? (p.filters as Array<{ dataTypeId?: string }>) : []).map((f) => f.dataTypeId).filter((d): d is string => !!d)))];
  const rulesets = Array.isArray(dataset.breakerRulesets) ? (dataset.breakerRulesets as unknown[]).filter((r): r is string => typeof r === 'string') : [];
  if (types.length) notes.push(`Search's Datatypes (${types.join(', ')}) don't carry over: the Collector breaks events with Stream's Event Breakers (Cribl's defaults handle JSON, CSV and most logs). Check a short run's events before a long one.`);

  return { datasetId: String(dataset.id ?? ''), provider: typeof dataset.provider === 'string' ? dataset.provider : undefined, locations, auth, rulesets: types.length ? [] : rulesets, types, notes };
}

/** The S3 Collector source the app saves for a location and the provider's role. */
export function s3SourceFrom(src: SearchS3Source, loc: S3Location, groupRulesets?: string[]): Extract<CollectSource, { kind: 's3' }> {
  const rules = groupRulesets ? src.rulesets.filter((r) => groupRulesets.includes(r)) : [];
  return {
    kind: 's3',
    bucket: loc.bucket,
    path: loc.path,
    ...(loc.region ? { region: loc.region } : {}),
    ...(src.auth.kind === 'role' ? { assumeRoleArn: src.auth.roleArn, ...(src.auth.externalId ? { externalId: src.auth.externalId } : {}) } : {}),
    fromDataset: src.datasetId,
    ...(rules.length ? { breakerRulesets: rules } : {}),
  };
}

/** What happens to the dataset's Event Breaker rulesets in this Worker Group (undefined: none to tell). */
export function rulesetNote(src: SearchS3Source, groupRulesets: string[] | undefined, group: string): string | undefined {
  if (!src.rulesets.length) return undefined;
  if (!groupRulesets) return `Search breaks this data with the Event Breaker rulesets ${src.rulesets.join(', ')}; the app couldn't list ${group}'s rulesets, so the Collector uses Stream's defaults.`;
  const kept = src.rulesets.filter((r) => groupRulesets.includes(r));
  const missing = src.rulesets.filter((r) => !groupRulesets.includes(r));
  return [
    kept.length ? `The Collector breaks events with ${kept.length === 1 ? 'the Event Breaker ruleset' : 'the Event Breaker rulesets'} ${kept.join(', ')}, as Search does (${group} has ${kept.length === 1 ? 'it' : 'them'}).` : '',
    missing.length ? `${group} has no ${missing.length === 1 ? 'ruleset' : 'rulesets'} named ${missing.join(', ')}, so for ${missing.length === 1 ? 'that one' : 'those'} Stream's defaults apply (they handle JSON, CSV and most logs); add ${missing.length === 1 ? 'it' : 'them'} in Stream under Processing > Knowledge > Event Breaker Rules if the events come out wrong.` : '',
  ].filter(Boolean).join(' ');
}

export interface CloudIdentity {
  /** Cribl's AWS account for this workspace. */
  account?: string;
  workspace?: string;
}

/** Reads the account and workspace from a Worker's env (GET /master/workers). */
export function identityFromEnv(env: Record<string, unknown> | undefined): CloudIdentity {
  if (!env) return {};
  const cfg = String(env.CRIBL_CLOUD_TENANT_CONFIG ?? '');
  const m = cfg.match(/^s3:\/\/[^/]+\/(\d{12})\/[^/]+\/([^/]+)/);
  const account = typeof env.ACCOUNTID === 'string' && /^\d{12}$/.test(env.ACCOUNTID) ? env.ACCOUNTID : m?.[1];
  const workspace = typeof env.CRIBL_WORKSPACE_NAME === 'string' && env.CRIBL_WORKSPACE_NAME ? env.CRIBL_WORKSPACE_NAME : m?.[2];
  return { ...(account ? { account } : {}), ...(workspace ? { workspace } : {}) };
}

/** The Worker Group's AWS role on Cribl.Cloud, as derived (confirm under Access > Trust). */
export function workerRoleArn(id: CloudIdentity, group: string): string | undefined {
  return id.account && id.workspace ? `arn:aws:iam::${id.account}:role/${id.workspace}-${group}` : undefined;
}

/** Cribl Search's AWS role on Cribl.Cloud, as derived. */
export function searchRoleArn(id: CloudIdentity): string | undefined {
  return id.account && id.workspace ? `arn:aws:iam::${id.account}:role/search-exec-${id.workspace}` : undefined;
}

export const ROLE_ARN = /^arn:aws[a-z-]*:iam::\d{12}:role\/[\w+=,.@/-]+$/;
export const EXTERNAL_ID = /^[\w+=,.@:/-]{2,1224}$/;

const partitionOf = (arn?: string) => arn?.match(/^arn:(aws[a-z-]*):/)?.[1] ?? 'aws';
const pretty = (o: unknown) => JSON.stringify(o, null, 2);

/** The trust policy statement that lets `principal` assume the role (add it beside any existing one). */
export function trustStatement(principal: string, externalId?: string): Record<string, unknown> {
  return {
    Sid: 'CriblStreamWorkers',
    Effect: 'Allow',
    Principal: { AWS: principal },
    Action: 'sts:AssumeRole',
    ...(externalId ? { Condition: { StringEquals: { 'sts:ExternalId': externalId } } } : {}),
  };
}

export function trustPolicyText(principal: string, externalId?: string): string {
  return pretty({ Version: '2012-10-17', Statement: [trustStatement(principal, externalId)] });
}

/** What the role (or the Workers' own role) needs to list and read the objects. */
export function permissionsPolicyText(bucket: string, path: string, roleArn?: string): string {
  const p = partitionOf(roleArn);
  const prefix = staticPrefix(path);
  return pretty({
    Version: '2012-10-17',
    Statement: [
      { Effect: 'Allow', Action: 's3:ListBucket', Resource: `arn:${p}:s3:::${bucket}` },
      { Effect: 'Allow', Action: 's3:GetObject', Resource: `arn:${p}:s3:::${bucket}/${prefix}*` },
    ],
  });
}

/** A bucket policy that lets `principal` read the bucket directly (no role to assume). */
export function bucketPolicyText(bucket: string, path: string, principal: string): string {
  const prefix = staticPrefix(path);
  return pretty({
    Version: '2012-10-17',
    Statement: [
      { Sid: 'CriblStreamWorkersList', Effect: 'Allow', Principal: { AWS: principal }, Action: 's3:ListBucket', Resource: `arn:aws:s3:::${bucket}` },
      { Sid: 'CriblStreamWorkersRead', Effect: 'Allow', Principal: { AWS: principal }, Action: 's3:GetObject', Resource: `arn:aws:s3:::${bucket}/${prefix}*` },
    ],
  });
}

export const KMS_NOTE = 'If the bucket is encrypted with a customer-managed KMS key (SSE-KMS), the same role also needs kms:Decrypt on that key, and the key\'s policy must allow it.';

export interface GroupCloud {
  provider?: string;
  region?: string;
  onPrem: boolean;
  provisioned?: boolean;
  workers: number;
}

/** 1.3.119: `checking`: Check access runs by itself and hasn't answered yet. */
export type GuideState = 'done' | 'todo' | 'blocked' | 'info' | 'checking';

export interface GuideStep {
  id: 'group' | 'collector' | 'identity' | 'trust' | 'bucket' | 'permissions' | 'check' | 'deploy';
  title: string;
  state: GuideState;
  text: string;
  more?: string[];
  code?: { label: string; text: string };
}

export interface AccessCheck {
  state: 'running' | 'ok' | 'failed' | 'unknown';
  at: number;
  /** Files the list run found, when Stream reports it. */
  found?: number;
  message?: string;
  advice?: string;
}

/** What a saved Collector's conf says about S3 access (only the fields the guide needs). */
export interface SavedS3 {
  bucket?: string;
  path?: string;
  region?: string;
  method?: string;
  roleArn?: string;
  externalId?: string;
}

export function savedS3(job: Record<string, unknown> | undefined): SavedS3 | undefined {
  const c = job?.collector as { type?: string; conf?: Record<string, unknown> } | undefined;
  if (c?.type !== 's3' || !c.conf) return undefined;
  const s = (k: string) => (typeof c.conf![k] === 'string' && c.conf![k] ? String(c.conf![k]) : undefined);
  // The bucket is a JavaScript expression in Stream: show a quoted literal as the plain name.
  const bucket = s('bucket')?.replace(/^(['"`])(.*)\1$/, '$2');
  return { bucket, path: s('path'), region: s('region'), method: s('awsAuthenticationMethod') ?? 'auto', roleArn: c.conf.enableAssumeRole ? s('assumeRoleArn') : undefined, externalId: c.conf.enableAssumeRole ? s('assumeRoleExternalId') : undefined };
}

export interface GuideInput {
  /** 1.3.119: Check access runs by itself (New run): no answer yet means it is coming, not a step to do. */
  autoCheck?: boolean;
  group: string;
  cloud?: GroupCloud;
  identity?: CloudIdentity;
  /** The Worker Group's ARN as the user confirmed it, when it differs from the derived one. */
  workerArn?: string;
  source: CollectSource;
  /** saved: the group's Collectors (undefined while loading), and the chosen one's S3 settings. */
  collectors?: Array<{ id: string; type?: string }>;
  saved?: SavedS3;
  /** S3 copied from a Search dataset. */
  fromSearch?: SearchS3Source;
  /** The group's pending and undeployed changes (for an app-saved Collector's commit and deploy). */
  preflight?: { uncommittedJobs: string[]; undeployed: string[] };
  check?: AccessCheck;
}

/** The steps that get a Collector reading: what's ready, what needs doing, and the policies to paste. */
export function collectorGuide(g: GuideInput): GuideStep[] {
  const steps: GuideStep[] = [];
  const s = g.source;
  const c = g.cloud;
  const azure = c?.provider === 'azure';
  const hybrid = c?.onPrem === true;
  const appSaved = s.kind !== 'saved';

  // 1. The Worker Group.
  if (c) {
    if (!hybrid && c.provisioned === false) steps.push({ id: 'group', title: `Worker Group ${g.group}`, state: 'blocked', text: `${g.group} isn't provisioned yet, so it has no Workers to run a Collector. Provision it in Cribl.Cloud (about 30 minutes), or choose another group.` });
    else if (c.workers === 0) steps.push({ id: 'group', title: `Worker Group ${g.group}`, state: 'blocked', text: `${g.group} has no connected Workers right now, so no Collector can run. ${hybrid ? 'Start its Workers' : 'Wait for its Workers to come up'}, or choose another group.` });
    else steps.push({ id: 'group', title: `Worker Group ${g.group}`, state: azure && (s.kind === 's3') ? 'blocked' : 'done', text: azure && s.kind === 's3'
      ? `${g.group} runs on Azure, and Azure-based Workers have no AWS identity, so an S3 Collector can't sign in with a role. Save an S3 Collector with access keys (or a secret) in Stream, then choose A saved Collector, or pick an AWS-based group.`
      : `${c.workers} ${c.workers === 1 ? 'Worker' : 'Workers'} connected${hybrid ? ', hybrid (your own hosts)' : `, Cribl-managed on ${c.provider === 'azure' ? 'Azure' : 'AWS'}${c.region ? ` ${c.region}` : ''}`}.` });
  }

  // 2. The Collector itself.
  if (s.kind === 'saved') {
    if (g.collectors && !g.collectors.length) {
      steps.push({ id: 'collector', title: 'Collector', state: 'blocked', text: `Nothing is set up in ${g.group} yet: it has no saved Collectors. Choose A Cribl Lake dataset, An S3 bucket or A Cribl Search dataset and the app saves one for you at Start. Or create one in Stream (Data > Sources > Collectors > Add Collector), commit and deploy it, then choose Reload here.` });
    } else if (!s.id) {
      steps.push({ id: 'collector', title: 'Collector', state: 'todo', text: 'Choose one of the group\'s saved Collectors.' });
    } else {
      const t = g.collectors?.find((x) => x.id === s.id)?.type;
      steps.push({ id: 'collector', title: `Collector ${s.id}`, state: 'done', text: `${t ? `A ${t} Collector` : 'A Collector'} already saved in ${g.group}. It keeps its own settings and sign-in; the app only sets each run's time range${s.newRuleset ? `, and this run breaks events with ${[appRulesetId(s.newRuleset), ...(s.breakerRulesets ?? [])].join(', ')} in its own copy of the Collector. The saved Collector is not changed; the app saves only that ruleset (breakers.yml)` : s.breakerRulesets ? `, and this run breaks events with ${s.breakerRulesets.join(', ') || 'Stream\'s default'} in its own copy of the Collector. The saved Collector is not changed, and nothing else changes in Stream` : ', so nothing changes in Stream'}.${g.saved?.bucket ? ` It reads s3://${g.saved.bucket}${g.saved.path ?? ''}.` : ''}` });
    }
  } else if (s.kind === 'lake') {
    steps.push({ id: 'collector', title: 'Cribl Lake Collector (the app creates it)', state: s.dataset ? 'done' : 'todo', text: s.dataset ? `At Start the app saves a Cribl Lake Collector for ${s.dataset} in ${g.group}. Cribl Lake is part of the workspace, so there is no AWS setup.` : 'Choose the Cribl Lake dataset to replay.' });
  } else {
    const from = s.fromDataset !== undefined;
    steps.push({ id: 'collector', title: 'S3 Collector (the app creates it)', state: s.bucket ? 'done' : 'todo', text: s.bucket
      ? `At Start the app saves an S3 Collector for s3://${s.bucket}${s.path ?? ''} in ${g.group}${from && s.fromDataset ? `, with the bucket, path${s.assumeRoleArn ? `, region, role${s.externalId ? ' and External ID' : ''}` : ' and region'} copied from Cribl Search dataset ${s.fromDataset}` : ''}. It never stores access keys.`
      : from ? 'Choose the Cribl Search dataset: the app builds the S3 Collector from it (bucket, path, region and sign-in).' : 'Enter the bucket: the app builds the S3 Collector from it.',
      more: g.fromSearch?.notes });
  }

  // 3–6. AWS access, for anything that reads S3.
  const s3 = s.kind === 's3' ? { bucket: s.bucket, path: s.path ?? '', roleArn: s.assumeRoleArn, externalId: s.externalId, region: s.region } : g.saved?.bucket ? { bucket: g.saved.bucket, path: g.saved.path ?? '', roleArn: g.saved.roleArn, externalId: g.saved.externalId, region: g.saved.region } : undefined;
  const keysAuth = s.kind === 'saved' && g.saved && (g.saved.method === 'manual' || g.saved.method === 'secret');
  if (s3?.bucket && !azure) {
    const derived = g.identity ? workerRoleArn(g.identity, g.group) : undefined;
    const fromAws = principalFromError(g.check?.message);
    const worker = g.workerArn?.trim() || fromAws || derived;
    const principal = hybrid ? undefined : worker;
    const checked = g.check?.state === 'ok';
    // 1.3.119: until Check access answers, the AWS steps are being checked, not to do.
    const waiting = !!g.autoCheck && (!g.check || g.check.state === 'running');
    const open: GuideState = checked ? 'done' : waiting ? 'checking' : 'todo';
    const label = (x: string) => (checked ? `${x} (Check access worked)` : x);
    if (keysAuth) {
      steps.push({ id: 'identity', title: 'Signing in to AWS', state: 'done', text: `The Collector signs in with the access keys saved with it in Stream${s3.roleArn ? `, then assumes ${s3.roleArn}` : ''}. Nothing to set up here; Check access confirms they still work.` });
    } else {
      const searchArn = g.fromSearch && g.identity ? searchRoleArn(g.identity) : undefined;
      steps.push({
        id: 'identity',
        title: 'Who signs in to AWS',
        state: checked ? 'done' : hybrid || principal ? 'info' : 'todo',
        text: hybrid
          ? `${checked ? 'AWS let them in: Check access listed the files. ' : ''}${g.group} is hybrid: its Workers sign in with their hosts' own AWS identity (an instance profile, or the environment). That identity is the principal the steps below mean.`
          : principal
            ? `The Collector runs as ${g.group}'s Workers, AWS principal ${principal}${checked ? ', and AWS let them in (Check access listed the files)' : g.workerArn?.trim() ? '' : fromAws ? ' (AWS named it in Check access)' : ' (worked out from the workspace; confirm it in Cribl.Cloud under Access > Trust for this Worker Group, and correct it here if it differs)'}.${searchArn ? ` Cribl Search reads this bucket as a different principal, ${searchArn}, so what Search can read doesn't mean the Workers can.` : ''}`
            : `Copy ${g.group}'s Worker ARN from Cribl.Cloud, under Access > Trust for this Worker Group, and paste it here: the steps below need it.`,
      });
      if (s3.roleArn) {
        steps.push({
          id: 'trust',
          title: 'Let the Workers assume the role',
          state: open,
          text: label(`In AWS IAM, open role ${s3.roleArn}, then Trust relationships > Edit trust policy, and add this statement beside the ones already there${g.fromSearch ? ' (keep the one for Cribl Search)' : ''}.${s3.externalId ? '' : ' Add an External ID to the role and here too: it guards against the confused deputy problem.'}`),
          code: { label: 'Trust policy statement', text: trustPolicyText(principal ?? '<the Worker ARN from Access > Trust>', s3.externalId) },
        });
        steps.push({
          id: 'permissions',
          title: 'Let the role read the bucket',
          state: checked ? 'done' : waiting ? 'checking' : g.fromSearch ? 'info' : 'todo',
          text: label(g.fromSearch
            ? `Cribl Search already reads this bucket through ${s3.roleArn}, so its permissions most likely cover it. If they are limited to another prefix, attach this policy to the role.`
            : `Attach this permissions policy to ${s3.roleArn} (or check that one already allows it).`),
          more: [KMS_NOTE],
          code: { label: 'Permissions policy', text: permissionsPolicyText(s3.bucket, s3.path, s3.roleArn) },
        });
      } else if (principal) {
        steps.push({
          id: 'bucket',
          title: 'Let the Workers read the bucket',
          state: open,
          text: label(`With no role to assume, the Collector reads with the Workers' own AWS role, which lives in Cribl's AWS account. Add this bucket policy to ${s3.bucket} (S3 > the bucket > Permissions > Bucket policy). Or, better, give a role to assume.`),
          more: [KMS_NOTE],
          code: { label: 'Bucket policy', text: bucketPolicyText(s3.bucket, s3.path, principal) },
        });
      } else if (hybrid) {
        steps.push({ id: 'permissions', title: 'Let the Workers read the bucket', state: open, text: label("Attach this policy to the hosts' own AWS identity."), more: [KMS_NOTE], code: { label: 'Permissions policy', text: permissionsPolicyText(s3.bucket, s3.path) } });
      }
      if (s3.region === undefined && s.kind === 's3') steps.push({ id: 'permissions', title: 'Region', state: 'info', text: 'No region given: the Collector uses the Workers\' own region and S3 redirects. Give the bucket\'s region if Check access reports a redirect.' });
    }
  }

  // Check access.
  if ((s.kind === 'saved' && s.id) || (s.kind === 's3' && s.bucket) || (s.kind === 'lake' && s.dataset)) {
    const k = g.check;
    steps.push({
      id: 'check',
      title: 'Check access',
      state: k?.state === 'ok' ? 'done' : k?.state === 'failed' ? 'blocked' : k?.state === 'unknown' ? 'info' : g.autoCheck ? 'checking' : 'todo',
      text: !k
        ? `${g.autoCheck ? 'Runs by itself in a moment: it lists' : 'Lists'} the first chunk's files in Stream without collecting anything (a list-only Collector run in ${g.group}). Nothing is saved, committed or deployed.`
        : k.state === 'running'
          ? `Listing the first chunk's files in Stream (a list-only Collector run; nothing is saved, committed or deployed)…`
          : k.state === 'ok'
            ? `Stream listed the first chunk${k.found !== undefined ? `: ${numText(k.found)} ${k.found === 1 ? 'file' : 'files'}` : ''}. The Workers can read the source.${k.found === 0 ? ' Nothing was found in that window: check the path and the time range.' : ''}`
            : k.state === 'failed'
              ? `${k.message ?? 'The list run failed.'}${k.advice ? ` ${k.advice}` : ''}${g.autoCheck ? ' It checks again by itself every minute, so this turns Ready once it is fixed.' : ''}`
              : k.message ?? 'Stream didn\'t say.',
    });
  }

  // Commit and deploy, for a Collector the app saves, or (1.3.118) a ruleset it makes for a saved Collector's run.
  const rulesOnly = !appSaved && !!s.newRuleset;
  if ((appSaved || rulesOnly) && g.preflight) {
    const p = g.preflight;
    steps.push(p.uncommittedJobs.length || p.undeployed.length
      ? { id: 'deploy', title: 'Commit and deploy at Start', state: 'todo', text: `The run would wait on hold here: ${p.uncommittedJobs.length ? `${g.group} has someone else's uncommitted changes in ${p.uncommittedJobs.join(', ')}, a file the app commits (Cribl commits whole files, so theirs would go along)` : `${g.group} has changes committed but not deployed (${p.undeployed.slice(0, 4).join(', ')}${p.undeployed.length > 4 ? '…' : ''}), and the deploy would make them live too`}. It carries on by itself once they are committed or deployed in Stream; or ask whoever made them first.` }
      : { id: 'deploy', title: 'Commit and deploy at Start', state: 'done', text: `At Start the app commits only its own files (${rulesOnly ? 'breakers.yml, for its ruleset; the saved Collector is not changed' : 'jobs.yml, and breakers.yml when it makes a ruleset'}) and deploys ${g.group}, then waits for the group to run it. Anything else uncommitted in ${g.group} stays as it is; nothing in the way now, so it will go through.` });
  }
  return steps;
}

/**
 * The IAM role an AWS error says made the call: `arn:aws:sts::<acct>:assumed-role/<name>/<session>`
 * becomes `arn:aws:iam::<acct>:role/<name>`. Live, a refused AssumeRole names the Worker Group's role
 * this way (`assumed-role/<workspace>-<group>/<instance id>`), which confirms the Worker ARN.
 */
export function principalFromError(message: string | undefined): string | undefined {
  const m = message?.match(/arn:(aws[a-z-]*):sts::(\d{12}):assumed-role\/([\w+=,.@-]+)\//);
  return m ? `arn:${m[1]}:iam::${m[2]}:role/${m[3]}` : undefined;
}

/** Plain-language advice for a Collector error from Stream or AWS. */
export function collectErrorAdvice(message: string | undefined, ctx: { roleArn?: string; group?: string; bucket?: string } = {}): string | undefined {
  if (!message) return undefined;
  const m = message;
  if (/not authorized to perform:?\s*sts:AssumeRole|AssumeRole.*(denied|not authorized)|sts:AssumeRole/i.test(m)) {
    const who = principalFromError(m);
    return `AWS refused to let ${ctx.group ? `${ctx.group}'s Workers` : 'the Workers'}${who ? ` (${who})` : ''} assume ${ctx.roleArn ?? 'the role'}: add ${who ?? "the Worker Group's ARN (Cribl.Cloud, Access > Trust)"} to the role's trust policy, with the same External ID. New run's Collector setup shows the statement.`;
  }
  if (/kms|KMS\.|decrypt/i.test(m)) return 'The objects are KMS-encrypted: allow kms:Decrypt on that key for the role, and in the key\'s policy.';
  if (/NoSuchBucket|bucket does not exist/i.test(m)) return `There is no bucket ${ctx.bucket ?? 'by that name'}: check the name.`;
  if (/PermanentRedirect|AuthorizationHeaderMalformed|wrong region|region .* is wrong|\b301\b/i.test(m)) return 'The bucket is in another region: set the Collector\'s region to the bucket\'s.';
  if (/InvalidAccessKeyId|SignatureDoesNotMatch|ExpiredToken|Could not load credentials|Missing credentials|CredentialsError/i.test(m)) return 'The Workers have no usable AWS sign-in: on Azure-based or hybrid groups without an AWS identity, save the Collector with access keys (or a secret) in Stream; for keys, check they are current.';
  if (/AccessDenied|Access Denied|\b403\b|Forbidden/i.test(m)) return `AWS denied reading ${ctx.bucket ? `s3://${ctx.bucket}` : 'the bucket'}: the role${ctx.roleArn ? ` ${ctx.roleArn}` : ''} (or a bucket policy) must allow s3:ListBucket on the bucket and s3:GetObject on the objects. New run's Collector setup shows the policy.`;
  return undefined;
}
