// Test with the new ruleset (1.3.115): a ruleset the app makes isn't in Stream until it is saved,
// committed and deployed (Workers only run deployed config), so Check a sample can't use it before
// Start. On the user's press this saves only that ruleset, commits only breakers.yml (never anyone
// else's changes; holds instead, like cleanup), deploys, and waits for the Workers to run it. Start
// later finds it in place and doesn't write it again; Remove takes it out the same way (cleanupGroup).
import type { CriblApi } from '../api.js';
import { appRulesetId, buildAppRuleset, rulesetWhat, sameRuleset } from './breakers.js';
import { workersSettled } from './collect.js';
import { GROUP_LOCK_MS } from '../engine/stream.js';
import { assertAppId } from '../ids.js';
import { HISTORY_PREFIX, cleanupGuard, commitOwn, recordKey, type CleanupCtx, type CleanupResult, type ObjRecord } from './streamObjects.js';
import { errMsg } from '../text.js';
import type { AppRulesetSpec } from '../types.js';
import { quiet } from '../app/bestEffort.js';

export interface SampleRulesetResult extends Pick<CleanupResult, 'commit' | 'deployed' | 'files' | 'leftAlone' | 'hold' | 'holdFor' | 'error'> {
  id: string;
  /** The group already had it, the same: nothing was written. */
  already?: boolean;
}

/** What the press does, for the confirmation. */
export function describeSampleRuleset(group: string, spec: AppRulesetSpec): string[] {
  const id = appRulesetId(spec);
  return [
    `Save the Event Breaker ruleset ${id} in Worker Group ${group}: ${rulesetWhat(spec)}.`,
    `Commit only breakers.yml and deploy ${group}. A deploy restarts its Workers' processes; anything else uncommitted in ${group} stays as it is.`,
    'Wait until every Worker runs it, then check a sample with it. Nothing is sent anywhere.',
    'Afterwards, keep it (Start uses it as it is) or remove it, which commits and deploys breakers.yml again.',
  ];
}

/** Saves the app's ruleset alone, commits only its file and deploys. Holds, writing nothing, as cleanup does. */
export async function saveSampleRuleset(api: CriblApi, group: string, spec: AppRulesetSpec, ctx: CleanupCtx): Promise<SampleRulesetResult> {
  const rs = buildAppRuleset(spec);
  const id = String(rs.id);
  const res: SampleRulesetResult = { id };
  assertAppId(id, 'Event Breaker ruleset', 'create');
  const release = ctx.lock ? await ctx.lock(`stream/${group}`, GROUP_LOCK_MS) : undefined;
  if (ctx.lock && !release) return { ...res, hold: `A Chunker run is changing Worker Group ${group} right now. Try again in a minute.`, holdFor: 'read' };
  try {
    const have = await api.streamBreaker(group, id);
    if (sameRuleset(have, rs)) return { ...res, already: true };
    const guard = await cleanupGuard(api, group, ['ruleset']);
    if (guard.hold) return { ...res, hold: guard.hold.replace('this cleanup would commit', 'this would commit').replace("the cleanup's deploy", 'this deploy'), holdFor: guard.holdFor };
    await api.saveBreaker(group, rs, !!have);
    const done = await commitOwn(api, group, ['ruleset'], guard.theirs, `Chunker: Event Breaker ruleset ${id} for a sample check`, ctx.deploy !== false);
    Object.assign(res, done);
    const now = ctx.now();
    await ctx.kv?.put(recordKey(group, 'ruleset', id), { group, kind: 'ruleset', id, firstSeen: now } satisfies ObjRecord).catch(quiet('sampleRuleset'));
    await ctx.kv?.put(`${HISTORY_PREFIX}${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`, { at: now, by: ctx.by, action: 'create', group, objects: [{ kind: 'ruleset', id }], commit: done.commit, files: done.files, deployed: done.deployed }).catch(quiet('sampleRuleset'));
    return res;
  } catch (e) {
    return { ...res, error: errMsg(e) };
  } finally {
    await release?.();
  }
}

/** Waits until the group runs `commit` and every Worker is healthy on it (or `timeoutMs` passes). */
export async function waitGroupLive(api: CriblApi, group: string, commit: string, opts: { timeoutMs?: number; pollMs?: number; sleep?: (ms: number) => Promise<void>; now?: () => number; onWhy?: (why: string) => void } = {}): Promise<{ ok: boolean; seconds: number; why?: string }> {
  const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const t0 = now();
  let last = '';
  for (;;) {
    const v = await api.groupConfigVersion(group).catch(quiet('sampleRuleset'));
    const s = v && (commit.startsWith(v) || v.startsWith(commit)) ? workersSettled(await api.groupWorkers(group).catch(quiet('sampleRuleset', [])), commit) : { ok: false, why: `${group} doesn't run ${commit.slice(0, 7)} yet` };
    const seconds = Math.round((now() - t0) / 1000);
    if (s.ok) return { ok: true, seconds };
    if (s.why && s.why !== last) opts.onWhy?.((last = s.why));
    if (now() - t0 > (opts.timeoutMs ?? 240_000)) return { ok: false, seconds, why: s.why };
    await sleep(opts.pollMs ?? 5_000);
  }
}
