// 1.3.115: Ask Chunker hands a plan to New run (open_in_new_run): filled in, at the step to check; nothing starts.
import { describe, expect, it } from 'vitest';
import { CriblApi } from '../shared/api.ts';
import { AGENT_TOOLS } from '../shared/agent/tools.ts';
import { nativeBriefing } from '../shared/agent/loop.ts';
import { TOOL_AREAS } from '../shared/agent/toolsets.ts';
import type { RunSpec } from '../shared/agent/spec.ts';
import { KvStore, RunStore } from '../shared/store.ts';
import type { RunConfig } from '../shared/types.ts';
import { FakeCribl } from './fakeCribl.ts';

function setup(withUi = true) {
  const cribl = new FakeCribl();
  const f = (u: string, i?: RequestInit) => cribl.fetch(u, i);
  const opened: Array<{ from: RunConfig; step: number }> = [];
  const plans = new Map<string, RunSpec>([['plan_1', { query: 'dataset="firewall_logs"', earliest: '-2d', latest: '-1d', delivery: 'search', chunk: '1h' } as RunSpec]]);
  const ctx = { api: new CriblApi(f, '/api/v1'), store: new RunStore(new KvStore(f, '/api/v1')), where: 'browser' as const, user: 'tester', plans, now: () => 1_766_000_000_000, ...(withUi ? { ui: { openNewRun: (s: { from: RunConfig; step: number }) => opened.push(s) } } : {}) };
  return { ctx, opened, runs: cribl };
}
const tool = AGENT_TOOLS.find((t) => t.name === 'open_in_new_run')!;

describe('open_in_new_run', () => {
  it('opens New run with the plan\'s settings at the step asked for, without approval or a run', async () => {
    expect(tool.readOnly).toBe(true);
    const t = setup();
    const res = await tool.run(t.ctx, { planId: 'plan_1', step: 'processing' }, { confirm: false });
    expect(res).toMatchObject({ status: 'ok', result: { opened: 'New run', step: 'processing' } });
    expect(t.opened).toHaveLength(1);
    expect(t.opened[0]!.step).toBe(1);
    expect(t.opened[0]!.from).toMatchObject({ query: 'dataset="firewall_logs"', delivery: 'search', chunkSeconds: 3600 });
    expect(t.opened[0]!.from.latest - t.opened[0]!.from.earliest).toBe(86_400);
    expect(await t.ctx.store.summaries()).toEqual([]);
  });

  it('defaults to Sources, and says why when it can\'t open', async () => {
    const t = setup();
    await tool.run(t.ctx, { planId: 'plan_1' }, { confirm: false });
    expect(t.opened[0]!.step).toBe(0);
    expect(await tool.run(t.ctx, { planId: 'plan_9' }, { confirm: false })).toMatchObject({ status: 'error', error: expect.stringMatching(/No plan plan_9/) });
    const off = setup(false);
    expect(await tool.run(off.ctx, { planId: 'plan_1' }, { confirm: false })).toMatchObject({ status: 'error', error: expect.stringMatching(/own chat/) });
  });

  it('the briefing guides in New run\'s three steps, one question at a time, and covers Stream Replay', () => {
    const b = nativeBriefing();
    expect(b).toMatch(/three steps: Sources .* Processing .* Destinations/);
    expect(b).toMatch(/one question at a time/);
    expect(b).toMatch(/open_in_new_run/);
    expect(b).toMatch(/stream \(.*Stream Replay/);
    // 1.3.127: the Stream Replay guidance comes with the stream area (load_tools).
    expect(TOOL_AREAS.stream.guide).toMatch(/Stream Replay .*create_collector.*Check a sample/s);
  });
});
