import { Checkbox, NumberField, SelectField, Text, type Key } from '@capra/core';
import AlertTargetsPicker from './AlertTargetsPicker';
import { ALERT_LIMIT_COUNT_RANGE, ALERT_LIMIT_WINDOWS, alertLimit, alertLimitText, anyWindow, windowText, PROGRESS_JOBS_RANGE, PROGRESS_MINUTES_RANGE, PROGRESS_MIN_GAP_MS, progressCadence, progressDigestEstimate, ALERT_DELAY_TEXT, ALERT_EVENT_ORDER, alertEventLabel, alertPreviews, alertFor, SYSTEM_EMAIL_TARGET, SYSTEM_MESSAGES_TARGET } from '../../shared/notify';
import type { AlertEvent, NotifyTarget, RunAlert, RunConfig } from '../../shared/types';
import { useSectionMode } from '../lib/mode';
import { HelpHeading } from './HelpTip';
import SectionHead, { KeptFromExpert } from './newrun/SectionHead';

interface Props {
  /** What the run alerts on; none ticked = no alert. */
  events: AlertEvent[];
  setEvents: (v: AlertEvent[]) => void;
  /** Lake cache runs: offer "cache complete", and success reads "delivered". */
  lakeCache: boolean;
  /** A short System Message (the Cribl bell) at each stage. */
  stageMessages: boolean;
  setStageMessages: (v: boolean) => void;
  /** Cribl notification targets to notify; empty = in the app only. */
  notify: NotifyTarget[];
  setNotify: (v: NotifyTarget[]) => void;
  /** The run this one was copied from sent its alert to Stream, which New run no longer offers. */
  legacySend?: boolean;
  /** Progress digests: every this many jobs, or this many minutes. */
  cadence?: AlertTuning;
  setCadence?: (v: AlertTuning) => void;
  /** The run being set up, for the preview of what each alert says. */
  sample?: { runId: string; name: string; config: Partial<Pick<RunConfig, 'delivery' | 'export'>>; chunks: number };
}

/** The digest cadence and the alert limit, kept together in New run's state. */
export type AlertTuning = Pick<RunAlert, 'progressEveryJobs' | 'progressEveryMinutes' | 'limit'>;

/** Builds the run's alert config from the panel's state. */
export function alertFrom(events: AlertEvent[], lakeCache: boolean, notify: NotifyTarget[], cadence?: AlertTuning): RunAlert | undefined {
  return alertFor(events, lakeCache, notify, undefined, cadence);
}

/** Help text for what each ticked event sends. */
function eventsNote(events: AlertEvent[], lakeCache: boolean): string {
  if (lakeCache && events.includes('cache_ready') && events.includes('success')) return 'Two notifications for a run that goes well: one when the cache is complete and checked, one when it has been delivered.';
  if (lakeCache && events.includes('cache_ready')) return 'One notification when the cache is complete and checked, before anything is delivered.';
  return '';
}

/** When the run finishes: flag it in the app, and optionally notify Cribl notification targets. */
export default function RunAlertPanel({ events, setEvents, lakeCache, stageMessages, setStageMessages, notify, setNotify, legacySend, sample, cadence, setCadence }: Props) {
  const cad = progressCadence(cadence);
  const shown = ALERT_EVENT_ORDER.filter((e) => e !== 'cache_ready' || lakeCache);
  const active = events.filter((e) => shown.includes(e));
  const on = active.length > 0;
  const toggle = (e: AlertEvent, v: boolean) => setEvents(v ? [...events.filter((x) => x !== e), e] : events.filter((x) => x !== e));

  // 1.3.117: Easy is one checkbox and where to send it; Expert picks each event, digests, stage messages and the limit.
  const [mode] = useSectionMode('notify');
  const help = `When the run finishes, the Runs page shows a banner until someone dismisses it. You can also notify Cribl's System Messages (the notification bell) and the notification targets set up in Cribl (Webhook, Slack, PagerDuty, Amazon SNS, Email, including Cribl.Cloud's system_email), the same ones Cribl Search alerts use. Email targets have Send test email. Logs shows each alert's saved search and when Cribl sent the notification. Cribl only sends notifications from scheduled saved searches, so for each alert the app writes one event to the Lake dataset chunker_alerts and creates a saved search for it, chunker_alert_<alert>, that runs once at the next minute and notifies every chosen target. Notifications arrive ${ALERT_DELAY_TEXT} after the run finishes, for successes, failures and errors alike, plus the target's own delivery time. The app deletes each alert search about 30 minutes later.`;
  if (mode === 'easy') {
    const finish = active.includes('failure') && active.includes('success');
    const kept = [
      active.includes('failure') !== active.includes('success') ? `only when it ${active.includes('failure') ? 'fails' : 'succeeds'}` : '',
      active.includes('progress') ? 'progress digests' : '',
      active.includes('cache_ready') ? 'when the cache is complete' : '',
      stageMessages ? 'a System Message at each stage' : '',
      cadence?.limit ? `at most ${cadence.limit.count} alerts in ${cadence.limit.minutes} minutes` : '',
    ].filter(Boolean);
    return (
      <div className="panel stack-md">
        <SectionHead id="notify" help={help}>Alerts</SectionHead>
        <Checkbox checked={finish} onChange={(ev) => setEvents(ev.target.checked ? [...new Set([...events, 'failure', 'success'] as AlertEvent[])] : events.filter((x) => x !== 'failure' && x !== 'success'))}>Tell me when it finishes or fails</Checkbox>
        <Text variant="body-sm-normal" color="subtle">{on ? 'The Runs page shows it too. Pick where else it goes:' : 'Off: the Runs page still shows a banner when the run ends.'}</Text>
        {on && <AlertTargetsPicker notify={notify} setNotify={setNotify} legacySend={legacySend} />}
        <KeptFromExpert lines={kept} />
      </div>
    );
  }

  return (
    <div className="panel stack-md">
      <SectionHead id="notify" help={help}>Alerts</SectionHead>
      <div className="stack-xs" role="group" aria-label="Alert when">
        <Text variant="body-sm-normal" color="subtle">Tick any combination. Nothing ticked means no alert.</Text>
        <div className="alert-events">
          {shown.map((e) => (
            <Checkbox key={e} checked={active.includes(e)} onChange={(ev) => toggle(e, ev.target.checked)}>{alertEventLabel(e, lakeCache)}</Checkbox>
          ))}
        </div>
        {eventsNote(active, lakeCache) && <Text variant="body-sm-normal" color="subtle">{eventsNote(active, lakeCache)}</Text>}
        {active.includes('progress') && (
          <div className="stack-xs">
            <div className="field-pair">
              <NumberField
                label="Digest every this many jobs"
                min={PROGRESS_JOBS_RANGE[0]}
                max={PROGRESS_JOBS_RANGE[1]}
                value={cad.jobs}
                onChange={(v) => setCadence?.({ ...cadence, progressEveryJobs: v, progressEveryMinutes: cad.minutes })}
              />
              <NumberField
                label="Or every this many minutes"
                min={PROGRESS_MINUTES_RANGE[0]}
                max={PROGRESS_MINUTES_RANGE[1]}
                value={cad.minutes}
                onChange={(v) => setCadence?.({ ...cadence, progressEveryJobs: cad.jobs, progressEveryMinutes: v })}
              />
            </div>
            <Text variant="body-sm-normal" color="subtle">
              {`One notification lists the jobs finished since the last one: every ${cad.jobs.toLocaleString('en-US')} ${cad.jobs === 1 ? 'job' : 'jobs'}, or every ${cad.minutes} minutes if at least one finished, whichever comes first, and never closer than ${PROGRESS_MIN_GAP_MS / 60_000} minutes apart. The finish alert covers the last jobs.${sample ? ` For this run's ${sample.chunks.toLocaleString('en-US')} chunks that is about ${progressDigestEstimate(sample.chunks, cadence).toLocaleString('en-US')} digests, more on a slow run.` : ''} Each digest is one saved search that the app deletes later.`}
            </Text>
          </div>
        )}
      </div>
      <div className="stack-xs">
        <Checkbox checked={stageMessages} onChange={(e) => setStageMessages(e.target.checked)}>Post a short System Message (the Cribl bell) at each stage</Checkbox>
        <Text variant="body-sm-normal" color="subtle">
          {stageMessages
            ? `One line each, at once: started, on hold in Stream, ${lakeCache ? 'cache ready to deliver, delivering, ' : ''}finished or failed. For example: "fw replay": cache ready, 30,000 events. Choose Deliver in Chunker.`
            : 'Off: the bell gets nothing unless System Messages is picked under Notify.'}
        </Text>
      </div>
      {on && <AlertTargetsPicker notify={notify} setNotify={setNotify} legacySend={legacySend} />}
      {on && notify.length > 0 && (
        <AlertLimitFields
          limit={cadence?.limit}
          setLimit={(limit) => setCadence?.({ ...cadence, limit })}
          digests={active.includes('progress')}
        />
      )}
      {sample && on && <AlertPreviewBox sample={sample} events={active} lakeCache={lakeCache} notify={notify} cadence={cadence} />}
    </div>
  );
}

/**
 * The alert limit: at most this many alerts in any time frame. Used by New run's Alerts panel and the
 * run page's Alert limit dialog. Missing = the default (shared/notify.ts ALERT_LIMIT_DEFAULT).
 */
export function AlertLimitFields({ limit, setLimit, digests }: { limit: RunAlert['limit']; setLimit: (v: RunAlert['limit']) => void; digests?: boolean }) {
  const l = alertLimit({ limit });
  const windows = [...new Set([...ALERT_LIMIT_WINDOWS, l.minutes])].sort((a, b) => a - b);
  const set = (p: Partial<NonNullable<RunAlert['limit']>>) => setLimit({ count: l.count, minutes: l.minutes, ...(l.finishCounts ? { finishCounts: true } : {}), ...p });
  // Digests are at least 5 minutes apart, so this many could come in one time frame.
  const mostDigests = Math.floor(l.minutes / (PROGRESS_MIN_GAP_MS / 60_000));
  return (
    <div className="stack-xs" role="group" aria-label="Alert limit">
      <HelpHeading as="h3" help="Keeps a run from flooding its targets. Every alert the run sends counts: progress digests, cache ready, Stream pauses, the restore alert and Send alert. Alerts over the limit are not sent; the run's log says so, and the next alert that goes out says how many were held back. The finish alert always goes out unless you tick the box. Change the limit on a running run from its … menu, Alert limit.">
        Alert limit
      </HelpHeading>
      <div className="field-pair">
        <NumberField
          label="At most this many alerts"
          min={ALERT_LIMIT_COUNT_RANGE[0]}
          max={ALERT_LIMIT_COUNT_RANGE[1]}
          value={l.count}
          onChange={(v) => Number.isFinite(v) && set({ count: Math.round(v) })}
        />
        <SelectField
          label="In any"
          items={windows.map((m) => ({ id: String(m), label: windowText(m) }))}
          value={String(l.minutes)}
          onChange={(k: Key | null) => k && set({ minutes: Number(k) })}
        />
      </div>
      <Checkbox checked={l.finishCounts} onChange={(e) => set({ finishCounts: e.target.checked || undefined })}>The finish alert counts too, so it can be held back</Checkbox>
      <Text variant="body-sm-normal" color="subtle">
        {`This run sends ${alertLimitText(l)}.${digests && mostDigests > l.count ? ` Progress digests alone could reach ${mostDigests} in ${anyWindow(l.minutes)}, so some may be held back; a longer digest interval avoids that.` : ''}${limit ? '' : ' (The default.)'}`}
      </Text>
    </div>
  );
}

/** What each ticked alert says: the line for the bell, Slack, Teams and webhooks, and the email subject and body. */
function AlertPreviewBox({ sample, events, lakeCache, notify, cadence }: { sample: NonNullable<Props['sample']>; events: AlertEvent[]; lakeCache: boolean; notify: NotifyTarget[]; cadence?: Props['cadence'] }) {
  const previews = alertPreviews(sample, events, lakeCache, cadence);
  const email = notify.some((t) => t.type === 'smtp' || t.id === SYSTEM_EMAIL_TARGET);
  const other = notify.filter((t) => t.type !== 'smtp' && t.id !== SYSTEM_EMAIL_TARGET);
  const where = [
    'the Runs page banner',
    'the Cribl bell',
    ...other.filter((t) => t.id !== SYSTEM_MESSAGES_TARGET).map((t) => t.id),
  ];
  return (
    <div className="stack-sm">
      <Text variant="body-sm-semibold">What the alerts say</Text>
      <Text variant="body-xs-normal" color="subtle">{`With this run's name and its ${sample.chunks.toLocaleString('en-US')} chunks. Sent ${ALERT_DELAY_TEXT} after the run finishes${email ? '; email can take a few minutes more' : ''}.`}</Text>
      {previews.map((p) => (
        <div key={p.event} className="panel stack-xs">
          <Text variant="body-sm-semibold">{alertEventLabel(p.event, lakeCache)}</Text>
          <Text variant="body-xs-normal" color="subtle">{`Message (${where.join(', ')}):`}</Text>
          <code className="mono">{p.text.message}</code>
          {email && (
            <>
              <Text variant="body-xs-normal" color="subtle">Email:</Text>
              <pre className="diff-view">{`Subject: ${p.text.subject}\n\n${p.text.body}`}</pre>
            </>
          )}
        </div>
      ))}
    </div>
  );
}
