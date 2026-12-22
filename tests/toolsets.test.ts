import { describe, expect, it } from 'vitest';
import { nativeRequest, nativeTools } from '../shared/agent/native.ts';
import { nativeBriefing } from '../shared/agent/loop.ts';
import { AGENT_TOOLS, callTool } from '../shared/agent/tools.ts';
import { AREA_NAMES, CORE_TOOLS, LOADED_BUDGET, TOOL_AREAS, Toolset, areaOf, areasForPage, compactSchema, fieldHelp, shortDescription } from '../shared/agent/toolsets.ts';
import { budgetedToolset } from '../shared/agent/native.ts';

const len = (x: unknown) => JSON.stringify(x).length;

describe('toolsets: what Chunker is sent', () => {
  it('puts every tool in the core set or exactly one area', () => {
    for (const t of AGENT_TOOLS) {
      const areas = AREA_NAMES.filter((a) => TOOL_AREAS[a].tools.includes(t.name));
      expect(areas.length + (CORE_TOOLS.includes(t.name) ? 1 : 0), t.name).toBe(1);
    }
    for (const a of AREA_NAMES) for (const n of TOOL_AREAS[a].tools) expect(AGENT_TOOLS.some((t) => t.name === n), n).toBe(true);
  });

  it('keeps each step small: core under 15,000, core plus any one area under 22,000, a chat within its budget', () => {
    expect(len(nativeTools(undefined, new Toolset()))).toBeLessThan(15_000);
    for (const a of AREA_NAMES) {
      const t = new Toolset();
      t.load([a]);
      expect(len(nativeTools(undefined, t)), a).toBeLessThan(22_000);
    }
    // 1.3.141: however many areas a chat loads, what it sends stays within LOADED_BUDGET.
    const all = budgetedToolset();
    for (const a of AREA_NAMES) all.load([a]);
    expect(len(nativeTools(undefined, all))).toBeLessThanOrEqual(LOADED_BUDGET);
    expect(all.dropped.length).toBeGreaterThan(0);
    const once = budgetedToolset();
    once.load(AREA_NAMES);
    expect(len(nativeTools(undefined, once))).toBeLessThanOrEqual(LOADED_BUDGET);
    expect(len(nativeRequest([{ role: 'user', content: nativeBriefing() }], 's', 't', nativeTools(undefined, new Toolset())))).toBeLessThan(20_000);
  });

  it('puts down the area used longest ago, never the one just asked for, and a call brings it back', () => {
    const t = budgetedToolset(19_000);
    t.load(['runs']);
    t.load(['lake']);
    expect(t.loaded.has('lake')).toBe(true);
    expect(t.loaded.has('runs')).toBe(false);
    expect(t.dropped).toEqual(['runs']);
    // Using a loaded area keeps it: the other one goes.
    const u = budgetedToolset(23_000);
    u.load(['runs']);
    u.load(['lake']);
    u.touch('retry_run');
    u.load(['alerts']);
    expect(u.loaded.has('runs')).toBe(true);
    expect(u.loaded.has('lake')).toBe(false);
    expect(u.loaded.has('alerts')).toBe(true);
    // Several at once over the budget: the last one asked for stays.
    const many = budgetedToolset(19_000);
    many.load(['runs', 'lake', 'alerts']);
    expect(many.loaded.has('alerts')).toBe(true);
    // No budget: nothing is put down.
    const plain = new Toolset();
    plain.load(AREA_NAMES);
    expect(plain.loaded.size).toBe(AREA_NAMES.length);
  });

  it("sends plan_run's area fields only with their area", () => {
    const spec = (set: Toolset) => Object.keys(((nativeTools(undefined, set).find((x) => x.id === 'plan_run')!.schema as any).properties.spec.properties));
    const core = new Toolset();
    expect(spec(core)).toContain('query');
    expect(spec(core)).not.toContain('collect');
    expect(spec(core)).not.toContain('splunk');
    const s = new Toolset();
    s.load(['stream']);
    expect(spec(s)).toContain('collect');
    expect(spec(s)).toContain('routeTo');
    expect(spec(s)).not.toContain('destinations');
  });

  it('loads areas by page and by a tool of theirs', () => {
    expect(areasForPage('/runs/abc')).toEqual(['runs']);
    expect(areasForPage('/runs/new')).toEqual([]);
    expect(areasForPage('/stream/map')).toEqual(['stream']);
    expect(areasForPage('/settings').sort()).toEqual(['alerts', 'settings']);
    expect(areaOf('stream_capacity')).toBe('stream');
    expect(areaOf('get_run')).toBeUndefined();
    const t = new Toolset();
    expect(t.offers('stream_capacity')).toBe(false);
    expect(t.load(['stream', 'nope'])).toEqual(['stream']);
    expect(t.load(['stream'])).toEqual([]);
    expect(t.offers('stream_capacity')).toBe(true);
  });

  it('cuts long descriptions at a sentence and keeps the full text for tool_help', () => {
    expect(shortDescription('short')).toBe('short');
    const long = 'First part says the main thing clearly. Then a lot more detail follows that the model only needs sometimes, and more, and more.';
    expect(shortDescription(long)).toBe('First part says the main thing clearly. …');
    const c = compactSchema({ type: 'object', properties: { description: { type: 'string', description: long } } }) as any;
    expect(c.properties.description.description).toMatch(/…$/);
    const plan = AGENT_TOOLS.find((x) => x.name === 'plan_run')!;
    expect(String(fieldHelp(plan.inputSchema, 'spec.collect')?.description)).toMatch(/newRuleset \{arrayField Records/);
    expect(fieldHelp(plan.inputSchema, 'spec.collect.scale')?.required).toEqual(['to']);
    expect(fieldHelp(plan.inputSchema, 'spec.nope')).toBeUndefined();
  });
});

describe('toolsets: load_tools and tool_help', () => {
  const ctx = (toolset?: Toolset) => ({ api: {} as never, store: {} as never, where: 'browser' as const, toolset });

  it('load_tools adds areas, returns their tools and guidance once', async () => {
    const t = new Toolset();
    const r = await callTool(ctx(t), 'load_tools', { areas: ['migrate', 'stream'] });
    expect(r.status).toBe('ok');
    const res = (r as any).result as any[];
    expect(res.map((x) => x.area)).toEqual(['migrate', 'stream']);
    expect(res[0].guide).toMatch(/Migrating from Splunk/);
    expect(res[1].tools).toContain('scale_put_back');
    expect([...t.loaded].sort()).toEqual(['migrate', 'stream']);
    const again = await callTool(ctx(t), 'load_tools', { areas: ['stream'] });
    expect(((again as any).result as any[])[0].guide).toBeUndefined();
    expect((await callTool(ctx(t), 'load_tools', { areas: ['x'] })).status).toBe('error');
    // Outside the app's chat (MCP), everything is already there.
    expect((await callTool(ctx(), 'load_tools', { areas: ['stream'] }) as any).message).toMatch(/already available/);
  });

  it('tool_help gives the whole text of a tool or a field', async () => {
    const r = (await callTool(ctx(), 'tool_help', { tool: 'plan_run', field: 'spec.splunk' })) as any;
    expect(r.status).toBe('ok');
    expect(r.result.field).toBe('spec.splunk');
    const whole = (await callTool(ctx(), 'tool_help', { tool: 'stream_capacity' })) as any;
    expect(Object.keys(whole.result.fields)).toContain('bytes');
    expect((await callTool(ctx(), 'tool_help', { tool: 'nope' })).status).toBe('error');
  });

  it('the briefing names the areas and leaves the long guidance to load_tools', () => {
    const b = nativeBriefing();
    expect(b).toMatch(/load_tools/);
    for (const a of AREA_NAMES) expect(b).toContain(`${a} (`);
    expect(b).not.toMatch(/Migrating from Splunk/);
    expect(b.length).toBeLessThan(5_000);
  });
});
