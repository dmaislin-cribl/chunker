// Cribl REST client, part of shared/api.ts. 1.3.147: Stream Replay: Collectors, Event Breaker rulesets, capture, sample and access checks, and the Stream map's reads.
// Every path used here must be declared in config/policies.yml.

import { LAKE_RULESET, needsLakeRuleset, readCollectStats, runBody, type CollectJobInfo } from '../stream/collect.js';
import { parseRulesets, type BreakerRuleset } from '../stream/breakers.js';
import { collectErrorAdvice, identityFromEnv, s3Providers, type S3Provider, savedS3, searchS3Source, type AccessCheck, type CloudIdentity, type GroupCloud, type SearchS3Source } from '../stream/collectSetup.js';
import { assertAppId } from '../ids.js';
import { errMsg, numText } from '../text.js';
import { SAMPLE_EVENTS, SAMPLE_SECONDS, type SampleLogLine, type SampleResult, jobLine, maskSecrets, ApiError, SEARCH_GROUP, toError, taskErrorText } from './core.js';
import { CriblGroups } from './streamGroups.js';
import { quiet, noteQuiet } from '../app/bestEffort.js';

export class CriblCollect extends CriblGroups {
  // ---- Stream Replay: Collectors (shared/stream/collect.ts) ----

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
    // 1.3.152: like every other Stream write, only the app's own ids (chunker_*).
    assertAppId(job.id, 'Collector');
    const init = { headers: { 'content-type': 'application/json' }, body: JSON.stringify(job) };
    const res = exists
      ? await this.call(this.gp(group, `/lib/jobs/${encodeURIComponent(String(job.id))}`), { method: 'PATCH', ...init })
      : await this.call(this.gp(group, '/lib/jobs'), { method: 'POST', ...init });
    if (!res.ok) return toError(res);
  }

  /** Runs a Collector job body (shared/stream/collect.ts runBody); returns the job id. 429: the group's job limit is reached. */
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
    const res = await this.call(this.gp(group, `/jobs/${encodeURIComponent(id)}/errors`)).catch(quiet('api/stream'));
    if (!res?.ok) return undefined;
    return taskErrorText(await res.text());
  }

  /** A Worker Group's cloud and Workers, for the Collector setup guide (shared/stream/collectSetup.ts). */
  async groupCloud(group: string): Promise<GroupCloud | undefined> {
    const [gr, wr] = await Promise.all([this.call('/products/stream/groups'), this.call('/master/workers')]);
    if (!gr.ok) return toError(gr);
    const g = ((await gr.json())?.items ?? []).find((x: Record<string, unknown>) => x.id === group) as Record<string, any> | undefined;
    if (!g) return undefined;
    const workers = wr.ok ? ((await wr.json())?.items ?? []).filter((w: Record<string, unknown>) => w.group === group && !w.disconnected && w.status !== 'shutting down').length : 0;
    return { provider: typeof g.cloud?.provider === 'string' ? g.cloud.provider : undefined, region: typeof g.cloud?.region === 'string' ? g.cloud.region : undefined, onPrem: g.onPrem === true, provisioned: typeof g.provisioned === 'boolean' ? g.provisioned : undefined, workers };
  }

  /** Cribl's AWS account and the workspace name, read from a Cribl-managed Worker's env (shared/stream/collectSetup.ts). */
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

  /** A Worker Group's Event Breaker rulesets with their rules (shared/stream/breakers.ts). Read-only. */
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

  // ---- Stream map and cleanup (1.3.93, shared/stream/streamObjects.ts) ----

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
      note('job', `Stream refused the Preview run: ${errMsg(e)}`, 'error');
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
      cap.catch(quiet('api/stream'));
      await sleep(opts.resumeAfterMs ?? 1_000);
      try {
        note('resume', `POST /m/${group}/jobs/${jobId}/resume: HTTP ${await this.resumeCollectJob(group, jobId)}`);
      } catch (e) {
        note('resume', `Couldn't resume the job: ${errMsg(e)}`, 'error');
      }
      // Watch the job while the capture runs; once it has ended, give the last events a moment, then stop.
      const watch = (async () => {
        let last = '';
        while (capturing) {
          await sleep(opts.pollMs ?? 2_000);
          if (!capturing) break;
          try {
            info = await this.collectJob(group, jobId);
          } catch (quietErr) {
            noteQuiet('api/stream', quietErr);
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
      note('capture', `${numText(events.length)} event${events.length === 1 ? '' : 's'} captured${ctl?.signal.aborted ? ' (stopped when the job ended)' : ''}.`, events.length ? 'info' : 'warn');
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
        const ok = await this.cancelCollectJob(group, jobId).catch(quiet('api/stream', false));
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

  /**
   * Cribl Search's S3 dataset providers with the datasets that use them (1.3.113, Create Collector).
   * Only the type, id, description, region and role fields are kept: Cribl returns other providers'
   * stored secrets on this read, and the app never keeps or shows them.
   */
  async searchS3Providers(): Promise<S3Provider[]> {
    const res = await this.call(`/m/${SEARCH_GROUP}/search/dataset-providers`);
    if (!res.ok) return toError(res);
    const raw = (((await res.json())?.items ?? []) as Array<Record<string, unknown>>).filter((p) => p.type === 's3');
    const safe = raw.map((p) => ({ type: p.type, id: p.id, description: p.description, region: p.region, awsAuthenticationMethod: p.awsAuthenticationMethod, enableAssumeRole: p.enableAssumeRole, assumeRoleArn: p.assumeRoleArn, assumeRoleExternalId: p.assumeRoleExternalId }));
    return s3Providers(safe, await this.searchS3Datasets().catch(quiet('api/stream', [])));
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
      const msg = errMsg(e);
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
    } catch (quietErr) {
      noteQuiet('api/stream', quietErr);
      return false;
    }
  }
}
