// FakeCribl: Search capacity, KV, search jobs, datasets, engines, notifications and saved searches.
import type { FakeCribl } from '../fakeCribl.js';
import type { FakeJob, JobPlan, FakeRoute } from './support.js';
import { GUARD_VIOLATIONS } from './support.js';

/** Returns undefined when the request is not one of these routes. */
export async function searchRoutes(this: FakeCribl, { url, path, method, init, body, json }: FakeRoute): Promise<Response | undefined> {

  // ---- Search capacity (live shapes, 2026-12-15)
  if (path === '/m/default_search/system/search-limits' && method === 'GET') return this.searchLimits ? json({ items: [this.searchLimits], count: 1 }) : json({ message: 'Not found' }, 404);
  if (path === '/system/settings/conf' && method === 'GET') return this.appCallLimit ? json({ items: [{ apps: { enabled: true, appBackendMaxCallbacksPerInstallation: this.appCallLimit } }], count: 1 }) : json({ message: 'Not found' }, 404);
  if (path === '/system/info' && method === 'GET') return this.leaderCpus ? json({ items: [{ cpus: Array.from({ length: this.leaderCpus }, () => ({ model: 'cpu' })) }], count: 1 }) : json({ message: 'Not found' }, 404);
  if (path === '/m/default_search/search/usage-groups' && method === 'GET' && this.usageGroups) return json({ items: this.usageGroups, count: this.usageGroups.length });

  // ---- KV
  if (path === '/kvstore/keys' && method === 'POST') {
    const { prefix } = JSON.parse(body ?? '{}');
    return json([...this.kv.keys()].filter((k) => k.startsWith(prefix)));
  }
  // Cribl's bulk read (AGENTS.md): pages of {key, value} in key order, nextCursor while more remain.
  if (path === '/kvstore/scan' && method === 'POST') {
    if (this.noKvScan) return json({ message: 'Not found' }, 404);
    const { prefix = '', cursor, limit = 1000 } = JSON.parse(body ?? '{}') as { prefix?: string; cursor?: string; limit?: number };
    const all = [...this.kv.keys()].filter((k) => k.startsWith(prefix)).sort();
    const from = cursor ? all.findIndex((k) => k > cursor) : 0;
    const page = from < 0 ? [] : all.slice(from, from + Math.min(limit, 10_000));
    const more = from >= 0 && from + page.length < all.length;
    return json({ items: page.map((key) => ({ key, value: this.kv.get(key) })), count: all.length, ...(more ? { nextCursor: page[page.length - 1] } : {}) });
  }
  if (path.startsWith('/kvstore/')) {
    const key = decodeURIComponent(path.slice('/kvstore/'.length));
    // Cribl's KV store answers 400 for a key outside [A-Za-z0-9/_.-] (seen live, 1.3.56).
    if (!/^[A-Za-z0-9/_.-]+$/.test(key)) return json({ message: 'Invalid key' }, 400);
    if (method === 'GET') return this.kv.has(key) ? new Response(this.kv.get(key)) : new Response('', { status: 404 });
    if (method === 'PUT') {
      // Cribl's limit for one value: MAX_KV_VALUE_SIZE, 100 KiB; bigger is HTTP 413 (1.3.82).
      if (new TextEncoder().encode(body ?? '').length > 100 * 1024) return new Response('request entity too large', { status: 413 });
      this.kv.set(key, body ?? '');
      return new Response(null, { status: 204 });
    }
    if (method === 'DELETE') {
      this.kv.delete(key);
      return new Response(null, { status: 204 });
    }
  }

  // ---- Search jobs
  const jobsBase = '/m/default_search/search/jobs';
  if (path === jobsBase && method === 'GET') {
    // Search history: this app's jobs plus otherJobs (searches from outside the app), newest first.
    const ids = url.searchParams.getAll('id');
    if (ids.length) {
      // Batched status (1.3.58): the full list filtered by id, advancing each job as /status does.
      this.listPolls++;
      const items = ids.flatMap((id) => {
        const job = this.jobs.get(id);
        if (job) {
          const st = this.advance(job);
          return [{ id: job.id, query: job.query, user: 'chunker', appId: 'chunker', ...st, completionInfo: this.completionInfoOf(job), ...(job.plan.ranMs !== undefined && st.status !== 'running' ? { timeStarted: 1_000, timeCompleted: 1_000 + job.plan.ranMs } : {}) }];
        }
        return this.otherJobs.filter((o) => o.id === id);
      });
      return json({ items, count: items.length });
    }
    const mine = [...this.jobs.values()].map((j) => ({ id: j.id, query: j.query, status: j.status, user: 'chunker', appId: 'chunker' }));
    return json({ items: [...this.otherJobs, ...mine.reverse()], count: this.otherJobs.length + mine.length });
  }
  if (path === jobsBase && method === 'POST') {
    if (this.throttleNext > 0) {
      this.throttleNext--;
      return json({ message: 'Too many searches' }, 429);
    }
    if (this.forbidNext > 0) {
      this.forbidNext--;
      return json({ message: this.forbidMessage }, 403);
    }
    const req = JSON.parse(body ?? '{}');
    if (this.refuseQuery?.test(req.query ?? '')) {
      return json({ message: "mismatched input '(' expecting ')'; token: (; line: 1 column: 137", name: 'KustoError', line: 1, column: 137 }, 400);
    }
    if (this.denyDatasets?.test(req.query ?? '')) {
      return json({ message: 'All the datasets addressed in this query are disallowed by permissions' }, 500);
    }
    const id = `job${++this.seq}`;
    const base = { id, query: req.query, earliest: req.earliest, latest: req.latest };
    let plan: JobPlan = this.isMeta(base as FakeJob) ? { polls: 0, final: 'completed' as const } : this.planner(base, this.seq);
    if (/^dataset="cribl_internal_logs" .*its notifications will not be sent/.test(req.query ?? '')) plan = this.notificationLog(req.query);
    if (this.isDelivery(req.query)) {
      const f = this.failDeliveries.findIndex((x) => x.match.test(req.query));
      const count = this.cacheCount(req.query);
      if (f >= 0) {
        const [fail] = this.failDeliveries.splice(f, 1);
        plan = { polls: 1, final: 'failed', partial: fail.partial ?? 0, reason: fail.reason ?? 'Destination unavailable', delivery: true };
      } else plan = { polls: 1, final: 'completed', count, delivery: true };
    }
    this.jobs.set(id, { ...base, plan, polls: 0, status: 'running', createdAt: Date.now() });
    this.maxConcurrentRunning = Math.max(this.maxConcurrentRunning, this.running());
    return json({ items: [{ id }] });
  }
  const m = path.match(/^\/m\/default_search\/search\/jobs\/([^/]+)(\/[a-z]+)?$/);
  if (m) {
    const jid = decodeURIComponent(m[1]);
    const job = this.jobs.get(jid);
    const sub = m[2] ?? '';
    if (!job) {
      // A search from outside the app (otherJobs): cancel and delete it like Cribl does.
      const o = this.otherJobs.find((j) => j.id === jid);
      if (!o) return json({ message: 'not found' }, 404);
      if (sub === '/cancel') { if (o.status === 'running' || o.status === 'queued') o.status = 'canceled'; return new Response(null, { status: 200 }); }
      if (sub === '/status') return json({ items: [{ status: o.status }] });
      if (sub === '' && method === 'DELETE') {
        if (o.status === 'running') return json({ message: `Cannot delete search job ${jid} while it is running. Cancel the job first, then delete it.` }, 409);
        this.otherJobs = this.otherJobs.filter((j) => j !== o);
        return json({ items: [o] });
      }
      if (sub === '') return json({ items: [o] });
      return json({ metrics: {} });
    }
    if (sub === '' && method === 'DELETE') {
      if (job.status === 'running') return json({ message: `Cannot delete search job ${jid} while it is running. Cancel the job first, then delete it.` }, 409);
      this.jobs.delete(jid);
      return json({ items: [{ id: jid }] });
    }
    if (sub === '/status') {
      this.statusPolls++;
      const st = this.advance(job);
      return st.pendingComputeNodeStatuses ? json(st) : json({ items: [st] });
    }
    if (sub === '/cancel') {
      this.cancelInSearch(job.id);
      return new Response(null, { status: 200 });
    }
    if (sub === '/metrics') {
      if (job.status === 'running' && job.plan.progress) {
        const n = job.plan.progress === 'moving' ? 1000 * (job.polls + 1) : 500;
        return json({ metrics: { totalMetrics: { eventsIn: n, bytesIn: n * 200, eventsOut: n / 2 }, sendMetrics: { eventsOut: 0 } } });
      }
      if (job.plan.sent === undefined) return json({ metrics: {} });
      return json({ metrics: { sendMetrics: { eventsOut: job.plan.sent, droppedEvents: job.plan.dropped ?? 0 } } });
    }
    if (sub === '/results') return new Response(this.results(job));
    if (sub === '') return json({ items: [{ id: job.id, query: job.query, status: job.status, ...(job.createdAt ? { timeCreated: job.createdAt, timeStarted: job.createdAt } : {}), user: 'chunker', appId: 'chunker', completionInfo: this.completionInfoOf(job), ...(job.plan.provisionFail ? { errorStateConfig: { coordinated: true, errors: [{ category: 'cpe_cold_start_timeout', message: 'Cold start timed out waiting for instance' }] } } : {}) }] });
  }

  // ---- Lake datasets
  const dm = path.match(/^\/products\/lake\/lakes\/([^/]+)\/datasets(?:\/([^/]+))?$/);
  if (dm) {
    const id = dm[2] && decodeURIComponent(dm[2]);
    if (!id && method === 'POST') {
      const req = JSON.parse(body ?? '{}');
      if (this.datasets.has(req.id)) return json({ message: 'exists' }, 409);
      if (this.refuseV2 && req.searchConfig?.searchVersion === 'v2') {
        return json({ status: 'error', message: 'Search v2 is not enabled or licensed for this organization' }, 403);
      }
      if (this.refuseLakeLayout && (req.format || req.acceleratedFields)) return json({ status: 'error', message: 'should NOT have additional properties' }, 400);
      this.datasets.set(req.id, { id: req.id, rows: new Map() });
      this.datasetBodies.set(req.id, req);
      return json({ items: [{ id: req.id }] });
    }
    if (!id && method === 'GET') {
      const live = [...this.datasets.keys()].map((k) => ({ id: k }));
      const deleting = [...this.deletingDatasets].map((k) => ({ id: k, deletionStartedAt: 1 }));
      return json({ items: [...live, ...deleting] });
    }
    if (id && method === 'DELETE') {
      if (!this.datasets.delete(id)) return json({ message: 'not found' }, 404);
      return new Response(null, { status: 200 });
    }
  }
  if (path === '/m/default_search/search/datasets' && method === 'GET') return json({ items: this.searchDatasetList });
  if (path === '/m/default_search/search/dataset/views' && method === 'GET') return this.datasetViewList ? json({ items: this.datasetViewList, count: this.datasetViewList.length }) : json({ message: 'Not found' }, 404);
  if (path === '/m/default_search/search/dataset-providers' && method === 'GET') return json({ items: [...this.searchProviders.values()], count: this.searchProviders.size });
  const sp = path.match(/^\/m\/default_search\/search\/dataset-providers\/([^/]+)$/);
  if (sp && method === 'GET' && this.searchProviders.has(decodeURIComponent(sp[1]))) return json({ items: [this.searchProviders.get(decodeURIComponent(sp[1]))] });
  if (path === '/m/default_search/search/datatypes' && method === 'GET') return json({ items: this.searchDatatypeList, count: this.searchDatatypeList.length });
  const sdm = path.match(/^\/m\/default_search\/search\/datasets\/([^/]+)$/);
  if (sdm && (method === 'GET' || method === 'PATCH' || method === 'DELETE')) {
    const id = decodeURIComponent(sdm[1]);
    const at = this.searchDatasetList.findIndex((d) => d.id === id);
    if (at < 0) return json({ message: 'not found' }, 404);
    if (method === 'DELETE') {
      const [gone] = this.searchDatasetList.splice(at, 1);
      this.datasetDeletes.push(id);
      return json({ count: 1, items: [gone] });
    }
    if (method === 'PATCH') {
      const b = JSON.parse(body ?? '{}');
      // Cribl refuses a v2 dataset with acceleration switched to v1, and (v2Forbidden) any switch to v2.
      const was = this.searchDatasetList[at]!;
      if (was.searchVersion === 'v2' && b.searchVersion !== 'v2' && (was.metadata as { enableAcceleration?: boolean } | undefined)?.enableAcceleration) return json({ status: 'error', message: 'searchVersion mismatch' }, 400);
      if (this.v2Forbidden && b.searchVersion === 'v2' && was.searchVersion !== 'v2') return json({ status: 'error', message: 'Search v2 requires an Enterprise license' }, 403);
      // PATCH replaces the whole record (fields left out are gone), as Cribl's does.
      this.searchDatasetList[at] = { ...b, id };
      this.datasetPatches.push(id);
      this.datasetPatchBodies.push(b);
    }
    return json({ count: 1, items: [this.searchDatasetList[at]] });
  }
  if (path === '/m/default_search/search/datasets' && method === 'POST') {
    const b = JSON.parse(body ?? '{}');
    if (typeof b.id !== 'string' || !/^[A-Za-z0-9_-]{1,512}$/.test(b.id)) return json({ status: 'error', message: 'id must contain only letters, numbers, - and _' }, 400);
    if (this.searchDatasetList.some((d) => d.id === b.id)) return json({ message: `Dataset ${b.id} already exists` }, 409);
    if (this.v2Forbidden && b.searchVersion === 'v2') return json({ status: 'error', message: 'Search v2 requires an Enterprise license' }, 403);
    this.searchDatasetList.push(b);
    this.datasetPosts.push(b.id);
    return json({ count: 1, items: [b] });
  }
  // 1.3.153: Search's v1 rulesets. Only the app's (chunker_) may be written; Search has no commit or deploy.
  if (path === '/m/default_search/lib/breakers' && method === 'GET') return json({ count: this.searchBreakerList.length, items: this.searchBreakerList });
  const sbr = path.match(/^\/m\/default_search\/lib\/breakers(?:\/([^/]+))?$/);
  if (sbr && (method === 'POST' || method === 'PATCH' || method === 'DELETE')) {
    const b = method === 'DELETE' ? {} : JSON.parse(body ?? '{}');
    const id = sbr[1] ? decodeURIComponent(sbr[1]) : String(b.id ?? '');
    if (!id.startsWith('chunker_')) {
      GUARD_VIOLATIONS.push(`${method} ${path}: Search ruleset ${id} is not the app's`);
      return json({ message: 'guard: not an app ruleset' }, 403);
    }
    const i = this.searchBreakerList.findIndex((r) => r.id === id);
    if (method === 'POST') {
      if (i >= 0) return json({ status: 'error', message: `Ruleset ${id} already exists` }, 409);
      this.searchBreakerList.push(b);
    } else {
      if (i < 0) return json({ status: 'error', message: 'not found' }, 404);
      if (method === 'DELETE') this.searchBreakerList.splice(i, 1);
      else this.searchBreakerList[i] = { ...b, id };
    }
    this.searchRulesetWrites.push(`${method} ${id}`);
    return json({ count: 1, items: [b] });
  }
  const enginesBase = '/m/default_search/search/local_search/engines';
  if (path === enginesBase && method === 'POST') {
    const b = JSON.parse(body ?? '{}');
    if (this.engines.has(b.id)) return json({ message: `Engine ${b.id} already exists` }, 409);
    this.engines.set(b.id, { id: b.id, tierSize: b.tierSize, status: 'provisioning', polls: 0 });
    return json({ count: 1, items: [this.engines.get(b.id)] });
  }
  if (path === enginesBase && method === 'GET') return json({ items: [...this.engines.values()] });
  const em = path.match(/^\/m\/default_search\/search\/local_search\/engines\/([^/]+)$/);
  if (em && method === 'GET') {
    const e = this.engines.get(decodeURIComponent(em[1]));
    if (!e) return json({ message: 'not found' }, 404);
    if (e.status === 'provisioning' && ++e.polls > this.engineProvisionPolls) e.status = 'ready';
    return json({ count: 1, items: [{ id: e.id, tierSize: e.tierSize, status: e.status }] });
  }
  const im = path.match(/^\/ai\/settings\/dataset-intelligence\/([^/]+)$/);
  if (im) {
    const id = decodeURIComponent(im[1]);
    if (method === 'GET') return this.intelligence.has(id) ? json(this.intelligence.get(id)) : json({ error: 'Dataset intelligence not found' }, 404);
    if (method === 'POST') {
      if (this.intelligence.get(id)?.status === 'processing') return json({ error: 'Dataset intelligence generation is already in progress' }, 409);
      this.intelligence.set(id, { status: 'processing' });
      return json({ status: 'processing' }, 201);
    }
    if (method === 'DELETE') {
      this.intelligence.delete(id);
      return new Response(null, { status: 204 });
    }
  }
  if (path === '/notification-targets' && method === 'POST') {
    const body = JSON.parse(String(init?.body));
    if (this.notificationTargetList.some((t) => t.id === body.id)) return new Response('exists', { status: 409 });
    this.createdTargets.push(body);
    this.notificationTargetList.push({ id: body.id, type: body.type });
    return json({ items: [body] });
  }
  if (path === '/system/messages' && method === 'POST') {
    const body = JSON.parse(String(init?.body));
    this.systemMessages.push(body);
    return json({ items: [body], count: 1 });
  }
  const tt = path.match(/^\/notification-targets\/([^/]+)\/test$/);
  if (tt && method === 'POST') {
    // Like Cribl's Test Target: sends now, and answers 400 with the SMTP error when delivery fails.
    const id = decodeURIComponent(tt[1]);
    const target = this.notificationTargetList.find((t) => t.id === id);
    if (!target) return new Response(JSON.stringify({ message: `Notification target ${id} not found.` }), { status: 404 });
    if (target.type !== 'smtp') return new Response(JSON.stringify({ message: 'Target does not support connection check' }), { status: 405 });
    const to = String(JSON.parse(String(init?.body ?? '{}')).testEmails ?? '');
    if (this.testEmailError) return new Response(JSON.stringify({ message: this.testEmailError }), { status: 400 });
    this.testEmails.push({ id, to });
    return json({ items: [target] });
  }
  if (path === '/notification-targets' && method === 'GET') return json({ items: this.notificationTargetList, count: this.notificationTargetList.length });
  if (path === '/m/default_search/search/saved' && method === 'GET') return json({ items: [...this.saved.values()], count: this.saved.size });
  if (path === '/m/default_search/search/saved' && method === 'POST') {
    const body = JSON.parse(String(init?.body));
    if (this.saved.has(body.id)) return new Response('exists', { status: 409 });
    this.saved.set(body.id, body);
    return json({ items: [body] });
  }
  const nm = path.match(/^\/m\/default_search\/search\/saved\/([^/]+)\/notifications\/([^/]+)$/);
  if (nm && method === 'PATCH') {
    const nid = decodeURIComponent(nm[2]);
    if (!this.notifications.has(nid)) return new Response('not found', { status: 404 });
    const body = JSON.parse(String(init?.body));
    this.notifications.set(nid, { ...this.notifications.get(nid), ...body });
    return json({ items: [this.notifications.get(nid)] });
  }
  const sm = path.match(/^\/m\/default_search\/search\/saved\/([^/]+)(\/notifications)?$/);
  if (sm) {
    const id = decodeURIComponent(sm[1]);
    const saved = this.saved.get(id);
    if (!saved) return new Response('not found', { status: 404 });
    if (!sm[2] && method === 'DELETE') {
      this.saved.delete(id);
      for (const [nid, n] of this.notifications) if (n.conf?.savedQueryId === id) this.notifications.delete(nid);
      return json({ items: [saved] });
    }
    if (!sm[2] && method === 'GET') {
      const items = [...this.notifications.values()].filter((n) => n.conf?.savedQueryId === id);
      return json({ items: [{ ...saved, schedule: { ...saved.schedule, notifications: { ...saved.schedule?.notifications, items } } }] });
    }
    if (sm[2] && method === 'POST') {
      const body = JSON.parse(String(init?.body));
      if (body.conf?.savedQueryId !== id) return new Response('savedQueryId mismatch', { status: 400 });
      if (this.notifications.has(body.id)) return new Response('exists', { status: 409 });
      this.notifications.set(body.id, body);
      return json({ items: [body] });
    }
  }
  return undefined;
}
