// One time range picker for New run (1.3.60), behaving like Cribl Search's and laid out per Capra's
// Date Time Selection pattern: a read-only range display (clock icon, time zone tag) that opens a
// panel with Quick selections and Relative / Date range / Around tabs and one Apply button; quick
// range buttons beside it; Copy and Paste date range in Search's own JSON format.
// 1.3.63: Date range is two readable From / To fields with the calendar button (the segmented
// DateRangePickerField was cramped and cut off AM/PM), and the calendar steps by year (« ») as well as month.
import { useState } from 'react';
import { getLocalTimeZone, parseDate, today, type CalendarDate } from '@internationalized/date';
import { Button as AriaButton, Calendar, CalendarCell, CalendarGrid, Heading } from 'react-aria-components';
import { Button, IconButton, ListItem, Popover, SelectField, Tag, Text, TextField, Toast, ToggleButtonGroup, Tooltip, type Key } from '@capra/core';
import { CalendarOutlined, ChevronLeft, ChevronRight, ClockOutlined, CopyOutlined, Paste } from '@capra/icons';
import type { TimeZoneMode } from '../../shared/types';
import { copyRange } from './CopyRangeButton';
import { fmtTime, fromInputValue } from '../lib/format';
import { aroundRange, isRelative, parseTimeExpr, QUICK_BUTTONS, QUICK_SELECTIONS, rangeFromClipboard, rangeText, withDay, zoneText, type PastedRange } from '../lib/timeRange';
import { noteQuiet } from '../../shared/app/bestEffort';

type Tab = 'relative' | 'absolute' | 'around';

const AROUND_SPANS = [
  { id: '60', label: '± 1 minute' },
  { id: '300', label: '± 5 minutes' },
  { id: '900', label: '± 15 minutes' },
  { id: '3600', label: '± 1 hour' },
  { id: '43200', label: '± 12 hours' },
  { id: '86400', label: '± 1 day' },
];

/**
 * The calendar button inside a time field (1.3.62): a month calendar that sets the field's date and
 * keeps its time. « and » step a year, ‹ and › a month, as in Cribl Search (1.3.63). Capra has no
 * standalone calendar, so this is react-aria's (Capra's base) with tokens.
 */
function DayButton({ label, current, tz, onPick }: { label: string; current: number | undefined; tz: TimeZoneMode; onPick: (text: string) => void }) {
  const [open, setOpen] = useState(false);
  let value: CalendarDate | null = null;
  try {
    value = current !== undefined ? parseDate(fmtTime(current, tz).slice(0, 10)) : null;
  } catch {
    value = null;
  }
  const [focused, setFocused] = useState<CalendarDate>(() => value ?? today(getLocalTimeZone()));
  const onOpen = (next: boolean) => {
    if (next) setFocused(value ?? today(getLocalTimeZone()));
    setOpen(next);
  };
  const year = (n: number) => setFocused((f) => f.add({ years: n }));
  return (
    <Popover isOpen={open} onOpenChange={onOpen} placement="bottomRight" content={
      <Calendar autoFocus aria-label={`${label}: choose a day`} className="trp-cal" {...(value ? { value } : {})}
        focusedValue={focused} onFocusChange={setFocused}
        onChange={(d) => { onPick(withDay(d.toString(), current, tz)); setOpen(false); }}>
        <div className="trp-cal-head">
          <span className="trp-cal-navs">
            <button type="button" className="trp-cal-nav" aria-label="Previous year" onClick={() => year(-1)}>
              <span className="trp-cal-double"><ChevronLeft /><ChevronLeft /></span>
            </button>
            <AriaButton slot="previous" className="trp-cal-nav" aria-label="Previous month"><ChevronLeft /></AriaButton>
          </span>
          <Heading className="trp-cal-title" />
          <span className="trp-cal-navs">
            <AriaButton slot="next" className="trp-cal-nav" aria-label="Next month"><ChevronRight /></AriaButton>
            <button type="button" className="trp-cal-nav" aria-label="Next year" onClick={() => year(1)}>
              <span className="trp-cal-double"><ChevronRight /><ChevronRight /></span>
            </button>
          </span>
        </div>
        <CalendarGrid className="trp-cal-grid">{(date) => <CalendarCell date={date} className="trp-cal-cell" />}</CalendarGrid>
      </Calendar>
    }>
      <IconButton icon={CalendarOutlined} aria-label={`${label}: choose a day on a calendar`} size="sm" variant="tertiary" />
    </Popover>
  );
}

export interface TimeRangePickerProps {
  earliest?: number;
  latest?: number;
  /** The range ends when the run starts ("now"). */
  endsNow: boolean;
  tz: TimeZoneMode;
  /** A fixed range, or one that ends now. `tz`: a pasted range's zone, which the picker switches to. */
  onChange: (r: { earliest: number; latest: number; endsNow: boolean; tz?: TimeZoneMode }) => void;
  /** A quick range of `sec` seconds ending now (the page decides how near now it ends). */
  onQuick: (sec: number, key: string) => void;
  /** The quick range last chosen, shown selected until the range changes. */
  quickKey?: string;
  /** Shown under the display, in red. */
  error?: string;
  nowSec: () => number;
  /**
   * 1.3.83: All time, first in Quick selections: the data's first event (to the hour) through now. The
   * page finds the first event; `blocked` says why it isn't offered for the picked datasets. 1.3.121:
   * it can be picked while the first event is still being found, or before the source is chosen
   * (`note` says what happens then); the page applies it once the first event is known.
   */
  allTime?: { onPick: () => void; blocked?: string; busy?: boolean; note?: string };
  /** 1.3.122: what the button shows instead of the dates, while All time is picked (waiting or applied). */
  label?: string;
  /**
   * 1.3.127: ranges the page suggests (a run's range, a chunk's window), first in Quick selections.
   * Picking one calls onPreset (the page sets the range and knows which one it is).
   */
  presets?: Array<{ id: string; label: string; earliest: number; latest: number }>;
  onPreset?: (id: string) => void;
  /** 1.3.117 New run's Easy: Quick selections and Relative only (Copy and Paste show in both since 1.3.127). Left out: everything. */
  mode?: 'easy' | 'expert';
}

export function TimeRangePicker(p: TimeRangePickerProps) {
  const { earliest, latest, endsNow, tz } = p;
  const [open, setOpen] = useState(false);
  const [tabPicked, setTab] = useState<Tab>('relative');
  const easy = p.mode === 'easy';
  const tab: Tab = easy ? 'relative' : tabPicked;
  const [relE, setRelE] = useState('');
  const [relL, setRelL] = useState('');
  const [absE, setAbsE] = useState('');
  const [absL, setAbsL] = useState('');
  const [at, setAt] = useState('');
  const [span, setSpan] = useState('300');

  // Fill the tabs from the current range each time the panel opens.
  const openPanel = (next: boolean) => {
    if (next) {
      setRelE(earliest !== undefined ? fmtTime(earliest, tz) : '-1h');
      setRelL(endsNow ? 'now' : latest !== undefined ? fmtTime(latest, tz) : 'now');
      setAbsE(earliest !== undefined ? fmtTime(earliest, tz) : '');
      setAbsL(latest !== undefined ? fmtTime(latest, tz) : '');
      setAt(earliest !== undefined && latest !== undefined ? fmtTime(Math.round((earliest + latest) / 2), tz) : '');
    }
    setOpen(next);
  };

  const now = p.nowSec();
  // What each tab would apply, or why it can't yet.
  const pending: { r?: { earliest: number; latest: number; endsNow: boolean }; why?: string } = (() => {
    if (tab === 'relative') {
      // A range pasted into Earliest applies as a whole.
      if (relE.trim().startsWith('{')) {
        try {
          const r = rangeFromClipboard(relE, now, tz);
          return { r };
        } catch (e) {
          return { why: (e as Error).message };
        }
      }
      const e = parseTimeExpr(relE, now, tz);
      const lNow = /^\s*now\s*$/i.test(relL);
      const l = lNow ? Math.floor(now / 60) * 60 : parseTimeExpr(relL, now, tz);
      if (e === undefined) return { why: 'Earliest: a relative time like -7d or -1h@h, or a date like 2026-12-01 00:00.' };
      if (l === undefined) return { why: 'Latest: now, a relative time like -5m, or a date.' };
      if (l <= e) return { why: 'Latest must be after Earliest.' };
      return { r: { earliest: e, latest: l, endsNow: lNow } };
    }
    if (tab === 'absolute') {
      const e = fromInputValue(absE.trim(), tz);
      const l = fromInputValue(absL.trim(), tz);
      if (e === undefined) return { why: 'From: a date and time like 2026-12-01 00:00:00, or pick a day on the calendar.' };
      if (l === undefined) return { why: 'To: a date and time like 2026-12-01 01:00:00, or pick a day on the calendar.' };
      if (l <= e) return { why: 'The end must be after the start.' };
      return { r: { earliest: e, latest: l, endsNow: false } };
    }
    const t = parseTimeExpr(at, now, tz);
    if (t === undefined) return { why: 'Type a time like 2026-12-01 10:30:00.' };
    return { r: { ...aroundRange(t, Number(span)), endsNow: false } };
  })();

  const apply = (r: { earliest: number; latest: number; endsNow: boolean }) => {
    p.onChange(r);
    setOpen(false);
  };

  const paste = (r: PastedRange) => {
    p.onChange({ earliest: r.earliest, latest: r.latest, endsNow: r.endsNow, ...(r.tz ? { tz: r.tz } : {}) });
    Toast.success('Date range pasted.');
  };
  const pasteText = (text: string) => {
    try {
      paste(rangeFromClipboard(text, p.nowSec(), tz));
    } catch (e) {
      Toast.error((e as Error).message);
    }
  };
  const onPasteClick = async () => {
    let text: string;
    try {
      text = await navigator.clipboard.readText();
    } catch (quietErr) {
      noteQuiet('TimeRangePicker', quietErr);
      Toast.error('The browser blocked reading the clipboard. Click the time range and press ⌘V or Ctrl+V, or paste it into Earliest.');
      return;
    }
    pasteText(text);
  };
  const onCopy = () => copyRange(earliest, endsNow ? 'now' : latest, tz);

  const panel = (
    <div className="trp-panel">
      <div className="trp-quick" aria-label="Quick selections">
        <Text variant="body-sm-semibold">Quick selections</Text>
        {p.allTime && (
          <div className="trp-quick-group">
            <Text variant="body-xs-semibold" color="subtle">All</Text>
            <ul className="trp-quick-list">
              <ListItem as="button" type="button" FORCE__className="trp-quick-item" disabled={!!p.allTime.blocked}
                onClick={() => { p.allTime?.onPick(); setOpen(false); }}>
                <ListItem.Content>
                  <ListItem.Label>All time</ListItem.Label>
                  <ListItem.Description>{p.allTime.blocked ?? p.allTime.note ?? (p.allTime.busy ? 'From the first event (finding it now)' : 'From the first event')}</ListItem.Description>
                </ListItem.Content>
              </ListItem>
            </ul>
          </div>
        )}
        {p.presets?.length ? (
          <div className="trp-quick-group">
            <Text variant="body-xs-semibold" color="subtle">Suggested</Text>
            <ul className="trp-quick-list">
              {p.presets.map((r) => (
                <ListItem key={r.id} as="button" type="button" FORCE__className="trp-quick-item"
                  onClick={() => { p.onPreset?.(r.id); setOpen(false); }}>
                  <ListItem.Content>
                    <ListItem.Label>{r.label}</ListItem.Label>
                    <ListItem.Description>{rangeText(r.earliest, r.latest, false, tz)}</ListItem.Description>
                  </ListItem.Content>
                </ListItem>
              ))}
            </ul>
          </div>
        ) : null}
        {QUICK_SELECTIONS.map((g) => (
          <div key={g.group} className="trp-quick-group">
            <Text variant="body-xs-semibold" color="subtle">{g.group}</Text>
            <ul className="trp-quick-list">
              {g.items.map((q) => (
                <ListItem key={q.expr} as="button" type="button" FORCE__className="trp-quick-item"
                  onClick={() => { p.onQuick(q.sec, q.expr); setOpen(false); }}>
                  <ListItem.Content><ListItem.Label>{q.label}</ListItem.Label></ListItem.Content>
                  <ListItem.Trailing><Text variant="code" color="subtle">{q.expr}</Text></ListItem.Trailing>
                </ListItem>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="trp-main">
        {!easy && <ToggleButtonGroup
          aria-label="How to set the range"
          size="sm"
          disallowEmptySelection
          selectedKeys={new Set([tab])}
          onSelectionChange={(k) => setTab(([...k][0] as Tab) ?? tab)}
          items={[{ key: 'relative', text: 'Relative' }, { key: 'absolute', text: 'Date range' }, { key: 'around', text: 'Around' }]}
        />}
        {tab === 'relative' && (
          <div className="stack-sm">
            <TextField label="Earliest" value={relE} onChange={setRelE} placeholder="-7d"
              trailingSlot={<DayButton label="Earliest" current={relE.trim().startsWith('{') ? undefined : parseTimeExpr(relE, now, tz)} tz={tz} onPick={setRelE} />}
              helperText={isRelative(relE) ? `= ${pending.r ? fmtTime(pending.r.earliest, tz) : '…'}` : 'Relative (-1h, -7d@d, @w), a date and time (or pick a day on the calendar), or a range pasted from Search.'} />
            <TextField label="Latest" value={relL} onChange={setRelL} placeholder="now"
              trailingSlot={<DayButton label="Latest" current={parseTimeExpr(relL, now, tz)} tz={tz} onPick={setRelL} />}
              helperText={/^\s*now\s*$/i.test(relL) ? 'now: the run ends at the minute you press Start.' : isRelative(relL) && pending.r ? `= ${fmtTime(pending.r.latest, tz)}` : 'now, a relative time (-5m, @h) or a date and time.'} />
            <Text variant="body-xs-normal" color="subtle">{'Units: s, m, h, d, w, mon, q, y. @ snaps to the start of a unit: -1d@d is the start of yesterday. Relative times are fixed when you press Apply, so the run covers the same range however long it takes.'}</Text>
          </div>
        )}
        {tab === 'absolute' && (
          <div className="stack-sm">
            <TextField label={`From (${tz === 'utc' ? 'UTC' : 'local time'})`} value={absE} onChange={setAbsE} placeholder="2026-12-01 00:00:00"
              trailingSlot={<DayButton label="From" current={fromInputValue(absE.trim(), tz)} tz={tz} onPick={setAbsE} />} />
            <TextField label={`To (${tz === 'utc' ? 'UTC' : 'local time'})`} value={absL} onChange={setAbsL} placeholder="2026-12-01 01:00:00"
              trailingSlot={<DayButton label="To" current={fromInputValue(absL.trim(), tz)} tz={tz} onPick={setAbsL} />}
              helperText="YYYY-MM-DD HH:mm:ss, 24-hour. The calendar changes the day and keeps the time." />
          </div>
        )}
        {tab === 'around' && (
          <div className="field-pair">
            <TextField label="Time" value={at} onChange={setAt} placeholder="2026-12-01 10:30:00" />
            <SelectField label="Range" items={AROUND_SPANS} value={span} onChange={(k: Key | null) => k && setSpan(String(k))} />
          </div>
        )}
        {pending.why ? <Text variant="body-xs-normal" color="subtle">{pending.why}</Text>
          : pending.r ? <Text variant="body-xs-normal" color="subtle">{rangeText(pending.r.earliest, pending.r.latest, pending.r.endsNow, tz)}</Text> : null}
        <div className="trp-footer">
          <Text variant="body-xs-normal" color="subtle">{`Time zone: ${zoneText(tz)}`}</Text>
          <div className="row-tight">
            <Button size="sm" variant="tertiary" onClick={() => setOpen(false)}>Cancel</Button>
            <Button size="sm" variant="primary" disabled={!pending.r} onClick={() => pending.r && apply(pending.r)}>Apply</Button>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="stack-sm">
      <div className="trp-row">
        <div className="trp-display" onPaste={(e) => { const t = e.clipboardData.getData('text'); if (t) { e.preventDefault(); pasteText(t); } }}>
          <Popover content={panel} isOpen={open} onOpenChange={openPanel} placement="bottomLeft" removeContentPadding>
            <Button variant="secondary" leadingIcon={ClockOutlined} FORCE__className="trp-button" aria-label={`Time range ${p.label ?? rangeText(earliest, latest, endsNow, tz)}. Choose a range`}>
              {p.label ?? rangeText(earliest, latest, endsNow, tz)}
            </Button>
          </Popover>
          <Tag size="sm">{tz === 'utc' ? 'UTC' : 'Local'}</Tag>
          {/* 1.3.127: on every picker, Easy too, so a range copied anywhere pastes anywhere. */}
          <span className="trp-clip">
            <Tooltip title="Copy date range"><IconButton icon={CopyOutlined} aria-label="Copy date range" size="sm" variant="tertiary" onClick={() => void onCopy()} /></Tooltip>
            <Tooltip title="Paste date range"><IconButton icon={Paste} aria-label="Paste date range" size="sm" variant="tertiary" onClick={() => void onPasteClick()} /></Tooltip>
          </span>
        </div>
        <ToggleButtonGroup
          aria-label="Quick ranges"
          size="sm"
          selectedKeys={new Set(p.quickKey && QUICK_BUTTONS.some((q) => q.key === p.quickKey) ? [p.quickKey] : [])}
          onSelectionChange={(k) => {
            const key = String([...k][0] ?? p.quickKey ?? '');
            const q = QUICK_BUTTONS.find((x) => x.key === key);
            if (q) p.onQuick(q.sec, q.key);
          }}
          items={QUICK_BUTTONS.map((q) => ({ key: q.key, text: q.key }))}
        />
      </div>
      {p.error ? <Text variant="body-sm-normal" color="attention">{p.error}</Text> : null}
    </div>
  );
}
