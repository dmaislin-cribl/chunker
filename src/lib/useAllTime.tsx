// 1.3.127: All time for every time range over a source's data (New run, New benchmark), one way.
// The source says what to find (Search datasets, or a Collector's finder) or why All time isn't
// offered; this finds the first event without reading the data (shared/sources/dataExtent.ts), lets All
// time be picked before the source is chosen or while the find runs, applies it once known, follows
// a change of source, and renders the picker's All time item, its label and the find's status.
import { Text, Toast, ToggleButtonGroup } from '@capra/core';
import { useEffect, useState, type ReactNode } from 'react';
import type { SearchDataset } from '../../shared/api';
import { allTimeBlocked, allTimeRange, findingText, METHOD_TEXT, type DataExtent } from '../../shared/sources/dataExtent';
import type { TimeZoneMode } from '../../shared/types';
import FirstEventStatus from '../components/FirstEventStatus';
import type { TimeRangePickerProps } from '../components/TimeRangePicker';
import { fmtTime, quickRange } from './format';
import { useDataExtent, type ExtentState } from './newRun/useDataExtent';

/** The quick key while the range is the data's All time. */
export const ALL_TIME_KEY = 'all';
/** The newest minutes are still arriving: ranges over a source end this long ago. */
export const SETTLE_SECONDS = 5 * 60;
/** The end a range over a source settles on: SETTLE_SECONDS ago, on the minute. */
export const settledEnd = (now = Math.floor(Date.now() / 1000)) => Math.floor((now - SETTLE_SECONDS) / 60) * 60;

/**
 * A quick range over a source (Last hour, Last 7 days…): ends SETTLE_SECONDS ago, on the minute, so
 * the newest minutes still arriving aren't left out of a copy. `shifted` when it moved back.
 */
export function settledQuickRange(seconds: number, tz: TimeZoneMode, now = Math.floor(Date.now() / 1000)): { earliest: number; latest: number; shifted: boolean } {
  const r = quickRange(seconds, now, tz);
  const shift = Math.max(0, r.latest - settledEnd(now));
  return { earliest: r.earliest - shift, latest: r.latest - shift, shifted: shift > 0 };
}

/** The Local / UTC switch beside every time range over a source. */
export function TimeZoneToggle({ tz, onChange }: { tz: TimeZoneMode; onChange: (tz: TimeZoneMode) => void }) {
  return (
    <ToggleButtonGroup aria-label="Time zone" size="sm" disallowEmptySelection selectedKeys={new Set([tz])}
      onSelectionChange={(k) => onChange(([...k][0] as TimeZoneMode) ?? tz)}
      items={[{ key: 'local', text: 'Local' }, { key: 'utc', text: 'UTC' }]} />
  );
}

/** What All time finds the first event of. */
export interface AllTimeSource {
  /** One key per source; undefined while All time isn't open (`why`). */
  key?: string;
  /** The Search datasets to find it in. */
  sets: SearchDataset[];
  /** A finder other than the datasets' (Stream Replay Collectors list their folders). */
  finder?: (signal: AbortSignal) => Promise<DataExtent | undefined>;
  /** What the find does, for its status line (default: findingText of the sets). */
  how?: string;
  /** Why All time isn't offered now. */
  why?: string;
  /** `why` only means the source isn't chosen yet: All time can be picked now and applies once it is. */
  waiting?: boolean;
  /** The word for the source in the waiting texts ("dataset", "source"). */
  noun?: string;
}

/** A source of Search datasets by id (a query's datasets, a benchmark's source). */
export function datasetsSource(ids: string[], all: SearchDataset[] | undefined, opts: { blocked?: string; noun?: string } = {}): AllTimeSource {
  const noun = opts.noun ?? 'dataset';
  if (opts.blocked) return { sets: [], why: opts.blocked, noun };
  if (!ids.length) return { sets: [], why: `Pick a ${noun} first.`, waiting: true, noun };
  if (!all) return { sets: [], why: 'Loading datasets…', waiting: true, noun };
  const sets = ids.map((id) => all.find((d) => d.id === id)).filter((d): d is SearchDataset => !!d);
  if (sets.length < ids.length) return { sets, why: ids.length === 1 ? `${ids[0]} isn't in Cribl Search's dataset list.` : 'Some datasets in the query aren\'t in the list.', noun };
  const why = allTimeBlocked(sets);
  return { sets, why, key: why ? undefined : [...ids].sort().join(','), noun };
}

export interface AllTimeOptions {
  tz: TimeZoneMode;
  quickKey?: string;
  earliest?: number;
  latest?: number;
  /** Start wanting All time (goals that copy a whole dataset). */
  initialWant?: boolean;
  /** Sets the range (the page's own state), with quickKey ALL_TIME_KEY. */
  onApply: (r: { earliest: number; latest: number }) => void;
}

export interface AllTime {
  extentNow?: ExtentState;
  /** All time is picked and waits for the source or the find. */
  want: boolean;
  setWant: (w: boolean) => void;
  /** The find is running for a picked All time (Start waits for it). */
  finding: boolean;
  /** Ends a running find; picking another range calls this (All time is dropped). */
  stop: () => void;
  /** Another range was picked: stop the find and stop wanting All time (stop + setWant(false)). */
  drop: () => void;
  /** The picker's `allTime` and `label` props. */
  picker: Pick<TimeRangePickerProps, 'allTime' | 'label'>;
  /** The lines under the picker: what All time waits for, and the find's status. */
  status: ReactNode;
}

export function useAllTime(src: AllTimeSource, o: AllTimeOptions): AllTime {
  const { extentNow, runFind, stopFind } = useDataExtent(src.key, src.sets, src.finder);
  const [want, setWant] = useState(!!o.initialWant);
  const noun = src.noun ?? 'dataset';
  const apply = (x: DataExtent | undefined) => {
    const r = x && allTimeRange(x, settledEnd());
    if (!r) {
      Toast.warning(x?.empty ? (x.method === 'collector' ? 'The Collector lists no files, so there is no first event to start from.' : 'These datasets hold no events, so there is no first event to start from.') : 'Could not find where the data starts.');
      return;
    }
    o.onApply(r);
    Toast.success(`All time: ${fmtTime(r.earliest, o.tz).slice(0, 16)} (the first event's hour, ${METHOD_TEXT[x!.method]}) to ${SETTLE_SECONDS / 60} minutes ago.`);
  };
  const waiting = !!src.why && !!src.waiting;
  const pick = async () => {
    if (!src.key) {
      if (waiting) setWant(true);
      return;
    }
    if (extentNow?.x) return apply(extentNow.x);
    if (extentNow?.running) {
      setWant(true);
      return;
    }
    const r = await runFind(src.key, true);
    if (r.current) apply(r.x);
  };
  // All time follows the source: choosing another one finds its first event and starts there.
  useEffect(() => {
    if (o.quickKey === ALL_TIME_KEY && src.key) setWant(true);
  }, [src.key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!want || !extentNow?.x) return;
    setWant(false);
    apply(extentNow.x);
  }, [want, extentNow?.x]); // eslint-disable-line react-hooks/exhaustive-deps
  const stop = () => {
    if (stopFind()) setWant(false);
  };
  const label = want && (extentNow?.running || (!src.key && waiting))
    ? `All time (${extentNow?.running ? 'finding the first event…' : `found once the ${noun} is chosen`})`
    : o.quickKey === ALL_TIME_KEY && o.earliest !== undefined && o.latest !== undefined ? `All time: ${fmtTime(o.earliest, o.tz).slice(0, 16)} - ${fmtTime(o.latest, o.tz).slice(0, 16)}` : undefined;
  const status = (
    <>
      {want && !src.key && (
        <Text variant="body-sm-normal" color="subtle">{waiting
          ? `All time: once you choose the ${noun}, the app finds where its data starts by itself (without reading the data) and the time range starts there.`
          : `All time isn't offered for this source: ${src.why ?? ''} Set the time range yourself.`}</Text>
      )}
      {extentNow && (
        <FirstEventStatus running={!!extentNow.running} since={extentNow.since} how={src.how ?? findingText(src.sets)} wantAllTime={want}
          found={extentNow.x} stopped={!!extentNow.stopped} needsSearch={!extentNow.running && !extentNow.error && !extentNow.x && !extentNow.stopped} error={extentNow.error}
          fmt={(t) => fmtTime(t, o.tz).slice(0, 16)} onStop={stop}
          onSearch={() => { if (src.key) void runFind(src.key, true); }} />
      )}
    </>
  );
  return {
    extentNow,
    want,
    setWant,
    finding: want && !!extentNow?.running,
    stop,
    drop: () => {
      stopFind();
      setWant(false);
    },
    picker: {
      label,
      allTime: { onPick: () => void pick(), blocked: waiting ? undefined : src.why, busy: !!extentNow?.running, note: waiting ? `From the first event, found once the ${noun} is chosen` : undefined },
    },
    status,
  };
}
