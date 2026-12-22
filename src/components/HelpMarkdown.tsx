// Renders Help's Markdown (src/lib/helpMarkdown.ts) as React elements, never as HTML. Live parts
// (`::name{…}`) come from the page through `parts`; values (`{{NAME}}`) through `values`.
import { Fragment, useMemo, type ReactNode } from 'react';
import { helpBlocks, type HelpBlock, type HelpInline } from '../lib/helpMarkdown';

export type PartRenderer = (attrs: Record<string, string | true>) => ReactNode;

function Inline({ parts, values }: { parts: HelpInline[]; values: Record<string, string> }): ReactNode {
  return parts.map((p, i) => {
    switch (p.t) {
      case 'text': return <Fragment key={i}>{p.v}</Fragment>;
      case 'code': return <code key={i}>{p.v.replace(/\{\{([A-Z_]+)\}\}/g, (m, n: string) => values[n] ?? m)}</code>;
      case 'value': return <Fragment key={i}>{values[p.name] ?? ''}</Fragment>;
      case 'br': return <br key={i} />;
      case 'strong': return <strong key={i}><Inline parts={p.c} values={values} /></strong>;
      case 'em': return <em key={i}><Inline parts={p.c} values={values} /></em>;
      case 'link': return p.href.startsWith('#')
        ? <a key={i} href={p.href}><Inline parts={p.c} values={values} /></a>
        : <a key={i} href={p.href} target="_blank" rel="noreferrer"><Inline parts={p.c} values={values} /></a>;
    }
  });
}

function Block({ b, values, parts }: { b: HelpBlock; values: Record<string, string>; parts: Record<string, PartRenderer> }): ReactNode {
  switch (b.t) {
    case 'h': {
      const H = `h${b.level}` as const;
      return <H id={b.id}><Inline parts={b.c} values={values} /></H>;
    }
    case 'p': return <p id={b.id}><Inline parts={b.c} values={values} /></p>;
    case 'ul':
    case 'ol': {
      const L = b.t;
      return <L>{b.items.map((it, i) => <li key={i} id={it.id}><Inline parts={it.c} values={values} /></li>)}</L>;
    }
    case 'part': return parts[b.name]?.(b.attrs) ?? null;
  }
}

export default function HelpMarkdown({ md, values, parts }: { md: string; values: Record<string, string>; parts: Record<string, PartRenderer> }) {
  const blocks = useMemo(() => helpBlocks(md), [md]);
  return <>{blocks.map((b, i) => <Block key={i} b={b} values={values} parts={parts} />)}</>;
}
