// 1.3.127: load_tools, tool_help (shared/agent/toolsets.ts) and read_result (fit.ts, answered by AgentLoop). All read-only.
import { AREA_NAMES, TOOL_AREAS, fieldHelp, type ToolArea } from '../toolsets.js';
import { fail, ok } from '../kit.js';
import type { AgentTool, Json } from './types.js';

/** Set by tools.ts (the catalog imports this file, so it can't be imported back here). */
let catalog: () => AgentTool[] = () => [];
export function setMetaCatalog(f: () => AgentTool[]): void {
  catalog = f;
}

export const META_TOOLS: AgentTool[] = [
  {
    name: 'load_tools',
    title: 'Load more tools',
    description: `Add areas of tools for the rest of this chat: ${AREA_NAMES.join(', ')}. Returns the tools added and how to use them.`,
    readOnly: true,
    inputSchema: { type: 'object', required: ['areas'], properties: { areas: { type: 'array', items: { type: 'string', enum: AREA_NAMES } } } },
    async run(ctx, args) {
      const want = (Array.isArray(args.areas) ? args.areas : [args.areas]).map(String).filter((a) => a in TOOL_AREAS) as ToolArea[];
      if (!want.length) return fail(`Name one or more areas: ${AREA_NAMES.join(', ')}.`);
      const before = ctx.toolset ? ctx.toolset.dropped.length : 0;
      const added = ctx.toolset ? ctx.toolset.load(want) : want;
      const putDown = ctx.toolset ? ctx.toolset.dropped.slice(before).filter((a) => !ctx.toolset!.loaded.has(a)) : [];
      const result = want.map((a) => ({
        area: a,
        tools: TOOL_AREAS[a].tools,
        ...(TOOL_AREAS[a].spec ? { planRunSpecFields: TOOL_AREAS[a].spec } : {}),
        ...(added.includes(a) && TOOL_AREAS[a].guide ? { guide: TOOL_AREAS[a].guide } : {}),
      }));
      const down = putDown.length ? ` To keep your tool list small, ${putDown.join(', ')} ${putDown.length === 1 ? 'was' : 'were'} put down: calling one of its tools, or load_tools, brings it back.` : '';
      return ok(result, ctx.toolset ? `Loaded ${want.join(', ')}.${down} Its tools are available now: call the one you need straight away, in this reply. Don't stop to tell the user first.` : 'Every tool is already available here.');
    },
  },
  {
    name: 'tool_help',
    title: 'Full help for a tool or field',
    description: 'The whole description of a tool, or of one of its fields (dotted, e.g. tool plan_run field spec.collect.land), with its schema. Use it when a description ends in "…".',
    readOnly: true,
    inputSchema: { type: 'object', required: ['tool'], properties: { tool: { type: 'string' }, field: { type: 'string' } } },
    async run(_ctx, args) {
      const t = catalog().find((x) => x.name === String(args.tool));
      if (!t) return fail(`No tool ${String(args.tool)}.`);
      const field = typeof args.field === 'string' ? args.field.replace(/^properties\./, '') : '';
      if (!field) {
        const props = (t.inputSchema.properties ?? {}) as Json;
        return ok({ tool: t.name, description: t.description, fields: Object.fromEntries(Object.entries(props).map(([k, v]) => [k, (v as Json)?.description ?? (v as Json)?.type ?? ''])) });
      }
      const f = fieldHelp(t.inputSchema, field);
      if (!f) return fail(`${t.name} has no field ${field}.`);
      return ok({ tool: t.name, field, ...f });
    },
  },
  {
    name: 'read_result',
    title: 'Read the rest of a shortened answer',
    description: 'A tool answer too long to send is shortened and gets a cut note with a ref. This reads any part of it in full: path (dotted, e.g. result.datasets), match (filters a list), offset (the next page).',
    readOnly: true,
    inputSchema: { type: 'object', required: ['ref'], properties: { ref: { type: 'string' }, path: { type: 'string' }, match: { type: 'string' }, offset: { type: 'number' } } },
    // The app's chat answers this itself (AgentLoop keeps the whole answers); here nothing is shortened.
    async run() {
      return fail('Answers here are never shortened, so there is nothing to read back.');
    },
  },
];
