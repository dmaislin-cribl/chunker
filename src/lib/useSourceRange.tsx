// 1.3.127: one time range over data, with All time, for pages that keep it as numbers (New benchmark,
// the Query panels on a run's Results, a dataset's Search and a Collector job). The range, its quick
// key, the All time find (useAllTime) and the picker's handlers live here, so every picker drops a
// running find, follows a pasted zone and ends its quick ranges the same way. New run keeps its range
// as text (Start/End fields), so it wires useAllTime itself.
import { useState } from 'react';
import type { TimeZoneMode } from '../../shared/types';
import type { TimeRangePickerProps } from '../components/TimeRangePicker';
import { nowSec, quickRange } from './format';
import { ALL_TIME_KEY, settledEnd, settledQuickRange, useAllTime, type AllTime, type AllTimeSource } from './useAllTime';

export interface Range {
  earliest: number;
  latest: number;
}

export interface SourceRangeOptions {
  tz: TimeZoneMode;
  /** Called when a pasted range carries another zone. */
  setTz: (tz: TimeZoneMode) => void;
  initial: () => Range;
  initialQuick?: string;
  /** Data still arriving (a source): ranges ending now end SETTLE_SECONDS ago, on the minute. */
  settle: boolean;
  /** Offer All time in the picker (default true). */
  allTime?: boolean;
  /** Any pick by the person (a range, a quick range, All time once applied). */
  onPick?: () => void;
}

export interface SourceRange {
  range: Range;
  /** Sets the range and keeps the quick key (a range the page chose, not the person). */
  setRange: (r: Range) => void;
  /** A range the person picked: drops All time, sets the quick key (or clears it). */
  pick: (r: Range, quickKey?: string) => void;
  quickKey?: string;
  allTime: AllTime;
  /** Everything TimeRangePicker needs but the page's own extras (presets, mode, error). */
  picker: TimeRangePickerProps;
}

export function useSourceRange(src: AllTimeSource, o: SourceRangeOptions): SourceRange {
  const [range, setRange] = useState<Range>(o.initial);
  const [quickKey, setQuickKey] = useState<string | undefined>(o.initialQuick);
  const allTime = useAllTime(src, {
    tz: o.tz, quickKey, earliest: range.earliest, latest: range.latest,
    onApply: (r) => {
      setRange(r);
      setQuickKey(ALL_TIME_KEY);
      o.onPick?.();
    },
  });
  const pick = (r: Range, key?: string) => {
    allTime.drop();
    setRange(r);
    setQuickKey(key);
    o.onPick?.();
  };
  const picker: TimeRangePickerProps = {
    earliest: range.earliest,
    latest: range.latest,
    endsNow: false,
    tz: o.tz,
    nowSec,
    quickKey,
    label: allTime.picker.label,
    ...(o.allTime === false ? {} : { allTime: allTime.picker.allTime }),
    onChange: (r) => {
      if (r.tz && r.tz !== o.tz) o.setTz(r.tz);
      pick({ earliest: r.earliest, latest: r.endsNow ? (o.settle ? settledEnd() : Math.floor(nowSec() / 60) * 60) : r.latest });
    },
    onQuick: (sec, key) => {
      const r = o.settle ? settledQuickRange(sec, o.tz) : quickRange(sec, nowSec(), o.tz);
      pick({ earliest: r.earliest, latest: r.latest }, key.replace(/^-/, ''));
    },
  };
  return { range, setRange, pick, quickKey, allTime, picker };
}
