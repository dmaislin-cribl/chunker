// Ask Chunker and Benchmarks (1.3.117): `benchmarks` reads (list, get) and plans (looks at the source and
// proposes a spec, kept in this chat as a planId); `benchmark_change` starts a planned one, stops it,
// searches anyway past copies that differ, or runs the searches again. Deleting copies stays in the app
// (typed confirmation), like every delete.
import { datasetKind } from '../../datasetKinds.js';
import {
  PHASE_TEXT, availableTests, benchTargets, fmtMs, reportModel, searchCount, specWarnings, speedWords, testOf, validateSpec,
  type BenchDest, type BenchShape, type BenchTestId, type Benchmark,
} from '../../benchmark.js';
import { buildSpec, inspectSource, newBenchmark, startLines } from '../../benchInspect.js';
import { BenchStore, benchActive } from '../../benchStore.js';
import { rerun } from '../../engine/benchmark.js';
import { errMsg } from '../../text.js';
import { confirmFirst, iso, nowMs, str } from '../kit.js';
import { parseTime } from '../spec.js';
import type { AgentTool, ToolContext, ToolOutcome } from './types.js';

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
    window: m.window,
    searches: `${b.execs.filter((e) => e.status !== 'pending' && e.status !== 'running').length} of ${b.execs.length || searchCount(b.spec, b.copies.length)}`,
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
  };
}

const ARGS = {
  action: { type: 'string', enum: ['list', 'get', 'plan'] },
  id: { type: 'string' },
  dataset: { type: 'string' },
  earliest: { type: 'string', description: 'ISO or -2h@h' },
  latest: { type: 'string' },
  dests: { type: 'array', items: { type: 'string', enum: ['lake', 'lakehouse'] } },
  shapes: { type: 'array', items: { type: 'string', enum: ['whole', 'split'] } },
  engine: { type: 'string' },
  tests: { type: 'array', items: { type: 'string' }, description: 'Test ids from a plan' },
  repeats: { type: 'integer' },
};

export const BENCH_TOOLS: AgentTool[] = [
  {
    name: 'benchmarks',
    title: 'Benchmarks',
    description: 'Benchmarks copy a source window to Lake/Lakehouse and time the same searches on each. list; get {id}: report; plan: samples the source; if it has a records array, ask whole, split or both. Then benchmark_change start {planId}.',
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
      const ds = (await ctx.api.searchDatasets().catch(() => [])).find((d) => d.id === dataset);
      if (!ds) return fail(`No Search dataset "${dataset}". Call list_datasets.`);
      const dests = (Array.isArray(a.dests) && a.dests.length ? a.dests : ['lake', 'lakehouse']) as BenchDest[];
      let engine = str(a.engine);
      if (dests.includes('lakehouse') && !engine) engine = (await ctx.api.listEngines().catch(() => [])).find((e) => !e.deleting && e.status === 'ready')?.id;
      let look;
      try {
        look = await inspectSource(ctx.api, dataset, earliest, latest);
      } catch (e) {
        return fail(`Could not read the source: ${errMsg(e)}`);
      }
      if (!look.rows) return fail('The source has no events in this window. Pick another.');
      const { lakeId } = await ctx.store.settings();
      const spec = buildSpec(look, {
        datasetId: dataset, earliest, latest, dests, lakeId, ...(engine ? { engineId: engine } : {}), kind: datasetKind(ds), type: ds.type,
        ...(Array.isArray(a.shapes) && a.shapes.length ? { shapes: a.shapes as BenchShape[] } : {}),
        ...(Array.isArray(a.tests) && a.tests.length ? { tests: (a.tests as BenchTestId[]).filter((t) => availableTests(look.array, look.fields).some((x) => x.id === t)) } : {}),
        ...(typeof a.repeats === 'number' ? { repeats: Math.max(1, Math.min(10, Math.round(a.repeats))) } : {}),
      });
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
          shapes: spec.shapes, dests, engine: spec.lakehouse?.engineId,
          fields: spec.fields,
          tests: spec.tests.map((t) => `${t}: ${testOf(t).title}`),
          otherTests: availableTests(look.array, look.fields).filter((t) => !spec.tests.includes(t.id) && t.id !== 'custom').map((t) => `${t.id}: ${t.title}`),
          searches: searchCount(spec, (spec.source.array ? spec.shapes.length : 1) * dests.length),
          warnings: specWarnings(spec, nowSec),
          ...(ctx.benchPlans ? {} : { note: 'No plan store here: plan in the app.' }),
        },
      };
    },
  },
  {
    name: 'benchmark_change',
    title: 'Change a benchmark',
    description: 'start {planId}: new chunker_bench_* datasets (7 days); stop, search_anyway (past a failed check), run_again {repeats}: same copies.',
    readOnly: false,
    inputSchema: { type: 'object', required: ['action'], properties: { action: { type: 'string', enum: ['start', 'stop', 'search_anyway', 'run_again'] }, planId: { type: 'string' }, id: { type: 'string' }, repeats: { type: 'integer' } } },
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
        return { status: 'ok', result: { benchmarkId: b.id, started: true, copies: b.copies.map((c) => ({ dataset: c.datasetId, runId: c.runId })) }, message: 'Started. The copies run first; the searches start once they are checked.' };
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
        if (!confirm) return confirmFirst([`Run the searches of "${b.name}" again: ${repeats} more ${repeats === 1 ? 'round' : 'rounds'} on the same copies (${b.spec.tests.length * benchTargets(b).length * repeats} searches, one at a time). Nothing is copied again.`]);
        const next = structuredClone(b);
        rerun(next, now, repeats, ctx.user);
        next.updatedAt = now;
        await s.save(next);
        ctx.wake?.('backend');
        return { status: 'ok', result: { benchmarkId: b.id, rounds: repeats } };
      }
      return fail('action must be start, stop, search_anyway or run_again.');
    },
  },
];

