// Cribl REST client, part of shared/api.ts. 1.3.147: a Worker Group's size, Workers, task slots, scaling and load (CriblBase < CriblGroups < CriblCollect < CriblStream).
// Every path used here must be declared in config/policies.yml.

import { jobLimitsOf, type JobLimits } from '../stream/groupScale.js';
import { capacityOf, ingestOf, type GroupLoad, type GroupSize, type OutputHealth } from '../stream/streamLoad.js';
import { CRIBL_HTTP_ID } from '../ids.js';
import { toError } from './core.js';
import { CriblBase } from './base.js';

/** One connected Worker of a group (groupWorkers). */
export interface GroupWorker {
  id: string;
  status: string;
  version?: string;
  processes: number;
}

export class CriblGroups extends CriblBase {
  /** A path in a Worker Group's context: /m/<group><rest>. */
  protected gp(group: string, rest: string): string {
    return `/m/${encodeURIComponent(group)}${rest}`;
  }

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
}
