import { Alert, Button, Checkbox, Modal, NumberField, Radio, RadioGroup, SelectField, Text, TextField, Toast, type Key } from '@capra/core';
import { showInModal } from '../lib/stepFlow';
import { useEffect, useMemo, useState } from 'react';
import { ALERT_EVENT_ORDER, alertEventLabel, alertEvents, alertFor, describeTarget } from '../../shared/alerts/notify';
import {
  BACKFILL_WINDOWS,
  COPY_WINDOWS,
  DEFAULT_BEHIND_ALERT,
  DEFAULT_CATCH_UP,
  DEFAULT_COPY_WINDOW,
  DEFAULT_SETTLE_SECONDS,
  copyConfig,
  copyTarget,
  describeCopy,
  firstCopyAt,
  newCopySpec,
  validateCopy,
  windowLabel,
  type CopySpec,
  type CopyStart,
} from '../../shared/schedule/copies';
import { newScheduleId, type Schedule } from '../../shared/schedule/schedules';
import { validateConfig } from '../../shared/run/runs';
import { countChunks } from '../../shared/run/chunking';
import { chunkLimitText, maxChunksOf } from '../../shared/run/chunkLimit';
import type { AlertEvent, RunConfig, Settings } from '../../shared/types';
import { store } from '../lib/clients';
import { currentUser } from '../lib/env';
import { fmtNum, fmtTime, fromInputValue, nowSec, toInputValue, tzLabel } from '../lib/format';
import HelpTip from './HelpTip';
import { errMsg } from '../../shared/text';
import { useSectionMode } from '../lib/mode';
import { KeptFromExpert, ModeSwitch } from './newrun/SectionHead';

const LATE = [
  { id: '0', label: 'Off' },
  { id: '60', label: 'After 1 hour' },
  { id: '1440', label: 'After 1 day' },
];

interface Props {
  isOpen: boolean;
  onClose: () => void;
  /** The run New run would start now: its query, datasets and destination. */
  config: RunConfig;
  settings: Settings;
  /** Problems with the run itself (the engine check). */
  blockers: string[];
  /** The first event, when New run found it (epoch s). */
  firstEvent?: number;
  onSaved: (s: Schedule) => void;
  /** Edit this copy: name, catch-up, alerts and late recount; the window stays. */
  existing?: Schedule & { copy: CopySpec };
}

/**
 * Keep a copy (1.3.88): saves New run's settings as a copy, a schedule that copies each window of
 * new data once it is complete (shared/schedule/copies.ts). The engine's schedule check starts the runs.
 */
export default function CopyModal({ isOpen, onClose, config: runConfig, settings, blockers, firstEvent, onSaved, existing }: Props) {
  const tz = runConfig.timeZone;
  // 1.3.134: Easy shows the name, the window and where to start; Expert adds the tuning.
  const [mode] = useSectionMode('copy');
  const expert = mode === 'expert';
  const [name, setName] = useState(existing?.name ?? runConfig.name);
  const [windowSeconds, setWindowSeconds] = useState(existing?.copy.windowSeconds ?? DEFAULT_COPY_WINDOW);
  const [settleMin, setSettleMin] = useState((existing?.copy.settleSeconds ?? DEFAULT_SETTLE_SECONDS) / 60);
  const [start, setStart] = useState<CopyStart>(firstEvent !== undefined ? 'first' : 'date');
  const [fromText, setFromText] = useState(toInputValue(runConfig.earliest, tz));
  const [catchUp, setCatchUp] = useState(existing?.copy.catchUpWindows ?? DEFAULT_CATCH_UP);
  const [behind, setBehind] = useState(existing?.copy.behindAlertWindows ?? DEFAULT_BEHIND_ALERT);
  const [late, setLate] = useState(String(existing?.config.lateRecountMinutes ?? runConfig.lateRecountMinutes ?? 0));
  const initialEvents = (): AlertEvent[] => (existing?.config.alert || runConfig.alert ? alertEvents(existing?.config.alert ?? runConfig.alert) : ['failure']);
  const [alertEvs, setAlertEvs] = useState<AlertEvent[]>(initialEvents);
  const [ack, setAck] = useState(false);
  const [saving, setSaving] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setName(existing?.name ?? runConfig.name);
    setWindowSeconds(existing?.copy.windowSeconds ?? DEFAULT_COPY_WINDOW);
    setSettleMin((existing?.copy.settleSeconds ?? DEFAULT_SETTLE_SECONDS) / 60);
    setStart(firstEvent !== undefined ? 'first' : 'date');
    setFromText(toInputValue(runConfig.earliest, tz));
    setCatchUp(existing?.copy.catchUpWindows ?? DEFAULT_CATCH_UP);
    setBehind(existing?.copy.behindAlertWindows ?? DEFAULT_BEHIND_ALERT);
    setLate(String(existing?.config.lateRecountMinutes ?? runConfig.lateRecountMinutes ?? 0));
    setAlertEvs(initialEvents());
    setAck(false);
    setSubmitted(false);
  }, [isOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  const base = existing?.config ?? runConfig;
  const config: RunConfig = useMemo(() => {
    const lateMin = Number(late);
    return {
      ...base,
      lateRecountMinutes: lateMin > 0 ? lateMin : undefined,
      alert: alertFor(alertEvs, false, base.alert?.notify ?? [], base.alert?.send, base.alert),
    };
  }, [base, late, alertEvs]);

  const from = start === 'first' ? firstEvent : start === 'date' ? fromInputValue(fromText, tz) : undefined;
  const spec = useMemo(
    () => (existing
      ? { ...existing.copy, catchUpWindows: catchUp, behindAlertWindows: behind }
      : newCopySpec({ windowSeconds, settleSeconds: Math.max(0, settleMin) * 60, catchUpWindows: catchUp, behindAlertWindows: behind, start, from, nowSec: nowSec() })),
    [existing, windowSeconds, settleMin, catchUp, behind, start, from],
  );
  const target = copyTarget(spec, nowSec());
  const pastWindows = existing ? 0 : Math.max(0, Math.round((target - spec.copiedUntil) / spec.windowSeconds));
  const pastChunks = spec.backfill ? countChunks(spec.copiedUntil, target, config.chunkSeconds) : 0;
  const capped = pastChunks > maxChunksOf(settings);

  const problems = useMemo(() => {
    const e = [...blockers, ...validateCopy(spec, config)];
    if (!name.trim()) e.push('Give the copy a name.');
    if (start === 'date' && from === undefined && !existing) e.push('Enter where copying starts.');
    if (start === 'date' && from !== undefined && from > nowSec()) e.push('Copying cannot start in the future: choose From now instead.');
    for (const x of validateConfig({ ...config, earliest: spec.copiedUntil, latest: spec.copiedUntil + spec.windowSeconds, name: name || 'x' }, settings)) {
      if (/end time|in the future|chunks\. The limit/.test(x)) continue;
      e.push(x);
    }
    if (spec.backfill && !ack && !existing) e.push('Confirm the copy of the past below.');
    return e;
  }, [blockers, spec, config, name, start, from, existing, settings, ack]);

  async function save() {
    setSubmitted(true);
    if (problems.length) { showInModal('[data-step-problems]', `${problems.length} ${problems.length === 1 ? 'thing' : 'things'} to fix.`); return; }
    setSaving(true);
    try {
      const now = Date.now();
      if (existing) {
        const s: Schedule & { copy: CopySpec } = { ...existing, name: name.trim(), config: { ...existing.config, lateRecountMinutes: config.lateRecountMinutes, alert: config.alert }, copy: spec, lastError: undefined, updatedAt: now };
        await store.saveSchedule(s, existing);
        Toast.success(`Copy "${s.name}" updated.`);
        onSaved(s);
        return;
      }
      const sec = Math.floor(now / 1000);
      const s: Schedule = {
        id: newScheduleId(now),
        name: name.trim(),
        enabled: true,
        mode: 'repeat',
        config: copyConfig({ ...config, name: name.trim() }, now),
        startAt: sec,
        nextAt: firstCopyAt(spec, sec),
        copy: spec,
        runIds: [],
        createdAt: now,
        updatedAt: now,
        createdBy: await currentUser(),
      };
      await store.saveSchedule(s);
      Toast.success(`Copy "${s.name}" saved. ${s.nextAt! <= sec ? 'Cribl starts copying within a minute.' : `The first window is copied at ${fmtTime(s.nextAt!, tz).slice(0, 16)}.`}`);
      onSaved(s);
    } catch (e) {
      Toast.error(`Could not save the copy: ${errMsg(e)}`);
    } finally {
      setSaving(false);
    }
  }

  const dest = config.export ? `${config.export.kind === 'search' ? 'Lakehouse' : 'Lake'} dataset ${config.export.datasetId}${config.export.create?.suffix && !existing ? ' (with its date suffix, fixed now)' : ''}` : 'a dataset';

  return (
    <Modal
      isOpen={isOpen}
      size="md"
      title={existing ? `Edit copy "${existing.name}"` : 'Keep a copy'}
      onIsOpenChange={(o) => !o && onClose()}
      onClose={onClose}
      footer={
        <Modal.FooterActions>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={() => void save()} pending={saving}>{existing ? 'Save changes' : 'Start copy'}</Button>
        </Modal.FooterActions>
      }
    >
      <div className="stack-md">
        <div className="row-between"><span />{<ModeSwitch id="copy" label="Keep a copy: Easy or Expert" />}</div>
        <Text variant="body-sm-normal" color="subtle">{`Copies what the query finds into ${dest}, one window at a time, as each window of new data is complete. Cribl does the copying, so the browser can be closed.`}</Text>
        <TextField label="Copy name" value={name} onChange={setName} required />
        <div className="row">
          <SelectField label="Copy every" items={COPY_WINDOWS.map((w) => ({ id: String(w.seconds), label: w.label }))} value={String(windowSeconds)} disabled={!!existing}
            onChange={(k: Key | null) => k && setWindowSeconds(Number(k))} />
          {expert && <NumberField label="Wait for late data (minutes)" min={0} value={settleMin} disabled={!!existing}
            onChange={(v) => setSettleMin(Number.isFinite(v) ? Math.max(0, v) : 0)} />}
          <HelpTip label="Copy every" text="Each window (an hour by default) is copied once it ended this long ago, so events that arrive a little late are already searchable. Each window is one search. The window can't be changed later: make a new copy instead." />
        </div>
        {!existing && (
          <RadioGroup name="copy-start" aria-label="Start copying from" layout="vertical" value={start} onChange={(e) => setStart(e.target.value as CopyStart)}>
            {firstEvent !== undefined && <Radio value="first">{`From the first event (${fmtTime(firstEvent, tz).slice(0, 16)})`}</Radio>}
            <Radio value="date">From a date</Radio>
            <Radio value="now">From now: new data only</Radio>
          </RadioGroup>
        )}
        {!existing && start === 'date' && (
          <TextField label={`Start copying from (${tzLabel(tz)})`} type="datetime-local" value={fromText} onChange={setFromText} />
        )}
        {!existing && (
          <Alert appearance={spec.backfill ? 'warning' : 'info'} layout="inline" title={describeCopy(spec)}>
            {spec.backfill
              ? `${fmtNum(pastWindows)} windows of the past (${fmtTime(spec.copiedUntil, tz).slice(0, 16)} to ${fmtTime(target, tz).slice(0, 16)}) are copied first, in one run of ${config.chunkLabel} chunks like any New run${capped ? `, ${chunkLimitText(settings)} at a time` : ` (${fmtNum(pastChunks)} chunks)`}. Then it copies window by window.`
              : pastWindows > 0
                ? `It starts by copying the ${pastWindows} complete ${pastWindows === 1 ? 'window' : 'windows'} since ${fmtTime(spec.copiedUntil, tz).slice(0, 16)}, then each new one.`
                : `The first window is copied at ${fmtTime(firstCopyAt(spec, nowSec()), tz).slice(0, 16)}.`}
          </Alert>
        )}
        {!existing && spec.backfill && (
          <Checkbox checked={ack} onChange={(e) => setAck(e.target.checked)}>{`I want the past copied first (more than ${BACKFILL_WINDOWS} windows)`}</Checkbox>
        )}
        {expert ? <>
        <div className="row">
          <NumberField label="Catch up, windows per run" min={1} max={48} value={catchUp} onChange={(v) => setCatchUp(Number.isFinite(v) ? Math.min(48, Math.max(1, Math.round(v))) : DEFAULT_CATCH_UP)} />
          <NumberField label="Alert when more windows wait than" min={0} value={behind} onChange={(v) => setBehind(Number.isFinite(v) ? Math.max(0, Math.round(v)) : DEFAULT_BEHIND_ALERT)} />
          <HelpTip label="Catch up" text={`After a pause or an outage, each run copies up to this many waiting windows, and the next starts a minute after it ends. When more than the alert number wait (0 = off), Cribl's System Messages say the copy is behind, at most every 6 hours. Windows of ${windowLabel(spec.windowSeconds)}.`} />
        </div>
        <SelectField label="Count each window again for late events" items={LATE} value={late} onChange={(k: Key | null) => k !== null && setLate(String(k))} />
        <div className="stack-xs" role="group" aria-label="Alert">
          <Text variant="body-sm-semibold">Alert on each window's run</Text>
          <div className="alert-events">
            {ALERT_EVENT_ORDER.filter((e) => e !== 'cache_ready').map((e) => (
              <Checkbox key={e} checked={alertEvs.includes(e)} onChange={(ev) => setAlertEvs(ev.target.checked ? [...alertEvs.filter((x) => x !== e), e] : alertEvs.filter((x) => x !== e))}>{alertEventLabel(e, false)}</Checkbox>
            ))}
          </div>
          {!!config.alert?.notify?.length && <Text variant="body-sm-normal" color="subtle">{`Alerts also go to ${config.alert.notify.map(describeTarget).join(', ')}, as set in New run.`}</Text>}
        </div>
        </> : <>
          <Text variant="body-sm-normal">{`Waits ${settleMin} minutes after each window for late data, catches up to ${catchUp} windows a run, ${behind > 0 ? `says it is behind when more than ${behind} wait` : 'never says it is behind'}, and alerts on ${alertEvs.length ? alertEvs.map((e) => alertEventLabel(e, false).toLowerCase()).join(', ') : 'nothing'}.`}</Text>
          <KeptFromExpert lines={[
            settleMin !== DEFAULT_SETTLE_SECONDS / 60 ? `wait ${settleMin} minutes` : '',
            catchUp !== DEFAULT_CATCH_UP ? `catch up ${catchUp} windows` : '',
            behind !== DEFAULT_BEHIND_ALERT ? `behind alert at ${behind}` : '',
            late !== '0' ? `late recount ${LATE.find((l) => l.id === late)?.label.toLowerCase() ?? `after ${late} minutes`}` : '',
          ].filter(Boolean)} />
        </>}
        <Text variant="body-sm-normal" color="subtle">A failed or stopped window is copied again by the next run, so nothing is skipped; Continuous Copy shows every window and lets you pause, resume or skip one. Deleting a copy never deletes what it copied.</Text>
        {submitted && problems.length > 0 && (
          <div data-step-problems><Alert appearance="danger" layout="inline" title="Fix these before saving">
            <ul className="tight-list">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
          </Alert></div>
        )}
      </div>
    </Modal>
  );
}
