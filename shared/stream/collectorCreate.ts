// Create a Collector (1.3.113): a kept, named Collector in a Stream Worker Group, outside any run. Its
// settings come from an S3 bucket the user types, a Cribl Search S3 provider (its region and role, and
// optionally one of its datasets' bucket and path), or a Cribl Lake dataset. The app names it
// chunker_<name> (the app only ever writes chunker_* objects), marks it Keep so cleanup rules never
// remove it, and commits and deploys only its own files after the user's press. Never access keys:
// a provider that signs in with keys can't be copied (the app stores no credentials).
import type { CriblApi } from '../api.js';
import { appRulesetId, buildAppRuleset, collectorRulesets, rulesetWhat, sameRuleset } from './breakers.js';
import { buildCollector } from './collect.js';
import type { ProviderAuth, S3Provider } from './collectSetup.js';
export { s3Providers, type S3Provider } from './collectSetup.js';
import { GROUP_LOCK_MS } from '../engine/stream.js';
import { assertAppId } from '../ids.js';
import { HISTORY_PREFIX, cleanupGuard, commitOwn, recordKey, type CleanupCtx, type CleanupResult, type ObjKind, type ObjRecord } from './streamObjects.js';
import { errMsg } from '../text.js';
import type { CollectSource } from '../types.js';
import { quiet } from '../app/bestEffort.js';

export const NAMED_PREFIX = 'chunker_';
/** Stream ids: letters, digits, _ and -; the app keeps them short and lower case. */
export const NAME_MAX = 60;

/** chunker_<name> from what the user typed ('' when nothing usable is left). */
export function namedCollectorId(name: string): string {
  const slug = name.trim().toLowerCase().replace(/^chunker_/, '').replace(/[^a-z0-9_-]+/g, '_').replace(/^[_-]+|[_-]+$/g, '').slice(0, NAME_MAX);
  // 1.3.152: chunker_lake_… and chunker_s3_… are the engine's own Collector ids (collectorId), so a name that
  // starts that way gets c_ first: a Stream Replay run must never take a user's named Collector for its own.
  return slug ? `${NAMED_PREFIX}${/^(lake|s3)_/.test(slug) ? 'c_' : ''}${slug}` : '';
}

/** How a provider signs in, in words; `usable` false when a Collector can't copy it. */
export function providerAuthText(a: ProviderAuth): { text: string; usable: boolean } {
  if (a.kind === 'role') return { text: `Assumes ${a.roleArn}${a.externalId ? ' (with an External ID)' : ''}${a.base === 'keys' ? ', with access keys as the base sign-in: the Collector uses the Workers\' own AWS role as the base instead, so the role must trust the Worker Group' : ''}.`, usable: true };
  if (a.kind === 'auto') return { text: 'Uses the AWS role of the machine it runs on: the Collector uses the Workers\' own role.', usable: true };
  if (a.kind === 'keys') return { text: 'Signs in with access keys, which the app never copies. Save this Collector in Stream with the keys or a secret instead.', usable: false };
  return { text: 'The app couldn\'t read how it signs in; the Collector uses the Workers\' own role.', usable: true };
}

/** The S3 source a provider gives a bucket and path the user typed (or took from one of its datasets). */
export function sourceFromProvider(p: S3Provider, bucket: string, path?: string, region?: string): Extract<CollectSource, { kind: 's3' }> {
  return {
    kind: 's3',
    bucket: bucket.trim(),
    ...(path?.trim() ? { path: path.trim() } : {}),
    ...((region ?? p.region) ? { region: region ?? p.region } : {}),
    ...(p.auth.kind === 'role' ? { assumeRoleArn: p.auth.roleArn, ...(p.auth.externalId ? { externalId: p.auth.externalId } : {}) } : {}),
  };
}

export interface CreateCollectorSpec {
  group: string;
  /** What the user typed; the Collector is namedCollectorId(name). */
  name: string;
  description?: string;
  source: Exclude<CollectSource, { kind: 'saved' }>;
  /** Where its settings came from, for the description and the record. */
  from?: string;
}

/** What's wrong with a spec before anything is written. */
export function createProblems(spec: CreateCollectorSpec): string[] {
  const out: string[] = [];
  if (!spec.group) out.push('Choose a Worker Group.');
  if (!namedCollectorId(spec.name)) out.push('Give the Collector a name (letters, digits, _ or -).');
  const s = spec.source;
  if (s.kind === 'lake' && !s.dataset) out.push('Choose a Cribl Lake dataset.');
  if (s.kind === 's3') {
    if (!s.bucket.trim()) out.push('Enter the S3 bucket.');
    else if (/[\s/]/.test(s.bucket.trim()) || /^s3:/i.test(s.bucket.trim())) out.push('Enter the bucket name alone (no s3:// and no path); put the prefix under Path.');
    if (s.assumeRoleArn && !/^arn:aws[a-z-]*:iam::\d{12}:role\//.test(s.assumeRoleArn)) out.push('The AssumeRole ARN should look like arn:aws:iam::123456789012:role/name.');
  }
  return out;
}

/** The Collector body: what the app would save for a run, under the user's name. Carries no credentials. */
export function namedCollector(spec: CreateCollectorSpec): Record<string, unknown> {
  const id = namedCollectorId(spec.name);
  const desc = spec.description?.trim() || `Made in Chunker${spec.from ? ` from ${spec.from}` : ''}.`;
  return { ...buildCollector(spec.source, desc), id };
}

/** What a Create press does, in lines for the confirmation. */
export function describeCreate(spec: CreateCollectorSpec): string[] {
  const s = spec.source;
  const id = namedCollectorId(spec.name);
  const lines = [`Save Collector ${id} in Worker Group ${spec.group}.`];
  if (s.kind === 'lake') lines.push(`It reads the Cribl Lake dataset ${s.dataset}.`);
  else {
    lines.push(`It reads s3://${s.bucket}${s.path ?? ''}${s.region ? ` in ${s.region}` : ''}, signing in with ${s.assumeRoleArn ? `the Workers' AWS role, then assuming ${s.assumeRoleArn}` : 'the Workers\' own AWS role'}. No access keys.`);
    if (s.newRuleset) lines.push(`Save the Event Breaker ruleset ${appRulesetId(s.newRuleset)} (${rulesetWhat(s.newRuleset)}) if the group doesn't have it.`);
    else if (collectorRulesets(s).length) lines.push(`Break events with ${collectorRulesets(s).join(', ')}.`);
  }
  lines.push('Commit only the files this changes (jobs.yml, and breakers.yml for a new ruleset) and deploy the group. A deploy restarts its Workers\' processes.');
  lines.push('It is kept: no cleanup rule removes it. Choose it afterwards under A saved Collector, in New run or Ask Chunker.');
  return lines;
}

export interface CreateResult extends Pick<CleanupResult, 'commit' | 'deployed' | 'files' | 'leftAlone' | 'hold' | 'holdFor' | 'error'> {
  group: string;
  id: string;
  /** The ruleset the app saved with it, if any. */
  ruleset?: string;
}

/**
 * Saves the Collector (and the app's ruleset when the source asks for one), then commits only those
 * files and deploys. Refuses a name that exists, and holds, writing nothing, when someone else's
 * change sits in a file it would commit or a deploy would make other commits live (as cleanup does).
 */
export async function createCollector(api: CriblApi, spec: CreateCollectorSpec, ctx: CleanupCtx): Promise<CreateResult> {
  const id = namedCollectorId(spec.name);
  const res: CreateResult = { group: spec.group, id };
  const problems = createProblems(spec);
  if (problems.length) return { ...res, error: problems.join(' ') };
  assertAppId(id, 'Collector', 'create');
  const release = ctx.lock ? await ctx.lock(`stream/${spec.group}`, GROUP_LOCK_MS) : undefined;
  if (ctx.lock && !release) return { ...res, hold: `A Chunker run is changing Worker Group ${spec.group} right now. Try again in a minute.`, holdFor: 'read' };
  try {
    if (await api.savedCollector(spec.group, id)) return { ...res, error: `Worker Group ${spec.group} already has a Collector named ${id}. Choose another name, or pick it under A saved Collector.` };
    const s = spec.source;
    const rs = s.kind === 's3' && s.newRuleset ? buildAppRuleset(s.newRuleset) : undefined;
    const have = rs ? await api.streamBreaker(spec.group, String(rs.id)) : undefined;
    const writeRuleset = !!rs && !sameRuleset(have, rs);
    const kinds: ObjKind[] = writeRuleset ? ['collector', 'ruleset'] : ['collector'];
    const guard = await cleanupGuard(api, spec.group, kinds);
    if (guard.hold) return { ...res, hold: guard.hold.replace('this cleanup would commit', 'this would commit').replace("the cleanup's deploy", 'this deploy'), holdFor: guard.holdFor };
    if (rs && writeRuleset) {
      assertAppId(String(rs.id), 'Event Breaker ruleset', 'create');
      await api.saveBreaker(spec.group, rs, !!have);
      res.ruleset = String(rs.id);
    }
    await api.saveCollector(spec.group, namedCollector(spec), false);
    const done = await commitOwn(api, spec.group, kinds, guard.theirs, `Chunker: create Collector ${id}`, ctx.deploy !== false);
    Object.assign(res, done);
    const now = ctx.now();
    await ctx.kv?.put(recordKey(spec.group, 'collector', id), { group: spec.group, kind: 'collector', id, firstSeen: now, keep: true } satisfies ObjRecord).catch(quiet('collectorCreate'));
    if (res.ruleset) await ctx.kv?.put(recordKey(spec.group, 'ruleset', res.ruleset), { group: spec.group, kind: 'ruleset', id: res.ruleset, firstSeen: now, keep: true } satisfies ObjRecord).catch(quiet('collectorCreate'));
    const objects = [{ kind: 'collector' as const, id }, ...(res.ruleset ? [{ kind: 'ruleset' as const, id: res.ruleset }] : [])];
    await ctx.kv?.put(`${HISTORY_PREFIX}${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`, { at: now, by: ctx.by, action: 'create', group: spec.group, objects, commit: done.commit, files: done.files, deployed: done.deployed }).catch(quiet('collectorCreate'));
    return res;
  } catch (e) {
    return { ...res, error: errMsg(e) };
  } finally {
    await release?.();
  }
}
