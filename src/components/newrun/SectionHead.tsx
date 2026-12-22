// One header for every New run section (1.3.117): its heading with the ? tip, and a small Easy | Expert
// switch remembered for this section (src/lib/mode.ts useSectionMode). `data-section` names the
// section for the Tour and tests. Review has none: it is a summary, not settings.
import { Alert, Button, ToggleButtonGroup } from '@capra/core';
import type { ReactNode } from 'react';

import { sectionOf, type SectionId } from '../../../shared/app/sectionModes';
import { useSectionMode, type Mode } from '../../lib/mode';
import { HelpHeading } from '../HelpTip';

interface Props {
  id: SectionId;
  help: string;
  /** The heading text; the catalog's title when left out. */
  children?: ReactNode;
  as?: 'h2' | 'h3';
  /** Shown before the switch (the Time range's Local | UTC). */
  extra?: ReactNode;
}

export function ModeSwitch({ id, label }: { id: SectionId; label?: string }) {
  const [mode, setMode] = useSectionMode(id);
  return (
    <ToggleButtonGroup aria-label={label ?? `${sectionOf(id).title}: Easy or Expert`} size="sm" disallowEmptySelection selectedKeys={new Set([mode])}
      onSelectionChange={(k) => setMode(([...k][0] as Mode) ?? mode)}
      items={[{ key: 'easy', text: 'Easy' }, { key: 'expert', text: 'Expert' }]} />
  );
}

export default function SectionHead({ id, help, children, as, extra }: Props) {
  return (
    <div className="row-between section-head" data-section={id}>
      <HelpHeading as={as} help={help}>{children ?? sectionOf(id).title}</HelpHeading>
      {extra ? <div className="row-tight">{extra}<ModeSwitch id={id} /></div> : <ModeSwitch id={id} />}
    </div>
  );
}

/** Easy's list of values set in Expert that aren't the defaults, so Easy never hides a choice. */
export function KeptFromExpert({ lines }: { lines: string[] }) {
  if (!lines.length) return null;
  return <p className="kept-from-expert">{`Kept from Expert: ${lines.join('; ')}.`}</p>;
}

/**
 * A problem in a field Easy doesn't show: shown in Easy anyway, with a button that switches this section
 * to Expert and puts the focus on the field (`focus`, a selector inside the section).
 */
export function FixInExpert({ id, problems, focus }: { id: SectionId; problems: string[]; focus?: string }) {
  const [mode, setMode] = useSectionMode(id);
  if (mode === 'expert' || !problems.length) return null;
  const go = () => {
    setMode('expert');
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const root = document.querySelector(`[data-section="${id}"]`)?.closest('.panel') ?? document;
      const el = (focus ? root.querySelector<HTMLElement>(focus) : null) ?? root.querySelector<HTMLElement>('[aria-invalid="true"], input, select, textarea, button');
      el?.focus();
    }));
  };
  return (
    <Alert appearance="warning" layout="inline" title={problems.length === 1 ? problems[0]! : `${problems.length} things to fix`}>
      {problems.length > 1 && <ul className="plain-list">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
      <Button size="sm" variant="secondary" onClick={go}>Fix in Expert</Button>
    </Alert>
  );
}
