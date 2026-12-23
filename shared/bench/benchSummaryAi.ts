// 1.3.144: the executive summary written for you. Ask Chunker (Cribl AI's chat agent, no tools) drafts it
// from the report's own numbers; without Cribl AI it is drafted from the numbers alone. Either way the
// draft goes into the editor and is saved only when someone presses Save. `resultsKey` marks which
// results a summary was written from, so the page can say when removed jobs or new rounds changed them.
import type { ChatMessage } from '../app/billy.js';
import { errMsg } from '../text.js';
import { MAX_BENCH_NOTE, fmtMs, reportModel, speedWords, type Benchmark, type ReportModel } from './benchmark.js';

/** Words a benchmark report never uses (the user's rule): a sentence holding one is dropped. */
const NEVER = /\b(out of memory|memory|OOM|heap)\b/i;

/** Which results the summary was written from: the searches timed and their times. */
export function resultsKey(b: Pick<Benchmark, 'execs'>): string {
  let h = 2166136261;
  for (const e of b.execs) {
    const s = `${e.test}|${e.target}|${e.round}|${e.status}|${e.runMs ?? ''};`;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  }
  return `${b.execs.length}:${h.toString(36)}`;
}

/** True when the saved summary was written from other results than the ones shown now. */
export const summaryStale = (b: Pick<Benchmark, 'execs' | 'note'>) => !!b.note?.basis && b.note.basis !== resultsKey(b);

/** The facts Ask Chunker writes from: only what the report itself says. */
export function summaryFacts(b: Benchmark, m: ReportModel = reportModel(b)): string[] {
  const sc = m.scorecard;
  const out = [`Benchmark: ${m.title}.`, `Window: ${m.window}.`];
  if (m.headline) out.push(`Headline: ${m.headline}`);
  for (const h of m.heroes) out.push(`${h.label}: ${h.value} (${h.detail}).`);
  out.push(`Datasets compared: ${m.datasetsText}`);
  for (const r of sc.ranking) out.push(`Rank ${r.rank}: ${r.label}, ${r.key === 'source' ? 'the baseline' : speedWords(r.speedup)}, fastest on ${r.wins} of ${r.tests} tests${r.totalMs ? `, all tests in a row ${fmtMs(r.totalMs)}` : ''}.`);
  if (sc.verdict) out.push(`Verdict: ${sc.verdict}`);
  for (const t of m.tests) {
    const cells = t.row.cells.map((c) => `${m.targets.find((x) => x.target.key === c.target)?.target.label ?? c.target} ${c.runMs !== undefined ? fmtMs(c.runMs) : 'no time'}`).join('; ');
    out.push(`Test "${t.test.title}" (${t.test.what}): ${cells}.${t.comment ? ` Reviewer's comment: ${t.comment.text}` : ''}`);
  }
  for (const c of m.copies) out.push(`Copy ${c.label}: ${c.events ?? 'unknown'} events${c.copyMs ? `, copied in ${fmtMs(c.copyMs)}` : ''}.`);
  for (const c of m.caveats) out.push(`Caveat: ${c}`);
  return out.filter((x) => !NEVER.test(x));
}

/** The one message sent to Ask Chunker. */
export function summaryMessages(b: Benchmark, m: ReportModel = reportModel(b)): ChatMessage[] {
  return [{
    role: 'user',
    content: [
      'Write the executive summary of this Cribl Search performance benchmark, for managers who will not read the tables.',
      'Rules: 4 to 7 plain sentences in one or two short paragraphs. No headings, no bullet points, no Markdown, no tables. Use only the facts below; never invent numbers. Say which dataset answered fastest and by how much, what that means for people searching this data, and the main caveat. Do not mention memory.',
      '',
      'Facts:',
      ...summaryFacts(b, m).map((x) => `- ${x}`),
    ].join('\n'),
  }];
}

/** Ask Chunker's reply as plain paragraphs: code, headings, Markdown marks and forbidden words removed. */
export function cleanSummary(reply: string): string {
  const text = reply
    .replace(/```[\s\S]*?```/g, '')
    .split('\n')
    .map((l) => l.replace(/^\s*#{1,6}\s+.*$/, '').replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').replace(/\*\*|__|`/g, '').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const paragraphs = text.split(/\n\s*\n/).map((p) => p.replace(/\s*\n\s*/g, ' ').split(/(?<=[.!?])\s+/).filter((s) => s && !NEVER.test(s)).join(' ')).filter(Boolean);
  return paragraphs.join('\n\n').slice(0, MAX_BENCH_NOTE).trim();
}

/** The summary from the numbers alone, when Cribl AI isn't there: the report's own executive sentences. */
export function numbersSummary(b: Benchmark, m: ReportModel = reportModel(b)): string {
  const first = [m.headline, ...m.executive].filter((x): x is string => !!x);
  const sc = m.scorecard;
  const second = [sc.verdict, m.caveats.find((c) => !/^Sample/.test(c))].filter((x): x is string => !!x);
  return cleanSummary([first.join(' '), second.join(' ')].filter(Boolean).join('\n\n'));
}

export interface DraftedSummary {
  text: string;
  from: 'ai' | 'numbers';
  basis: string;
  /** Why Ask Chunker didn't write it (the numbers did). */
  why?: string;
}

/**
 * Drafts the summary: Ask Chunker first (each agent in turn, as the drawers do), else from the numbers.
 * `chat` is the app's api.billyChat with its session and app id already bound.
 */
export async function draftSummary(b: Benchmark, chat?: (agent: string, messages: ChatMessage[]) => Promise<string>, agents: readonly string[] = ['cribl_copilot', 'search_agent']): Promise<DraftedSummary> {
  const m = reportModel(b);
  const basis = resultsKey(b);
  let why = chat ? '' : 'Cribl AI is not available here.';
  if (chat) {
    const messages = summaryMessages(b, m);
    const tried: string[] = [];
    for (const a of agents) {
      try {
        const text = cleanSummary(await chat(a, messages));
        if (text.length >= 40) return { text, from: 'ai', basis };
        tried.push(`${a} sent back no summary`);
      } catch (e) {
        tried.push(`${a}: ${errMsg(e)}`);
        if (/\b(401|403)\b/.test(errMsg(e))) break;
      }
    }
    why = `Ask Chunker didn't answer (${tried.join('; ')}).`;
  }
  return { text: numbersSummary(b, m), from: 'numbers', basis, why };
}
