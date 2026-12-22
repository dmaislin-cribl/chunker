import { Breadcrumb, Breadcrumbs, Button, PageHeader, Prose, TableOfContents, Toast } from '@capra/core';
import { Lightbulb } from '@capra/icons';
import PageIntro from '../components/PageIntro';
import { useEffect, useRef, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { ChunkLegend, useTour } from '../components/Tour';
import { CACHE_DATASET_PREFIX, ENGINE_SIZES } from '../../shared/types';
import SKILL from '../../skills/chunker/SKILL.md?raw';
import HELP from '../help/help.md?raw';
import HelpMarkdown, { type PartRenderer } from '../components/HelpMarkdown';
import type { HelpPart } from '../help/parts';
import type { FlowMethod } from '../../shared/app/flowModel';
import FlowDemo from '../components/flow/FlowDemo';
import ChunkMascot, { PageCrumbs } from '../components/ChunkMascot';
import DeliveryExplainer from '../components/DeliveryExplainer';
import { CoordinatorDiagram, RecoveryDiagram, StreamReplayDiagram, TuningDiagram } from '../components/flow/ConceptDiagrams';
import { SECTIONS } from '../../shared/app/sectionModes';
import { writeClipboard } from '../lib/clipboard';
import { saveFile } from '../lib/download';
import { noteQuiet } from '../../shared/app/bestEffort';

async function copySkill() {
  try {
    await writeClipboard(SKILL);
    Toast.success('Skill copied. Save it as SKILL.md in a chunker folder in your AI client\'s skills directory.');
  } catch (quietErr) {
    noteQuiet('DocsPage', quietErr);
    Toast.error('Could not copy (the browser blocked the clipboard). Use Download SKILL.md instead.');
  }
}

function downloadSkill() {
  saveFile('SKILL.md', SKILL, 'text/markdown');
}

// 1.3.134: the manual is written once, in Markdown (src/help/help.md); this page renders it with its live parts.
const HELP_VALUES: Record<string, string> = { CACHE_DATASET_PREFIX, ENGINE_SIZES: ENGINE_SIZES.join(', ') };
const DIAGRAMS: Record<string, (collector: boolean) => ReactNode> = {
  'stream-replay': (collector) => <StreamReplayDiagram collector={collector} />,
  coordinator: () => <CoordinatorDiagram />,
  tuning: () => <TuningDiagram />,
  recovery: () => <RecoveryDiagram />,
};
const HELP_PART_RENDERERS: Record<HelpPart, PartRenderer> = {
  'flow-demo': (a) => <div className="flow-demo-card"><FlowDemo method={String(a.method) as FlowMethod} fixed /></div>,
  delivery: (a) => <DeliveryExplainer method={String(a.method) as FlowMethod} />,
  diagram: (a) => DIAGRAMS[String(a.name)]?.(a.collector === true) ?? null,
  'chunk-legend': () => <ChunkLegend />,
  'section-modes': () => (
    <ul>
      {SECTIONS.map((s) => <li key={s.id}><strong>{`${s.title}`}</strong>{` (${['Sources', 'Processing', 'Destinations', 'a dialog'][s.step]}). Easy: ${s.easy} Expert adds: ${s.expert}`}</li>)}
    </ul>
  ),
  'skill-buttons': () => (
    <p>
      <Button size="sm" variant="secondary" onClick={() => void copySkill()}>Copy the skill</Button>{' '}
      <Button size="sm" variant="tertiary" onClick={downloadSkill}>Download SKILL.md</Button>
    </p>
  ),
};

/** Help: everything the app can do, page by page, with settings, permissions and common questions. */
export default function DocsPage() {
  const { open } = useTour();
  const article = useRef<HTMLElement>(null);
  // Contents links change the hash through the app's router, which doesn't scroll; do it here.
  const { hash } = useLocation();
  useEffect(() => {
    if (!hash) return;
    const el = document.getElementById(decodeURIComponent(hash.slice(1)));
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [hash]);
  return (
    <>
      <PageHeader
        breadcrumbs={<PageCrumbs><Breadcrumbs><Breadcrumb>Help</Breadcrumb></Breadcrumbs></PageCrumbs>}
        actions={<Button size="sm" variant="secondary" leadingIcon={Lightbulb} onClick={open}>Take the tour</Button>}
      />
      <div className="content">
        <PageIntro id="help" />
      <div className="span-9 doc">
      <Prose as="article" ref={article}>
        <div className="chunk-heading">
          <ChunkMascot pose="hello" size={64} />
          <h1>Chunker help</h1>
        </div>
        <HelpMarkdown md={HELP} values={HELP_VALUES} parts={HELP_PART_RENDERERS} />
      </Prose>
      </div>
      <div className="span-3 doc-toc">
        <TableOfContents contentRef={article} />
      </div>
      </div>
    </>
  );
}
