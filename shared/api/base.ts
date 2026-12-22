// Cribl REST client, part of shared/api.ts (1.3.109: split by area; CriblApi in shared/api.ts
// extends these in turn, so every method is still on CriblApi). Every path used here must be declared
// in config/policies.yml (policiesOnly / Strict mode).

import { fillTimeTokens } from '../plan/query.js';
import { type FetchFn, ApiError, SEARCH_GROUP, isTerminalJobStatus, type SendMetrics, type WorkerGroup, CallBudget, toError, parseResults, type ResultsPage, resultsHeader, type SearchJobInfo, type Provisioning, type JobStateItem, PROVISIONING_GRACE_MS, provisioningOf, isProvisioningFailure, PROVISIONING_FAILED, ProvisioningError, isCanceledInfo, jobError, toJobInfo } from './core.js';
import { parseExportStats } from './util.js';
import { quiet, noteQuiet } from '../app/bestEffort.js';

export class CriblBase {
  protected readonly fetchFn: FetchFn;
  protected readonly base: string;
  readonly budget?: CallBudget;

  constructor(fetchFn: FetchFn, base: string, budget?: CallBudget) {
    this.fetchFn = fetchFn;
    this.base = base.replace(/\/$/, '');
    this.budget = budget;
  }

  protected call(path: string, init?: RequestInit): Promise<Response> {
    this.budget?.take();
    return this.fetchFn(`${this.base}${path}`, init);
  }

  protected jobs(suffix = ''): string {
    return `/m/${SEARCH_GROUP}/search/jobs${suffix}`;
  }

  protected job(id: string, suffix = ''): string {
    return this.jobs(`/${encodeURIComponent(id)}${suffix}`);
  }

  // ---- Search jobs -------------------------------------------------------------------------------

  async createJob(query: string, earliest: number | string, latest: number | string): Promise<string> {
    const res = await this.call(this.jobs(), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      // {{earliest}} and {{latest}} in the query become this search's own range (query.ts fillTimeTokens).
      body: JSON.stringify({ query: fillTimeTokens(query, earliest, latest), earliest, latest }),
    });
    if (!res.ok) return toError(res);
    const id = (await res.json())?.items?.[0]?.id;
    if (!id) throw new Error('Cribl Search did not return a job id.');
    return id;
  }

  async jobStatus(id: string): Promise<string> {
    return (await this.jobState(id)).status;
  }

  /** A job's status, plus whether Cribl is still provisioning compute for it. */
  /**
   * The state of many jobs in one call (1.3.58): the full job list filtered by id carries each job's
   * status, completionInfo (so a cancel shows, live 2026-12-15) and pending compute. A job the list
   * doesn't return is left out; the caller checks it on its own (jobState), which also sees a 404.
   */
  async jobStates(ids: string[]): Promise<Map<string, JobStateItem>> {
    const out = new Map<string, JobStateItem>();
    if (!ids.length) return out;
    const q = new URLSearchParams({ limit: String(ids.length), offset: '0' });
    for (const id of ids) q.append('id', id);
    const res = await this.call(this.jobs(`?${q}`));
    if (!res.ok) return toError(res);
    const body = await res.json();
    const items: Record<string, unknown>[] = Array.isArray(body) ? body : (body?.items ?? []);
    const wanted = new Set(ids);
    for (const item of items) {
      const id = typeof item?.id === 'string' ? item.id : undefined;
      if (!id || !wanted.has(id)) continue;
      let status = typeof item.status === 'string' ? item.status : 'unknown';
      if (status === 'completed') {
        const info = jobError(item);
        if (info && isCanceledInfo(info)) status = 'canceled';
      }
      const provisioning = isTerminalJobStatus(status) ? undefined : provisioningOf(item);
      const t0 = Number(item.timeStarted);
      const t1 = Number(item.timeCompleted);
      const ranMs = isTerminalJobStatus(status) && t0 > 0 && t1 >= t0 ? t1 - t0 : undefined;
      out.set(id, { status, ...(provisioning ? { provisioning } : {}), ...(ranMs !== undefined ? { ranMs } : {}) });
    }
    return out;
  }

  async jobState(id: string): Promise<{ status: string; provisioning?: Provisioning }> {
    const res = await this.call(this.job(id, '/status'));
    if (!res.ok) return toError(res);
    const body = await res.json();
    const status = body?.status ?? body?.items?.[0]?.status ?? 'unknown';
    if (status === 'completed') {
      // Cribl reports a canceled search as completed: only the job's completionInfo says so ("User
      // canceled execution", seen live 2026-12-15). One more read, once, when the job ends.
      const info = await this.call(this.job(id)).then(async (r) => (r.ok ? jobError((await r.json())?.items?.[0]) : undefined)).catch(quiet('api/base'));
      if (info && isCanceledInfo(info)) return { status: 'canceled' };
    }
    const provisioning = isTerminalJobStatus(status) ? undefined : provisioningOf(body);
    return provisioning ? { status, provisioning } : { status };
  }

  /** Human-readable failure reason for a finished job, if Cribl reports one. */
  async jobFailureReason(id: string): Promise<string | undefined> {
    return (await this.jobFailure(id)).reason;
  }

  /** Why a finished job failed, and whether it was Cribl failing to provision compute. */
  async jobFailure(id: string): Promise<{ reason?: string; provisioning: boolean }> {
    try {
      const res = await this.call(this.job(id));
      if (!res.ok) return { provisioning: false };
      const item = (await res.json())?.items?.[0];
      const info = jobError(item)?.slice(0, 400);
      if (isProvisioningFailure(item)) return { reason: info ? `${PROVISIONING_FAILED} Cribl said: ${info}` : PROVISIONING_FAILED, provisioning: true };
      return { reason: info, provisioning: false };
    } catch (quietErr) {
      noteQuiet('api/base', quietErr);
      return { provisioning: false };
    }
  }

  /** Called while a waited-for job is provisioning compute (state) and once it stops (undefined). The UI shows a notice. */
  onProvisioning?: (jobId: string, state: Provisioning | undefined) => void;

  /** Total events the job returned, from the results header. */
  async resultCount(id: string): Promise<number | undefined> {
    try {
      const res = await this.call(this.job(id, '/results?limit=1'));
      if (!res.ok) return undefined;
      return parseResults(await res.text()).total;
    } catch (quietErr) {
      noteQuiet('api/base', quietErr);
      return undefined;
    }
  }

  async results(id: string, limit: number): Promise<{ rows: Record<string, unknown>[]; total?: number }> {
    const res = await this.call(this.job(id, `/results?limit=${limit}`));
    if (!res.ok) return toError(res);
    return parseResults(await res.text());
  }

  /** Events delivered / dropped by a job's send operator (Cribl.Cloud reports this in job metrics). */
  async sendMetrics(id: string): Promise<SendMetrics | undefined> {
    try {
      const res = await this.call(this.job(id, '/metrics'));
      if (!res.ok) return undefined;
      const body = await res.json();
      const m = body?.metrics ?? body?.items?.[0]?.metrics ?? body;
      const sent = m?.sendMetrics?.eventsOut;
      if (sent === undefined) return undefined;
      const t = m?.totalMetrics ?? {};
      const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined);
      return { sent, dropped: m?.sendMetrics?.droppedEvents, ...(num(t.bytesIn) !== undefined ? { bytesIn: num(t.bytesIn) } : {}), ...(num(t.eventsIn) !== undefined ? { eventsIn: num(t.eventsIn) } : {}) };
    } catch (quietErr) {
      noteQuiet('api/base', quietErr);
      return undefined;
    }
  }

  /** What a finished job read, from its metrics (totalMetrics bytesIn / eventsIn). Undefined fields when Cribl reports none. */
  async readStats(id: string): Promise<{ bytes?: number; events?: number }> {
    try {
      const res = await this.call(this.job(id, '/metrics'));
      if (!res.ok) return {};
      const body = await res.json();
      const t = (body?.metrics ?? body?.items?.[0]?.metrics ?? body)?.totalMetrics ?? {};
      const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined);
      return { bytes: num(t.bytesIn), events: num(t.eventsIn) };
    } catch (quietErr) {
      noteQuiet('api/base', quietErr);
      return {};
    }
  }

  /** Events a job has passed on so far (totalMetrics.eventsOut), for a running export without tee
   * (shared/run/liveCounts.ts). Undefined when Cribl reports none. */
  async jobEventsOut(id: string): Promise<number | undefined> {
    const res = await this.call(this.job(id, '/metrics'));
    if (!res.ok) return toError(res);
    const body = await res.json();
    const v = (body?.metrics ?? body?.items?.[0]?.metrics ?? body)?.totalMetrics?.eventsOut;
    return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined;
  }

  /**
   * Progress counters of a running job, from its metrics: bytes and events read, and events sent.
   * Undefined when Cribl reports none, so stall detection then stays out of the way.
   */
  async jobProgress(id: string): Promise<{ value: number; out: number } | undefined> {
    try {
      const res = await this.call(this.job(id, '/metrics'));
      if (!res.ok) return undefined;
      const body = await res.json();
      const m = body?.metrics ?? body?.items?.[0]?.metrics ?? body;
      const t = m?.totalMetrics ?? {};
      const nums = [t.bytesIn, t.eventsIn, t.objectsSearched, m?.sendMetrics?.eventsOut].filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
      if (!nums.length) return undefined;
      return { value: nums.reduce((a, b) => a + b, 0), out: typeof m?.sendMetrics?.eventsOut === 'number' ? m.sendMetrics.eventsOut : 0 };
    } catch (quietErr) {
      noteQuiet('api/base', quietErr);
      return undefined;
    }
  }

  /**
   * Events written / dropped by a job's export operator, from the statistics events it returns
   * instead of results (tee=false). Job send metrics are used only if there are none.
   */
  async exportStats(id: string): Promise<SendMetrics | undefined> {
    // The statistics events in the results are authoritative. Job metrics only describe `send`,
    // and report 0 for an export, so they are a fallback for when no statistics are found.
    try {
      const res = await this.call(this.job(id, '/results?limit=10000'));
      if (res.ok) {
        const stats = parseExportStats(parseResults(await res.text()).rows);
        if (stats) return stats;
      }
    } catch (quietErr) {
      noteQuiet('api/base', quietErr);
      /* fall through */
    }
    const m = await this.sendMetrics(id);
    return m && (m.sent ?? 0) > 0 ? m : undefined;
  }

  /**
   * Waits for a job to finish (UI helpers only; the engine never blocks like this). Resolves true
   * when it completed, false when `isCurrent` turned false first (the caller moved on). Throws with
   * Cribl's reason when the job failed or was canceled, and `timeoutMessage` after `timeoutMs`.
   * The job is left running on timeout; callers decide whether to cancel it.
   */
  async waitForJob(
    id: string,
    opts: { timeoutMs?: number; pollMs?: number; timeoutMessage?: string; isCurrent?: () => boolean; firstPollDelay?: boolean; onProvisioning?: (p: Provisioning | undefined) => void; signal?: AbortSignal } = {},
  ): Promise<boolean> {
    const { timeoutMs = 90_000, pollMs = 1000, isCurrent = () => true } = opts;
    const t0 = Date.now();
    // Time spent while Cribl provisions compute doesn't count against the timeout (up to PROVISIONING_GRACE_MS).
    let provisioned = 0;
    let last = t0;
    let shown: Provisioning | undefined;
    const show = (p: Provisioning | undefined) => {
      if (p === shown) return;
      shown = p;
      opts.onProvisioning?.(p);
      this.onProvisioning?.(id, p);
    };
    try {
      for (let first = true; ; first = false) {
        if (!first || opts.firstPollDelay) {
          // 1.3.96: a `signal` wakes the wait at once, so a stopped search is cancelled without waiting a poll.
          await new Promise<void>((r) => {
            const t = setTimeout(done, pollMs);
            function done() { clearTimeout(t); opts.signal?.removeEventListener('abort', done); r(); }
            opts.signal?.addEventListener('abort', done, { once: true });
          });
        }
        if (!isCurrent()) return false;
        const { status: st, provisioning } = await this.jobState(id);
        const now = Date.now();
        if (provisioning) provisioned += now - last;
        last = now;
        show(provisioning);
        if (isTerminalJobStatus(st)) {
          if (st !== 'completed') {
            const f = await this.jobFailure(id);
            const reason = f.reason ?? `The search ${st}.`;
            throw f.provisioning ? new ProvisioningError(reason) : new Error(reason);
          }
          return true;
        }
        if (now - t0 - Math.min(provisioned, PROVISIONING_GRACE_MS) > timeoutMs) throw new Error(opts.timeoutMessage ?? `The search took longer than ${Math.round(timeoutMs / 1000)} seconds.`);
      }
    } finally {
      show(undefined);
    }
  }

  /**
   * Runs a short search and waits for it (UI helpers only). Cancels it on failure or timeout, and when
   * `signal` aborts (1.3.96: Stop, or the user picking another range), throwing an AbortError.
   */
  async runAndWait(query: string, earliest: number, latest: number, limit: number, timeoutMs = 90_000, pollMs = 1000, signal?: AbortSignal): Promise<{ rows: Record<string, unknown>[]; total?: number }> {
    const aborted = () => Object.assign(new Error('Stopped.'), { name: 'AbortError' });
    // A search that failed because Cribl couldn't provision compute never read anything: run it once more.
    for (let attempt = 1; ; attempt++) {
      if (signal?.aborted) throw aborted();
      const id = await this.createJob(query, earliest, latest);
      try {
        await this.waitForJob(id, { timeoutMs, pollMs, isCurrent: () => !signal?.aborted, signal });
        if (signal?.aborted) throw aborted();
        return await this.results(id, limit);
      } catch (e) {
        await this.cancelJob(id);
        if (e instanceof ProvisioningError && attempt < 2 && !signal?.aborted) continue;
        throw e;
      }
    }
  }

  /** A job's metadata: query, time range, status, timestamps. Fields vary by Cribl version. */
  async getJob(id: string): Promise<SearchJobInfo> {
    const res = await this.call(this.job(id));
    // Cribl answers a deleted job's details with HTTP 500 ("Cannot read properties of null"), while its
    // status says 404 (seen live, tests/live/jobs.live.test.ts). Ask the status so a gone job reads as 404.
    if (res.status === 500) {
      const st = await this.call(this.job(id, '/status')).catch(quiet('api/base'));
      if (st?.status === 404) throw new ApiError(404, `Search job ${id} was not found. Cribl Search keeps jobs for a limited time; it may have expired or been deleted.`);
    }
    if (!res.ok) return toError(res);
    const item = (await res.json())?.items?.[0];
    if (!item) throw new ApiError(404, `Search job ${id} was not found.`);
    return toJobInfo(item);
  }

  /** One page of a job's results, with the total and whether the job is still producing them. */
  async resultsPage(id: string, offset: number, limit: number): Promise<ResultsPage> {
    const res = await this.call(this.job(id, `/results?offset=${offset}&limit=${limit}`));
    if (!res.ok) return toError(res);
    const text = await res.text();
    return { ...parseResults(text), ...resultsHeader(text) };
  }

  /** A finished job's counts from its results header (one row read): stored, matched, cut off. */
  async resultCounts(id: string): Promise<Pick<ResultsPage, 'stored' | 'matched' | 'limited'>> {
    const r = await this.resultsPage(id, 0, 1);
    return { stored: r.stored ?? r.total, matched: r.matched, limited: r.limited };
  }

  /** Search job history visible to the caller, newest first. */
  async listJobs(opts: { limit?: number; offset?: number; ids?: string[] } = {}): Promise<{ items: SearchJobInfo[]; total?: number }> {
    const q = new URLSearchParams({ output: 'short', sortExp: 'timeCreated', sortDir: 'desc', limit: String(opts.limit ?? 50), offset: String(opts.offset ?? 0) });
    for (const id of opts.ids ?? []) q.append('id', id);
    const res = await this.call(this.jobs(`?${q}`));
    if (!res.ok) return toError(res);
    const body = await res.json();
    const items: Record<string, unknown>[] = Array.isArray(body) ? body : (body?.items ?? []);
    const total = typeof body?.count === 'number' ? body.count : typeof body?.totalCount === 'number' ? body.totalCount : undefined;
    return { items: items.map(toJobInfo), total };
  }

  /** Removes a job and its stored results from Cribl Search history. 404 counts as done. */
  async deleteJob(id: string): Promise<void> {
    const res = await this.call(this.job(id), { method: 'DELETE' });
    if (!res.ok && res.status !== 404) await toError(res);
  }

  /**
   * Cancels a job and waits briefly until Cribl reports it ended. Returns its last status ('gone' when
   * Cribl no longer has it), so callers can say truthfully whether it stopped.
   */
  async cancelAndWait(id: string, waitMs = 8000, pollMs = 1000): Promise<string> {
    const read = () => this.jobStatus(id).catch((e) => (e instanceof ApiError && e.status === 404 ? 'gone' : 'unknown'));
    let status = await read();
    if (status === 'gone' || isTerminalJobStatus(status)) return status;
    await this.cancelJob(id);
    for (const t0 = Date.now(); ; ) {
      status = await read();
      if (status === 'gone' || isTerminalJobStatus(status) || Date.now() - t0 >= waitMs) return status;
      await new Promise((r) => setTimeout(r, pollMs));
    }
  }

  /** Asks Cribl to cancel a job. True when it accepted, or the job is already gone or finished. */
  async cancelJob(id: string): Promise<boolean> {
    try {
      const res = await this.call(this.job(id, '/cancel'), { method: 'POST' });
      if (res.ok || res.status === 404) return true;
      // Refused (already finished, not ours, or Cribl busy): done if the job has ended or is gone.
      try {
        return isTerminalJobStatus(await this.jobStatus(id));
      } catch (e) {
        return e instanceof ApiError && e.status === 404;
      }
    } catch (quietErr) {
      noteQuiet('api/base', quietErr);
      return false;
    }
  }

  // ---- Discovery ---------------------------------------------------------------------------------

  async workerGroups(): Promise<WorkerGroup[]> {
    const res = await this.call('/products/stream/groups');
    if (!res.ok) return toError(res);
    const items: Array<Record<string, unknown>> = (await res.json())?.items ?? [];
    return items
      // Hybrid (on-prem) groups can't be targeted by `send group=`; users pick a custom URL for those.
      .filter((g) => g.id && !g.isFleet && !g.isSearch && !g.onPrem)
      .map((g) => ({ id: String(g.id), name: String(g.name || g.id) }));
  }
}
