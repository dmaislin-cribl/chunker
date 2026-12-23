// 1.3.144: the executive summary drafted by Ask Chunker (or from the numbers), which results it was written
// from, and removing canceled jobs from Search jobs.
import { describe, expect, it } from 'vitest';
import { benchCopies, benchJobs, benchMarkdown, canceledJobIds, schedule, type Benchmark, type BenchmarkSpec } from '../shared/bench/benchmark.ts';
import { cleanSummary, draftSummary, numbersSummary, resultsKey, summaryMessages, summaryStale } from '../shared/bench/benchSummaryAi.ts';
import { removeCanceled, removeCanceledJobs, renameBench, setNote } from '../shared/engine/benchmark.ts';

const NOW = Date.UTC(2026, 11, 22, 12);
const E = Math.floor(NOW / 1000) - 7200;
const spec: BenchmarkSpec = {
  name: 'S3 vs Lakehouse', source: { datasetId: 'web_s3', kind: 'Amazon S3', type: 's3' }, earliest: E, latest: E + 3600, timeZone: 'utc',
  shapes: ['whole'], dests: [], retentionDays: 7, tests: ['count', 'show'], fields: {}, n: 100, repeats: 1, timeoutMinutes: 10,
  others: [{ key: 'o1', datasetId: 'web_lh', kind: 'Lakehouse', type: 'cribl_search' }], sameSearch: true,
};
function ran(): Benchmark {
  const b: Benchmark = { v: 1, id: 'b1', name: spec.name, createdAt: NOW, updatedAt: NOW, phase: 'done', spec: structuredClone(spec), copies: benchCopies('b1', spec), checks: [{ key: 'source', events: 10 }, { key: 'o1', events: 10 }], execs: [], env: {}, log: [] };
  b.execs = schedule(b).map((e, i) => ({ ...e, status: 'done', jobId: `j${i}`, runMs: e.target === 'source' ? 8000 : 1000, answer: '10' }));
  b.jobs = b.execs.map((e, i) => ({ jobId: e.jobId!, kind: 'search', target: e.target, test: e.test, round: e.round, earliest: e.earliest, latest: e.latest, query: 'q', at: NOW + i }));
  return b;
}

describe('the executive summary, drafted', () => {
  it('asks Ask Chunker with only the report\'s facts, and keeps its reply as plain paragraphs', async () => {
    const b = ran();
    const [m] = summaryMessages(b);
    expect(m!.content).toMatch(/Do not mention memory/);
    expect(m!.content).toMatch(/Rank 1: web_lh|Rank 1: .*Lakehouse/);
    expect(m!.content).toMatch(/Test "Count the events"/);
    const seen: string[] = [];
    const d = await draftSummary(b, async (agent) => {
      seen.push(agent);
      if (agent === 'cribl_copilot') throw new Error('HTTP 404 Not Found');
      return '## Summary\n\n**Lakehouse** answered every question 8× faster than S3.\n- It ran out of memory once.\nThat means investigations finish in seconds.\n```json\n{}\n```';
    });
    expect(seen).toEqual(['cribl_copilot', 'search_agent']);
    expect(d).toMatchObject({ from: 'ai', basis: resultsKey(b) });
    expect(d.text).toBe('Lakehouse answered every question 8× faster than S3. That means investigations finish in seconds.');
  });

  it('drafts from the numbers when Ask Chunker can\'t answer, and never mentions memory', async () => {
    const b = ran();
    const d = await draftSummary(b, async () => { throw new Error('HTTP 403 Forbidden'); });
    expect(d.from).toBe('numbers');
    expect(d.why).toMatch(/cribl_copilot: HTTP 403/);
    expect(d.why).not.toMatch(/search_agent/);
    expect(d.text).toBe(numbersSummary(b));
    expect(d.text.length).toBeGreaterThan(40);
    expect(d.text).not.toMatch(/memory|OOM|heap/i);
    expect((await draftSummary(b)).why).toBe('Cribl AI is not available here.');
    expect(cleanSummary('1. One.\n2. Heap was fine. Two.')).toBe('One. Two.');
  });

  it('knows when the results changed since the summary was saved', () => {
    const b = ran();
    setNote(b, NOW, 'Lakehouse wins.', 'ana', { from: 'ai', basis: resultsKey(b) });
    expect(b.note).toMatchObject({ from: 'ai', basis: resultsKey(b) });
    expect(summaryStale(b)).toBe(false);
    Object.assign(b.execs[0]!, { status: 'timeout', canceled: true, runMs: undefined });
    removeCanceled(b, NOW);
    expect(summaryStale(b)).toBe(true);
    expect(b.log.at(-2)!.message).toBe('Executive summary drafted by Ask Chunker and saved by ana.');
    // Saving the same words again against the new results marks them current.
    expect(setNote(b, NOW, 'Lakehouse wins.', 'ana', { basis: resultsKey(b) })).toBe(true);
    expect(summaryStale(b)).toBe(false);
  });
});

describe('canceled jobs in Search jobs', () => {
  it('removes restarted, timed-out and unfinished-count jobs from the list only', () => {
    const b = ran();
    b.jobs!.push({ jobId: 'spun', kind: 'search', target: 'source', test: 'count', round: 0, earliest: E, latest: E + 3600, query: 'q', at: NOW - 5 });
    Object.assign(b.execs[1]!, { status: 'timeout', canceled: true });
    b.checks.push({ key: 'x', jobId: 'cnt', error: 'The count search did not finish.' });
    b.jobs!.push({ jobId: 'cnt', kind: 'count', earliest: E, latest: E + 3600, query: 'q', at: NOW - 9 });
    expect(canceledJobIds(b).sort()).toEqual(['cnt', 'j1', 'spun']);
    const execs = b.execs.length;
    expect(removeCanceledJobs(b, NOW, 'ana')).toBe(3);
    expect(benchJobs(b).map((j) => j.jobId)).not.toContain('spun');
    expect(b.execs).toHaveLength(execs);
    expect(b.log.at(-1)!.message).toBe('Removed 3 canceled jobs from Search jobs (ana).');
    expect(removeCanceledJobs(b, NOW)).toBe(0);
  });
  it('writes out an older benchmark\'s list before removing from it', () => {
    const b = ran();
    delete b.jobs;
    b.execs[0]!.status = 'timeout';
    expect(removeCanceledJobs(b, NOW)).toBe(1);
    expect(b.jobs!.map((j) => j.jobId)).toEqual(b.execs.slice(1).map((e) => e.jobId));
  });
});

describe('the report title', () => {
  it('a rename is the title of every export', () => {
    const b = ran();
    renameBench(b, NOW, { name: 'Q4 search review' });
    expect(benchMarkdown(b).split('\n')[0]).toBe('# Q4 search review');
  });
});
