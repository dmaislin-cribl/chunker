// Events as Cribl Search shows them (1.3.64): one line per event (#, Time, its _raw); click one to
// open its fields, one per line with a type glyph, objects and arrays folded until opened. 1.3.123: _raw
// first, then _time; a JSON _raw opens as a tree that folds like any object, or as text. Used by Test
// query, the job viewer's Events view and the Search panels.
import { useState } from 'react';
import { IconButton, Toast, Tooltip } from '@capra/core';
import { ChevronDown, ChevronRight, CollapseAllOutlined, CopyOutlined, ExpandAllOutlined, FileTextOutlined, ListTree, Minus, Plus } from '@capra/icons';
import type { TimeZoneMode } from '../../shared/types';
import { writeClipboard } from '../lib/clipboard';
import { eventFields, eventTimeText, foldText, glyphOf, isBranch, oneLine, rawJson, valueText } from '../lib/events';

function Field({ name, value, open: startOpen, childOpen = startOpen, depth }: { name: string; value: unknown; open: boolean; childOpen?: boolean; depth: number }) {
  const [open, setOpen] = useState(startOpen);
  const branch = isBranch(value);
  const glyph = glyphOf(value);
  return (
    <div className="ev-field-wrap" style={{ paddingInlineStart: `${depth * 1.25}rem` }}>
      <div className="ev-field">
        <span className="ev-glyph" aria-hidden>{glyph}</span>
        {branch ? (
          <button type="button" className="ev-fold" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? <Minus /> : <Plus />}
            <span className="ev-name">{name}:</span>
            {!open && <span className="ev-more">{foldText(value)}</span>}
          </button>
        ) : (
          <>
            <span className="ev-name">{name}:</span>
            <span className={`ev-value ev-value-${glyph === 'α' ? 's' : glyph === '#' ? 'n' : glyph === 'b' ? 'b' : 'x'}`}>{typeof value === 'object' && value !== null ? (Array.isArray(value) ? '[]' : '{}') : valueText(value)}</span>
          </>
        )}
      </div>
      {branch && open && (Array.isArray(value) ? value.map((v, i) => [String(i), v] as const) : Object.entries(value)).map(([k, v]) => (
        <Field key={k} name={k} value={v} open={childOpen} depth={depth + 1} />
      ))}
    </div>
  );
}

function EventRow({ n, row, tz }: { n: number; row: Record<string, unknown>; tz: TimeZoneMode }) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  // 1.3.123: a JSON _raw opens as a tree (fold any part of it), or as its text.
  const json = rawJson(row._raw);
  const [rawText, setRawText] = useState(false);
  const time = eventTimeText(row._time, tz);
  const copy = async () => {
    try {
      await writeClipboard(JSON.stringify(Object.fromEntries(eventFields(row).map((k) => [k, row[k]])), null, 2));
      Toast.success('Event copied.');
    } catch (e) {
      Toast.error(`Could not copy: ${(e as Error).message}`);
    }
  };
  return (
    <div className={`ev-row${open ? ' ev-row-open' : ''}`} role="row">
      <button type="button" className="ev-line" aria-expanded={open} aria-label={`Event ${n}${time ? ` at ${time}` : ''}: ${open ? 'hide' : 'show'} its fields`} onClick={() => setOpen(!open)}>
        <span className="ev-chev" aria-hidden>{open ? <ChevronDown /> : <ChevronRight />}</span>
        <span className="ev-n">{n}</span>
        <span className="ev-time">{time ?? '—'}</span>
        <span className="ev-json">{open ? '' : oneLine(row)}</span>
      </button>
      {open && (
        <div className="ev-body">
          <div className="ev-tools">
            <Tooltip title={all ? 'Fold every object and array' : 'Open every object and array'}>
              <IconButton icon={all ? CollapseAllOutlined : ExpandAllOutlined} aria-label={all ? 'Fold all fields' : 'Open all fields'} size="sm" variant="tertiary" onClick={() => setAll(!all)} />
            </Tooltip>
            {json && (
              <Tooltip title={rawText ? 'Show _raw as a JSON tree' : 'Show _raw as text'}>
                <IconButton icon={rawText ? ListTree : FileTextOutlined} aria-label={rawText ? 'Show _raw as a JSON tree' : 'Show _raw as text'} size="sm" variant="tertiary" onClick={() => setRawText(!rawText)} />
              </Tooltip>
            )}
            <Tooltip title="Copy event as JSON">
              <IconButton icon={CopyOutlined} aria-label="Copy event as JSON" size="sm" variant="tertiary" onClick={() => void copy()} />
            </Tooltip>
          </div>
          <div className="ev-fields" key={String(all)}>
            {eventFields(row).map((k) => k === '_raw' && json && !rawText
              ? <Field key={k} name="_raw" value={json} open childOpen={all} depth={0} />
              : <Field key={k} name={k} value={row[k]} open={all} depth={0} />)}
          </div>
        </div>
      )}
    </div>
  );
}

export function EventList({ rows, tz = 'local', label = 'Events', scroll = true }: { rows: Record<string, unknown>[]; tz?: TimeZoneMode; label?: string; scroll?: boolean }) {
  return (
    <div className={`ev-list${scroll ? ' ev-scroll' : ''}`} role="table" aria-label={label} tabIndex={scroll ? 0 : undefined}>
      <div className="ev-head" role="row">
        <span />
        <span>#</span>
        <span>Time</span>
        <span>Event</span>
      </div>
      {rows.map((r, i) => <EventRow key={i} n={i + 1} row={r} tz={tz} />)}
    </div>
  );
}
