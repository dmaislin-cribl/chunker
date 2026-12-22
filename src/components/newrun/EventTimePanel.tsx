import { Alert, Button, Checkbox, Radio, RadioGroup, SelectField, Text, type Key } from '@capra/core';
import { useState } from 'react';
import {
  dayPath, eventTimeCheckQuery, exampleEventQuery, exampleFields, explainEventTimeCheck, hourPath,
  type EventTimeCheck, type ExampleField, type PartitionAdvice,
} from '../../../shared/sources/partitions';
import { eventTimeStage, validateEventTime } from '../../../shared/plan/query';
import { suggestionText, type TimeSuggestion } from '../../../shared/sources/eventTime';
import type { EventTimeUnit } from '../../../shared/types';
import { api } from '../../lib/clients';
import { useSectionMode } from '../../lib/mode';
import SectionHead, { FixInExpert, KeptFromExpert } from './SectionHead';
import { errMsg } from '../../../shared/text';
import { fmtNum } from '../../lib/format';
import { quiet } from '../../../shared/app/bestEffort';

const EVENT_TIME_HELP = 'Every destination gets each event\'s _time, and Cribl Lake files every event under the hour of it: <dataset>/%Y/%m/%d/%H, for example 2023/04/28/14. A source often gives _time per file or per day (CloudTrail: the file\'s time; Amazon Security Lake: the day), so events can land in the wrong hour, or all in one. Choose a field from the event and the written copy gets that time instead: an epoch number in any unit, or a date and time as text in any common format (ISO 8601, RFC 2822, Apache, US, syslog). The source is never changed, and chunks still select events by the source\'s _time, so each is read once.';

const UNITS: { id: EventTimeUnit; label: string }[] = [
  { id: 'auto', label: 'Work it out from each value (any epoch unit, or a date and time as text)' },
  { id: 'text', label: 'A date and time as text (ISO 8601, RFC 2822, Apache, syslog…)' },
  { id: 's', label: 'Seconds since 1970' },
  { id: 'ms', label: 'Milliseconds since 1970' },
  { id: 'us', label: 'Microseconds since 1970' },
  { id: 'ns', label: 'Nanoseconds since 1970' },
];

const UNIT_DIV: Record<Exclude<EventTimeUnit, 'auto' | 'text'>, number> = { s: 1, ms: 1e3, us: 1e6, ns: 1e9 };

interface Props {
  on: boolean;
  setOn: (v: boolean) => void;
  field: string;
  setField: (v: string) => void;
  unit: EventTimeUnit;
  setUnit: (u: EventTimeUnit) => void;
  /** Offset in minutes for times written without a zone (0 = UTC). */
  zoneMinutes: number;
  setZoneMinutes: (m: number) => void;
  /** Keep the source's _time in _time_source. */
  keepSource: boolean;
  setKeepSource: (v: boolean) => void;
  /** The field Test query's events suggest (shared/sources/eventTime.ts suggestEventTime). */
  suggestion?: TimeSuggestion;
  /** How the query's dataset is partitioned (shared/sources/partitions.ts), when known. */
  advice?: PartitionAdvice;
  /** Whether this run writes its events somewhere (not Search only). */
  writes: boolean;
  query: string;
  /**
   * The window the example event and the check read (1.3.66): Test query's (all time by default, else
   * the run's range or the first chunk), so a range that starts before the data still finds events.
   */
  window?: { earliest: number; latest: number; label: string };
  /** Test query's events: the example event comes from them, without another search. */
  testRows?: Record<string, unknown>[];
}

/** The hour folder a sample value lands in, for the worked example. */
function sampleSeconds(f: ExampleField | undefined, unit: EventTimeUnit): number | undefined {
  if (!f) return undefined;
  if (unit === 'auto' || unit === 'text') return unit === 'text' && !f.text ? undefined : f.epochSeconds;
  const n = Number(f.value);
  return Number.isFinite(n) ? n / UNIT_DIV[unit] : undefined;
}

/**
 * Partition time (re-partition by hour). Cribl Lake files each event under the hour of its _time.
 * Default: _time as the source gives it. Or pick a field from an example event; the copy that is
 * written gets that time, so its hour folder matches the event (the source is never changed).
 */
/** Zones for times written without one: UTC, this browser's offset, then every common offset. */
function zoneItems(): { id: string; label: string }[] {
  const fmt = (m: number) => `UTC${m < 0 ? '−' : '+'}${String(Math.floor(Math.abs(m) / 60)).padStart(2, '0')}:${String(Math.abs(m) % 60).padStart(2, '0')}`;
  const local = -new Date().getTimezoneOffset();
  const offsets = [...Array.from({ length: 27 }, (_, i) => (i - 12) * 60), -210, 210, 270, 330, 345, 390, 570, 630, 765].filter((m) => m !== 0).sort((a, b) => a - b);
  return [
    { id: '0', label: 'UTC (Cribl\'s default)' },
    ...(local ? [{ id: String(local), label: `${fmt(local)} (this browser's zone now)` }] : []),
    ...offsets.filter((m) => m !== local).map((m) => ({ id: String(m), label: fmt(m) })),
  ];
}

export default function EventTimePanel({ on, setOn, field, setField, unit, setUnit, zoneMinutes, setZoneMinutes, keepSource, setKeepSource, suggestion, advice, writes, query, window, testRows }: Props) {
  const [mode] = useSectionMode('eventTime');
  const [check, setCheck] = useState<EventTimeCheck & { key: string }>();
  const [checking, setChecking] = useState(false);
  const [example, setExample] = useState<{ key: string; row?: Record<string, unknown>; time?: number; error?: string }>();
  const [loading, setLoading] = useState(false);
  const et = { field: field.trim(), unit, ...(zoneMinutes ? { zoneMinutes } : {}), ...(keepSource ? { keepSource } : {}) };
  const err = on ? validateEventTime(et) : undefined;
  const earliest = window?.earliest;
  const latest = window?.latest;
  const where = window?.label ?? 'the test window';
  const key = `${query}|${et.field}|${unit}|${zoneMinutes}|${earliest}|${latest}`;
  const exampleKey = `${query}|${earliest}|${latest}`;
  const coarse = !!advice?.coarse;
  const ready = earliest !== undefined && latest !== undefined && latest > earliest && !!query.trim();
  // Test query's events, when there are any: the example is one of them (Use another event steps through them).
  const rows = testRows?.length ? testRows : undefined;
  const [pick, setPick] = useState(0);
  const fromTest = rows && !(example?.key === exampleKey) ? rows[pick % rows.length] : undefined;
  const ex = fromTest ? { key: exampleKey, row: fromTest, time: typeof fromTest._time === 'number' ? fromTest._time : undefined } : example?.key === exampleKey ? example : undefined;

  const loadExample = async () => {
    if (!ready) return;
    setLoading(true);
    try {
      const id = await api.createJob(exampleEventQuery(query), earliest!, latest!);
      try {
        await api.waitForJob(id, { timeoutMs: 120_000, timeoutMessage: 'Reading an example event took longer than 2 minutes.', isCurrent: () => true });
        const res = await api.results(id, 1);
        const row = res.rows[0];
        setExample({ key: exampleKey, row, time: typeof row?._time === 'number' ? row._time : undefined, error: row ? undefined : `No events in ${where}. Run Test query over a window that has data (All time finds the first events there are).` });
      } catch (e) {
        await api.cancelJob(id).catch(quiet('EventTimePanel'));
        throw e;
      }
    } catch (e) {
      setExample({ key: exampleKey, error: `Could not read an example event: ${errMsg(e)}` });
    } finally {
      setLoading(false);
    }
  };

  const runCheck = async () => {
    if (!ready) return;
    setChecking(true);
    try {
      const id = await api.createJob(eventTimeCheckQuery(query, et), earliest!, latest!);
      try {
        await api.waitForJob(id, { timeoutMs: 120_000, timeoutMessage: 'The check took longer than 2 minutes.', isCurrent: () => true });
        const res = await api.results(id, 1);
        setCheck({ ...explainEventTimeCheck(res.rows[0], et, earliest!, latest!, where), key });
      } catch (e) {
        await api.cancelJob(id).catch(quiet('EventTimePanel'));
        throw e;
      }
    } catch (e) {
      setCheck({ level: 'danger', text: `Could not check: ${errMsg(e)}`, key });
    } finally {
      setChecking(false);
    }
  };

  const exFields: ExampleField[] = ex?.row ? exampleFields(ex.row, zoneMinutes) : [];
  const chosen = exFields.find((f) => f.name === et.field);
  const fieldSec = on ? sampleSeconds(chosen, unit) : undefined;
  const srcSec = ex?.time;
  const exampleSec = on ? fieldSec : srcSec;
  const fieldItems = exFields.map((f) => ({
    id: f.name,
    label: f.epochSeconds !== undefined ? `${f.name} = ${f.value}  (${new Date(f.epochSeconds * 1000).toISOString().slice(0, 19).replace('T', ' ')} UTC)` : `${f.name} = ${f.value}  (not a time)`,
  }));
  const usable = exFields.filter((f) => f.epochSeconds !== undefined && !f.dateOnly);
  // Times written without a zone: offer one when the chosen field (or the suggested one) has such times.
  const zoneless = !!chosen?.zoneless || (suggestion?.field === et.field && suggestion.zoneless) || !!zoneMinutes;
  const useSuggestion = () => { if (!suggestion) return; setOn(true); setField(suggestion.field); setUnit('auto'); };

  if (mode === 'easy') {
    return (
      <div className="panel stack-md">
        <SectionHead id="eventTime" help={EVENT_TIME_HELP}>Time for each event (partition time)</SectionHead>
        {on && et.field ? (
          <Text variant="body-sm-normal">{`Each written event gets its time from ${et.field}; chunks still select events by the source's _time.`}</Text>
        ) : suggestion ? (
          <div className="row-tight">
            <Text variant="body-sm-normal">{`Suggested: ${suggestion.field}. ${suggestionText(suggestion)}`}</Text>
            <Button size="sm" variant="secondary" onClick={useSuggestion}>{`Use ${suggestion.field}`}</Button>
          </div>
        ) : (
          <Text variant="body-sm-normal" color="subtle">{coarse && advice ? `Each event keeps the time the source gives it. ${advice.summary}: Expert can choose a field from the event instead.` : 'Each event keeps the time the source gives it (_time).'}</Text>
        )}
        <KeptFromExpert lines={on ? [
          ...(unit !== 'auto' ? [`written as ${UNITS.find((u) => u.id === unit)?.label.toLowerCase() ?? unit}`] : []),
          ...(zoneMinutes ? [`times without a zone read as UTC${zoneMinutes > 0 ? '+' : '-'}${Math.abs(zoneMinutes / 60)}`] : []),
          ...(keepSource ? ['the source\'s _time kept in _time_source'] : []),
        ] : []} />
        <FixInExpert id="eventTime" problems={err ? [err] : []} />
      </div>
    );
  }

  return (
    <div className="panel stack-md">
      <SectionHead id="eventTime" help={EVENT_TIME_HELP}>Time for each event (partition time)</SectionHead>
      {suggestion && !(on && et.field === suggestion.field) && (
        <Alert appearance="info" title={`Suggested: ${suggestion.field}`}>
          <div className="stack-sm">
            <span>{suggestionText(suggestion)}</span>
            <div><Button size="sm" variant="secondary" onClick={useSuggestion}>{`Use ${suggestion.field}`}</Button></div>
          </div>
        </Alert>
      )}
      {coarse && !on && (
        <Alert appearance="info" title={advice!.summary}>
          {`A search over this source lists a whole day of objects even for one hour. If its events share the day's _time, choose ${advice!.eventTime ? advice!.eventTime.field : 'the field that holds each event\'s time'} below so each event is filed in its own hour.`}
        </Alert>
      )}
      <div className="partition-example">
        <Text variant="body-sm-semibold">How the folders change</Text>
        <table className="kv-table">
          <tbody>
            <tr>
              <th>Source, by day</th>
              <td><code>%Y/%m/%d</code></td>
              <td><code>{exampleSec !== undefined ? dayPath(exampleSec) : '2023/04/28'}/…</code></td>
              <td><Text variant="body-xs-normal" color="subtle">A one-hour search lists the whole day.</Text></td>
            </tr>
            <tr>
              <th>Lake, by hour</th>
              <td><code>%Y/%m/%d/%H</code></td>
              <td><code>{exampleSec !== undefined ? hourPath(exampleSec) : '2023/04/28/14'}/…</code></td>
              <td><Text variant="body-xs-normal" color="subtle">A one-hour search reads one folder.</Text></td>
            </tr>
          </tbody>
        </table>
        <Text variant="body-xs-normal" color="subtle">
          {exampleSec !== undefined
            ? `From the example event${on && et.field ? ` (${et.field})` : ' (_time)'}.`
            : 'Times are UTC. Run Test query (or load an example event) to see the folder your events land in.'}
        </Text>
      </div>
      <RadioGroup name="partition-time" aria-label="Partition time" layout="vertical" value={on ? 'field' : 'time'} onChange={(e) => setOn(e.target.value === 'field')}>
        <Radio value="time">{advice?.criblLake ? '_time (recommended: in a Cribl Lake dataset it is already each event\'s own time)' : '_time, as the source gives it (default)'}</Radio>
        <Radio value="field">A time field from the event (any format)</Radio>
      </RadioGroup>
      {!writes && (
        <Text variant="body-sm-normal" color="subtle">It applies when the run writes the events (Export, Lake cache, Send to Stream: chosen under Destinations). Searches that only summarize keep _time.</Text>
      )}
      {rows ? (
        <div className="row-tight">
          <Button size="sm" variant="secondary" disabled={rows.length < 2} onClick={() => { setExample(undefined); setPick((n) => n + 1); }}>Use another event</Button>
          <Text variant="body-sm-normal" color="subtle">{`The example is event ${(pick % rows.length) + 1} of Test query's ${fmtNum(rows.length)}.`}</Text>
        </div>
      ) : (
        <div className="row-tight">
          <Button size="sm" variant="primary" pending={loading} disabled={!ready} onClick={() => void loadExample()}>
            {ex ? 'Load another example event' : 'Load an example event'}
          </Button>
          <Text variant="body-sm-normal" color="subtle">{`Runs your query with | limit 1 over ${where} and lists the event's fields. Test query does the same with more events.`}</Text>
        </div>
      )}
      {ex?.error && <Alert appearance="warning" layout="inline">{ex.error}</Alert>}
      {ex && !ex.error && !on && srcSec !== undefined && (
        <Text variant="body-sm-normal" color="subtle">{`Its _time is ${new Date(srcSec * 1000).toISOString().replace('.000Z', 'Z').replace('T', ' ')}.${usable.length ? ` Time fields in the event: ${usable.map((f) => f.name).join(', ')}.` : ''}`}</Text>
      )}
      {on && (
        <div className="stack-md">
          <div className="field-pair">
            <SelectField
              label="Event time field"
              required
              items={fieldItems.length ? fieldItems : et.field ? [{ id: et.field, label: et.field }] : []}
              value={et.field || null}
              onChange={(k: Key | null) => k && setField(String(k))}
              placeholder={ex ? 'Choose a field' : suggestion ? `Run Test query, or use ${suggestion.field}` : 'Run Test query first'}
              helperText={err ?? (advice?.securityLake ? 'Amazon Security Lake (OCSF) keeps each event\'s time in time, in milliseconds.' : 'An epoch number (seconds, ms, µs or ns) or a date and time as text. Events without it, or whose value isn\'t a time, keep their _time.')}
            />
            <SelectField label="Written as" items={UNITS} value={unit} onChange={(k: Key | null) => k && setUnit(String(k) as EventTimeUnit)} />
          </div>
          {chosen && chosen.epochSeconds === undefined && (
            <Alert appearance="warning" layout="inline">{`${chosen.name} doesn't read as a time in the example event (${chosen.value}). Choose a field that holds an epoch number or a date and time.`}</Alert>
          )}
          {chosen?.yearless && <Alert appearance="warning" layout="inline">{`${chosen.name} has no year (${chosen.value}), so Cribl reads it as this year. Don't use it to backfill earlier years.`}</Alert>}
          {chosen?.dateOnly && <Alert appearance="warning" layout="inline">{`${chosen.name} is a date with no time of day (${chosen.value}), so every event of a day would land at midnight. Choose a field with the time.`}</Alert>}
          {zoneless && (
            <SelectField label="Time zone of times written without one" items={zoneItems()} value={String(zoneMinutes)}
              onChange={(k: Key | null) => k !== null && setZoneMinutes(Number(k))}
              helperText={`${chosen?.zoneless ? `${chosen.name} has no zone (${chosen.value}). ` : ''}Cribl reads such times as UTC. Choose the zone they were written in; times that name their own zone are kept as they are. A fixed offset: daylight saving isn't followed.`} />
          )}
          <Checkbox checked={keepSource} onChange={(e) => setKeepSource(e.target.checked)}>Keep the source&apos;s _time in _time_source</Checkbox>
          {!err && (
            <Text variant="body-sm-normal" color="subtle">
              {'The written copy gets this time; chunks still select events by the source\'s _time, so each is read once. Added to each chunk\'s query: '}<code>{`| ${eventTimeStage(et)}`}</code>
            </Text>
          )}
          <div className="row-tight">
            <Button size="sm" variant="primary" pending={checking} disabled={!!err || !ready} onClick={() => void runCheck()}>
              Check event time
            </Button>
            <Text variant="body-sm-normal" color="subtle">{`Reads up to 10,000 events over ${where}: how many read as a time, the hours they land in, and how many change hour.`}</Text>
          </div>
          {check && check.key === key && <Alert appearance={check.level} title="Event time">{check.text}</Alert>}
        </div>
      )}
    </div>
  );
}
