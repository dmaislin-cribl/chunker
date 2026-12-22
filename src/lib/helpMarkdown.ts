// 1.3.134 Help is written once, in Markdown (src/help/help.md), and parsed here into plain parts that
// HelpMarkdown renders as React elements (never as HTML). Pure, so tests can read the whole manual.
//
// The Markdown it takes:
// - `## Title {#id}` headings (levels 2 to 4), paragraphs, `- ` and `1. ` lists, one level deep.
// - `{#id}` at the start of a paragraph or list item gives it an anchor.
// - `**bold**`, `*italic*`, `` `code` ``, `[text](#anchor)` or `[text](https://…)`, `\` escapes, and a
//   line ending in ` \` for a line break.
// - `{{NAME}}` for a value from the code (HELP_VALUES in HelpMarkdown.tsx).
// - `::name{key=value flag}` on its own line for a live part (a diagram, the skill buttons…).

export type HelpInline =
  | { t: 'text'; v: string }
  | { t: 'code'; v: string }
  | { t: 'value'; name: string }
  | { t: 'br' }
  | { t: 'strong' | 'em'; c: HelpInline[] }
  | { t: 'link'; href: string; c: HelpInline[] };

export interface HelpItem { id?: string; c: HelpInline[] }
export type HelpBlock =
  | { t: 'h'; level: 2 | 3 | 4; id?: string; c: HelpInline[] }
  | { t: 'p'; id?: string; c: HelpInline[] }
  | { t: 'ul' | 'ol'; items: HelpItem[] }
  | { t: 'part'; name: string; attrs: Record<string, string | true> };

const ID = /^\{#([A-Za-z0-9_-]+)\}\s*/;

/** Joins neighbouring text parts, so two parses of the same text compare equal. */
export function tidy(parts: HelpInline[]): HelpInline[] {
  const out: HelpInline[] = [];
  for (const p of parts) {
    const last = out[out.length - 1];
    if (p.t === 'text' && !p.v) continue;
    if (p.t === 'text' && last?.t === 'text') out[out.length - 1] = { t: 'text', v: last.v + p.v };
    else if (p.t === 'strong' || p.t === 'em' || p.t === 'link') out.push({ ...p, c: tidy(p.c) });
    else out.push(p);
  }
  return out;
}

/** Inline Markdown into parts. Unclosed marks are kept as text. */
export function helpInline(s: string): HelpInline[] {
  let i = 0;
  const run = (close?: '**' | '*' | ']'): HelpInline[] | undefined => {
    const out: HelpInline[] = [];
    let text = '';
    const flush = () => {
      if (text) out.push({ t: 'text', v: text });
      text = '';
    };
    while (i < s.length) {
      const ch = s[i]!;
      if (ch === '\\' && s[i + 1] === '\n') { text = text.replace(/ $/, ''); flush(); out.push({ t: 'br' }); i += 2; continue; }
      if (ch === '\n') { text += ' '; i += 1; continue; }
      if (ch === '\\' && i + 1 < s.length) { text += s[i + 1]; i += 2; continue; }
      if (close === '**' && s.startsWith('**', i)) { i += 2; flush(); return out; }
      if (close === '*' && ch === '*' && !s.startsWith('**', i)) { i += 1; flush(); return out; }
      if (close === ']' && ch === ']') { i += 1; flush(); return out; }
      if (ch === '`') {
        let n = 0;
        while (s[i + n] === '`') n++;
        const fence = '`'.repeat(n);
        const end = s.indexOf(fence, i + n);
        if (end > 0) {
          flush();
          let v = s.slice(i + n, end).replace(/\n/g, ' ');
          if (n > 1 && v.startsWith(' ') && v.endsWith(' ')) v = v.slice(1, -1);
          out.push({ t: 'code', v });
          i = end + n;
          continue;
        }
      }
      if (s.startsWith('{{', i)) {
        const end = s.indexOf('}}', i);
        const name = end > 0 ? s.slice(i + 2, end) : '';
        if (/^[A-Z_]+$/.test(name)) { flush(); out.push({ t: 'value', name }); i = end + 2; continue; }
      }
      const mark = s.startsWith('**', i) ? '**' : ch === '*' ? '*' : ch === '[' ? ']' : undefined;
      if (mark) {
        const at = i;
        i += mark === '**' ? 2 : 1;
        const inner = run(mark);
        if (inner && mark !== ']') { flush(); out.push({ t: mark === '**' ? 'strong' : 'em', c: inner }); continue; }
        if (inner && mark === ']' && s[i] === '(') {
          const end = s.indexOf(')', i);
          const href = end > 0 ? s.slice(i + 1, end) : '';
          if (/^(#[A-Za-z0-9_-]+|https:\/\/\S+)$/.test(href)) { flush(); out.push({ t: 'link', href, c: inner }); i = end + 1; continue; }
        }
        i = at;
        text += s[i];
        i += 1;
        continue;
      }
      text += ch;
      i += 1;
    }
    if (close) return undefined;
    flush();
    return out;
  };
  return tidy(run() ?? []);
}

function attrs(s: string): Record<string, string | true> {
  const out: Record<string, string | true> = {};
  for (const m of s.matchAll(/([A-Za-z-]+)(?:=([^\s}]+))?/g)) out[m[1]!] = m[2] ?? true;
  return out;
}

/** The whole manual into blocks. */
export function helpBlocks(md: string): HelpBlock[] {
  const out: HelpBlock[] = [];
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  let para: string[] = [];
  let list: { t: 'ul' | 'ol'; items: string[][] } | undefined;
  const withId = (text: string) => {
    const m = ID.exec(text);
    return m ? { id: m[1], c: helpInline(text.slice(m[0].length)) } : { c: helpInline(text) };
  };
  const end = () => {
    if (para.length) out.push({ t: 'p', ...withId(para.join('\n')) });
    para = [];
    if (list) out.push({ t: list.t, items: list.items.map((l) => withId(l.join('\n'))) });
    list = undefined;
  };
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line.trim()) { end(); continue; }
    const h = /^(#{2,4}) (.*?)(?: \{#([A-Za-z0-9_-]+)\})?$/.exec(line);
    if (h) { end(); out.push({ t: 'h', level: h[1]!.length as 2 | 3 | 4, ...(h[3] ? { id: h[3] } : {}), c: helpInline(h[2]!) }); continue; }
    const part = /^::([a-z-]+)(?:\{([^}]*)\})?$/.exec(line);
    if (part) { end(); out.push({ t: 'part', name: part[1]!, attrs: attrs(part[2] ?? '') }); continue; }
    const item = /^(- |\d+\. )(.*)$/.exec(line);
    if (item && !para.length) {
      const t = item[1] === '- ' ? 'ul' : 'ol';
      if (list && list.t !== t) end();
      list ??= { t, items: [] };
      list.items.push([item[2]!]);
      continue;
    }
    if (list && /^ {2,}\S/.test(line)) { list.items[list.items.length - 1]!.push(line.trim()); continue; }
    if (list) end();
    para.push(line);
  }
  end();
  return out;
}

/** Plain text of some parts (for tests and search). */
export function helpText(parts: HelpInline[], values: Record<string, string> = {}): string {
  return parts.map((p) => (p.t === 'text' || p.t === 'code' ? p.v : p.t === 'value' ? values[p.name] ?? '' : p.t === 'br' ? '\n' : helpText(p.c, values))).join('');
}
