import { Button, Text } from '@capra/core';
import { PAGE_INTROS, type IntroId } from '../lib/pageIntros';
import { usePanelView } from '../lib/collapse';

/**
 * The intro at the top of a main page (1.3.89): the page's value, what the job is like without
 * Chunker, and what Chunker does about it. Hide folds it to its title line, remembered per user.
 */
export default function PageIntro({ id }: { id: IntroId }) {
  const intro = PAGE_INTROS[id];
  const { collapsed, toggle } = usePanelView(`intro:${id}`);
  return (
    <section className="span-12 page-intro" aria-label={intro.title}>
      <div className="row-between">
        <Text variant="body-md-semibold">{intro.title}</Text>
        <Button size="sm" variant="tertiary" onClick={toggle} aria-expanded={!collapsed}>{collapsed ? 'Why this page' : 'Hide'}</Button>
      </div>
      {!collapsed && (
        <div className="stack-xs">
          <Text variant="body-sm-normal">{intro.value}</Text>
          <dl className="page-intro-list">
            <dt><Text variant="body-sm-semibold">Without Chunker</Text></dt>
            <dd><Text variant="body-sm-normal">{intro.without}</Text></dd>
            <dt><Text variant="body-sm-semibold">With Chunker</Text></dt>
            <dd><Text variant="body-sm-normal">{intro.with}</Text></dd>
          </dl>
          {intro.how && <Text variant="body-sm-normal" color="subtle">{intro.how}</Text>}
        </div>
      )}
    </section>
  );
}
