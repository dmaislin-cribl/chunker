// The goals of New run ("Start from a goal" and "Migrate from another tool"), as tiles. New run and
// the Welcome page's "How it works" show the same list (lib/templates.ts TEMPLATES).
import { Alert, RadioGroup, RadioTile, Text } from '@capra/core';
import { useEffect, useState } from 'react';
import { DELIVERY_GUIDE } from '../../shared/plan/deliveryGuide';
import { TEMPLATES, type Template, type TemplateId } from '../lib/templates';
import { DELIVERY_ICON } from './DeliveryExplainer';
import { WithHelp } from './HelpTip';

export const MIGRATE_HELP = 'Copy data out of another tool through its API, chunk by chunk. The app sets up the Cribl connection for it (you confirm first). You choose where the data goes in step 3: a Lake dataset, Lakehouse, Stream, a Lake cache, or Search only. Not listed? Any API covers New Relic, Microsoft Sentinel, CrowdStrike LogScale, OpenSearch, Graylog, Jaeger and custom endpoints.';

interface Props {
  value: TemplateId | '';
  onChange: (t: Template) => void;
  /** Distinct radio names when two lists are on one page. */
  name?: string;
  /** Start with "Migrate from another tool" picked (the Runs page's Migrate button). */
  startMigrating?: boolean;
}

const MIGRATE = 'migrate-tool';

/** Migrating from other tools is still under development (1.3.84): feedback goes to the app's maintainer by email. */
export const MIGRATE_FEEDBACK_EMAIL = 'david@cribl.io';
export const MIGRATE_FEEDBACK_URL = `mailto:${MIGRATE_FEEDBACK_EMAIL}?subject=${encodeURIComponent('Chunker: Migrate from another tool feedback')}`;
export const MIGRATE_DEV_NOTE = 'Migrating from other tools is under development: the connections and queries for each tool are still being tested against real systems, so check what a run copies before relying on it.';

/** A tool's short name for its tile ("Splunk", "Any API"). */
/** A migration doesn't fix the destination: step 3 offers every delivery. */
export const MIGRATE_TO = 'To Lake, Lakehouse, Stream or more: you choose in step 3, Destinations';
const toolName = (t: Template) => (t.id === 'api' ? 'Any API' : t.title.replace(/^Migrate from /, ''));

/**
 * The six goals plus one "Migrate from another tool" tile. Picking that tile shows the tools as a
 * second choice (Splunk, Exabeam, …); the goal is set only once a tool is picked.
 */
export default function GoalTiles({ value, onChange, name = 'goal', startMigrating = false }: Props) {
  const picked = TEMPLATES.find((t) => t.id === value);
  // `migrating`: the tool list is open. Picking the Migrate tile again closes it (1.3.84); a tool already
  // picked keeps the tile selected.
  const [migrating, setMigrating] = useState(!!picked?.migrate || startMigrating);
  useEffect(() => { if (picked) setMigrating(!!picked.migrate); }, [picked]);
  // A radio fires no change when it is picked again, so the click on its input toggles the list.
  const toggle = (e: React.MouseEvent) => {
    const el = e.target as HTMLInputElement;
    if (el.tagName === 'INPUT' && el.value === MIGRATE && (migrating || picked?.migrate)) {
      e.preventDefault();
      setMigrating((m) => !m);
    }
  };
  const tools = TEMPLATES.filter((t) => t.migrate);
  return (
    <>
      <div className="stack-sm" onClickCapture={toggle}>
        <RadioGroup name={name} aria-label="Start from a goal" layout="horizontal" FORCE__className="tile-grid tile-grid-4" value={migrating || picked?.migrate ? MIGRATE : picked ? picked.id : ''}
          onChange={(e) => {
            if (e.target.value === MIGRATE) return setMigrating(true);
            setMigrating(false);
            const t = TEMPLATES.find((x) => x.id === e.target.value);
            if (t) onChange(t);
          }}>
          {TEMPLATES.filter((t) => !t.migrate).map((t) => (
            <RadioTile key={t.id} value={t.id} FORCE__className="tile-even" icon={DELIVERY_ICON[t.delivery]} description={`Uses ${DELIVERY_GUIDE[t.delivery].label}`}>{t.title}</RadioTile>
          ))}
          <RadioTile value={MIGRATE} FORCE__className="tile-even" icon={DELIVERY_ICON['export-lake']} description={`Under development. From ${tools.length} tools: ${tools.map(toolName).slice(0, 4).join(', ')} and more`}>Migrate from another tool</RadioTile>
        </RadioGroup>
      </div>
      {migrating && (
        <div className="stack-sm">
          <Alert appearance="warning" layout="inline" title="Under development"
            action={{ label: 'Send feedback', onClick: () => { if (!window.open(MIGRATE_FEEDBACK_URL, '_blank')) window.location.href = MIGRATE_FEEDBACK_URL; } }}>
            {MIGRATE_DEV_NOTE} Tell us what worked, what didn&apos;t and which tool you need with Send feedback, or email {MIGRATE_FEEDBACK_EMAIL}.
          </Alert>
          <WithHelp label="Which tool?" help={MIGRATE_HELP}><Text variant="body-sm-semibold">Which tool are you migrating from?</Text></WithHelp>
          <RadioGroup name={`${name}-migrate`} aria-label="Which tool are you migrating from?" layout="horizontal" FORCE__className="tile-grid tile-grid-4" value={picked?.migrate ? picked.id : ''}
            onChange={(e) => { const t = TEMPLATES.find((x) => x.id === e.target.value); if (t) onChange(t); }}>
            {tools.map((t) => (
              <RadioTile key={t.id} value={t.id} FORCE__className="tile-even" icon={DELIVERY_ICON[t.delivery]} description={MIGRATE_TO}>{toolName(t)}</RadioTile>
            ))}
          </RadioGroup>
        </div>
      )}
    </>
  );
}
