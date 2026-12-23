// 1.3.139 executive summary, 1.3.144 drafted for you: Write it with Ask Chunker (or Regenerate) drafts it
// from the report's numbers into the editor; nothing is saved until Save. A saved summary keeps which
// results it was written from, and says so when removed jobs, new rounds or re-runs changed them.
import { Alert, Button, Text, TextArea } from '@capra/core';
import { useEffect, useRef, useState } from 'react';
import { MAX_BENCH_NOTE, noteByline, type BenchNote } from '../../../shared/bench/benchmark';
import type { DraftedSummary } from '../../../shared/bench/benchSummaryAi';

export type SaveHow = { from?: 'ai' | 'numbers'; basis?: string };

interface Props {
  note?: BenchNote;
  /** resultsKey of the results shown now. */
  basis: string;
  /** A new number opens the editor (the header's Executive summary…). */
  ask?: number;
  onSave?: (text: string, how: SaveHow) => Promise<boolean>;
  onDraft?: () => Promise<DraftedSummary>;
}

const byline = (n: BenchNote) => (n.from === 'ai' ? `Drafted by Ask Chunker. ${noteByline(n).replace(/^Written/, 'Saved')}` : n.from === 'numbers' ? `Drafted from the numbers. ${noteByline(n).replace(/^Written/, 'Saved')}` : noteByline(n));

export default function SummaryEditor({ note, basis, ask = 0, onSave, onDraft }: Props) {
  const [draft, setDraft] = useState<string>();
  const [how, setHow] = useState<SaveHow>({});
  const [why, setWhy] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const stale = !!note?.basis && note.basis !== basis;

  const open = (text: string, h: SaveHow = {}, w?: string) => {
    setDraft(text);
    setHow(h);
    setWhy(w);
    requestAnimationFrame(() => box.current?.scrollIntoView({ block: 'center' }));
  };
  const noteText = note?.text ?? '';
  useEffect(() => {
    if (ask && onSave) open(noteText);
  }, [ask]); // eslint-disable-line react-hooks/exhaustive-deps

  const generate = async () => {
    if (!onDraft) return;
    setDrafting(true);
    try {
      const d = await onDraft();
      open(d.text, { from: d.from, basis: d.basis }, d.why);
    } finally {
      setDrafting(false);
    }
  };
  const save = async (text: string) => {
    if (!onSave) return;
    setBusy(true);
    if (await onSave(text, { ...how, basis })) setDraft(undefined);
    setBusy(false);
  };
  const draftButton = onDraft && (
    <Button variant="secondary" size="sm" pending={drafting} disabled={busy} onClick={() => void generate()}>{note || draft !== undefined ? 'Regenerate with Ask Chunker' : 'Write it with Ask Chunker'}</Button>
  );

  return (
    <div className="stack-xs" ref={box} data-bench-note={draft === undefined ? '' : undefined} data-bench-note-edit={draft !== undefined ? '' : undefined}>
      <div className="row-between">
        <Text variant="body-md-semibold">Executive summary</Text>
        {draft === undefined && onSave && (
          <div className="row-tight">
            {draftButton}
            <Button variant="tertiary" size="sm" onClick={() => open(noteText)}>{note ? 'Edit summary' : 'Write a summary'}</Button>
          </div>
        )}
      </div>
      {draft !== undefined ? <>
        {how.from === 'ai' && <Alert appearance="info" layout="inline" title="Drafted by Ask Chunker">From this report's numbers only. Read it, change what you like, then Save: nothing is kept until you do.</Alert>}
        {how.from === 'numbers' && <Alert appearance="info" layout="inline" title="Drafted from the numbers">{`${why ? `${why} ` : ''}This draft is the report's own sentences. Change what you like, then Save.`}</Alert>}
        <TextArea label="Executive summary" helperText="Words for the readers: what was compared, what it showed and what you recommend. It comes first in the report and every export." autoSize={{ minRows: 4, maxRows: 16 }} maxLength={MAX_BENCH_NOTE} value={draft} onChange={setDraft} />
        <div className="row-tight">
          <Button variant="primary" size="sm" pending={busy} disabled={drafting} onClick={() => void save(draft)}>Save summary</Button>
          {draftButton}
          <Button variant="secondary" size="sm" disabled={busy || drafting} onClick={() => setDraft(undefined)}>Cancel</Button>
          {note && <Button variant="tertiary" size="sm" disabled={busy || drafting} onClick={() => void save('')}>Remove it</Button>}
        </div>
      </> : note ? <>
        {stale && (
          <div data-bench-note-stale><Alert appearance="warning" layout="inline" title="The results changed since this summary was saved">
            Searches or jobs were removed, re-run or added. Regenerate with Ask Chunker, or edit it, so it matches the numbers below.
          </Alert></div>
        )}
        {note.text.split(/\n+/).map((x, i) => <Text key={i}>{x}</Text>)}
        <Text variant="body-sm-normal" color="subtle">{byline(note)}</Text>
      </> : (
        <Text variant="body-sm-normal" color="subtle">{onSave ? 'Write it with Ask Chunker drafts a few lines from this report for you to check, or write your own. They come first, above the numbers, in the report and in every export.' : 'No summary written.'}</Text>
      )}
    </div>
  );
}
