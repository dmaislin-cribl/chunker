// Ask Chunker and Benchmarks (1.3.117): `benchmarks` reads (list, get) and plans (looks at the source and
// proposes a spec, kept in this chat as a planId; 1.3.127: more datasets searched as they are, copies optional); `benchmark_change` starts a planned one, stops it,
// searches anyway past copies that differ, runs the searches again, or (1.3.128) fills cells not run and re-runs failed ones. Deleting copies stays in the app
// (typed confirmation), like every delete.
import { datasetKind } from '../../sources/datasetKinds.js';
import {
  COUNT_UNFINISHED, MAX_TIMEOUT_MINUTES, PHASE_TEXT, autoWindows, availableTests, windowText, benchTargets, isLibTest, libTestId, failedCount, fmtMs, missingCount, otherKey, reportModel, schedule, specWarnings, speedWords, testOf, validateSpec,
  type ArrayMode, type BenchDest, type BenchOther, type BenchShape, type BenchTestId, type Benchmark,
} from '../../bench/benchmark.js';
import { buildSpec, inspectSource, newBenchmark, startLines } from '../../bench/benchInspect.js';
import { BenchStore, benchActive } from '../../bench/benchStore.js';
import { addDatasets, addTests, renameBench, rerun, retryFailed, runMissing } from '../../engine/benchmark.js';
import { BenchLibrary } from '../../bench/benchLibrary.js';
import { errMsg } from '../../text.js';
import { confirmFirst, iso, nowMs, str } from '../kit.js';
import { parseTime } from '../spec.js';
import type { AgentTool, ToolContext, ToolOutcome } from './types.js';
import { quiet } from '../../app/bestEffort.js';

const store = (ctx: ToolContext) => new BenchStore(ctx.store.kv);
/** parseTime plus a snap: -2h@h, -1d@d. */
function when(v: string, nowSec: number): number | undefined {
  const m = /^(.*)@([hd])$/.exec(v.trim());
  const t = parseTime(m ? m[1] || 'now' : v, nowSec);
  if (t === undefined || !m) return t;
  const snap = m[2] === 'h' ? 3600 : 86_400;
  return Math.floor(t / snap) * snap;
}
const fail = (error: string): ToolOutcome => ({ status: 'error', error });

/** A finished or running benchmark, short enough for one tool result. */
function view(b: Benchmark) {
  const m = reportModel(b);
  const labels = Object.fromEntries(benchTargets(b).map((t) => [t.key, t.label]));
  return {
    benchmarkId: b.id,
    name: b.name,
    status: b.hold ? `waiting for the user: ${b.hold}` : PHASE_TEXT[b.phase],
    source: b.spec.source.datasetId,
    ...(b.spec.others?.length ? { others: b.spec.others.map((o) => o.datasetId) } : {}),
    window: m.window,
    searches: `${b.execs.filter((e) => e.status !== 'pending' && e.status !== 'running').length} of ${b.execs.length || schedule(b).length}`,
    copies: b.copies.map((c) => ({ label: labels[c.key], dataset: c.datasetId, runId: c.runId, status: c.status ?? 'waiting', events: c.events, check: b.checks.find((x) => x.key === c.key)?.ok })),
    ...(m.headline ? { headline: m.headline } : {}),
    executive: m.executive,
    tests: m.tests.map((t) => ({
      test: t.test.title,
      result: t.sentence,
      medians: Object.fromEntries(t.row.cells.map((c) => [labels[c.target], c.runMs !== undefined ? `${fmtMs(c.runMs)}${c.target !== 'source' && c.speedup ? ` (${speedWords(c.speedup)})` : ''}` : c.error ?? '—'])),
      ...(t.agree && !t.agree.agree ? { answersDiffer: true } : {}),
    })),
    caveats: m.caveats,
    ...(m.scorecard.verdict ? { verdict: m.scorecard.verdict } : {}),
    ranking: m.scorecard.ranking.map((r) => `${r.rank}. ${r.label}: ${r.key === 'source' ? 'baseline' : speedWords(r.speedup)}, fastest on ${r.wins} of ${m.scorecard.rows.length}`),
  };
}

const ARGS = {
  action: { type: 'string', enum: ['list', 'get', 'plan'] },
  id: { type: 'string' },
  dataset: { type: 'string' },
  earliest: { type: 'string', description: 'ISO or -2h@h' },
  latest: { type: 'string' },
  dests: { type: 'array', items: { type: 'string', enum: ['lake', 'lakehouse'] }, description: 'Copy the baseline there too. Default: none with others, else both' },
  others: { type: 'array', items: { type: 'string' }, description: 'More datasets searched as they are' },
  arrayModes: { type: 'array', items: { type: 'string', enum: ['arrays', 'expand'] }, description: 'Old rules only (default: same search everywhere)' },
  shapes: { type: 'array', items: { type: 'string', enum: ['whole', 'split'] } },
  engine: { type: 'string' },
  tests: { type: 'array', items: { type: 'string' }, description: 'Test ids from a plan' },
  repeats: { type: 'integer' },
};

export const BENCH_TOOLS: AgentTool[] = [
  {
    name: 'benchmarks',
    title: 'Benchmarks',
    description: 'Benchmarks time the same searches on many datasets, one at a time (spin-up never timed). list; get {id}: report and scorecard; plan {dataset (the baseline), others}: samples them. Copies into Lake/Lakehouse (dests) are optional. Then benchmark_change start {planId}.',
    readOnly: true,
    inputSchema: { type: 'object', required: ['action'], properties: ARGS },
    async run(ctx, a) {
      const s = store(ctx);
      if (a.action === 'list') return { status: 'ok', result: (await s.list()).slice(0, 30).map((x) => ({ benchmarkId: x.id, name: x.name, source: x.source, status: x.hold ? 'waiting for the user' : PHASE_TEXT[x.phase], searches: `${x.done} of ${x.total}`, headline: x.headline, created: iso(x.createdAt / 1000) })) };
      if (a.action === 'get') {
        const b = str(a.id) ? await s.get(String(a.id)) : undefined;
        return b ? { status: 'ok', result: view(b) } : fail(`No benchmark "${String(a.id ?? '')}". Call benchmarks {action: list}.`);
      }
      if (a.action !== 'plan') return fail('action must be list, get or plan.');
      const dataset = str(a.dataset);
      if (!dataset) return fail('plan needs dataset.');
      if (ctx.where === 'backend') return fail('Plan benchmarks in the app (Ask Chunker or Benchmarks > New benchmark): it samples the source in your browser.');
      const nowSec = Math.floor(nowMs(ctx) / 1000);
      const earliest = when(str(a.earliest) ?? '-2h@h', nowSec);
      const latest = when(str(a.latest) ?? (a.earliest ? 'now' : '-1h@h'), nowSec);
      if (earliest === undefined || latest === undefined) return fail('Can\'t read earliest or latest: use ISO 8601 or -2h@h.');
      const ds = (await ctx.api.searchDatasets().catch(quiet('agent/tools/bench', []))).find((d) => d.id === dataset);
      if (!ds) return fail(`No Search dataset "${dataset}". Call list_datasets.`);
      const otherIds = (Array.isArray(a.others) ? a.others.map(String) : []).filter((x, i, l) => x && x !== dataset && l.indexOf(x) === i);
      const all = await ctx.api.searchDatasets().catch(quiet('agent/tools/bench', []));
      const missing = otherIds.filter((x) => !all.some((d) => d.id === x));
      if (missing.length) return fail(`No Search dataset ${missing.join(', ')}. Call list_datasets.`);
      const dests = (Array.isArray(a.dests) ? a.dests : otherIds.length ? [] : ['lake', 'lakehouse']) as BenchDest[];
      let engine = str(a.engine);
      if (dests.includes('lakehouse') && !engine) engine = (await ctx.api.listEngines().catch(quiet('agent/tools/bench', []))).find((e) => !e.deleting && e.status === 'ready')?.id;
      let look;
      try {
        look = await inspectSource(ctx.api, dataset, earliest, latest);
      } catch (e) {
        return fail(`Could not read the source: ${errMsg(e)}`);
      }
      if (!look.rows) return fail('The source has no events in this window. Pick another.');
      // The others: only whether they hold the same array (their fields come from the baseline).
      const others: BenchOther[] = [];
      for (const [i, id] of otherIds.entries()) {
        const d = all.find((x) => x.id === id)!;
        const l = look.array ? await inspectSource(ctx.api, id, earliest, latest).catch(quiet('agent/tools/bench')) : undefined;
        others.push({ key: otherKey(i), datasetId: id, kind: datasetKind(d), type: d.type, ...(l?.array && l.array.field === look.array?.field ? { hasArray: true } : {}) });
      }
      const { lakeId } = await ctx.store.settings();
      const spec = buildSpec(look, {
        datasetId: dataset, earliest, latest, dests, lakeId, ...(engine ? { engineId: engine } : {}), kind: datasetKind(ds), type: ds.type,
        ...(Array.isArray(a.shapes) && a.shapes.length ? { shapes: a.shapes as BenchShape[] } : {}),
        ...(Array.isArray(a.tests) && a.tests.length ? { tests: (a.tests as BenchTestId[]).filter((t) => availableTests(look.array, look.fields).some((x) => x.id === t)) } : {}),
        ...(typeof a.repeats === 'number' ? { repeats: Math.max(1, Math.min(10, Math.round(a.repeats))) } : {}),
      });
      if (others.length) spec.others = others;
      // 1.3.139: the same search on every dataset, unless array modes are asked for (the older rules);
      // record searches read a shorter window by themselves.
      if (look.array) {
        if (Array.isArray(a.arrayModes) && a.arrayModes.length) spec.arrayModes = a.arrayModes as ArrayMode[];
        else spec.sameSearch = true;
        spec.windows = autoWindows(spec, look.count?.records);
      }
      const problems = validateSpec(spec, nowSec);
      const planId = problems.length ? undefined : `bench_${(ctx.benchPlans?.size ?? 0) + 1}`;
      if (planId) ctx.benchPlans?.set(planId, spec);
      return {
        status: 'ok',
        result: {
          ...(planId ? { planId } : { problems }),
          window: `${iso(earliest)} to ${iso(latest)}`,
          events: look.count?.events, records: look.count?.records,
          recordsArray: look.array ? { field: look.array.field, perEvent: look.array.perEvent, timeField: look.array.timeField } : null,
          ...(others.length ? { others: others.map((o) => ({ dataset: o.datasetId, kind: o.kind, recordsArray: !!o.hasArray })) } : {}),
          ...(spec.arrayModes ? { arrayModes: spec.arrayModes } : {}),
          ...(spec.sameSearch ? { sameSearch: true } : {}),
          ...(spec.windows && Object.keys(spec.windows).length ? { searchWindows: Object.fromEntries(Object.entries(spec.windows).map(([t, w]) => [t, windowText(w)])) } : {}),
          ...(dests.length ? { shapes: spec.shapes, dests, engine: spec.lakehouse?.engineId } : { copies: 'none' }),
          fields: spec.fields,
          tests: spec.tests.map((t) => `${t}: ${testOf(t, spec).title}`),
          otherTests: availableTests(look.array, look.fields).filter((t) => !spec.tests.includes(t.id) && t.id !== 'custom').map((t) => `${t.id}: ${t.title}`),
          searches: schedule(newBenchmark(spec, 0)).length,
          warnings: specWarnings(spec, nowSec),
          ...(ctx.benchPlans ? {} : { note: 'No plan store here: plan in the app.' }),
        },
      };
    },
  },
  {
    name: 'benchmark_change',
    title: 'Change a benchmark',
    description: 'start {planId}: new chunker_bench_* datasets (7 days); stop, search_anyway (past a failed check), run_again {repeats}: same copies; run_missing: fill cells not run; rerun_failed; timeout {minutes}: per search and count (recounts a count that timed out); rename {name?, labels: {targetKey or current name: new name}}; add_searches {tests}: built-in ids or lib:<id>, run on every dataset; add_datasets {others?, dests?, engine?} (finished only): new columns, only they are counted and searched.',
    readOnly: false,
    inputSchema: { type: 'object', required: ['action'], properties: { action: { type: 'string', enum: ['start', 'stop', 'search_anyway', 'run_again', 'run_missing', 'rerun_failed', 'timeout', 'rename', 'add_searches', 'add_datasets'] }, planId: { type: 'string' }, id: { type: 'string' }, repeats: { type: 'integer' }, minutes: { type: 'integer' }, name: { type: 'string' }, labels: { type: 'object' }, tests: { type: 'array', items: { type: 'string' } }, others: { type: 'array', items: { type: 'string' } }, dests: { type: 'array', items: { type: 'string', enum: ['lake', 'lakehouse'] } }, engine: { type: 'string' } } },
    async run(ctx, a, { confirm }) {
      const s = store(ctx);
      const now = nowMs(ctx);
      if (a.action === 'start') {
        const spec = str(a.planId) ? ctx.benchPlans?.get(String(a.planId)) : undefined;
        if (!spec) return fail('start needs a planId from benchmarks {action: plan} in this chat.');
        const b = newBenchmark(spec, now, ctx.user, `b${String(a.planId).replace(/\W/g, '')}${Math.floor(now / 1000).toString(36)}`);
        if (!confirm) return confirmFirst(startLines(b));
        if (await s.get(b.id)) return { status: 'ok', result: { benchmarkId: b.id, started: true } };
        await s.save(b);
        ctx.wake?.('backend');
        return { status: 'ok', result: { benchmarkId: b.id, started: true, copies: b.copies.map((c) => ({ dataset: c.datasetId, runId: c.runId })) }, message: b.copies.length ? 'Started. The copies run first; the searches start once they are checked.' : 'Started. It counts each dataset, then runs the searches one at a time.' };
      }
      const b = str(a.id) ? await s.get(String(a.id)) : undefined;
      if (!b) return fail(`No benchmark "${String(a.id ?? '')}".`);
      if (a.action === 'stop' || a.action === 'search_anyway') {
        if (!benchActive(b)) return fail(`"${b.name}" is ${PHASE_TEXT[b.phase].toLowerCase()}: nothing to ${a.action === 'stop' ? 'stop' : 'search'}.`);
        if (a.action === 'search_anyway' && !b.hold) return fail(`"${b.name}" isn't waiting for you.`);
        if (!confirm) return confirmFirst(a.action === 'stop' ? [`Stop benchmark "${b.name}". Searches that finished stay in the report; the copies stay.`] : [`Search anyway on "${b.name}": ${b.hold}`, 'The report will say the copies differed.']);
        await s.queueCommand(b.id, { kind: a.action === 'stop' ? 'stop' : 'searchAnyway', at: now, ...(ctx.user ? { by: ctx.user } : {}) });
        ctx.wake?.('backend');
        return { status: 'ok', result: { benchmarkId: b.id, queued: a.action } };
      }
      if (a.action === 'run_again') {
        if (benchActive(b)) return fail(`"${b.name}" is still running.`);
        const repeats = typeof a.repeats === 'number' ? Math.max(1, Math.min(10, Math.round(a.repeats))) : 1;
        if (!confirm) return confirmFirst([`Run the searches of "${b.name}" again: ${repeats} more ${repeats === 1 ? 'round' : 'rounds'} on the same copies (${schedule({ ...b, spec: { ...b.spec, repeats } }).length} searches, one at a time). Nothing is copied again.`]);
        const next = structuredClone(b);
        rerun(next, now, repeats, ctx.user);
        next.updatedAt = now;
        await s.save(next);
        ctx.wake?.('backend');
        return { status: 'ok', result: { benchmarkId: b.id, rounds: repeats } };
      }
      if (a.action === 'run_missing' || a.action === 'rerun_failed') {
        const miss = a.action === 'run_missing';
        const n = miss ? missingCount(b) : failedCount(b);
        if (!n) return fail(miss ? `Every cell of "${b.name}" already has a search.` : `No search of "${b.name}" failed.`);
        if (!b.execs.length || b.hold) return fail(`"${b.name}" hasn't started its searches yet.`);
        if (!confirm) return confirmFirst([miss ? `Run the ${n} searches of "${b.name}" with no time yet, one at a time, and add them to its report.` : `Run the ${n} failed or timed-out searches of "${b.name}" again.`, 'It only reads.']);
        if (benchActive(b)) await s.queueCommand(b.id, { kind: miss ? 'runMissing' : 'retryFailed', at: now, ...(ctx.user ? { by: ctx.user } : {}) });
        else {
          const next = structuredClone(b);
          if (miss) runMissing(next, now, ctx.user); else retryFailed(next, now, ctx.user);
          next.updatedAt = now;
          await s.save(next);
        }
        ctx.wake?.('backend');
        return { status: 'ok', result: { benchmarkId: b.id, searches: n } };
      }
      if (a.action === 'timeout') {
        const m = typeof a.minutes === 'number' ? Math.round(a.minutes) : NaN;
        if (!(m >= 1 && m <= MAX_TIMEOUT_MINUTES)) return fail(`minutes must be from 1 to ${MAX_TIMEOUT_MINUTES}.`);
        if (!benchActive(b)) return fail(`"${b.name}" is ${PHASE_TEXT[b.phase].toLowerCase()}.`);
        const recount = b.phase === 'verify' && b.checks.some((c) => c.error === COUNT_UNFINISHED);
        if (!confirm) return confirmFirst([`Let each search and count of "${b.name}" run up to ${m} minutes (now ${b.spec.timeoutMinutes}).${recount ? ' It counts again first.' : ''}`]);
        await s.queueCommand(b.id, { kind: 'timeout', minutes: m, at: now, ...(ctx.user ? { by: ctx.user } : {}) });
        ctx.wake?.('backend');
        return { status: 'ok', result: { benchmarkId: b.id, minutes: m, recount } };
      }
      if (a.action === 'rename') {
        const targets = benchTargets(b);
        const labels: Record<string, string> = {};
        const given = a.labels && typeof a.labels === 'object' ? a.labels as Record<string, unknown> : {};
        for (const [k, v] of Object.entries(given)) {
          const t = targets.find((x) => x.key === k || x.label === k || x.datasetId === k);
          if (!t) return fail(`No dataset "${k}" in "${b.name}": use a key or name from benchmarks get.`);
          labels[t.key] = String(v ?? '');
        }
        const name = str(a.name);
        if (!name && !Object.keys(labels).length) return fail('rename needs name or labels.');
        const next = structuredClone(b);
        if (!renameBench(next, now, { ...(name ? { name } : {}), labels }, ctx.user)) return fail('Those are already the names.');
        if (!confirm) return confirmFirst([...(name ? [`Rename "${b.name}" to "${next.name}".`] : []), ...Object.keys(labels).map((k) => `${targets.find((t) => t.key === k)!.label} → ${benchTargets(next).find((t) => t.key === k)!.label}`), 'Only the names in the report and exports change; the datasets keep their ids.']);
        if (benchActive(b)) await s.queueCommand(b.id, { kind: 'rename', at: now, ...(ctx.user ? { by: ctx.user } : {}), ...(name ? { name } : {}), labels });
        else await s.save(next);
        return { status: 'ok', result: { benchmarkId: b.id, name: next.name, datasets: benchTargets(next).map((t) => ({ key: t.key, name: t.label })) } };
      }
      if (a.action === 'add_searches') {
        const ids = Array.isArray(a.tests) ? a.tests.map(String) : [];
        const lib = ids.some(isLibTest) ? await new BenchLibrary(ctx.store.kv).list() : [];
        const searches = lib.filter((l) => ids.includes(libTestId(l.id)));
        const builtins = availableTests(b.spec.source.array, b.spec.fields, b.spec.custom).filter((t) => ids.includes(t.id) && !b.spec.tests.includes(t.id));
        const unknown = ids.filter((t) => !builtins.some((x) => x.id === t) && !searches.some((l) => libTestId(l.id) === t) && !b.spec.tests.includes(t as BenchTestId));
        if (unknown.length) return fail(`Can't add ${unknown.join(', ')}: not a built-in search this benchmark's fields allow, nor a Search library search.`);
        if (!builtins.length && !searches.length) return fail(`"${b.name}" already runs those searches.`);
        const per = benchTargets(b).length;
        if (!confirm) return confirmFirst([`Add ${[...builtins.map((t) => t.title), ...searches.map((l) => l.title)].join(', ')} to "${b.name}": each runs once on its ${per} datasets over the same window (${(builtins.length + searches.length) * per} searches, one at a time).`, 'It only reads.']);
        if (benchActive(b)) await s.queueCommand(b.id, { kind: 'addTests', at: now, ...(ctx.user ? { by: ctx.user } : {}), tests: builtins.map((t) => t.id), ...(searches.length ? { searches } : {}) });
        else {
          const next = structuredClone(b);
          addTests(next, now, builtins.map((t) => t.id), searches, ctx.user);
          await s.save(next);
        }
        ctx.wake?.('backend');
        return { status: 'ok', result: { benchmarkId: b.id, added: [...builtins.map((t) => t.id), ...searches.map((l) => libTestId(l.id))] } };
      }
      if (a.action === 'add_datasets') {
        if (benchActive(b)) return fail(`"${b.name}" is still running: add datasets once it has finished, or stop it first.`);
        const ids = Array.isArray(a.others) ? a.others.map(String) : [];
        const dests = (Array.isArray(a.dests) ? a.dests.map(String) : []).filter((x): x is BenchDest => x === 'lake' || x === 'lakehouse');
        const all = ids.length ? await ctx.api.searchDatasets().catch(quiet('agent/tools/bench', [])) : [];
        const missing = ids.filter((x) => !all.some((d) => d.id === x));
        if (missing.length) return fail(`No Search dataset ${missing.join(', ')}. Call list_datasets.`);
        let engine = str(a.engine) ?? b.spec.lakehouse?.engineId;
        if (dests.includes('lakehouse') && !engine) engine = (await ctx.api.listEngines().catch(quiet('agent/tools/bench', []))).find((e) => !e.deleting && e.status === 'ready')?.id;
        const others: BenchOther[] = [];
        for (const id of ids) {
          const d = all.find((x) => x.id === id)!;
          const l = b.spec.source.array ? await inspectSource(ctx.api, id, b.spec.earliest, b.spec.latest).catch(quiet('agent/tools/bench')) : undefined;
          others.push({ key: '', datasetId: id, kind: datasetKind(d), type: d.type, ...(l?.array && l.array.field === b.spec.source.array?.field ? { hasArray: true } : {}) });
        }
        const next = structuredClone(b);
        const { lakeId } = await ctx.store.settings();
        let added: string[];
        try {
          added = addDatasets(next, now, { others, dests, ...(dests.includes('lake') ? { lake: b.spec.lake ?? { lakeId, format: 'json', searchVersion: 'v2' } } : {}), ...(engine ? { lakehouse: { engineId: engine } } : {}) }, ctx.user);
        } catch (e) {
          return fail(errMsg(e));
        }
        if (!added.length) return fail(`Nothing new: "${b.name}" already has those datasets.`);
        if (!confirm) return confirmFirst([`Add to "${b.name}": ${[...ids, ...dests.map((x) => (x === 'lake' ? `a new Cribl Lake copy of ${b.spec.source.datasetId}` : `a new Lakehouse copy of ${b.spec.source.datasetId} (engine ${engine})`))].join(', ')}.`, `${dests.length ? 'The copies are new chunker_bench_* datasets kept 7 days. ' : ''}Only the new datasets are counted, then every test runs on them over the same window; the report keeps its times.`]);
        await s.save(next);
        ctx.wake?.('backend');
        return { status: 'ok', result: { benchmarkId: b.id, added: benchTargets(next).filter((t) => added.includes(t.key)).map((t) => ({ key: t.key, name: t.label, dataset: t.datasetId })) } };
      }
      return fail('action must be start, stop, search_anyway, run_again, run_missing, rerun_failed, timeout, rename, add_searches or add_datasets.');
    },
  },
];

