// 1.3.134: Help is written once, in Markdown (src/help/help.md), parsed by src/lib/helpMarkdown.ts.
import { describe, expect, it } from 'vitest';
import HELP from '../src/help/help.md?raw';
import { helpBlocks, helpInline, helpText, type HelpBlock, type HelpInline } from '../src/lib/helpMarkdown.ts';
import { HELP_PARTS, HELP_VALUE_NAMES } from '../src/help/parts.ts';

const blocks = helpBlocks(HELP);
const walk = (parts: HelpInline[], f: (p: HelpInline) => void) => parts.forEach((p) => { f(p); if ('c' in p) walk(p.c, f); });
const inlineOf = (b: HelpBlock): HelpInline[][] => (b.t === 'h' || b.t === 'p' ? [b.c] : b.t === 'ul' || b.t === 'ol' ? b.items.map((i) => i.c) : []);

describe('help.md', () => {
  it('uses only known parts and values', () => {
    for (const b of blocks) if (b.t === 'part') expect(HELP_PARTS, b.name).toContain(b.name);
    const names = new Set<string>();
    for (const b of blocks) for (const parts of inlineOf(b)) walk(parts, (p) => {
      if (p.t === 'value') names.add(p.name);
      if (p.t === 'code') for (const m of p.v.matchAll(/\{\{([A-Z_]+)\}\}/g)) names.add(m[1]!);
    });
    for (const n of names) expect(HELP_VALUE_NAMES as readonly string[], n).toContain(n);
  });

  it('has unique anchors and every # link lands on one', () => {
    const ids = blocks.flatMap((b) => (b.t === 'h' || b.t === 'p' ? (b.id ? [b.id] : []) : b.t === 'ul' || b.t === 'ol' ? b.items.flatMap((i) => (i.id ? [i.id] : [])) : []));
    expect(new Set(ids).size).toBe(ids.length);
    for (const b of blocks) for (const parts of inlineOf(b)) walk(parts, (p) => { if (p.t === 'link' && p.href.startsWith('#')) expect(ids, p.href).toContain(p.href.slice(1)); });
  });

  it('keeps the sections the app links to', () => {
    const ids = new Set(blocks.flatMap((b) => (b.t === 'h' && b.id ? [b.id] : [])));
    for (const id of ['how-it-flows', 'replay-sizing', 'stream-replay', 'stream-replay-collector']) expect(ids, id).toContain(id);
  });

  it('never runs a word or punctuation into a mark, or doubles a space (JSX dropped and doubled spaces in the old page)', () => {
    const plain = (p: HelpInline): string => (p.t === 'text' || p.t === 'code' ? p.v : p.t === 'value' ? 'x' : p.t === 'br' ? ' ' : p.c.map(plain).join(''));
    const bad: string[] = [];
    const scan = (parts: HelpInline[]) => parts.forEach((p, i) => {
      if ('c' in p) scan(p.c);
      const q = parts[i + 1];
      if (q && (p.t !== 'text' || q.t !== 'text') && /[A-Za-z0-9,;:!?)]$/.test(plain(p)) && /^[A-Za-z0-9({|$"`[@~<]/.test(plain(q)) && !(p.t === 'code' && q.t === 'text' && /^s\b/.test(q.v))) bad.push(`${plain(p).slice(-20)}|${plain(q).slice(0, 20)}`);
      if (p.t === 'code' && /^\s|\s$/.test(p.v)) bad.push(`code with a space inside: "${p.v}"`);
      if (p.t === 'text' && / {2}/.test(p.v)) bad.push(`double space: "${p.v.slice(0, 40)}"`);
    });
    for (const b of blocks) for (const parts of inlineOf(b)) scan(parts);
    expect(bad).toEqual([]);
  });

  it('leaves no HTML tags or unclosed marks in the text', () => {
    for (const b of blocks) for (const parts of inlineOf(b)) {
      walk(parts, (p) => { if (p.t === 'text') expect(p.v).not.toMatch(/<\/?(em|strong|code|p|a|li|br)\b|\*\*/); });
    }
  });
});

describe('helpInline', () => {
  it('reads marks, escapes, values and breaks', () => {
    expect(helpInline('**a *b* c** and `x*y` \\*z\\* {{ENGINE_SIZES}}')).toEqual([
      { t: 'strong', c: [{ t: 'text', v: 'a ' }, { t: 'em', c: [{ t: 'text', v: 'b' }] }, { t: 'text', v: ' c' }] },
      { t: 'text', v: ' and ' }, { t: 'code', v: 'x*y' }, { t: 'text', v: ' *z* ' }, { t: 'value', name: 'ENGINE_SIZES' },
    ]);
    expect(helpInline('one \\\ntwo\nthree')).toEqual([{ t: 'text', v: 'one' }, { t: 'br' }, { t: 'text', v: 'two three' }]);
    expect(helpInline('`` a`b ``')).toEqual([{ t: 'code', v: 'a`b' }]);
  });

  it('keeps unclosed marks and unsafe links as text', () => {
    expect(helpText(helpInline('a *b'))).toBe('a *b');
    expect(helpInline('[x](javascript:alert(1))')).toEqual([{ t: 'text', v: '[x](javascript:alert(1))' }]);
    expect(helpInline('[x](https://docs.cribl.io/)')).toEqual([{ t: 'link', href: 'https://docs.cribl.io/', c: [{ t: 'text', v: 'x' }] }]);
  });

  it('reads anchors, lists and parts', () => {
    expect(helpBlocks('## T {#t}\n\n{#p1} para\nmore\n\n- {#i1} one\n  wrapped\n- two\n\n::diagram{name=coordinator collector}')).toEqual([
      { t: 'h', level: 2, id: 't', c: [{ t: 'text', v: 'T' }] },
      { t: 'p', id: 'p1', c: [{ t: 'text', v: 'para more' }] },
      { t: 'ul', items: [{ id: 'i1', c: [{ t: 'text', v: 'one wrapped' }] }, { c: [{ t: 'text', v: 'two' }] }] },
      { t: 'part', name: 'diagram', attrs: { name: 'coordinator', collector: true } },
    ]);
  });
});
