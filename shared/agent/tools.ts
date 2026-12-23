// Everything the app can do, as tools an AI can call: Billy inside the app (src/components/
// AssistantDrawer.tsx) and outside AI clients through the agent endpoint (backend/agent.ts) with
// the skill in skills/chunker/SKILL.md.
//
// Rules:
// - Read-only tools change nothing (plan_run runs small count searches, nothing else).
// - Every tool that changes something returns `needs_confirmation` with plain lines saying exactly
//   what will happen, and does it only when called again with `confirm: true`.
// - Nothing here deletes (runs, datasets, caches, schedules) or changes Usage Groups; those stay in
//   the app's own screens with their type-to-confirm dialogs.
// - Runs are started and commanded through shared/app/commands.ts, the same path as the UI.
//
// The catalog is published in MCP tool shape (name, description, inputSchema, annotations).

//
// 1.3.109: the tools live in shared/agent/tools/ by area (types, plan, commands, schedules, read, write);
// AGENT_TOOLS joins them in the same order as before, which is the order Chunker sees.

import { OPS_TOOLS } from './opsTools.js';
import { fail } from './kit.js';
import { errMsg } from '../text.js';
import { READ_TOOLS } from './tools/read.js';
import { WRITE_TOOLS } from './tools/write.js';
import { BENCH_TOOLS } from './tools/bench.js';
import { ACCEL_TOOLS } from './tools/accelerate.js';
import { DATASET_CONFIG_TOOLS } from './tools/datasetConfig.js';
import { META_TOOLS, setMetaCatalog } from './tools/meta.js';
import type { AgentTool, Json, ToolContext, ToolOutcome } from './tools/types.js';

export type { AgentTool, ToolContext, ToolOutcome } from './tools/types.js';

export const AGENT_TOOLS: AgentTool[] = [...READ_TOOLS, ...WRITE_TOOLS, ...OPS_TOOLS, ...BENCH_TOOLS, ...ACCEL_TOOLS, ...DATASET_CONFIG_TOOLS, ...META_TOOLS];
setMetaCatalog(() => AGENT_TOOLS);

export function findTool(name: string): AgentTool | undefined {
  return AGENT_TOOLS.find((t) => t.name === name);
}

/** The catalog in MCP tool shape. */
export function toolCatalog() {
  return AGENT_TOOLS.map((t) => ({
    name: t.name,
    title: t.title,
    description: t.readOnly ? t.description : `${t.description} Changes something: returns needs_confirmation first; call again with confirm: true after the user agrees.`,
    inputSchema: t.readOnly ? t.inputSchema : { ...t.inputSchema, properties: { ...(t.inputSchema.properties as Json | undefined), confirm: { type: 'boolean', description: 'true only after the user agreed to the needs_confirmation summary.' } } },
    annotations: { readOnlyHint: t.readOnly, destructiveHint: false, idempotentHint: t.readOnly },
  }));
}

/** Runs one tool call; never throws. */
export async function callTool(ctx: ToolContext, name: string, args: unknown, confirm = false): Promise<ToolOutcome> {
  const tool = findTool(name);
  if (!tool) return fail(`Unknown tool ${name}. Tools: ${AGENT_TOOLS.map((t) => t.name).join(', ')}.`);
  const a = args && typeof args === 'object' && !Array.isArray(args) ? { ...(args as Json) } : {};
  const c = confirm || a.confirm === true;
  delete a.confirm;
  try {
    return await tool.run(ctx, a, { confirm: !tool.readOnly && c });
  } catch (e) {
    return fail(errMsg(e));
  }
}
