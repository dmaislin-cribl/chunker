import { describe, expect, it } from 'vitest';
import { atPath, readStored, shrinkToFit } from '../shared/agent/fit.ts';
import { AgentLoop, CARRY_ON, ScriptedTransport, callLine, textLines } from '../shared/agent/loop.ts';
import { NATIVE_RESULT_CHARS } from '../shared/agent/native.ts';
import type { ToolOutcome } from '../shared/agent/tools.ts';

const len = (v: unknown) => JSON.stringify(v).length;
const datasets = (n: number) => ({ status: 'ok', result: { count: n, datasets: Array.from({ length: n }, (_, i) => ({ id: `ds_${i}`, kind: 'Amazon S3', description: `Dataset number ${i}. `.repeat(12) })) } });

describe('shortened answers (fit.ts)', () => {
  it('leaves an answer that fits alone', () => {
    const v = { a: 1, b: ['x'] };
    expect(shrinkToFit(v, 100, 'r1')).toBe(v);
  });

  it('cuts long text first, then lists, and says where the rest is', () => {
    const v = datasets(60);
    expect(len(v)).toBeGreaterThan(7500);
    const s = shrinkToFit(v, 7000, 'r1') as typeof v;
    expect(len(s)).toBeLessThanOrEqual(7000);
    const list = s.result.datasets as unknown[];
    expect(String(list.at(-1))).toMatch(/^… \d+ more of 60: read_result \{ref: "r1", path: "result\.datasets", offset: \d+\}/);
    expect((list[0] as { description: string }).description.length).toBeLessThanOrEqual(400);
    // Only text cut: lists stay whole when that is enough.
    const t = shrinkToFit(datasets(10), 7000, 'r2') as ReturnType<typeof datasets>;
    expect(t.result.datasets).toHaveLength(10);
  });

  it('reads any part back: a path, a page at a time, a match', () => {
    const v = datasets(200);
    expect(atPath(v, 'result.datasets.3')).toEqual({ found: true, value: v.result.datasets[3] });
    expect(atPath(v, 'result.nope').found).toBe(false);
    const p1 = readStored(v, { ref: 'r1', path: 'result.datasets' }, NATIVE_RESULT_CHARS);
    expect(p1.ok).toBe(true);
    const page = (p1 as unknown as { value: { count: number; total: number; next?: { offset: number } } }).value;
    expect(page.total).toBe(200);
    expect(page.next?.offset).toBe(page.count);
    expect(len((p1 as unknown as { value: unknown }).value)).toBeLessThanOrEqual(NATIVE_RESULT_CHARS);
    const m = readStored(v, { ref: 'r1', path: 'result.datasets', match: "ds_199" }, NATIVE_RESULT_CHARS) as unknown as { ok: true; value: { total: number; items: Array<{ id: string }> } };
    expect(m.value.total).toBe(1);
    expect(m.value.items[0].id).toBe('ds_199');
    expect(readStored(v, { ref: 'r1', path: 'x.y' }, NATIVE_RESULT_CHARS).ok).toBe(false);
  });
});

describe('the loop keeps long answers and reads them back (1.3.127)', () => {
  it('sends a shortened answer with a cut note, then read_result finds an item past the cut', async () => {
    const big = datasets(120) as ToolOutcome;
    const t = new ScriptedTransport([
      callLine([{ id: 'c1', name: 'list_datasets' }]),
      callLine([{ id: 'c2', name: 'read_result', args: { ref: 'r1', path: 'result.datasets', match: 'ds_117' } }]),
      textLines('Found it.'),
    ]);
    const ran: string[] = [];
    const loop = new AgentLoop({ transport: t, readOnly: () => true, runTool: async (n) => (ran.push(n), big) });
    expect(await loop.send('list')).toBe('answer');
    expect(ran).toEqual(['list_datasets']);
    const toolMsgs = loop.messages.filter((m) => m.role === 'tool') as Array<{ content: string }>;
    expect(toolMsgs[0].content.length).toBeLessThanOrEqual(NATIVE_RESULT_CHARS);
    const first = JSON.parse(toolMsgs[0].content);
    expect(first.cut).toMatchObject({ ref: 'r1' });
    expect(JSON.parse(toolMsgs[1].content).result.items[0].id).toBe('ds_117');
  });

  it('a text-only reply right after load_tools gets one carry-on, then the loop goes on', async () => {
    const t = new ScriptedTransport([
      callLine([{ id: 'c1', name: 'load_tools', args: { areas: ['runs'] } }]),
      textLines('I loaded the run tools. Approve the card when it appears.'),
      callLine([{ id: 'c2', name: 'rerun_chunks', args: { runId: 'r' } }]),
      textLines('Done.'),
    ]);
    const ran: string[] = [];
    const loop = new AgentLoop({ transport: t, readOnly: () => true, runTool: async (n) => (ran.push(n), { status: 'ok', result: {} }) });
    expect(await loop.send('re-run the failed chunks')).toBe('answer');
    expect(ran).toEqual(['load_tools', 'rerun_chunks']);
    expect(loop.messages.filter((m) => m.role === 'user').map((m) => m.content)).toContain(CARRY_ON);
  });

  it('no carry-on when Chunker asks the user something, or twice for one load', async () => {
    const t = new ScriptedTransport([callLine([{ id: 'c1', name: 'load_tools', args: { areas: ['runs'] } }]), textLines('Which run do you mean?')]);
    const loop = new AgentLoop({ transport: t, readOnly: () => true, runTool: async () => ({ status: 'ok', result: {} }) });
    expect(await loop.send('re-run it')).toBe('answer');
    expect(loop.messages.some((m) => m.role === 'user' && m.content === CARRY_ON)).toBe(false);
    const t2 = new ScriptedTransport([callLine([{ id: 'c1', name: 'load_tools', args: { areas: ['runs'] } }]), textLines('Loaded.'), textLines('Still nothing to do.')]);
    const loop2 = new AgentLoop({ transport: t2, readOnly: () => true, runTool: async () => ({ status: 'ok', result: {} }) });
    expect(await loop2.send('x')).toBe('answer');
    expect(loop2.messages.filter((m) => m.role === 'user' && m.content === CARRY_ON)).toHaveLength(1);
  });
});
