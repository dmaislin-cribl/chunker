// FakeCribl: Stream config (groups, Routes, Destinations, Collectors, commits, deploys, Workers, metrics).
import type { FakeCribl } from '../fakeCribl.js';
import { processesFor } from '../stream/groupScale.js';
import { FAKE_CRIBL_ACCOUNT, GUARD_VIOLATIONS, engineMayCommit, pathTree, sampleEvents, type FakeRoute } from './support.js';

/** Returns undefined when the request is not one of these routes. */
export async function streamRoutes(this: FakeCribl, { url, path, method, init, body, json }: FakeRoute): Promise<Response | undefined> {
  // ---- Stream config
  const fail = this.streamFail.find((f) => f.match.test(`${method} ${path}`));
  if (fail && /^\/(m\/(?!default_search)|products\/stream\/groups\/)/.test(path)) {
    if (fail.times === undefined || --fail.times <= 0) this.streamFail.splice(this.streamFail.indexOf(fail), 1);
    return json({ message: `fake failure ${fail.status}` }, fail.status);
  }
  const gm = path.match(/^\/m\/(?!default_search)([^/]+)(\/.*)$/);
  if (gm) {
    const g = this.stream.get(decodeURIComponent(gm[1]));
    if (!g) return json({ message: 'no such group' }, 404);
    const rest = gm[2];
    const dir = `groups/${decodeURIComponent(gm[1])}/local/cribl`;
    const violation = this.guard(g, method, rest, body);
    if (violation) {
      GUARD_VIOLATIONS.push(`${method} ${path}: ${violation}`);
      return json({ message: `guard: ${violation}` }, 403);
    }
    if (rest === '/system/inputs' && method === 'GET') return json({ count: g.inputs.size, items: [...g.inputs.entries()].map(([id, i]) => ({ id, ...i, status: { health: 'Green' } })) });
    const im2 = rest.match(/^\/system\/inputs\/([^/]+)$/);
    if (im2) {
      const id = decodeURIComponent(im2[1]);
      if (method === 'GET') return g.inputs.has(id) ? json({ count: 1, items: [{ ...g.inputs.get(id), status: { health: 'Green' } }] }) : json({ message: 'not found' }, 404);
      if (method === 'PATCH') {
        g.inputs.set(id, JSON.parse(body ?? '{}'));
        g.pending.add(`${dir}/inputs.yml`);
        return json({ count: 1, items: [g.inputs.get(id)] });
      }
    }
    // Stream Replay: saved Collectors and Collector job runs.
    if (rest === '/lib/breakers' && method === 'GET') return json({ count: this.breakerRulesets.length, items: this.breakerRulesets.map((r) => (typeof r === 'string' ? { id: r, rules: [] } : { rules: [], ...r })) });
    if (rest === '/lib/breakers' && method === 'POST') {
      const r = JSON.parse(body ?? '{}');
      if (!String(r.id ?? '').startsWith('chunker_')) {
        GUARD_VIOLATIONS.push(`POST ${path}: ruleset ${r.id} is not the app's`);
        return json({ message: 'guard: not an app ruleset' }, 403);
      }
      if (this.breakerRulesets.some((x) => (typeof x === 'string' ? x : x.id) === r.id)) return json({ status: 'error', message: `Ruleset ${r.id} already exists` }, 409);
      this.breakerRulesets.push(r);
      g.pending.add(`${dir}/breakers.yml`);
      return json({ count: 1, items: [r] });
    }
    const lb = rest.match(/^\/lib\/breakers\/([^/]+)$/);
    if (lb) {
      const id = decodeURIComponent(lb[1]);
      const i = this.breakerRulesets.findIndex((x) => (typeof x === 'string' ? x : x.id) === id);
      if (i < 0) return json({ status: 'error', message: 'not found' }, 404);
      if (method === 'DELETE') {
        if (!id.startsWith('chunker_')) {
          GUARD_VIOLATIONS.push(`DELETE ${path}: ruleset ${id} is not the app's`);
          return json({ message: 'guard: not an app ruleset' }, 403);
        }
        const [gone] = this.breakerRulesets.splice(i, 1);
        g.pending.add(`${dir}/breakers.yml`);
        return json({ count: 1, items: [gone] });
      }
      if (method === 'PATCH') {
        if (!id.startsWith('chunker_')) {
          GUARD_VIOLATIONS.push(`PATCH ${path}: ruleset ${id} is not the app's`);
          return json({ message: 'guard: not an app ruleset' }, 403);
        }
        this.breakerRulesets[i] = JSON.parse(body ?? '{}');
        g.pending.add(`${dir}/breakers.yml`);
      }
      const r = this.breakerRulesets[i]!;
      return json({ count: 1, items: [typeof r === 'string' ? { id: r, rules: [] } : r] });
    }
    if (rest === '/system/capture' && method === 'POST') {
      const c = JSON.parse(body ?? '{}');
      this.captures.push(c);
      if (typeof c.maxEvents !== 'number' || c.maxEvents > 10000) return new Response(JSON.stringify({ status: 'error', message: 'should be <= 10000' }) + '\n', { status: 200 });
      const jobId = String(c.filter ?? '').match(/^__inputId=='collection:([^']+)'$/)?.[1];
      const r = jobId ? g.collectRuns.get(jobId) : undefined;
      // 1.3.123: a real run's job is captured while it runs (Live capture), like a Preview job.
      const live = r && r.body.run?.mode !== 'list' && r.body.run?.mode !== 'preview' && r.state === 'running';
      const make = () => (r && (r.body.run?.mode === 'preview' || live) && r.state !== 'cancelled' && r.plan.final !== 'failed' ? (this.captureFor?.(r.body) ?? sampleEvents(r.body, this.breakerRulesets)) : []);
      const text = (events: Array<Record<string, unknown>>) => events.slice(0, c.maxEvents).map((e) => JSON.stringify(e)).join('\n');
      // Like Stream: a paused Preview job reads nothing, so the capture's events come once it is resumed.
      if (r && r.state === 'paused') {
        const enc = new TextEncoder();
        const stream = new ReadableStream<Uint8Array>({
          start: (ctl) => {
            (r.waiters ??= []).push(() => {
              const t = text(make());
              if (t) ctl.enqueue(enc.encode(t));
              ctl.close();
            });
          },
        });
        return new Response(stream, { status: 200, headers: { 'content-type': 'application/x-ndjson' } });
      }
      return new Response(text(make()), { status: 200, headers: { 'content-type': 'application/x-ndjson' } });
    }
    if (rest === '/lib/jobs' && method === 'GET') return json({ count: g.savedJobs.size, items: [...g.savedJobs.values()] });
    if (rest === '/lib/jobs' && method === 'POST') {
      const j = JSON.parse(body ?? '{}');
      if (g.savedJobs.has(j.id)) return json({ status: 'error', message: `Job ${j.id} already exists` }, 409);
      g.savedJobs.set(j.id, j);
      g.pending.add(`${dir}/jobs.yml`);
      return json({ count: 1, items: [j] });
    }
    const lj = rest.match(/^\/lib\/jobs\/([^/]+)$/);
    if (lj) {
      const id = decodeURIComponent(lj[1]);
      if (!g.savedJobs.has(id)) return json({ status: 'error', message: 'not found' }, 404);
      if (method === 'DELETE') {
        const gone = g.savedJobs.get(id);
        g.savedJobs.delete(id);
        g.pending.add(`${dir}/jobs.yml`);
        return json({ count: 1, items: [gone] });
      }
      if (method === 'PATCH') {
        g.savedJobs.set(id, JSON.parse(body ?? '{}'));
        g.pending.add(`${dir}/jobs.yml`);
      }
      return json({ count: 1, items: [g.savedJobs.get(id)] });
    }
    if (rest === '/system/job-limits' && method === 'GET') return json({ count: 1, items: [this.jobLimitsConf[decodeURIComponent(gm[1])] ?? {}] });
    if (rest === '/jobs' && method === 'GET') {
      const items = [...g.collectRuns.values()].map((r) => ({ id: r.id, status: { state: r.state === 'pending' ? 'running' : r.state }, stats: { tasks: { inFlight: r.state === 'pending' || r.state === 'running' ? 2 : 0 } } }));
      return json({ count: items.length, items });
    }
    if (rest === '/jobs' && method === 'POST') {
      if (this.collectThrottleNext > 0) {
        this.collectThrottleNext--;
        return json({ status: 'error', message: 'Job concurrency limit reached' }, 429);
      }
      const b = JSON.parse(body ?? '{}');
      if ((b.run?.mode !== 'run' && b.run?.mode !== 'list' && b.run?.mode !== 'preview') || typeof b.run?.earliest !== 'number' || typeof b.run?.latest !== 'number') return json({ status: 'error', message: 'fake: expected run or list mode with an absolute range' }, 400);
      // Live: a body with an id runs that saved job (404 when it isn't saved); without one, an ad-hoc job.
      if (b.id !== undefined && !g.savedJobs.has(String(b.id))) return json({ status: 'error', message: `Failed to find saved job with id=${b.id}` }, 404);
      const id = `${Math.floor(this.clock / 1)}.${++this.collectSeq}.adhoc.${b.id ?? `${Math.floor(this.clock / 1000)}_fake`}`;
      const denied = this.collectAccessError?.(b);
      const plan = denied ? { polls: 1, final: 'failed' as const, events: 0, bytes: 0, failedTasks: 2, error: denied }
        : b.run.mode === 'list' ? { polls: 1, final: 'finished' as const, events: 0, bytes: 0, discovered: this.listFound(b) }
        : b.run.mode === 'preview' ? { polls: 1, final: 'finished' as const, events: 0, bytes: 0 }
        : this.collectPlanner?.(b) ?? { polls: 1, final: 'finished' as const, events: 100, bytes: 50_000 };
      g.collectRuns.set(id, { id, body: b, polls: 0, state: b.run.mode === 'preview' ? 'paused' : 'pending', plan });
      return json({ count: 1, items: [id] });
    }
    const cj = rest.match(/^\/jobs\/([^/]+)(\/cancel|\/errors|\/resume)?$/);
    if (cj) {
      const r = g.collectRuns.get(decodeURIComponent(cj[1]));
      if (!r) return json({ status: 'error', message: 'Job not found' }, 404);
      const wake = () => {
        const w = r.waiters ?? [];
        r.waiters = [];
        w.forEach((f) => f());
      };
      if (cj[2] === '/cancel' && method === 'POST') {
        r.state = 'cancelled';
        wake();
        return json({ count: 1, items: [r.id] });
      }
      if (cj[2] === '/resume' && (method === 'POST' || method === 'PATCH')) {
        if (r.state !== 'paused') return json({ status: 'error', message: `Job ${r.id} is not paused` }, 409);
        r.state = 'pending';
        // A job that will fail sends nothing; its capture stays open until the job has ended.
        if (r.plan.final !== 'failed') wake();
        return json({ count: 1, items: [{ id: r.id, state: 'pending' }] });
      }
      // A paused job stays paused until it is resumed.
      if (r.state === 'paused') return json({ count: 1, items: [{ id: r.id, args: r.body, status: { state: 'paused' }, stats: { tasks: { finished: 0, failed: 0, cancelled: 0, orphaned: 0, inFlight: 0, count: 1 }, discoveryComplete: 0, state: {} } }] });
      // Live: one JSON object per error, one per line; the reason carries the S3 or STS message.
      if (cj[2] === '/errors') return new Response(r.plan.final === 'failed' ? [1, 2].map((i) => JSON.stringify({ timestamp: i, taskId: i === 1 ? 'discover' : `t${i}`, error: { name: 'FatalJobError', message: 'discover task initialization failed', reason: { name: 'S3Error', message: r.plan.error ?? "S3 bucket 'fake' error: 403 message: UnknownError", hint: 'Make sure access key is not inactive, empty, or incorrect; check resource and trust policies for your role.' } } })).join('\n') : '', { status: 200 });
      if (!['cancelled', 'finished', 'failed'].includes(r.state)) r.state = ++r.polls > r.plan.polls ? r.plan.final : 'running';
      if (['cancelled', 'finished', 'failed'].includes(r.state)) wake();
      const done = r.state === 'finished' || r.state === 'failed';
      const failed = r.plan.final === 'failed' ? (r.plan.failedTasks ?? 1) : 0;
      // 1.3.123: like Stream (live, demo 2026-12-21), a running run reports what it has read so far.
      const f = r.plan.polls > 0 ? Math.min(1, r.polls / (r.plan.polls + 1)) : 0;
      const soFar = !done && r.state === 'running' && r.body.run?.mode !== 'list' ? { totalResults: Math.max(1, Math.round(40 * f)), collectedEvents: Math.round(r.plan.events * f), collectedBytes: Math.round(r.plan.bytes * f), discoveredEvents: Math.round(r.plan.events * f), filteredEvents: 0 } : {};
      const tasksSoFar = !done && r.state === 'running' && r.plan.polls > 0 ? { finished: Math.round(20 * f), failed: 0, cancelled: 0, orphaned: 0, inFlight: 2, count: 20 } : undefined;
      return json({ count: 1, items: [{ id: r.id, args: r.body, status: { state: r.state }, stats: { tasks: tasksSoFar ?? { finished: done ? 2 - (done ? failed : 0) : 0, failed: done ? failed : 0, cancelled: 0, orphaned: 0, inFlight: done ? 0 : 2, count: 2 }, discoveryComplete: 1, ...soFar, ...(done && r.body.run?.mode === 'list' ? { totalResults: r.plan.discovered ?? 0, estimatedSize: (r.plan.discovered ?? 0) * 40_000 } : done ? { totalResults: 4, estimatedSize: r.plan.bytes, collectedBytes: r.plan.bytes, collectedEvents: r.plan.events, discoveredEvents: r.plan.events, filteredEvents: 0, flushedBuffers: 0 } : {}), state: {} }, ...(r.state === 'failed' ? { status: { state: 'failed', reason: { name: 'FatalJobError', message: 'discover task initialization failed' } } } : {}) }] });
    }
    if (rest === '/system/outputs' && method === 'GET') return json({ count: g.outputs.size, items: [...g.outputs.values()].map((o) => ({ ...o, status: {} })) });
    if (rest === '/system/outputs' && method === 'POST') {
      const o = JSON.parse(body ?? '{}');
      if (g.outputs.has(o.id)) return json({ message: `Output ${o.id} already exists` }, 409);
      g.outputs.set(o.id, o);
      g.pending.add(`${dir}/outputs.yml`);
      return json({ count: 1, items: [o] });
    }
    const om = rest.match(/^\/system\/outputs\/([^/]+)$/);
    if (om) {
      const id = decodeURIComponent(om[1]);
      if (!g.outputs.has(id)) return json({ message: 'not found' }, 404);
      if (method === 'PATCH') g.outputs.set(id, JSON.parse(body ?? '{}'));
      if (method === 'DELETE') g.outputs.delete(id);
      if (method !== 'GET') g.pending.add(`${dir}/outputs.yml`);
      return json({ count: 1, items: [g.outputs.get(id) ?? { id }] });
    }
    if (rest === '/pipelines' && method === 'GET') return json({ count: g.pipelines.size, items: [...g.pipelines].map((id) => ({ id })) });
    const pm = rest.match(/^\/pipelines\/([^/]+)$/);
    if (pm && method === 'GET') return g.pipelines.has(decodeURIComponent(pm[1])) ? json({ count: 1, items: [{ id: decodeURIComponent(pm[1]) }] }) : json({ message: 'not found' }, 404);
    if (rest === '/routes/default' && method === 'GET') return json({ count: 1, items: [structuredClone(g.routes)] });
    if (rest === '/routes/default' && method === 'PATCH') {
      const next = JSON.parse(body ?? '{}');
      // Like git: saving an identical table leaves nothing to commit.
      if (JSON.stringify(next) !== JSON.stringify(g.routes)) g.pending.add(`${dir}/pipelines/route.yml`);
      g.routes = next;
      this.afterRoutesPatch?.(g, decodeURIComponent(gm[1]));
      return json({ count: 1, items: [g.routes] });
    }
    if (rest.startsWith('/version/files') && method === 'GET') {
      // Like Cribl: the files of one commit (the working tree without ?commit=), as a tree of path segments.
      const at = url.searchParams.get('commit') ?? '';
      const c = at ? g.commits.find((x) => x.commit.startsWith(at) || at.startsWith(x.commit)) : undefined;
      const names = at ? (c?.files ?? []) : [...g.pending];
      return json({ count: 1, items: [{ count: names.length, items: pathTree(names), ...(at ? { commitMessage: `commit ${at}` } : {}) }] });
    }
    if (rest.startsWith('/version/diff') && method === 'GET') {
      const file = url.searchParams.get('filename') ?? '';
      return json({ count: 1, items: [{ diffJson: g.pending.has(file) ? [{ oldName: file, newName: file, blocks: [{ header: '@@ -1,2 +1,3 @@', lines: [{ type: 'context', content: ' routes:' }, { type: 'insert', content: '+  - id: chunker_route' }] }] }] : [] }] });
    }
    if (rest === '/version' && method === 'GET') return json({ count: 0, items: this.groupLog(g) });
    if (rest === '/version/status' && method === 'GET') return json({ count: 1, items: [{ modified: [...g.pending], created: [], deleted: [], not_added: [], conflicted: [], renamed: [], staged: [], files: [] }] });
    if (rest === '/version/commit' && method === 'POST') {
      if (!this.userApproved && !engineMayCommit(JSON.parse(body ?? '{}'))) GUARD_VIOLATIONS.push(`${method} ${path}: the engine must never commit (only a person, after review)`);
      const b = JSON.parse(body ?? '{}');
      // Like Cribl: effective commits need the group named in the body.
      if (b.effective && !b.group) return json({ status: 'error', message: '"effective" param must be used with "group"' }, 400);
      return this.commitIn(g, b);
    }
  }
  if (path === '/version' && method === 'GET') {
    const all = [...this.stream.values()].flatMap((g) => this.groupLog(g).slice(0, -1).map((e, i) => ({ e, at: [...g.commits].reverse()[i]?.at ?? 0 })));
    const initial = [...this.stream.values()].map((g) => ({ e: this.groupLog(g).at(-1)!, at: 0 }));
    return json({ count: 0, items: [...all, ...initial].sort((a, b) => b.at - a.at).map((x) => ({ ...x.e, refs: '' })) });
  }
  if (path === '/version/commit' && method === 'POST') {
    if (!this.userApproved && !engineMayCommit(JSON.parse(body ?? '{}'))) GUARD_VIOLATIONS.push(`${method} ${path}: the engine must never commit (only a person, after review)`);
    const b = JSON.parse(body ?? '{}');
    if (b.effective && !b.group) return json({ status: 'error', message: '"effective" param must be used with "group"' }, 400);
    const g = this.stream.get(String(b.group));
    if (!g) return json({ message: 'no such group' }, 404);
    return this.commitIn(g, b);
  }
  const dg = path.match(/^\/products\/stream\/groups\/([^/]+)\/(deploy|configVersion)$/);
  if (dg) {
    const g = this.stream.get(decodeURIComponent(dg[1]));
    if (!g) return json({ message: 'no such group' }, 404);
    if (dg[2] === 'deploy' && (method === 'POST' || method === 'PATCH')) {
      const v = JSON.parse(body ?? '{}').version;
      // Stream Replay may deploy exactly the commit of its own Collector (confirmed at Start in New run).
      const jobsCommit = g.commits.find((c) => c.commit === v && engineMayCommit(c));
      if (!this.userApproved && !jobsCommit) GUARD_VIOLATIONS.push(`${method} ${path}: the engine must never deploy (only a person, after review)`);
      g.deploys.push({ version: v, method });
      g.deployed = v;
      g.lagPolls = g.deployLag;
      return json({ count: 1, items: [{ id: dg[1], configVersion: v }] });
    }
    if (dg[2] === 'configVersion' && method === 'GET') {
      if (g.lagPolls > 0) {
        g.lagPolls--;
        return json({ count: 1, items: [g.previous] });
      }
      g.previous = g.deployed.slice(0, 7);
      return json({ count: 1, items: [g.deployed.slice(0, 7)] });
    }
  }
  const gpatch = path.match(/^\/products\/stream\/groups\/([^/]+)$/);
  if (gpatch && method === 'PATCH') {
    const id = decodeURIComponent(gpatch[1]);
    const b = JSON.parse(body ?? '{}');
    // Live: a partial body is rejected; the app sends the whole group back.
    if (b.name === undefined || b.id !== id) return json({ status: 'error', message: '"name" attribute is read-only' }, 400);
    if (id !== 'default' && id !== 'prod') return json({ message: 'no such group' }, 404);
    if (typeof b.estimatedIngestRate !== 'number') return json({ status: 'error', message: 'estimatedIngestRate must be a number' }, 400);
    this.groupRates[id] = b.estimatedIngestRate;
    this.groupPatches.push({ group: id, rate: b.estimatedIngestRate, at: this.clock });
    this.scaling[id] = { rate: b.estimatedIngestRate, reads: this.scaleDelayReads };
    return json({ count: 1, items: [{ ...b }] });
  }
  if (path === '/products/stream/groups') return json({ items: [{ id: 'default', name: 'default', provisioned: true, estimatedIngestRate: this.groupRates.default ?? 1024, onPrem: false, cloud: { provider: this.groupCloudProvider.default ?? 'aws', region: 'us-west-2' } }, { id: 'prod', name: 'Prod', onPrem: false, provisioned: true, ...(this.groupRates.prod ? { estimatedIngestRate: this.groupRates.prod } : {}), cloud: { provider: this.groupCloudProvider.prod ?? 'aws', region: 'us-east-1' } }, { id: 'edge', isFleet: true }] });
  if (path === '/master/workers' && method === 'GET') {
    for (const [group, sc] of Object.entries(this.scaling)) {
      if (--sc.reads > 0) continue;
      delete this.scaling[group];
      const procs = processesFor(sc.rate) ?? 6;
      const arm = this.streamWorkers[group]?.[0]?.arm ?? true;
      this.streamWorkers[group] = Array.from({ length: Math.ceil(procs / 3) }, (_, i) => ({ processes: Math.min(3, procs - i * 3), arm }));
    }
    const items = Object.entries(this.streamWorkers).flatMap(([group, ws]) => ws.map((w, i) => ({ id: `${group}-w${i}`, group, status: w.status ?? 'healthy', workerProcesses: w.processes, info: { architecture: w.arm ? 'arm64' : 'x64', cpus: w.processes + 1, cribl: { config: { version: this.stream.get(group)?.previous ?? this.stream.get(group)?.deployed?.slice(0, 7) ?? 'fake000' } }, env: { CRIBL_WORKSPACE_NAME: 'main', CRIBL_CLOUD_TENANT_CONFIG: `s3://tenant-config-fake/${FAKE_CRIBL_ACCOUNT}/fake-org/main`, CRIBL_CLOUD_PROVIDER: 'aws' } } })));
    return json({ items, count: items.length });
  }
  if (path === '/system/metrics/query' && method === 'POST') {
    if (this.metricsStatus) return json({ status: 'error', message: 'fake: metrics refused' }, this.metricsStatus);
    const b = JSON.parse(String(init?.body ?? '{}'));
    const group = String(b.where ?? '').match(/__worker_group=="([^"]+)"/)?.[1] ?? '';
    const l = this.streamLoad[group] ?? { inBytes: 0, outBytes: 0, pressure: [] };
    const span = { starttime: b.earliest, endtime: b.latest };
    const split: string[] = b.aggs?.splitBys ?? [];
    if (!split.includes('output')) return json({ results: [{ __worker_group: group, inBytes: l.inBytes, outBytes: l.outBytes, ...span }] });
    const outs = new Set([...(this.stream.get(group)?.outputs.keys() ?? []), ...l.pressure, 'devnull']);
    return json({ results: [
      ...[...outs].map((id) => ({ __worker_group: group, output: `${id === 'devnull' ? 'devnull' : 'webhook'}:${id}`, h: l.pressure.includes(id) ? 1 : 0, bp: l.pressure.includes(id) ? 3 : 0, bl: 0, ...span })),
      { __worker_group: group, input: 'cribl_http:in_cribl_http', hi: l.sourceHealth ?? 0, ...span },
    ] });
  }
  return undefined;
}
