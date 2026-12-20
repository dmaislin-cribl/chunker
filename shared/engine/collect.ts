// Stream Replay in the engine: the Collector setup before any chunk runs (check the Destination,
// save the app's Collector, commit and deploy it), and the job adapter that lets the chunk loop
// run Collector jobs in Stream the way it runs searches.
import { ApiError, type CriblApi } from '../api.js';
import { collectErrorAdvice } from '../collectSetup.js';
import { buildAppRuleset, collectorRulesets, isBreakersFile, sameRuleset } from '../breakers.js';
import { WORKERS_SETTLE_MIN_MS, WORKERS_STEADY_MS, buildCollector, collectStatus, collectorId, isJobsFile, runBody, sameCollector, workersSettled } from '../collect.js';
import { DEPLOY_WAIT_MS, shortFiles, statusPaths, undeployedChanges } from '../streamRouting.js';
import type { CollectConfig, Run } from '../types.js';
import { CREATE_RETRY_MS, type EngineDeps, backoffMs, errMessage, isTransient, log, permissionHint } from './core.js';
import { setFinal } from './step.js';

class Refused extends Error {}

/** On hold: how often the engine looks again at someone else's changes in the way (1.3.92). */
export const COLLECT_HOLD_POLL_MS = 30_000;

/** Waits for someone else's changes in Stream instead of failing the run; logged when the reason changes. */
function hold(run: Run, s: NonNullable<Run['collect']>, now: number, why: string, holdFor: 'commit' | 'deploy'): false {
  if (s.hold !== why) log(run, now, 'warn', `On hold: ${why} Checked again every ${COLLECT_HOLD_POLL_MS / 1000} seconds; Stop the run to give up.`);
  s.hold = why;
  s.holdFor = holdFor;
  s.holdSince ??= now;
  s.retryAt = now + COLLECT_HOLD_POLL_MS;
  return false;
}

function endHold(run: Run, s: NonNullable<Run['collect']>, now: number): void {
  log(run, now, 'info', 'No longer on hold: nothing of anyone else\'s is in the way in Stream now.');
  delete s.hold;
  delete s.holdSince;
  delete s.holdFor;
}

/** Stream Replay runs whose Collector isn't ready yet. */
export function collectPending(run: Run): boolean {
  return run.config.delivery === 'collect' && run.collect?.state === 'pending';
}

const sameVersion = (a: string | undefined, b: string | undefined) => !!a && !!b && (a.startsWith(b) || b.startsWith(a));

/**
 * Gets the run's Collector ready. A saved Collector of the user's is only checked. For a Lake
 * dataset or S3 bucket the app saves its own Collector (reused as it is when one already reads the
 * same thing), commits only that change and deploys the group, then waits for the group to run it.
 * It refuses, before writing anything, when the group has someone else's changes that a deploy
 * would also make live. Returns true when chunks may run.
 */
export async function setupCollect(run: Run, deps: EngineDeps): Promise<boolean> {
  const cfg = run.config.collect;
  const s = (run.collect ??= { state: 'pending' });
  if (s.state === 'ready') return true;
  if (s.state === 'failed') return false;
  const now = deps.now();
  if ((s.retryAt ?? 0) > now) return false;
  try {
    if (!cfg) throw new Refused('This Stream Replay run has no Collector set.');
    const g = cfg.group;
    if (s.commit && !s.deployedAt) {
      // 1.3.76: committed in an earlier pass, but the deploy failed or never ran: deploy that commit.
      await deps.api.deployGroup(g, s.commit);
      s.deployedAt = deps.now();
      log(run, deps.now(), 'info', `Deployed Worker Group ${g} (${s.commit.slice(0, 7)}), the commit with Collector ${s.jobId}.`);
      return false;
    }
    if (s.deployedAt) {
      const live = await deps.api.groupConfigVersion(g);
      const late = now - s.deployedAt > DEPLOY_WAIT_MS;
      if (!sameVersion(live, s.commit)) {
        if (late) ready(run, now, `Worker Group ${g} has not reported version ${s.commit?.slice(0, 7)} after ${DEPLOY_WAIT_MS / 60_000} minutes (it reports ${live ?? 'nothing'}). Starting anyway.`, 'warn');
        return (s.state as string) === 'ready';
      }
      // 1.3.110: the Workers restart their processes after a deploy; a chunk started then loses tasks.
      const w = await deps.api.groupWorkers(g).then((ws) => workersSettled(ws, s.commit!), () => undefined);
      if (w && !w.ok) {
        delete s.settledAt;
        if (late) {
          ready(run, now, `Worker Group ${g} runs version ${s.commit?.slice(0, 7)}, but after ${DEPLOY_WAIT_MS / 60_000} minutes ${w.why}. Starting anyway; a chunk whose tasks fail can be re-run.`, 'warn');
          return true;
        }
        if (s.settleWhy !== w.why) log(run, now, 'info', `Waiting for Worker Group ${g} to settle after the deploy: ${w.why}.`);
        s.settleWhy = w.why;
        return false;
      }
      // Settled (or the Workers can't be read: then only the minimum wait).
      s.settledAt ??= now;
      const steady = !w || now - s.settledAt >= WORKERS_STEADY_MS;
      if ((steady && now - s.deployedAt >= WORKERS_SETTLE_MIN_MS) || late) {
        delete s.settledAt;
        delete s.settleWhy;
        ready(run, now, `Worker Group ${g} is running Collector ${s.jobId}${w ? ', and every Worker is healthy on the new version' : ' (its Workers could not be read, so the app waited the minimum after the deploy)'}.`);
        return true;
      }
      return false;
    }
    // Where the events go must exist first.
    if (cfg.output) {
      const outputs = new Set((await deps.api.streamOutputs(g)).map((o) => String(o.id)));
      if (!outputs.has(cfg.output)) throw new Refused(`Worker Group ${g} has no Destination ${cfg.output}.`);
      if (cfg.pipeline && !(await deps.api.streamPipelineExists(g, cfg.pipeline))) throw new Refused(`Worker Group ${g} has no Pipeline ${cfg.pipeline}.`);
    }
    const id = collectorId(cfg.source);
    s.jobId = id;
    const have = await deps.api.savedCollector(g, id);
    if (cfg.source.kind === 'saved') {
      if (!have) throw new Refused(`Worker Group ${g} has no saved Collector ${id}.`);
      if (have.type !== 'collection') throw new Refused(`${id} in Worker Group ${g} is not a Collector.`);
      ready(run, now, `Using Collector ${id} (${(have.collector as { type?: string } | undefined)?.type ?? 'collector'}) in Worker Group ${g}${target(cfg)}. Nothing changed in Stream.`);
      return true;
    }
    if (cfg.source.kind === 's3') {
      const cloud = await deps.api.groupCloud(g).catch(() => undefined);
      if (cloud?.provider === 'azure') throw new Refused(`Worker Group ${g} runs on Azure, and Azure-based Workers have no AWS identity, so the S3 Collector couldn't sign in with a role. Save an S3 Collector with access keys (or a secret) in Stream and choose A saved Collector, or use an AWS-based group.`);
    }
    const want = buildCollector(cfg.source, `Saved by the Chunker app for Stream Replay (first used by run ${run.config.name}).`);
    // 1.3.92: the app's own Event Breaker ruleset, made with the Collector when the run asks for one.
    const spec = cfg.source.kind === 's3' ? cfg.source.newRuleset : undefined;
    const wantRs = spec ? buildAppRuleset(spec) : undefined;
    const haveRs = wantRs ? await deps.api.streamBreaker(g, String(wantRs.id)) : undefined;
    const rsSame = !wantRs || sameRuleset(haveRs, wantRs);
    // 1.3.76: saved in an earlier pass of this run (the commit failed or the engine stopped) still needs committing.
    const resumeCommit = (!!s.saved || !!s.rulesetSaved) && !!have && sameCollector(have, want) && rsSame;
    // 1.3.93: the Stream map's record of what this run uses (and what the app just saved).
    const note = (savedJobs: boolean, savedRules: boolean) => deps.noteObjects?.([{ group: g, kind: 'collector', id, saved: savedJobs }, ...collectorRulesets(cfg.source).map((r) => ({ group: g, kind: 'ruleset' as const, id: r, saved: savedRules && r === wantRs?.id }))], run);
    if (have && sameCollector(have, want) && rsSame && !resumeCommit) {
      if (s.hold) endHold(run, s, now);
      await note(false, false);
      ready(run, now, `Using Collector ${id}${wantRs ? ` and Event Breaker ruleset ${String(wantRs.id)}` : ''}, saved by an earlier run, in Worker Group ${g}${target(cfg)}. Nothing changed in Stream.`);
      return true;
    }
    // The files the app writes: jobs.yml for the Collector, breakers.yml for its ruleset. A file the app
    // already wrote in an earlier pass of this run is its own to commit.
    const writesJobs = !have || !sameCollector(have, want) || !!s.saved;
    const writesRules = !rsSame || !!s.rulesetSaved;
    const mine = (p: string) => (writesJobs && isJobsFile(p)) || (writesRules && isBreakersFile(p));
    const wroteBefore = (p: string) => (!!s.saved && isJobsFile(p)) || (!!s.rulesetSaved && isBreakersFile(p));
    // Before writing: nothing of anyone else's may go live with the deploy, or sit in a file the app commits.
    // Cribl commits whole files and deploys whole versions, so the app waits (on hold) rather than take
    // someone else's change along; everything else uncommitted in the group is left exactly as it is.
    // The ruleset the Collector needs must go out with this deploy too, so pending ruleset changes count.
    const before = await deps.api.versionStatus(g);
    const theirs = (before ? statusPaths(before) : []).filter((p) => p.startsWith(`groups/${g}/`));
    const shared = theirs.filter((p) => !wroteBefore(p) && (mine(p) || (!!wantRs && isBreakersFile(p))));
    if (shared.length) return hold(run, s, now, `Worker Group ${g} has someone else's uncommitted changes in ${shortFiles(shared, g)}, the file${shared.length === 1 ? '' : 's'} the app would commit ${wantRs && writesJobs ? 'its Collector and Event Breaker ruleset' : wantRs ? 'its Event Breaker ruleset' : 'its Collector'} in. Cribl commits whole files, so committing now would take their change along. Commit or undo it in Stream and the run carries on by itself.`, 'commit');
    s.baseVersion = await deps.api.groupConfigVersion(g);
    const changed = s.baseVersion ? await deps.api.filesChangedSince(g, s.baseVersion).catch(() => undefined) : undefined;
    const others = undeployedChanges(g, changed, before);
    if (others.length) return hold(run, s, now, `Worker Group ${g} has changes committed but not deployed (${shortFiles(others, g)}). A deploy makes every commit up to it live, so deploying the Collector would make those live too. Deploy or revert them in Stream and the run carries on by itself.`, 'deploy');
    if (s.hold) endHold(run, s, now);
    if (!resumeCommit) {
      // Recorded and saved first, so a crash after the write still commits it on the next pass.
      const rulesNow = !!wantRs && !rsSame;
      const jobsNow = !have || !sameCollector(have, want);
      if (rulesNow) s.rulesetSaved = true;
      if (jobsNow) s.saved = true;
      await deps.checkpoint?.(run);
      if (wantRs && rulesNow) {
        await deps.api.saveBreaker(g, wantRs, !!haveRs);
        log(run, deps.now(), 'info', `${haveRs ? 'Updated' : 'Made'} Event Breaker ruleset ${String(wantRs.id)} in Worker Group ${g} (one event per item of ${spec!.arrayField}${spec!.timeField ? `, time from ${spec!.timeField}` : ''}).`);
      }
      if (jobsNow) await deps.api.saveCollector(g, want, !!have);
      await note(jobsNow, rulesNow);
    }
    const after = await deps.api.versionStatus(g);
    // Only the app's own files (1.3.76, 1.3.92): never anything else that changed in the group meanwhile.
    const ours = (after ? statusPaths(after) : []).filter((p) => p.startsWith(`groups/${g}/`) && mine(p) && (wroteBefore(p) || !theirs.includes(p)));
    const leftAlone = (after ? statusPaths(after) : []).filter((p) => p.startsWith(`groups/${g}/`) && !ours.includes(p));
    if (!resumeCommit && (!have || !sameCollector(have, want))) log(run, deps.now(), 'info', `${have ? 'Updated' : 'Saved'} Collector ${id} in Worker Group ${g} (${cfg.source.kind === 'lake' ? `Cribl Lake dataset ${cfg.source.dataset}` : `S3 bucket ${cfg.source.bucket}${cfg.source.path ? `, path ${cfg.source.path}` : ''}, ${cfg.source.assumeRoleArn ? 'assuming the role you gave' : "with the Workers' IAM role"}`}${collectorRulesets(cfg.source).length ? `, Event Breakers ${collectorRulesets(cfg.source).join(', ')}` : ''}).`);
    if (!ours.length) {
      ready(run, deps.now(), `Collector ${id} has nothing to commit in Worker Group ${g}; starting now.`);
      return true;
    }
    const commit = await deps.api.commitFiles(g, ours, `Chunker: ${writesJobs ? `Collector ${id}` : ''}${writesJobs && wantRs && writesRules ? ' and ' : ''}${wantRs && writesRules ? `Event Breaker ruleset ${String(wantRs.id)}` : ''} for Stream Replay run ${run.config.name}`);
    if (!commit) {
      ready(run, deps.now(), `Collector ${id} was already committed in Worker Group ${g}; starting now.`);
      return true;
    }
    s.commit = commit;
    await deps.checkpoint?.(run);
    await deps.api.deployGroup(g, commit);
    s.deployedAt = deps.now();
    delete s.error;
    delete s.errorSince;
    delete s.retries;
    log(run, deps.now(), 'info', `Committed only ${shortFiles(ours, g)} and deployed Worker Group ${g} (${commit.slice(0, 7)}).${leftAlone.length ? ` Left ${leftAlone.length === 1 ? '1 other uncommitted file' : `${leftAlone.length} other uncommitted files`} in ${g} as ${leftAlone.length === 1 ? 'it was' : 'they were'} (${shortFiles(leftAlone.slice(0, 3), g)}${leftAlone.length > 3 ? ', …' : ''}).` : ''} The run starts once the group runs it.`);
    return false;
  } catch (e) {
    if (!(e instanceof Refused) && isTransient(e)) {
      s.errorSince ??= now;
      if (now - s.errorSince <= CREATE_RETRY_MS) {
        const tries = (s.retries = (s.retries ?? 0) + 1);
        s.error = `Trying again (attempt ${tries + 1}): ${errMessage(e)}`;
        s.retryAt = now + backoffMs(tries, 5_000, 120_000);
        if (tries === 1) log(run, now, 'warn', `Could not set up the Collector yet (${errMessage(e)}). Trying again for up to ${CREATE_RETRY_MS / 60_000} minutes.`);
        return false;
      }
    }
    s.state = 'failed';
    s.error = e instanceof Refused ? e.message : `Could not set up the Collector: ${permissionHint(errMessage(e)) ?? errMessage(e)}`;
    setFinal(run, 'failed', now);
    log(run, now, 'error', s.error);
    return false;
  }
}

function target(cfg: CollectConfig): string {
  return cfg.output ? `, sending straight to Destination ${cfg.output}${cfg.pipeline && cfg.pipeline !== 'passthru' ? ` through Pipeline ${cfg.pipeline}` : ''}` : ", sending through the group's Routes";
}

function ready(run: Run, now: number, message: string, level: 'info' | 'warn' = 'info'): void {
  const s = run.collect!;
  s.state = 'ready';
  delete s.error;
  delete s.errorSince;
  delete s.retries;
  delete s.retryAt;
  log(run, now, level, message);
}

/**
 * The chunk loop's job calls, for a Stream Replay run: a "job" is a Collector run in Stream over the
 * chunk's window. Search-only calls (results, progress) report nothing. Everything else is the API.
 */
export function collectApi(api: CriblApi, run: Run): CriblApi {
  const cfg = run.config.collect!;
  const g = cfg.group;
  const a = Object.create(api) as CriblApi;
  const jobId = () => run.collect?.jobId ?? collectorId(cfg.source);
  a.createJob = async (_query, earliest, latest) => {
    // Read fresh each time and never stored: a saved Collector may carry its own auth.
    const job = await api.savedCollector(g, jobId());
    if (!job) throw new ApiError(404, `Worker Group ${g} has no saved Collector ${jobId()} any more.`);
    return api.runCollectJob(g, runBody(job, cfg, Number(earliest), Number(latest)));
  };
  a.jobState = async (id) => ({ status: collectStatus(await api.collectJob(g, id)) });
  // Collector jobs aren't in Search's job list: each is checked on its own.
  a.jobStates = async () => new Map();
  a.jobFailure = async (id) => {
    const info = await api.collectJob(g, id).catch(() => undefined);
    const errors = await api.collectJobErrors(g, id);
    const t = info?.tasks;
    const counts = t && (t.failed || t.orphaned) ? ` ${t.failed ?? 0} of ${t.count ?? '?'} tasks failed${t.orphaned ? `, ${t.orphaned} orphaned` : ''}.` : '';
    const detail = errors ?? info?.reason;
    const src = cfg.source.kind === 's3' ? cfg.source : undefined;
    const advice = collectErrorAdvice(detail, { group: g, bucket: src?.bucket, roleArn: src?.assumeRoleArn });
    return { reason: `The Collector job ${info?.state ?? 'failed'} in Worker Group ${g}.${counts}${detail ? ` ${/[.!?)]$/.test(detail) ? detail : `${detail}.`}` : ''}${advice ? ` ${advice}` : ''}`, provisioning: false };
  };
  a.cancelJob = (id) => api.cancelCollectJob(g, id);
  a.jobProgress = async () => undefined;
  a.resultCount = async () => undefined;
  a.sendMetrics = async (id) => {
    const info = await api.collectJob(g, id);
    const nothing = (info.tasks?.finished ?? 0) === 0 && !info.events;
    return { sent: info.events ?? (nothing ? 0 : undefined), dropped: nothing ? 0 : undefined, bytesIn: info.bytes, eventsIn: info.events };
  };
  a.readStats = async (id) => {
    const info = await api.collectJob(g, id).catch(() => undefined);
    return { bytes: info?.bytes, events: info?.events };
  };
  return a;
}
