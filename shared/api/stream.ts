// Cribl REST client, part of shared/api.ts (1.3.109: split by area; CriblApi in shared/api.ts
// extends these in turn, so every method is still on CriblApi). Every path used here must be declared
// in config/policies.yml (policiesOnly / Strict mode).

import { jobLimitsOf, type JobLimits } from '../stream/groupScale.js';
import { capacityOf, ingestOf, type GroupLoad, type GroupSize, type OutputHealth } from '../stream/streamLoad.js';
import type { GitStatus, RoutesTable } from '../stream/streamRouting.js';
import { LAKE_RULESET, needsLakeRuleset, readCollectStats, runBody, type CollectJobInfo } from '../stream/collect.js';
import { parseRulesets, type BreakerRuleset } from '../stream/breakers.js';
import { collectErrorAdvice, identityFromEnv, s3Providers, type S3Provider, savedS3, searchS3Source, type AccessCheck, type CloudIdentity, type GroupCloud, type SearchS3Source } from '../stream/collectSetup.js';
import { assertAppId, CRIBL_HTTP_ID } from '../ids.js';
import { errMsg, numText } from '../text.js';
import { SAMPLE_EVENTS, SAMPLE_SECONDS, type SampleLogLine, type SampleResult, jobLine, maskSecrets, ApiError, SEARCH_GROUP, toError, taskErrorText } from './core.js';
import { CHANGED_LOG_WINDOW, MAX_CHANGED_COMMITS, diffLines, sameCommit, gitDate, filePaths } from './util.js';
import { CriblBase } from './base.js';
import { quiet, noteQuiet } from '../app/bestEffort.js';

/** One connected Worker of a group (groupWorkers). */
export interface GroupWorker {
  id: string;
  status: string;
  version?: string;
  processes: number;
}

export class CriblStream extends CriblBase {
  // ---- Stream Replay: a Worker Group's size and load (shared/stream/streamLoad.ts) ----------------------

  /** A Worker Group's size: Cribl-managed or not, its connected Workers and their processes. */
  async groupSize(group: string): Promise<GroupSize | undefined> {
    const [gr, wr] = await Promise.all([this.call('/products/stream/groups'), this.call('/master/workers')]);
    if (!gr.ok) return toError(gr);
    if (!wr.ok) return toError(wr);
    const g = ((await gr.json())?.items ?? []).find((x: Record<string, unknown>) => x.id === group) as Record<string, unknown> | undefined;
    if (!g) return undefined;
    const workers = ((await wr.json())?.items ?? [])
      .filter((w: Record<string, unknown>) => w.group === group && !w.disconnected && w.status !== 'shutting down')
      .map((w: { workerProcesses?: number; info?: { architecture?: string; cpus?: number } }) => ({
        processes: Math.max(1, Number(w.workerProcesses ?? w.info?.cpus ?? 1)),
        arm: /arm|aarch/i.test(String(w.info?.architecture ?? '')),
      }));
    const managed = g.provisioned === true && !g.onPrem;
    const rate = typeof g.estimatedIngestRate === 'number' ? g.estimatedIngestRate : undefined;
    return {
      id: group,
      managed,
      estimatedIngestRate: rate,
      ingestLimit: managed && rate ? ingestOf(rate) : undefined,
      workers: workers.length,
      processes: workers.reduce((n: number, w: { processes: number }) => n + w.processes, 0),
      arm: workers.length > 0 && workers.every((w: { arm: boolean }) => w.arm),
      capacity: capacityOf(workers),
    };
  }

  /**
   * 1.3.110: each connected Worker of a group, for the settle check after the app's own deploy
   * (shared/stream/collect.ts workersSettled). Live (demo, 2026-12-20): `status` "healthy", the config version
   * at `info.cribl.config.version` (7 characters, as configVersion), `connectionStatus` "connected".
   */
  async groupWorkers(group: string): Promise<GroupWorker[]> {
    const res = await this.call('/master/workers');
    if (!res.ok) return toError(res);
    return (((await res.json())?.items ?? []) as Array<Record<string, any>>)
      .filter((w) => w.group === group && !w.disconnected && w.status !== 'shutting down')
      .map((w) => ({
        id: String(w.id ?? ''),
        status: String(w.status ?? 'unknown'),
        ...(typeof w.info?.cribl?.config?.version === 'string' ? { version: w.info.cribl.config.version as string } : {}),
        processes: Math.max(1, Number(w.workerProcesses ?? 1)),
      }));
  }

  // ---- 1.3.127 Worker Group slots and Scale up for this run (shared/stream/groupScale.ts) ---------------

  /** The group's job limits (job-limits.yml), Cribl's defaults for what is unset. Read-only. */
  async jobLimits(group: string): Promise<JobLimits> {
    const res = await this.call(this.gp(group, '/system/job-limits'));
    if (res.status === 404) return jobLimitsOf(undefined);
    if (!res.ok) return toError(res);
    return jobLimitsOf((await res.json())?.items?.[0]);
  }

  /** Collector tasks running now across the group's running jobs (stats.tasks.inFlight), with each job's id. Read-only. */
  async groupTasksInFlight(group: string): Promise<{ total: number; jobs: Record<string, number> }> {
    const res = await this.call(this.gp(group, '/jobs'));
    if (!res.ok) return toError(res);
    const jobs: Record<string, number> = {};
    let total = 0;
    for (const j of ((await res.json())?.items ?? []) as Array<Record<string, any>>) {
      if (j?.status?.state !== 'running') continue;
      const n = Number(j?.stats?.tasks?.inFlight ?? 0);
      if (!Number.isFinite(n) || n <= 0) continue;
      jobs[String(j.id ?? '')] = n;
      total += n;
    }
    return { total, jobs };
  }

  /**
   * Resizes a Cribl-managed group: sends the whole group back with a new estimatedIngestRate (a partial
   * body is rejected, live 1.3.53). Refuses a group that isn't Cribl-managed. Returns the rate it had.
   */
  async resizeGroup(group: string, rate: number): Promise<number | undefined> {
    const gr = await this.call('/products/stream/groups');
    if (!gr.ok) return toError(gr);
    const g = ((await gr.json())?.items ?? []).find((x: Record<string, unknown>) => x.id === group) as Record<string, unknown> | undefined;
    if (!g) throw new Error(`Worker Group ${group} was not found.`);
    if (g.provisioned !== true || g.onPrem) throw new Error(`Worker Group ${group} is not Cribl-managed, so its size can't be changed from here.`);
    const was = typeof g.estimatedIngestRate === 'number' ? g.estimatedIngestRate : undefined;
    if (was === rate) return was;
    const res = await this.call(`/products/stream/groups/${encodeURIComponent(group)}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...g, estimatedIngestRate: rate }) });
    if (!res.ok) return toError(res);
    return was;
  }

  /** A Worker Group's throughput and its Destinations' and Cribl HTTP Source's health over the last `seconds`. */
  async streamGroupLoad(group: string, seconds: number): Promise<GroupLoad> {
    const latest = Math.floor(Date.now() / 1000);
    const q = (aggregations: string[], splitBys: string[]) => this.call('/system/metrics/query', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      // earliest/latest must be epoch seconds: relative strings ("-5m") match nothing.
      body: JSON.stringify({ where: `__worker_group==${JSON.stringify(group)}`, aggs: { aggregations, splitBys, timeWindowSeconds: seconds }, earliest: latest - seconds, latest }),
    });
    // Two reads: splitting by output or input drops the group's totals (live 2026-12-14).
    const [tr, hr] = await Promise.all([
      q(['sum("total.in_bytes").as("inBytes")', 'sum("total.out_bytes").as("outBytes")'], ['__worker_group']),
      q(['max("health.outputs").as("h")', 'sum("backpressure.outputs").as("bp")', 'sum("blocked.outputs").as("bl")', 'max("health.inputs").as("hi")'], ['__worker_group', 'output', 'input']),
    ]);
    if (!tr.ok) return toError(tr);
    if (!hr.ok) return toError(hr);
    const totals: Array<Record<string, unknown>> = (await tr.json())?.results ?? [];
    const rows: Array<Record<string, unknown>> = (await hr.json())?.results ?? [];
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    // Buckets are aligned to the window, so the read spans parts of two: divide by the time covered.
    const covered = (rs: Array<Record<string, unknown>>) => {
      const s = Math.max(latest - seconds, Math.min(...rs.map((r) => num(r.starttime))));
      const e = Math.min(latest, Math.max(...rs.map((r) => num(r.endtime))));
      return Number.isFinite(s) && Number.isFinite(e) && e > s ? e - s : seconds;
    };
    const span = totals.length ? covered(totals) : seconds;
    const inBytes = totals.reduce((n, r) => n + num(r.inBytes), 0);
    const outBytes = totals.reduce((n, r) => n + num(r.outBytes), 0);
    let source: number | undefined;
    const outputs = new Map<string, OutputHealth>();
    for (const r of rows) {
      if (typeof r.output === 'string') {
        const [type, ...rest] = r.output.split(':');
        const id = rest.join(':') || type;
        const o = outputs.get(id) ?? { id, type, health: 0, backpressure: 0, blocked: 0 };
        o.health = Math.max(o.health, num(r.h));
        o.backpressure += num(r.bp);
        o.blocked += num(r.bl);
        outputs.set(id, o);
      }
      if (r.input === `cribl_http:${CRIBL_HTTP_ID}`) source = Math.max(source ?? 0, num(r.hi));
    }
    return { inRate: inBytes / span, outRate: outBytes / span, outputs: [...outputs.values()], source };
  }

  // ---- Stream: Cribl HTTP Source, Destinations, Routes, commit and deploy (shared/stream/streamRouting.ts)

  protected gp(group: string, rest: string): string {
    return `/m/${encodeURIComponent(group)}${rest}`;
  }

  /** A group's Source by id, or undefined when it doesn't exist. */
  async streamInput(group: string, id: string): Promise<Record<string, unknown> | undefined> {
    const res = await this.call(this.gp(group, `/system/inputs/${encodeURIComponent(id)}`));
    if (res.status === 404) return undefined;
    if (!res.ok) return toError(res);
    const item = (await res.json())?.items?.[0];
    if (!item) return undefined;
    const { status: _status, ...conf } = item as Record<string, unknown>;
    return conf;
  }

  /** Replaces a Source (Cribl removes omitted fields, so pass the whole object). */
  async saveStreamInput(group: string, input: Record<string, unknown>): Promise<void> {
    if (input.id !== CRIBL_HTTP_ID) throw new Error(`Refusing to change Source ${String(input.id)}: the app only turns on ${CRIBL_HTTP_ID}.`);
    const res = await this.call(this.gp(group, `/system/inputs/${encodeURIComponent(String(input.id))}`), {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    });
    if (!res.ok) return toError(res);
  }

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

  async streamOutputs(group: string): Promise<Array<Record<string, unknown>>> {
    const res = await this.call(this.gp(group, '/system/outputs'));
    if (!res.ok) return toError(res);
    return ((await res.json())?.items ?? []).map(({ status: _s, ...o }: Record<string, unknown>) => o);
  }

  /** Creates a Destination, or replaces it when it already exists (idempotent setup). */
  async putStreamOutput(group: string, output: Record<string, unknown>): Promise<void> {
    const id = output.id;
    assertAppId(id, 'Destination');
    const init = { headers: { 'content-type': 'application/json' }, body: JSON.stringify(output) };
    const res = await this.call(this.gp(group, '/system/outputs'), { method: 'POST', ...init });
    if (res.ok) return;
    if (res.status !== 409 && res.status !== 400) return toError(res);
    const upd = await this.call(this.gp(group, `/system/outputs/${encodeURIComponent(id)}`), { method: 'PATCH', ...init });
    if (!upd.ok) return toError(upd);
  }

  /** Deletes one of the app's own Destinations (chunker_*, or chunker_* from before the rename). Missing counts as deleted. */
  async deleteStreamOutput(group: string, id: string): Promise<void> {
    assertAppId(id, 'Destination', 'delete');
    const res = await this.call(this.gp(group, `/system/outputs/${encodeURIComponent(id)}`), { method: 'DELETE' });
    if (res.status === 404) return;
    if (!res.ok) return toError(res);
  }

  /** Pipeline ids in a Worker Group, sorted, for the Route's Pipeline picker. */
  async streamPipelines(group: string): Promise<string[]> {
    const res = await this.call(this.gp(group, '/pipelines'));
    if (!res.ok) return toError(res);
    const items: { id?: unknown }[] = (await res.json())?.items ?? [];
    return items.map((p) => (typeof p.id === 'string' ? p.id : '')).filter(Boolean).sort();
  }

  async streamPipelineExists(group: string, id: string): Promise<boolean> {
    const res = await this.call(this.gp(group, `/pipelines/${encodeURIComponent(id)}`));
    if (res.status === 404) return false;
    if (!res.ok) return toError(res);
    return ((await res.json())?.items ?? []).length > 0;
  }

  async routesTable(group: string): Promise<RoutesTable> {
    const res = await this.call(this.gp(group, '/routes/default'));
    if (!res.ok) return toError(res);
    const t = (await res.json())?.items?.[0];
    if (!t || !Array.isArray(t.routes)) throw new ApiError(502, `Worker Group ${group} returned no Routing table.`);
    return t;
  }

  /** Replaces the whole Routing table (Cribl removes routes left out, so pass every route). */
  async saveRoutesTable(group: string, table: RoutesTable): Promise<void> {
    const res = await this.call(this.gp(group, '/routes/default'), {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(table),
    });
    if (!res.ok) return toError(res);
  }

  /** Uncommitted changes in a group's config. Undefined when versioning isn't available. */
  async versionStatus(group: string): Promise<GitStatus | undefined> {
    const res = await this.call(this.gp(group, '/version/status'));
    if (res.status === 404 || res.status === 501) return undefined;
    if (!res.ok) return toError(res);
    return (await res.json())?.items?.[0];
  }

    /**
   * Config files in the group's commits that are newer than `commit` (the version the group runs):
   * other people's committed but undeployed changes, which a deploy would make live too.
   * Cribl's /version/files?commit=X lists the files of commit X itself (a tree of path segments),
   * so this walks the group's log (GET /m/<group>/version, newest first, only commits that touch
   * the group) down to the deployed commit. When the deployed commit doesn't touch the group, the
   * Leader log (GET /version) gives its date and every newer group commit counts. Undefined when
   * the log can't be read (older Leaders), so callers say they couldn't check.
   */
  async filesChangedSince(group: string, commit: string): Promise<string[] | undefined> {
    const log = await this.versionLog(this.gp(group, `/version?count=${CHANGED_LOG_WINDOW}`));
    if (!log) return undefined;
    let at = log.findIndex((c) => sameCommit(c.hash, commit));
    if (at < 0) {
      const leader = await this.versionLog(`/version?count=${CHANGED_LOG_WINDOW * 2}`).catch(quiet('api/stream'));
      const dep = leader?.find((c) => sameCommit(c.hash, commit));
      const depAt = dep && gitDate(dep.date);
      if (depAt === undefined) return undefined;
      at = log.findIndex((c) => (gitDate(c.date) ?? Infinity) <= depAt);
      if (at < 0) at = log.length;
    }
    const newer = log.slice(0, at).slice(0, MAX_CHANGED_COMMITS);
    const files = await Promise.all(newer.map((c) => this.commitFilesOf(group, c.hash)));
    return [...new Set(files.flat())].sort();
  }

  /**
   * Commits only the given files in the group (effective config), when the user presses Commit and
   * deploy on the run page after reviewing them. Leader-level commit with the group named in the
   * body, as Cribl's own Terraform provider does (Cribl refuses `effective` without `group`).
   * Returns the commit id, or undefined when there was nothing to commit.
   */
  async commitFiles(group: string, files: string[], message: string): Promise<string | undefined> {
    if (!files.length) throw new Error('No files to commit.');
    const body = JSON.stringify({ message, group, effective: true, files });
    let res = await this.call('/version/commit', { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    // Older Leaders: the group-scoped path.
    if (res.status === 404 || res.status === 405) res = await this.call(this.gp(group, '/version/commit'), { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    if (!res.ok) return toError(res);
    const c = (await res.json())?.items?.[0]?.commit;
    return typeof c === 'string' && c ? c : undefined;
  }

  /** Deploys a commit to a Stream Worker Group (POST; the older PATCH forms as a fallback). */
  async deployGroup(group: string, version: string): Promise<void> {
    const path = `/products/stream/groups/${encodeURIComponent(group)}/deploy`;
    const init = { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ version }) };
    const res = await this.call(path, { method: 'POST', ...init });
    if (res.ok) return;
    if (res.status !== 404 && res.status !== 405) return toError(res);
    const old = await this.call(path, { method: 'PATCH', ...init });
    if (old.ok) return;
    if (old.status !== 404 && old.status !== 405) return toError(old);
    const legacy = await this.call(`/master/groups/${encodeURIComponent(group)}/deploy`, { method: 'PATCH', ...init });
    if (!legacy.ok) return toError(legacy);
  }

  /**
   * The uncommitted changes to one config file, against the last commit (GET /m/<group>/version/diff
   * ?filename=, Cribl's `git diff HEAD -- file`), as lines starting with +, - or a space. Undefined
   * when Cribl doesn't offer it.
   */
  async versionDiff(group: string, file: string): Promise<string[] | undefined> {
    const res = await this.call(this.gp(group, `/version/diff?commit=HEAD&diffLineLimit=400&filename=${encodeURIComponent(file)}`));
    if (res.status === 404 || res.status === 501) return undefined;
    if (!res.ok) return toError(res);
    return diffLines((await res.json())?.items?.[0]?.diffJson);
  }

  /** The files one commit changed in a group (GET /m/<group>/version/files?commit=<hash>). */
  async commitFilesOf(group: string, commit: string): Promise<string[]> {
    const res = await this.call(this.gp(group, `/version/files?commit=${encodeURIComponent(commit)}`));
    if (!res.ok) return toError(res);
    return filePaths((await res.json())?.items?.[0]?.items);
  }

  /** A git log from GET /version (Leader) or /m/<group>/version: [{hash, date}], newest first. */
  protected async versionLog(path: string): Promise<{ hash: string; date?: string }[] | undefined> {
    const res = await this.call(path);
    if (res.status === 404 || res.status === 501) return undefined;
    if (!res.ok) return toError(res);
    const items: unknown = (await res.json())?.items;
    if (!Array.isArray(items)) return undefined;
    return items
      .map((c) => ({ hash: String((c as { hash?: unknown })?.hash ?? ''), date: (c as { date?: string })?.date }))
      .filter((c) => c.hash);
  }

  /** The config version a group runs. */
  async groupConfigVersion(group: string): Promise<string | undefined> {
    const res = await this.call(`/products/stream/groups/${encodeURIComponent(group)}/configVersion`);
    if (res.status === 404) return undefined;
    if (!res.ok) return toError(res);
    const v = (await res.json())?.items?.[0];
    return typeof v === 'string' ? v : undefined;
  }
}
