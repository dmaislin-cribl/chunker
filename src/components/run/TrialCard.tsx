// Try a short window first (1.3.116): the run page's card while the tried window is sent and checked,
// and once the run paused for the user: what was sent, where it landed, a few events, Continue.
import { Alert, Button, Text } from '@capra/core';

import { landChecks } from '../../../shared/stream/landing';
import { trialText } from '../../../shared/stream/trial';
import type { Run } from '../../../shared/types';
import { fmtTime, fmtNum } from '../../lib/format';
import { EventList } from '../EventList';

interface Props {
  run: Run;
  onContinue: () => void;
  onCheck: () => void;
  onStop: () => void;
}

const num = (n: number | undefined) => fmtNum(n ?? 0);

export default function TrialCard({ run, onContinue, onCheck, onStop }: Props) {
  const t = run.trial;
  if (!t || t.state === 'done') return null;
  const tz = run.config.timeZone;
  const land = run.config.collect?.land;
  const window = `${fmtTime(t.earliest, tz)} → ${fmtTime(t.latest, tz)}`;
  if (t.state !== 'paused') {
    return (
      <Alert appearance="info" layout="inline" title="Trying a short window first">
        {`${trialText(t)} Window: ${window}.${t.state === 'checking' && land?.kind === 'lake' ? ' Lake writes each file when it closes, about 5 minutes after its first event, so the first count waits for that.' : ''} The rest of the run waits until you press Continue.`}
      </Alert>
    );
  }
  const good = t.verdict === 'landed' || t.verdict === 'sent';
  const c = t.counts;
  const checks = land ? landChecks(land, t.earliest, t.latest) : [];
  return (
    <Alert appearance={good ? 'success' : 'warning'} title={good ? 'The tried window landed: continue?' : 'Check the tried window before you continue'}>
      <div className="stack-sm">
        <Text variant="body-sm-normal">{t.why}</Text>
        <Text variant="body-sm-normal" color="subtle">
          {`Window ${window}. Sent ${num(t.sent)}${c ? `; in ${land?.dataset} with their own time ${num(c.found)}${c.retimed ? `, re-timed by Lakehouse ${num(c.retimed)}` : ''}${c.readTime ? `, with the time they were read ${num(c.readTime)}` : ''}${c.inMain ? `, in main instead ${num(c.inMain)}` : ''}` : ''}.${t.baseline && (t.baseline.found || t.baseline.inMain) ? ` Counted on top of what was already there (${num(t.baseline.found)} in the window).` : ''}`}
        </Text>
        {!!t.sample?.length && <EventList rows={t.sample} tz={tz} label="Events that landed" scroll={false} />}
        {checks.map((q) => (
          <div key={q.label} className="stack-xs">
            <Text variant="body-sm-normal" color="subtle">{`${q.label}:`}</Text>
            <pre className="mono trial-query">{q.query}</pre>
          </div>
        ))}
        <div className="row-tight">
          <Button size="sm" variant="primary" onClick={onContinue}>Continue the run</Button>
          {land && <Button size="sm" variant="secondary" onClick={onCheck}>Check again</Button>}
          <Button size="sm" variant="tertiary" onClick={onStop}>Stop the run</Button>
        </div>
      </div>
    </Alert>
  );
}
