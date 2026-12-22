// 1.3.141 Ask Chunker, area datasets: fields_to_accelerate (read: the same scan as Datasets > Fields to
// accelerate) and accelerate_fields (a change behind an approval card: sets a Lakehouse dataset's accelerated
// fields). The scan runs searches, so it is the app's chat only (the backend's call budget is small).
import { GRADE_TEXT, accelChange, accelTarget, describeAccelChange, recommended, worthRemoving } from '../../sources/acceleration.js';
import { accelHistory, scanAcceleration } from '../../sources/accelerationScan.js';
import { confirmFirst, fail, ok, str } from '../kit.js';
import type { AgentTool } from './types.js';

const names = (v: unknown): string[] => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : []).map((x) => String(x).trim()).filter(Boolean);

export const ACCEL_TOOLS: AgentTool[] = [
  {
    name: 'fields_to_accelerate',
    title: 'Rank fields to accelerate',
    description: 'For a Lakehouse dataset or a Dataset view over Lakehouse datasets: every field ranked best to worst to accelerate, from a 1,000-event sample and the recent searches people ran (filters count most), with the reasons. Read-only; runs a few searches (about a minute).',
    readOnly: true,
    inputSchema: { type: 'object', required: ['dataset'], properties: { dataset: { type: 'string' }, top: { type: 'number', description: 'Fields returned, default 20.' } } },
    async run(ctx, args) {
      if (ctx.where === 'backend') return fail('fields_to_accelerate works in Ask Chunker in the app (Datasets > Fields to accelerate).');
      const id = str(args.dataset)?.trim();
      if (!id) return fail('Name the dataset.');
      const all = await ctx.api.searchDatasets();
      const history = await accelHistory(ctx.api).catch(() => undefined);
      const r = await scanAcceleration(ctx.api, id, all, history ? { history } : {});
      if (!('fields' in r)) return fail(r.t.why ?? 'Nothing to accelerate here.');
      const top = Math.max(1, Math.min(60, Number(args.top) || 20));
      return ok({
        dataset: r.t.id, kind: r.t.kind, accelerateOn: r.t.stores, acceleratedToday: r.t.accelerated, sampled: r.rows.length, window: r.window, searchesRead: history?.length,
        recommended: recommended(r.fields).map((f) => f.name),
        worthRemoving: worthRemoving(r.fields).map((f) => f.name),
        fields: r.fields.slice(0, top).map((f) => ({ field: f.name, grade: GRADE_TEXT[f.grade], score: f.score, accelerated: f.accelerated, inEvents: Math.round(f.coverage * 100) / 100, distinct: f.distinct, filters: f.use.filters, groups: f.use.groups, why: f.blocker ?? f.reasons.join(' ') })),
        ...(r.storedBy ? { storedBy: r.storedBy } : {}),
      }, 'Say which to accelerate and why. accelerate_fields makes the change after the user approves; the page Datasets > Fields to accelerate shows the whole list.');
    },
  },
  {
    name: 'accelerate_fields',
    title: 'Change accelerated fields',
    description: 'Add or remove accelerated fields on a Lakehouse dataset (a view: give the Lakehouse dataset it reads, from fields_to_accelerate accelerateOn). Only top-level fields Cribl takes. Costs ingest and storage per field; Cribl recommends at most 15.',
    readOnly: false,
    inputSchema: { type: 'object', required: ['dataset'], properties: { dataset: { type: 'string' }, add: { type: 'array', items: { type: 'string' } }, remove: { type: 'array', items: { type: 'string' } } } },
    async run(ctx, args, { confirm }) {
      const id = str(args.dataset)?.trim();
      if (!id) return fail('Name the Lakehouse dataset.');
      const add = names(args.add);
      const remove = names(args.remove);
      if (!add.length && !remove.length) return fail('Give add or remove (field names).');
      const all = await ctx.api.searchDatasets();
      const t = accelTarget(id, all);
      if (t.why) return fail(t.why);
      if (t.kind === 'view') return fail(`${id} is a view: accelerate on the Lakehouse ${t.stores.length === 1 ? 'dataset' : 'datasets'} it reads, ${t.stores.join(', ') || '(its query is hidden from you)'}.`);
      const before = all.find((d) => d.id === t.id)?.acceleratedFields ?? [];
      const c = accelChange(t.id, before, add, remove);
      if ('error' in c) return fail(c.error);
      if (!c.added.length && !c.removed.length) return ok({ dataset: t.id, accelerated: before }, 'Nothing changes: those fields are already set that way.');
      if (!confirm) return confirmFirst([...describeAccelChange(c), 'This changes the dataset\'s settings in Cribl Search at once.']);
      const after = await ctx.api.setAcceleratedFields(t.id, c.after);
      return ok({ dataset: t.id, accelerated: after, added: c.added, removed: c.removed }, `${t.id} now accelerates ${after.length ? after.join(', ') : 'no fields'}.`);
    },
  },
];
